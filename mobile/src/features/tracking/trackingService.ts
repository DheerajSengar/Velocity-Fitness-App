import type { GpsPoint } from '@fitness/geo-engine';
import type { RouteStore } from './routeStore';
import { TrackingError, type ActivityType, type RawFix, type SessionRecord, type TrackingMode } from './types';

/** The device-specific part: how fixes are actually obtained. Faked in tests. */
export interface LocationPlatform {
  /** Begin delivering fixes. Foreground mode calls `onFixes`; background mode delivers through the registered task instead. */
  start(mode: TrackingMode, onFixes: (fixes: RawFix[]) => void): Promise<void>;
  stop(): Promise<void>;
  /** Whether the OS-level tracking (task / watcher) is currently running. */
  isRunning(): Promise<boolean>;
}

export interface TrackingServiceDeps {
  readonly store: RouteStore;
  readonly platform: LocationPlatform;
  readonly newId: () => string;
  readonly now?: () => number;
}

export interface RecoveryResult {
  readonly session: SessionRecord;
  /** True when OS tracking was still alive (e.g. the UI was recreated while the service kept running). */
  readonly trackingStillRunning: boolean;
}

export type PointsListener = (sessionId: string, points: readonly GpsPoint[]) => void;

/** Orchestrates a tracking session: store + platform. Holds no per-session state beyond the store itself. */
export class TrackingService {
  private readonly store: RouteStore;
  private readonly platform: LocationPlatform;
  private readonly newId: () => string;
  private readonly now: () => number;
  private readonly listeners = new Set<PointsListener>();

  constructor(deps: TrackingServiceDeps) {
    this.store = deps.store;
    this.platform = deps.platform;
    this.newId = deps.newId;
    this.now = deps.now ?? Date.now;
  }

  subscribe(listener: PointsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts a new session. Refuses if another session is unfinished: resolve or discard it first. */
  async start(activity: ActivityType, mode: TrackingMode): Promise<SessionRecord> {
    const existing = await this.store.getUnfinishedSession();
    if (existing) throw new TrackingError('SESSION_EXISTS', 'Finish or discard the unfinished session first.');
    const session = await this.store.createSession({ id: this.newId(), activity, trackingMode: mode, startedAt: this.now() });
    try {
      await this.platform.start(mode, (fixes) => void this.ingest(fixes));
    } catch (cause) {
      await this.store.deleteSession(session.id);
      throw new TrackingError('PLATFORM_START_FAILED', 'Could not start location tracking.', { cause });
    }
    return session;
  }

  /** Entry point for every batch of fixes, from the background task and the foreground watcher alike. */
  async ingest(fixes: readonly RawFix[]): Promise<number> {
    if (fixes.length === 0) return 0;
    const session = await this.store.getUnfinishedSession();
    if (!session || session.status !== 'active') return 0;
    const { accepted } = await this.store.appendFixes(session.id, fixes);
    if (accepted.length > 0) for (const l of this.listeners) l(session.id, accepted);
    return accepted.length;
  }

  /**
   * User-initiated pause: stops OS tracking and marks the session interrupted so resume() can continue it.
   * Time spent paused appears as a gap in the route, which server-side gap analysis will see.
   */
  async pause(): Promise<SessionRecord> {
    const session = await this.store.getUnfinishedSession();
    if (!session) throw new TrackingError('NO_ACTIVE_SESSION', 'No session to pause.');
    if (session.status !== 'active') throw new TrackingError('BAD_STATE', 'Session is not active.');
    await this.platform.stop();
    await this.store.markInterrupted(session.id, this.now());
    const updated = await this.store.getSession(session.id);
    return updated ?? session;
  }

  /** Ends the session the user is tracking.
   * Points collected so far are kept. */
  async stop(): Promise<SessionRecord> {
    const session = await this.store.getUnfinishedSession();
    if (!session) throw new TrackingError('NO_ACTIVE_SESSION', 'No session to stop.');
    // Stop the platform first so no new fixes arrive, but finish the session even if stopping the OS service throws.
    let platformError: unknown;
    try {
      await this.platform.stop();
    } catch (e) {
      platformError = e;
    }
    await this.store.finish(session.id, this.now());
    if (platformError) console.warn('Location platform did not stop cleanly:', platformError);
    const done = await this.store.getSession(session.id);
    if (!done) throw new TrackingError('SESSION_NOT_FOUND', 'Session disappeared while stopping.');
    return done;
  }

  /**
   * Call once at app start. If a session was left unfinished and OS tracking is not running (app was killed,
   * device rebooted, permission revoked) it is marked interrupted. Nothing is silently resumed or discarded.
   */
  async recover(): Promise<RecoveryResult | null> {
    const session = await this.store.getUnfinishedSession();
    if (!session) return null;
    const running = await this.platform.isRunning();
    if (session.status === 'active' && !running) {
      // The pause began when the last fix arrived, not now: the app may have been dead for hours.
      await this.store.markInterrupted(session.id, (await this.store.getLastTimestamp(session.id)) ?? session.startedAt);
      const updated = await this.store.getSession(session.id);
      return { session: updated ?? session, trackingStillRunning: false };
    }
    return { session, trackingStillRunning: running };
  }

  /** Continues an interrupted session. Points before and after the break stay in one route; the gap is visible to validation. */
  async resume(mode: TrackingMode): Promise<SessionRecord> {
    const session = await this.store.getUnfinishedSession();
    if (!session) throw new TrackingError('NO_ACTIVE_SESSION', 'No session to resume.');
    if (session.status !== 'interrupted') throw new TrackingError('BAD_STATE', 'Session is not interrupted.');
    await this.store.reactivate(session.id, mode, this.now());
    try {
      await this.platform.start(mode, (fixes) => void this.ingest(fixes));
    } catch (cause) {
      await this.store.markInterrupted(session.id, this.now()).catch(() => undefined);
      throw new TrackingError('PLATFORM_START_FAILED', 'Could not restart location tracking.', { cause });
    }
    const updated = await this.store.getSession(session.id);
    return updated ?? session;
  }

  /** Throws away the unfinished session and its points. Only call after explicit user confirmation. */
  async discard(): Promise<void> {
    const session = await this.store.getUnfinishedSession();
    if (!session) return;
    await this.platform.stop().catch(() => undefined);
    await this.store.deleteSession(session.id);
  }

  importFinished(session: { id: string; activity: ActivityType; startedAt: number; endedAt: number }, points: readonly GpsPoint[]): Promise<void> {
    return this.store.importFinishedSession(session, points);
  }

  deleteFinishedByPrefix(prefix: string): Promise<number> {
    return this.store.deleteFinishedByPrefix(prefix);
  }

  getSetting(key: string): Promise<string | null> {
    return this.store.getSetting(key);
  }

  setSetting(key: string, value: string): Promise<void> {
    return this.store.setSetting(key, value);
  }

  deleteAllFinished(): Promise<number> {
    return this.store.deleteAllFinished();
  }

  /** Finished sessions, newest first. */
  listFinished(): Promise<SessionRecord[]> {
    return this.store.listSessions('finished');
  }

  /** Deletes a finished session. Refuses anything unfinished so a live recording can't be removed by mistake. */
  async deleteFinished(sessionId: string): Promise<void> {
    const s = await this.store.getSession(sessionId);
    if (!s) return;
    if (s.status !== 'finished') throw new TrackingError('BAD_STATE', 'Only finished sessions can be deleted here.');
    await this.store.deleteSession(sessionId);
  }

  getPoints(sessionId: string): Promise<GpsPoint[]> {
    return this.store.getPoints(sessionId);
  }

  getSession(sessionId: string): Promise<SessionRecord | null> {
    return this.store.getSession(sessionId);
  }

  getUnfinishedSession(): Promise<SessionRecord | null> {
    return this.store.getUnfinishedSession();
  }
}
