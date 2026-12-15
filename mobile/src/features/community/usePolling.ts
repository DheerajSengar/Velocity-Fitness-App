import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/** Repeats `run` while the component is shown and the app is in front, and at once when the app comes back. One at a time; errors are ignored. */
export function usePolling(run: () => Promise<void>, everyMs: number): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    let running = false;
    const tick = () => {
      if (running || AppState.currentState !== 'active') return;
      running = true;
      latest
        .current()
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    };
    const timer = setInterval(tick, everyMs);
    const sub = AppState.addEventListener('change', (state) => state === 'active' && tick());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [everyMs]);
}
