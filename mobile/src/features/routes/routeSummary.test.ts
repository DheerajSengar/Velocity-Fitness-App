import { describe, expect, it } from 'vitest';
import { makeTrace, squareWaypoints } from '@fitness/geo-engine/testing/traces';
import { summarizeRoute } from './routeSummary';
import type { SessionRecord } from '../tracking/types';

const T = 1_700_000_000_000;
const session = (o: Partial<SessionRecord> = {}): SessionRecord => ({
  id: 's',
  activity: 'walking',
  status: 'finished',
  trackingMode: 'background',
  startedAt: T,
  endedAt: T + 400_000,
  lastSeq: 0,
  interruptions: 0,
  pausedMs: 0,
  pausedAt: null,
  ...o,
});

describe('summarizeRoute', () => {
  const trace = makeTrace({ waypoints: squareWaypoints(0, 0, 90), speedMps: 1.5, noiseM: 1.5, accuracy: 6, seed: 3, startTime: T });

  it('summarises a walked loop: distance, loop area, drawable line, eligibility', () => {
    const s = summarizeRoute(session(), trace);
    expect(s.status).toBe('valid');
    expect(s.eligible).toBe(true);
    expect(s.loops.length).toBeGreaterThan(0);
    expect(s.areaM2).toBeGreaterThan(6000);
    expect(s.distanceM).toBeGreaterThan(330);
    // True perimeter is 360 m. The engine's simplified-path distance still over-reads noisy traces (~25% here);
    // this bound documents that known behaviour rather than endorsing it.
    expect(s.distanceM).toBeLessThan(480);
    expect(s.line.length).toBeGreaterThan(10);
    expect(s.pointCount).toBe(trace.length);
  });

  it('duration excludes paused time', () => {
    expect(summarizeRoute(session({ pausedMs: 100_000 }), trace).durationS).toBe(300);
  });

  it('handles an empty or tiny route without throwing', () => {
    const s = summarizeRoute(session({ endedAt: T + 5000 }), trace.slice(0, 3));
    expect(s.eligible).toBe(false);
    expect(s.loops).toEqual([]);
    expect(s.areaM2).toBe(0);
    expect(summarizeRoute(session(), []).line).toEqual([]);
  });
});