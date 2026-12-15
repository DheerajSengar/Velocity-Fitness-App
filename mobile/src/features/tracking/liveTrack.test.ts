import { describe, expect, it } from 'vitest';
import { makeTrace, squareWaypoints, T0 } from '@fitness/geo-engine/testing/traces';
import type { GpsPoint } from '@fitness/geo-engine';
import { LiveTrack, estimateSpeedMps, gpsQuality } from './liveTrack';

function pt(lat: number, lng: number, tS: number, accuracy?: number): GpsPoint {
  return { lat, lng, timestamp: T0 + tS * 1000, ...(accuracy !== undefined && { accuracy }) };
}

describe('LiveTrack', () => {
  it('accumulates roughly the true distance for a clean walk', () => {
    const trace = makeTrace({ waypoints: squareWaypoints(0, 0, 100), speedMps: 1.4, noiseM: 0 });
    const t = LiveTrack.fromPoints('walking', trace);
    const d = t.snapshot().distanceM;
    expect(d).toBeGreaterThan(380);
    expect(d).toBeLessThan(410);
    expect(t.snapshot().storedPoints).toBe(trace.length);
  });

  it('does not grow distance from jitter while standing still', () => {
    const t = new LiveTrack('walking');
    // ~1 m of wobble around one spot with 8 m accuracy
    for (let i = 0; i < 60; i++) t.add(pt(28.6139 + (i % 2) * 0.000005, 77.209 + (i % 3) * 0.000004, i, 8));
    expect(t.snapshot().distanceM).toBe(0);
    expect(t.snapshot().line.length).toBe(1);
    expect(t.snapshot().storedPoints).toBe(60);
  });

  it('ignores poor-accuracy fixes for display but still counts them as stored', () => {
    const t = new LiveTrack('walking');
    t.add(pt(28.6139, 77.209, 0, 5));
    t.add(pt(28.6149, 77.209, 1, 120)); // 110 m away, accuracy 120: not drawn
    expect(t.snapshot().distanceM).toBe(0);
    expect(t.snapshot().line.length).toBe(1);
    expect(t.snapshot().storedPoints).toBe(2);
  });

  it('drops a single impossible jump without adding distance', () => {
    const t = new LiveTrack('walking');
    t.add(pt(28.6139, 77.209, 0, 5));
    t.add(pt(28.6139 + 0.0001, 77.209, 10, 5)); // ~11 m in 10 s: fine
    const before = t.snapshot().distanceM;
    t.add(pt(28.7139, 77.209, 11, 5)); // 11 km in 1 s
    expect(t.snapshot().distanceM).toBe(before);
    expect(t.snapshot().line.length).toBe(2);
  });

  it('re-anchors after consecutive agreeing fixes in the new place, adding no jump distance', () => {
    const t = new LiveTrack('walking');
    t.add(pt(28.6139, 77.209, 0, 5));
    t.add(pt(28.6139 + 0.0001, 77.209, 10, 5));
    const before = t.snapshot().distanceM;
    for (let i = 0; i < 3; i++) t.add(pt(28.7139 + i * 1e-5, 77.209, 11 + i, 5));
    expect(t.snapshot().distanceM).toBe(before);
    expect(t.snapshot().line.length).toBe(3);
    // and it keeps measuring normally from the new anchor
    t.add(pt(28.7139 + 0.0003, 77.209, 60, 5));
    expect(t.snapshot().distanceM).toBeGreaterThan(before);
  });

  it('uses the activity speed limit: a cycling pace is a jump for walking only', () => {
    const fast = (a: 'walking' | 'cycling') => {
      const t = new LiveTrack(a);
      t.add(pt(28.6139, 77.209, 0, 3));
      t.add(pt(28.6139 + 0.00009 * 5, 77.209, 5, 3)); // ~50 m in 5 s = 10 m/s
      return t.snapshot().distanceM;
    };
    expect(fast('walking')).toBe(0);
    expect(fast('cycling')).toBeGreaterThan(40);
  });
});

describe('gpsQuality', () => {
  const now = T0 + 100_000;
  it('is searching with no fix or a stale fix', () => {
    expect(gpsQuality(null, now)).toBe('searching');
    expect(gpsQuality({ lat: 1, lng: 1, timestamp: now - 20_000, accuracy: 3 }, now)).toBe('searching');
  });
  it('grades by accuracy for a fresh fix', () => {
    const fresh = (accuracy?: number): GpsPoint => ({ lat: 1, lng: 1, timestamp: now - 1000, ...(accuracy !== undefined && { accuracy }) });
    expect(gpsQuality(fresh(5), now)).toBe('good');
    expect(gpsQuality(fresh(25), now)).toBe('fair');
    expect(gpsQuality(fresh(80), now)).toBe('poor');
    expect(gpsQuality(fresh(), now)).toBe('fair');
  });
});

describe('estimateSpeedMps', () => {
  const a = pt(28.6139, 77.209, 0, 5);
  it('uses the OS speed when present and reads sub-walking noise as zero', () => {
    expect(estimateSpeedMps(a, { ...pt(28.6139, 77.209, 1, 5), speed: 3 }, 'walking')).toBe(3);
    expect(estimateSpeedMps(a, { ...pt(28.6139, 77.209, 1, 5), speed: 0.1 }, 'walking')).toBe(0);
  });
  it('caps an implausible OS speed at the activity maximum', () => {
    expect(estimateSpeedMps(a, { ...pt(28.6139, 77.209, 1, 5), speed: 40 }, 'walking')).toBe(3.5);
  });
  it('derives speed from the last two fixes, and ignores jitter and stale gaps', () => {
    const moved = pt(28.6139 + 0.00009, 77.209, 5, 3); // ~10 m in 5 s
    expect(estimateSpeedMps(a, moved, 'cycling')).toBeGreaterThan(1.5);
    expect(estimateSpeedMps(a, pt(28.6139 + 0.000005, 77.209, 1, 8), 'walking')).toBe(0);
    expect(estimateSpeedMps(a, pt(28.6149, 77.209, 60, 3), 'cycling')).toBe(0);
    expect(estimateSpeedMps(null, moved, 'cycling')).toBe(0);
  });
});