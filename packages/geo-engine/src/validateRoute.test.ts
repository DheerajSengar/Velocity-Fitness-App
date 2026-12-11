import { describe, expect, it } from 'vitest';
import { analyzeRoute } from './processRoute.js';
import { validateRoute } from './validateRoute.js';
import { T0, makeTrace, squareWaypoints, type TracePoint } from './testing/traces.js';

const square = (opts: Partial<Parameters<typeof makeTrace>[0]> = {}): TracePoint[] =>
  makeTrace({ waypoints: squareWaypoints(0, 0, 150), speedMps: 1.4, noiseM: 1, seed: 2, ...opts });

const codes = (r: ReturnType<typeof validateRoute>): string[] => r.reasons.map((x) => x.code);

describe('validateRoute: accepted routes', () => {
  it('accepts an accurate walking route and reports sensible statistics', () => {
    const r = validateRoute(square(), 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.distanceM).toBeGreaterThan(590);
    expect(r.stats.distanceM).toBeLessThan(680);
    expect(r.stats.avgSpeedMps).toBeGreaterThan(1.2);
    expect(r.stats.avgSpeedMps).toBeLessThan(1.8);
  });

  it('accepts a cycling route at 6 m/s that would be impossible for walking', () => {
    const wp = squareWaypoints(0, 0, 250);
    expect(validateRoute(makeTrace({ waypoints: wp, speedMps: 6, noiseM: 1 }), 'cycling').status).toBe('valid');
    expect(validateRoute(makeTrace({ waypoints: wp, speedMps: 6, noiseM: 1 }), 'walking').status).toBe('invalid');
  });

  it('re-orders out-of-order points and still validates', () => {
    const trace = square();
    const shuffled = [...trace];
    [shuffled[10], shuffled[11]] = [shuffled[11]!, shuffled[10]!];
    [shuffled[200], shuffled[201]] = [shuffled[201]!, shuffled[200]!];
    const r = validateRoute(shuffled, 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.reordered).toBe(2);
    expect(r.points.every((p, i) => i === 0 || p.timestamp > r.points[i - 1]!.timestamp)).toBe(true);
  });

  it('drops duplicate timestamps', () => {
    const trace = square();
    const r = validateRoute([...trace, trace[5]!, trace[6]!], 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.duplicateTimestampsDropped).toBe(2);
  });

  it('drops stationary duplicates (standing still for 60 s) without penalty', () => {
    const trace = square();
    const idle: TracePoint[] = Array.from({ length: 60 }, (_, i) => ({
      ...trace[100]!,
      timestamp: trace[100]!.timestamp + 500 + i * 10,
    }));
    // Insert 60 near-identical fixes between samples 100 and 101 (timestamps strictly between them).
    const r = validateRoute([...trace.slice(0, 101), ...idle.map((p, i) => ({ ...p, timestamp: trace[100]!.timestamp + 10 + i * 10 })), ...trace.slice(101)], 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.duplicateLocationsDropped).toBeGreaterThanOrEqual(60);
  });

  it('survives a single impossible GPS glitch by dropping that point', () => {
    const trace = square();
    const glitched = trace.map((p, i) => (i === 150 ? { ...p, lat: p.lat + 0.01, accuracy: 5 } : p));
    const r = validateRoute(glitched, 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.outliersDropped).toBe(1);
    expect(r.points.some((p) => Math.abs(p.lat - glitched[150]!.lat) < 1e-9)).toBe(false);
  });

  it('survives a bad first fix by re-anchoring on later movement', () => {
    const trace = square();
    const badStart = [{ ...trace[0]!, lat: trace[0]!.lat + 0.05, accuracy: 5 }, ...trace.slice(1)];
    const r = validateRoute(badStart, 'walking');
    expect(r.status).toBe('valid');
    expect(codes(r)).toContain('start_point_replaced');
  });
});

describe('validateRoute: GPS quality', () => {
  it('drops a few inaccurate points and keeps the route valid', () => {
    const trace = square().map((p, i) => (i % 20 === 0 ? { ...p, accuracy: 120 } : p));
    const r = validateRoute(trace, 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.lowAccuracyDropped).toBeGreaterThan(20);
  });

  it('requires verification when most points are inaccurate', () => {
    const trace = square().map((p, i) => (i % 3 !== 0 ? { ...p, accuracy: 120 } : p));
    const r = validateRoute(trace, 'walking');
    expect(r.status).toBe('needs_verification');
    expect(codes(r)).toContain('poor_gps_quality');
  });

  it('requires verification when accuracy is not reported on many points', () => {
    const r = validateRoute(square({ accuracy: null }), 'walking');
    expect(r.status).toBe('needs_verification');
    expect(codes(r)).toContain('missing_accuracy');
  });

  it('tolerates a short GPS interruption (45 s gap) as informational only', () => {
    const trace = square();
    const withGap = [...trace.slice(0, 200), ...trace.slice(245)];
    const r = validateRoute(withGap, 'walking');
    expect(r.status).toBe('valid');
    expect(r.stats.gapCount).toBe(1);
  });

  it('requires verification when GPS was missing for a large share of the activity', () => {
    const trace = square();
    const withGaps = [...trace.slice(0, 100), ...trace.slice(220, 260), ...trace.slice(380)];
    const r = validateRoute(withGaps, 'walking');
    expect(r.status).toBe('needs_verification');
    expect(codes(r)).toContain('excessive_gps_gaps');
  });
});

describe('validateRoute: cheating and bad data', () => {
  it('rejects a sustained jump to vehicle speed in walking mode', () => {
    const r = validateRoute(makeTrace({ waypoints: squareWaypoints(0, 0, 300), speedMps: 15, noiseM: 1 }), 'walking');
    expect(r.status).toBe('invalid');
    expect(codes(r)).toContain('impossible_jump');
  });

  it('rejects a teleport that never recovers', () => {
    const trace = square();
    const teleported = trace.map((p, i) => (i >= 100 ? { ...p, lat: p.lat + 0.02 } : p));
    const r = validateRoute(teleported, 'walking');
    expect(r.status).toBe('invalid');
    expect(codes(r)).toContain('impossible_jump');
  });

  it('flags sustained speeds between the suspicious and maximum limits', () => {
    // 3.1 m/s is above the suspicious walking speed (2.8) but below the maximum (3.5).
    const r = validateRoute(makeTrace({ waypoints: squareWaypoints(0, 0, 300), speedMps: 3.1, noiseM: 0.5, accuracy: 2 }), 'walking');
    expect(r.status).toBe('suspicious');
    expect(codes(r)).toContain('sustained_high_speed');
  });

  it('drops a few points with missing timestamps but rejects widespread missing timestamps', () => {
    const trace = square();
    const few = trace.map((p, i) => (i % 100 === 0 ? { lat: p.lat, lng: p.lng } : p));
    expect(validateRoute(few, 'walking').status).toBe('valid');
    expect(validateRoute(few, 'walking').stats.malformedDropped).toBeGreaterThan(0);

    const many = trace.map((p, i) => (i % 3 === 0 ? { lat: p.lat, lng: p.lng } : p));
    const r = validateRoute(many, 'walking');
    expect(r.status).toBe('invalid');
    expect(codes(r)).toContain('too_many_malformed_points');
  });

  it('treats out-of-range, NaN, string and null-island coordinates as malformed', () => {
    const trace = square();
    const bad: unknown[] = [
      { lat: 91, lng: 77, timestamp: T0 },
      { lat: 28, lng: 181, timestamp: T0 },
      { lat: NaN, lng: 77, timestamp: T0 },
      { lat: '28.6', lng: '77.2', timestamp: T0 },
      { lat: 0, lng: 0, timestamp: T0 },
      null,
      42,
    ];
    const r = validateRoute([...trace, ...bad], 'walking');
    expect(r.stats.malformedDropped).toBe(7);
    expect(r.points.every((p) => Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180)).toBe(true);
  });

  it('rejects non-array payloads and oversized submissions', () => {
    expect(validateRoute({} as unknown as unknown[], 'walking').status).toBe('invalid');
    const huge = Array.from({ length: 20_001 }, () => ({}));
    const r = validateRoute(huge, 'walking');
    expect(r.status).toBe('invalid');
    expect(codes(r)).toContain('too_many_points');
  });

  it('is deterministic', () => {
    const trace = square({ noiseM: 3, seed: 9 });
    expect(JSON.stringify(validateRoute(trace, 'walking'))).toBe(JSON.stringify(validateRoute(trace, 'walking')));
  });
});

describe('validateRoute: mock locations', () => {
  it('marks a route suspicious when the device reports mock-location fixes', () => {
    const trace = square().map((p, i) => (i % 50 === 0 ? { ...p, mocked: true } : p));
    const r = validateRoute(trace, 'walking');
    expect(r.status).toBe('suspicious');
    expect(codes(r)).toContain('mock_location_reported');
    expect(r.stats.mockedPoints).toBeGreaterThan(0);
  });

  it('ignores a mocked flag that is false or not a boolean true', () => {
    const trace = square().map((p) => ({ ...p, mocked: false }));
    expect(validateRoute(trace, 'walking').status).toBe('valid');
    expect(validateRoute(square().map((p) => ({ ...p, mocked: 'true' })), 'walking').status).toBe('valid');
  });
});

describe('validateRoute: incomplete routes', () => {
  it('reports an empty route as incomplete, not invalid', () => {
    const r = validateRoute([], 'walking');
    expect(r.status).toBe('incomplete');
    expect(codes(r)).toContain('insufficient_points');
  });

  it('reports a route that is too short in distance as incomplete', () => {
    const r = validateRoute(makeTrace({ waypoints: [[0, 0], [150, 0]], speedMps: 1.4 }), 'walking');
    expect(r.status).toBe('incomplete');
    expect(codes(r)).toContain('too_short_distance');
  });

  it('applies the longer cycling distance minimum (400 m is enough to walk, not to cycle)', () => {
    const trace = makeTrace({ waypoints: [[0, 0], [400, 0]], speedMps: 1.4, noiseM: 0.5 });
    expect(validateRoute(trace, 'walking').status).toBe('valid');
    const r = validateRoute(trace, 'cycling');
    expect(r.status).toBe('incomplete');
    expect(codes(r)).toContain('too_short_distance');
  });

  it('reports a fast, long route that is too short in time as incomplete', () => {
    // 320 m at 4 m/s takes 80 s: far enough to count, too quick to meet the 120 s minimum.
    const r = validateRoute(makeTrace({ waypoints: [[0, 0], [320, 0]], speedMps: 4, noiseM: 0.3, accuracy: 1 }), 'running');
    expect(codes(r)).toContain('too_short_duration');
    expect(r.status).toBe('incomplete');
  });
});

describe('analyzeRoute (validation + loop detection)', () => {
  it('marks a clean closed loop eligible for capture', () => {
    const a = analyzeRoute(square(), 'walking');
    expect(a.validation.status).toBe('valid');
    expect(a.loopDetection.loops).toHaveLength(1);
    expect(a.eligibleForCapture).toBe(true);
  });

  it('does not make an open route eligible', () => {
    const a = analyzeRoute(makeTrace({ waypoints: [[0, 0], [300, 0], [300, 300]], speedMps: 1.4, noiseM: 1 }), 'walking');
    expect(a.validation.status).toBe('valid');
    expect(a.eligibleForCapture).toBe(false);
  });

  it('finds the loop but withholds eligibility when the route is suspicious', () => {
    const a = analyzeRoute(makeTrace({ waypoints: squareWaypoints(0, 0, 150), speedMps: 3.1, noiseM: 0.5, accuracy: 2 }), 'walking');
    expect(a.validation.status).toBe('suspicious');
    expect(a.loopDetection.loops).toHaveLength(1);
    expect(a.eligibleForCapture).toBe(false);
  });

  it('runs no loop detection on a rejected route', () => {
    const a = analyzeRoute(makeTrace({ waypoints: squareWaypoints(0, 0, 300), speedMps: 15, noiseM: 1 }), 'walking');
    expect(a.validation.status).toBe('invalid');
    expect(a.loopDetection.loops).toHaveLength(0);
    expect(a.eligibleForCapture).toBe(false);
  });
});
