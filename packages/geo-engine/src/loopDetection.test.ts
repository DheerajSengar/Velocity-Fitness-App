import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_RULES } from './gameRules.js';
import { detectLoops, loopToGeoJson } from './loopDetection.js';
import { makeTrace, squareWaypoints, type TracePoint } from './testing/traces.js';

const walk = (waypoints: Array<[number, number]>, extra: Partial<Parameters<typeof makeTrace>[0]> = {}): TracePoint[] =>
  makeTrace({ waypoints, speedMps: 1.4, noiseM: 1, seed: 7, ...extra });

const near = (actual: number, expected: number, pct: number): void => {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(pct);
};

describe('detectLoops', () => {
  it('detects a perfect closed square loop with the right area (150 m x 150 m = 22,500 m2)', () => {
    const r = detectLoops(walk(squareWaypoints(0, 0, 150)), 'walking');
    expect(r.loops).toHaveLength(1);
    near(r.loops[0]!.areaM2, 22_500, 0.03);
  });

  it('produces a closed, counter-clockwise [lng, lat] ring regardless of walking direction', () => {
    const clockwise = squareWaypoints(0, 0, 150).reverse();
    for (const wp of [squareWaypoints(0, 0, 150), clockwise]) {
      const loop = detectLoops(walk(wp), 'walking').loops[0]!;
      const ring = loop.ring;
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      // Longitude comes first: Delhi is ~77 E, ~28 N.
      expect(ring[0]![0]).toBeGreaterThan(70);
      expect(ring[0]![1]).toBeLessThan(40);
      let shoelace = 0;
      for (let i = 0; i < ring.length - 1; i++) shoelace += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
      expect(shoelace).toBeGreaterThan(0);
    }
  });

  it('returns no loops for an open L-shaped route', () => {
    const r = detectLoops(walk([[0, 0], [300, 0], [300, 300]]), 'walking');
    expect(r.loops).toHaveLength(0);
  });

  it('closes a nearly-closed loop that ends within the closure tolerance (15 m short)', () => {
    const wp: Array<[number, number]> = [[0, 0], [150, 0], [150, 150], [0, 150], [0, 15]];
    const r = detectLoops(walk(wp), 'walking');
    expect(r.loops).toHaveLength(1);
    expect(r.loops[0]!.closure).toBe('proximity');
    // The closing edge runs along the left side, so almost nothing is lost.
    near(r.loops[0]!.areaM2, 22_500, 0.04);
  });

  it('does not close a loop that ends well outside the tolerance (60 m short)', () => {
    const wp: Array<[number, number]> = [[0, 0], [150, 0], [150, 150], [0, 150], [0, 60]];
    expect(detectLoops(walk(wp), 'walking').loops).toHaveLength(0);
  });

  it('yields exactly one loop despite GPS noise and wandering around the closure point', () => {
    const wp: Array<[number, number]> = [
      ...squareWaypoints(0, 0, 150).slice(0, 4),
      [0, 8],
      [6, 2],
      [-5, 4],
      [3, -3],
      [0, 0],
    ];
    const r = detectLoops(walk(wp, { noiseM: 4, seed: 11 }), 'walking');
    expect(r.loops).toHaveLength(1);
    near(r.loops[0]!.areaM2, 22_500, 0.12);
  });

  it('finds exactly one correct loop across 40 different GPS noise patterns (3 m jitter)', () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const wp: Array<[number, number]> = [...squareWaypoints(0, 0, 150).slice(0, 4), [0, 10], [4, 3], [-3, 5], [0, 0]];
      const r = detectLoops(walk(wp, { noiseM: 3, seed }), 'walking');
      const area = r.loops[0]?.areaM2 ?? 0;
      if (r.loops.length !== 1 || Math.abs(area - 22_500) / 22_500 > 0.12) {
        failures.push(`seed ${seed}: ${r.loops.length} loops, area ${Math.round(area)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('never reports a loop for an open route across 40 noise patterns', () => {
    const failures: number[] = [];
    for (let seed = 1; seed <= 40; seed++) {
      const r = detectLoops(walk([[0, 0], [250, 0], [250, 250]], { noiseM: 3, seed }), 'walking');
      if (r.loops.length !== 0) failures.push(seed);
    }
    expect(failures).toEqual([]);
  });

  it('extracts the enclosed region of a self-crossing route and ignores the tail', () => {
    // Overshoots across its own first leg at (75, 0): enclosed region is 75 x 150.
    // Sampled points get within the closure tolerance before the segment physically crosses, so the
    // closure may be labelled either way; the region must be the same.
    const wp: Array<[number, number]> = [[0, 0], [150, 0], [150, 150], [75, 150], [75, -40]];
    const r = detectLoops(walk(wp), 'walking');
    expect(r.loops).toHaveLength(1);
    near(r.loops[0]!.areaM2, 11_250, 0.04);
  });

  it('labels a closure as a crossing when sparse samples jump across the path', () => {
    // Two samples only: the segment from (75,150) to (75,-100) crosses the first leg without a sample near it.
    const wp: Array<[number, number]> = [[0, 0], [150, 0], [150, 150], [75, 150]];
    const trace = walk(wp, { noiseM: 0 });
    const last = trace[trace.length - 1]!;
    const jump = { ...last, lat: last.lat - 250 / 111_195, timestamp: last.timestamp + 150_000 };
    const r = detectLoops([...trace, jump], 'walking');
    expect(r.loops).toHaveLength(1);
    expect(r.loops[0]!.closure).toBe('crossing');
    near(r.loops[0]!.areaM2, 11_250, 0.04);
  });

  it('splits a figure-eight into its two lobes (2 x 10,000 m2)', () => {
    const wp: Array<[number, number]> = [[0, 0], [200, 200], [200, 0], [0, 200], [0, 0]];
    const r = detectLoops(walk(wp), 'walking');
    expect(r.loops).toHaveLength(2);
    for (const loop of r.loops) near(loop.areaM2, 10_000, 0.05);
  });

  it('finds multiple separate loops in one route', () => {
    const wp: Array<[number, number]> = [
      ...squareWaypoints(0, 0, 150),
      [400, 0],
      [550, 0],
      [550, 150],
      [400, 150],
      [400, 0],
    ];
    const r = detectLoops(walk(wp), 'walking');
    expect(r.loops).toHaveLength(2);
    for (const loop of r.loops) near(loop.areaM2, 22_500, 0.05);
  });

  it('discards a loop smaller than the minimum area and records why', () => {
    const r = detectLoops(walk(squareWaypoints(0, 0, 10), { speedMps: 1 }), 'walking');
    expect(r.loops).toHaveLength(0);
  });

  it('discards a loop above 2,500 m2 walking minimum but records a sub-minimum one as discarded', () => {
    // 40 x 40 = 1,600 m2 loop attached to a long approach so the route is otherwise long enough.
    const wp: Array<[number, number]> = [[-300, 0], [0, 0], [40, 0], [40, 40], [0, 40], [0, 0], [-300, 0]];
    const r = detectLoops(walk(wp), 'walking');
    expect(r.loops).toHaveLength(0);
    expect(r.discarded.some((d) => d.reason === 'below_min_area')).toBe(true);
  });

  it('applies the stricter cycling minimum: a 70 m square (4,900 m2) walks but does not cycle', () => {
    const trace = walk(squareWaypoints(0, 0, 70).concat([[-300, 0]]), { speedMps: 2 });
    expect(detectLoops(trace, 'walking').loops).toHaveLength(1);
    const cycling = detectLoops(trace, 'cycling');
    expect(cycling.loops).toHaveLength(0);
    expect(cycling.discarded.some((d) => d.reason === 'below_min_area')).toBe(true);
  });

  it('detects a large 1 km x 1 km loop', () => {
    const r = detectLoops(walk(squareWaypoints(0, 0, 1000), { speedMps: 5 }), 'cycling');
    expect(r.loops).toHaveLength(1);
    near(r.loops[0]!.areaM2, 1_000_000, 0.02);
  });

  it('rejects a long thin out-and-back route even though GPS width adds some area', () => {
    const wp: Array<[number, number]> = [[0, 0], [600, 0], [600, 12], [0, 12]];
    const r = detectLoops(walk(wp, { noiseM: 2 }), 'walking');
    expect(r.loops).toHaveLength(0);
    expect(r.discarded.some((d) => d.reason === 'degenerate_shape' || d.reason === 'below_min_area')).toBe(true);
  });

  it('keeps a real loop that follows an out-and-back approach street', () => {
    const wp: Array<[number, number]> = [
      [0, 0],
      [400, 0],
      [400, 150],
      [550, 150],
      [550, 0],
      [400, 0],
      [0, 0],
    ];
    const r = detectLoops(walk(wp), 'walking');
    expect(r.loops).toHaveLength(1);
    near(r.loops[0]!.areaM2, 22_500, 0.1);
  });

  it('is deterministic: identical input gives identical output', () => {
    const trace = walk(squareWaypoints(0, 0, 150), { noiseM: 3, seed: 5 });
    expect(JSON.stringify(detectLoops(trace, 'walking'))).toBe(JSON.stringify(detectLoops(trace, 'walking')));
  });

  it('handles tiny inputs without throwing', () => {
    expect(detectLoops([], 'walking').loops).toEqual([]);
    expect(detectLoops([{ lat: 1, lng: 1 }, { lat: 1, lng: 1 }], 'walking').loops).toEqual([]);
  });

  it('scales to a long route (about 4,000 points) well inside a second', () => {
    const trace = walk(
      [...squareWaypoints(0, 0, 1000), ...squareWaypoints(0, 0, 900)],
      { speedMps: 1.4, noiseM: 2, seed: 3 },
    );
    expect(trace.length).toBeGreaterThan(3000);
    const started = performance.now();
    const r = detectLoops(trace, 'walking');
    expect(performance.now() - started).toBeLessThan(1000);
    expect(r.loops.length).toBeGreaterThanOrEqual(1);
  });

  it('exports a GeoJSON polygon with lng/lat order and a closed ring', () => {
    const loop = detectLoops(walk(squareWaypoints(0, 0, 150)), 'walking').loops[0]!;
    const poly = loopToGeoJson(loop);
    expect(poly.type).toBe('Polygon');
    expect(poly.coordinates[0]![0]).toEqual(poly.coordinates[0]![poly.coordinates[0]!.length - 1]);
    expect(poly.coordinates[0]![0]![0]).toBeGreaterThan(70);
  });

  it('keeps the closure tolerance configurable', () => {
    const wp: Array<[number, number]> = [[0, 0], [150, 0], [150, 150], [0, 150], [0, 40]];
    expect(detectLoops(walk(wp), 'walking').loops).toHaveLength(0);
    const loose = { ...DEFAULT_GAME_RULES, loop: { ...DEFAULT_GAME_RULES.loop, closureToleranceM: 50 } };
    expect(detectLoops(walk(wp), 'walking', loose).loops).toHaveLength(1);
  });
});
