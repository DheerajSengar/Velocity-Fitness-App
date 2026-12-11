import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { GpsPoint } from '@fitness/geo-engine';
import { LiveTrack, gpsQuality, type GpsQuality, type LiveSnapshot } from './liveTrack';
import { readPermissions, requestPermissions } from './permissions';
import { getTrackingService } from './runtime';
import { decideTracking, type PermissionSnapshot, type TrackingDecision } from './trackingMode';
import type { TrackingService } from './trackingService';
import type { ActivityType, SessionRecord } from './types';

export type Phase = 'loading' | 'idle' | 'tracking' | 'interrupted' | 'finished';

export interface TrackingState {
  readonly phase: Phase;
  readonly session: SessionRecord | null;
  readonly live: LiveSnapshot;
  readonly quality: GpsQuality;
  readonly elapsedS: number;
  readonly permissions: PermissionSnapshot | null;
  readonly decision: TrackingDecision | null;
  /** All stored points of the finished session, for the local summary. */
  readonly finishedPoints: readonly GpsPoint[];
  readonly error: string | null;
}

const EMPTY_LIVE: LiveSnapshot = { distanceM: 0, line: [], lastPoint: null, storedPoints: 0 };

export interface TrackingActions {
  start(activity: ActivityType): Promise<void>;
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
  const [permissions, setPermissions] = useState<PermissionSnapshot | null>(null);
  const [finishedPoints, setFinishedPoints] = useState<readonly GpsPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const serviceRef = useRef<TrackingService | null>(null);
  const trackRef = useRef<LiveTrack | null>(null);
  const sessionRef = useRef<SessionRecord | null>(null);

  const attach = useCallback(async (s: SessionRecord, service: TrackingService) => {
    const points = await service.getPoints(s.id);
    trackRef.current = LiveTrack.fromPoints(s.activity, points);
    sessionRef.current = s;
    setSession(s);
    setLive(trackRef.current.snapshot());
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
          for (const p of points) trackRef.current.add(p);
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

  const actions: TrackingActions = {
    async start(activity) {
      const service = serviceRef.current;
      if (!service) return;
      setError(null);
      try {
        const decision = await requirePermissionDecision();
        if (!decision.canTrack || !decision.mode) {
          setError(describeBlocker(decision));
          return;
        }
        const s = await service.start(activity, decision.mode);
        await attach(s, service);
        setNow(Date.now());
        setPhase('tracking');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    async stop() {
      const service = serviceRef.current;
      if (!service) return;
      try {
        const done = await service.stop();
        const points = await service.getPoints(done.id);
        setSession(done);
        sessionRef.current = null;
        setFinishedPoints(points);
        setPhase('finished');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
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
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    async discard() {
      const service = serviceRef.current;
      if (!service) return;
      await service.discard();
      sessionRef.current = null;
      trackRef.current = null;
      setSession(null);
      setLive(EMPTY_LIVE);
      setFinishedPoints([]);
      setPhase('idle');
    },
    dismissSummary() {
      sessionRef.current = null;
      trackRef.current = null;
      setSession(null);
      setLive(EMPTY_LIVE);
      setFinishedPoints([]);
      setPhase('idle');
    },
    async requestPermissions() {
      setPermissions(await requestPermissions());
    },
  };

  const decision = permissions ? decideTracking(permissions) : null;
  const elapsedS = session && phase === 'tracking' ? Math.max(0, Math.floor((now - session.startedAt) / 1000)) : session?.endedAt ? Math.floor((session.endedAt - session.startedAt) / 1000) : 0;
  const state: TrackingState = {
    phase,
    session,
    live,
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
