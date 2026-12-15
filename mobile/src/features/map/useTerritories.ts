import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bounds, Territory } from '../community/api';
import { socialApi } from '../community/runtime';
import { boundsToLoad } from './viewport';

const SETTLE_MS = 350;

export interface TerritoriesState {
  readonly territories: readonly Territory[];
  /** The last load failed; what is shown may be missing or out of date. */
  readonly failed: boolean;
  /** Call whenever the map comes to rest. */
  onViewChanged(view: Bounds): void;
}

/** Everyone's current territories around whatever part of the map is on screen. */
export function useTerritories(enabled: boolean): TerritoriesState {
  const [territories, setTerritories] = useState<readonly Territory[]>([]);
  const [failed, setFailed] = useState(false);
  const loaded = useRef<Bounds | null>(null);
  const view = useRef<Bounds | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const want = view.current && boundsToLoad(view.current, loaded.current);
    if (!want) return;
    const request = ++latest.current;
    try {
      const found = await socialApi.territories(want);
      if (request !== latest.current) return; // a newer view was asked for meanwhile
      loaded.current = want;
      setTerritories(found);
      setFailed(false);
    } catch {
      if (request === latest.current) setFailed(true);
    }
  }, []);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), SETTLE_MS);
  }, [load]);

  useEffect(() => {
    if (enabled) schedule();
    return () => {
      clearTimeout(timer.current);
      latest.current += 1; // ignore replies that arrive after leaving
    };
  }, [enabled, schedule]);

  const onViewChanged = useCallback(
    (v: Bounds) => {
      view.current = v;
      if (enabled) schedule();
    },
    [enabled, schedule],
  );

  return { territories, failed, onViewChanged };
}
