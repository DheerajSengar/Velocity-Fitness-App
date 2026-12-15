import { useCallback, useEffect, useState } from 'react';
import { getDemoCenter } from '../demo/demoCenter';
import { DEMO_PREFIX, generateDemoSessions } from '../demo/demoData';
import { getTrackingService } from '../tracking/runtime';
import { summarizeRoute, type RouteSummary } from './routeSummary';

const MAX_ROUTES = 50;
const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export interface RoutesState {
  readonly routes: readonly RouteSummary[];
  readonly loading: boolean;
  readonly error: string | null;
  remove(id: string): Promise<void>;
  reload(): void;
  /** Adds synthetic walks/runs near the device (or Delhi). Replaces any earlier demo data. */
  loadDemo(): Promise<{ fromDevice: boolean }>;
  clearDemo(): Promise<void>;
}

/** Loads the most recent finished sessions one by one, yielding between them so the screen stays responsive. */
export function useRoutes(): RoutesState {
  const [routes, setRoutes] = useState<readonly RouteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const service = await getTrackingService();
        const sessions = (await service.listFinished()).slice(0, MAX_ROUTES);
        const out: RouteSummary[] = [];
        for (const s of sessions) {
          const points = await service.getPoints(s.id);
          out.push(summarizeRoute(s, points));
          if (cancelled) return;
          setRoutes(out.slice());
          await yieldToUi();
        }
        if (!cancelled) setRoutes(out);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  const remove = useCallback(async (id: string) => {
    const service = await getTrackingService();
    await service.deleteFinished(id);
    setRoutes((r) => r.filter((x) => x.id !== id));
  }, []);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const loadDemo = useCallback(async () => {
    const service = await getTrackingService();
    const { center, fromDevice } = await getDemoCenter();
    await service.deleteFinishedByPrefix(DEMO_PREFIX);
    for (const d of generateDemoSessions(center, Date.now())) {
      await service.importFinished({ id: d.id, activity: d.activity, startedAt: d.startedAt, endedAt: d.endedAt }, d.points);
    }
    reload();
    return { fromDevice };
  }, [reload]);

  const clearDemo = useCallback(async () => {
    const service = await getTrackingService();
    await service.deleteFinishedByPrefix(DEMO_PREFIX);
    reload();
  }, [reload]);

  return { routes, loading, error, remove, reload, loadDemo, clearDemo };
}
