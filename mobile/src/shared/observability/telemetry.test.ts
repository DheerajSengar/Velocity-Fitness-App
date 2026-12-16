import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearEvents, getRecentEvents, installGlobalErrorCapture, recordError, recordEvent, subscribeTelemetry } from './telemetry';

describe('mobile telemetry', () => {
  beforeEach(() => {
    clearEvents();
  });

  it('records events and errors in a bounded buffer and notifies subscribers', () => {
    const listener = vi.fn();
    const unsub = subscribeTelemetry(listener);

    recordEvent('screen_view', { screen: 'play' });
    recordError('api', new Error('network timeout'), { status: 504 });

    const events = getRecentEvents();
    expect(events).toHaveLength(2);
    expect(events[0]?.kind).toBe('event');
    expect(events[0]?.name).toBe('screen_view');
    expect(events[0]?.data).toEqual({ screen: 'play' });
    expect(events[1]?.kind).toBe('error');
    expect(events[1]?.data).toEqual({ message: 'network timeout', status: 504 });
    expect(listener).toHaveBeenCalledTimes(2);

    unsub();
  });

  it('caps the ring buffer at 100 entries', () => {
    for (let i = 0; i < 120; i += 1) {
      recordEvent('tick', { i });
    }
    const events = getRecentEvents();
    expect(events).toHaveLength(100);
    expect(events[0]?.data?.i).toBe(20);
    expect(events[99]?.data?.i).toBe(119);
  });

  it('wraps ErrorUtils global handler and restores it on cleanup', () => {
    const prev = vi.fn();
    let current: (err: unknown, isFatal?: boolean) => void = prev;
    (globalThis as Record<string, unknown>).ErrorUtils = {
      getGlobalHandler: () => current,
      setGlobalHandler: (fn: (err: unknown, isFatal?: boolean) => void) => {
        current = fn;
      },
    };

    const restore = installGlobalErrorCapture();
    current(new Error('crash'), true);

    const events = getRecentEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.name).toBe('global_js_error');
    expect(events[0]?.data).toEqual({ message: 'crash', fatal: true });
    expect(prev).toHaveBeenCalledTimes(1);

    restore();
    expect(current).toBe(prev);
    delete (globalThis as Record<string, unknown>).ErrorUtils;
  });
});
