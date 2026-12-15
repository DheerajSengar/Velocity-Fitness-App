import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { GpsPoint } from '@fitness/geo-engine';
import { NO_AREA, estimateLiveArea, type LiveArea } from './liveArea';
import { LiveTrack, gpsQuality, type GpsQuality, type LiveSnapshot } from './liveTrack';
import { readPermissions, requestPermissions } from './permissions';
import { getTrackingService } from './runtime';
import { decideTracking, type PermissionSnapshot, type TrackingDecision } from './trackingMode';
import type { TrackingService } from './trackingService';
import type { ActivityType, SessionRecord } from './types';

/**
 * paused: the user paused. interrupted: tracking stopped by itself (app closed, reboot) and needs a decision.
 */
export type Phase = 'loading' | 'idle' | 'tracking' | 'paused' | 'interrupted' | 'finished';

export interface TrackingState {
  readonly phase: Phase;
  readonly session: SessionRecord | null;
  readonly live: LiveSnapshot;
  readonly area: LiveArea;
  readonly quality: GpsQuality;
  readonly elapsedS: number;
  readonly permissions: PermissionSnapshot | null;
  readonly decision: TrackingDecision | null;
  /** All stored points of the finished session, for the local summary. */
  readonly finishedPoints: readonly GpsPoint[];
  readonly error: string | null;
}

const EMPTY_LIVE: LiveSnapshot = { distanceM: 0, line: [], lastPoint: null, storedPoints: 0, speedMps: 0 };
const AREA_REFRESH_MS = 8000;

export interface TrackingActions {
  /** Resolves to whether recording actually began. */
  start(activity: ActivityType): Promise<boolean>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  resume(): Promise<void>;
  discard(): Promise<void>;
  dismissSummary(): void;
  requestPermissions(): Promise<void>;
}

export function useTracking(): [TrackingState, TrackingActions] {
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<SessionRecord | null>(null);
  const [live, setLive] = useState<LiveSnapshot>(EMPTY_LIVE);
  const [area, setArea] = useState<LiveArea>(NO_AREA);
  const [permissions, setPermissions] = useState<PermissionSnapshot | null>(null);
  const [finishedPoints, setFinishedPoints] = useState<readonly GpsPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const serviceRef = useRef<TrackingService | null>(null);
  const trackRef = useRef<LiveTrack | null>(null);
  const pointsRef = useRef<GpsPoint[]>([]);
  const sessionRef = useRef<SessionRecord | null>(null);
  const areaCountRef = useRef(-1);

  const refreshArea = useCallback(() => {
    const s = sessionRef.current;
    if (!s || pointsRef.current.length === areaCountRef.current) return;
    areaCountRef.current = pointsRef.current.length;
    try {
      setArea(estimateLiveArea(pointsRef.current, s.activity));
    } catch (e) {
      console.warn('Live area estimate failed:', e);
    }
  }, []);

  const attach = useCallback(
    async (s: SessionRecord, service: TrackingService) => {
      const points = await service.getPoints(s.id);
      pointsRef.current = points.slice();
      trackRef.current = LiveTrack.fromPoints(s.activity, points);
      sessionRef.current = s;
      areaCountRef.current = -1;
      setSession(s);
      setLive(trackRef.current.snapshot());
      refreshArea();
    },
    [refreshArea],
  );

  const reset = useCallback(() => {
    sessionRef.current = null;
    trackRef.current = null;
    pointsRef.current = [];
    areaCountRef.current = -1;
    setSession(null);
    setLive(EMPTY_LIVE);
    setArea(NO_AREA);
    setFinishedPoints([]);
    setPhase('idle');
  }, []);

  const refreshPermissions = useCallback(async () => {
    const p = await readPermissions();
    setPermissions(p);
    return p;
  }, []);

  // Boot: open the store, recover any unfinished session, subscribe to live points.
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const service = await getTrackingService();
        if (cancelled) return;
        serviceRef.current = service;
        unsubscribe = service.subscribe((sessionId, points) => {
          if (sessionRef.current?.id !== sessionId || !trackRef.current) return;
          for (const p of points) {
            trackRef.current.add(p);
            pointsRef.current.push(p);
          }
          setLive(trackRef.current.snapshot());
        });
        await refreshPermissions();
        const recovered = await service.recover();
        if (cancelled) return;
        if (recovered) {
          await attach(recovered.session, service);
          setPhase(recovered.session.status === 'active' ? 'tracking' : 'interrupted');
        } else {
          setPhase('idle');
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setPhase('idle');
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [attach, refreshPermissions]);

  // Permissions can change in system settings while the app is backgrounded; re-read on return.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshPermissions().catch(() => undefined);
    });
    return () => sub.remove();
  }, [refreshPermissions]);

  // Clock for elapsed time and the "searching for GPS" state.
  useEffect(() => {
    if (phase !== 'tracking') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase]);

  // Throttled loop analysis: it is far heavier than drawing, so it runs every few seconds, not per fix.
  useEffect(() => {
    if (phase !== 'tracking') return;
    const t = setInterval(refreshArea, AREA_REFRESH_MS);
    return () => clearInterval(t);
  }, [phase, refreshArea]);

  const requirePermissionDecision = useCallback(async (): Promise<TrackingDecision> => {
    let p = await refreshPermissions();
    let d = decideTracking(p);
    if (!d.canTrack && d.blocker !== 'location_services_off' && d.blocker !== 'foreground_blocked') {
      p = await requestPermissions();
      setPermissions(p);
      d = decideTracking(p);
    }
    return d;
  }, [refreshPermissions]);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const actions: TrackingActions = {
    async start(activity) {
      const service = serviceRef.current;
      if (!service) return false;
      setError(null);
      try {
        const decision = await requirePermissionDecision();
        if (!decision.canTrack || !decision.mode) {
          setError(describeBlocker(decision));
          return false;
        }
        const s = await service.start(activity, decision.mode);
        await attach(s, service);
        setNow(Date.now());
        setPhase('tracking');
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    async pause() {
      const service = serviceRef.current;
      if (!service) return;
      try {
        refreshArea();
        setSession(await service.pause());
        setPhase('paused');
      } catch (e) {
        fail(e);
      }
    },
    async stop() {
      const service = serviceRef.current;
      if (!service) return;
      try {
        const done = await service.stop();
        const points = await service.getPoints(done.id);
        sessionRef.current = done;
        pointsRef.current = points.slice();
        areaCountRef.current = -1;
        refreshArea();
        setSession(done);
        setFinishedPoints(points);
        setPhase('finished');
      } catch (e) {
        fail(e);
      }
    },
    async resume() {
      const service = serviceRef.current;
      if (!service) return;
      setError(null);
      try {
        const decision = await requirePermissionDecision();
        if (!decision.canTrack || !decision.mode) {
          setError(describeBlocker(decision));
          return;
        }
        const s = await service.resume(decision.mode);
        await attach(s, service);
        setNow(Date.now());
        setPhase('tracking');
      } catch (e) {
        fail(e);
      }
    },
    async discard() {
      const service = serviceRef.current;
      if (!service) return;
      await service.discard();
      reset();
    },
    dismissSummary: reset,
    async requestPermissions() {
      setPermissions(await requestPermissions());
    },
  };

  const decision = permissions ? decideTracking(permissions) : null;
  // Duration excludes paused time, which is stored on the session so it survives an app restart.
  const elapsedS = !session
    ? 0
    : Math.max(0, Math.floor(((session.endedAt ?? session.pausedAt ?? now) - session.startedAt - session.pausedMs) / 1000));
  const state: TrackingState = {
    phase,
    session,
    live,
    area,
    quality: gpsQuality(live.lastPoint, now),
    elapsedS,
    permissions,
    decision,
    finishedPoints,
    error,
  };
  return [state, actions];
}

function describeBlocker(d: TrackingDecision): string {
  switch (d.blocker) {
    case 'location_services_off':
      return 'Location is switched off on this device. Turn it on in quick settings and try again.';
    case 'foreground_blocked':
      return 'Location permission was permanently denied. Enable it for this app in system settings.';
    case 'foreground_denied':
    case 'foreground_undetermined':
      return 'Location permission is required to record a route.';
    default:
      return 'Cannot start tracking.';
  }
}
