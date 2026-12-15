import { describe, expect, it } from 'vitest';
import { smoothLine, smoothPolygons, smoothRing, type LngLat } from './smoothing.js';

const LAT0 = 28.6139;
const LNG0 = 77.209;
const M_LAT = 111_320;
const kx = M_LAT * Math.cos((LAT0 * Math.PI) / 180);
const at = (x: number, y: number): LngLat => [LNG0 + x / kx, LAT0 + y / M_LAT];
const xy = (c: LngLat) => ({ x: (c[0] - LNG0) * kx, y: (c[1] - LAT0) * M_LAT });

function rng(seed: number) {
  let a = seed;
  return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** A straight 400 m walk with +-3 m zigzag noise, one fix per metre-ish. */
function noisyLine(): LngLat[] {
  const r = rng(5);
  return Array.from({ length: 400 }, (_, i) => at(i, (r() - 0.5) * 6));
}

describe('smoothLine', () => {
  it('removes most of the jitter points from a noisy straight walk', () => {
    const raw = noisyLine();
    const s = smoothLine(raw);
    expect(s.length).toBeLessThan(raw.length / 8);
  });

  it('keeps the first and last points exactly', () => {
    const raw = noisyLine();
    const s = smoothLine(raw);
    expect(s[0]).toEqual([raw[0]![0], raw[0]![1]]);
    expect(s[s.length - 1]).toEqual([raw[raw.length - 1]![0], raw[raw.length - 1]![1]]);
  });

  it('stays close to the true path: no point strays more than a few metres from y = 0', () => {
    const s = smoothLine(noisyLine());
    for (const c of s) expect(Math.abs(xy(c).y)).toBeLessThan(3.5);
  });

  it('is much straighter than the input: total length is close to the true 399 m, not inflated by zigzag', () => {
    const len = (pts: readonly LngLat[]) => pts.slice(1).reduce((d, p, i) => d + Math.hypot(xy(p).x - xy(pts[i]!).x, xy(p).y - xy(pts[i]!).y), 0);
    const raw = noisyLine();
    const s = smoothLine(raw);
    expect(len(raw)).toBeGreaterThan(450);
    expect(len(s)).toBeLessThan(410);
    expect(len(s)).toBeGreaterThan(395);
  });

  it('rounds a corner instead of leaving a hard angle, without drifting far from it', () => {
    // Dense like real 1 Hz GPS: a fix every 2 m along an L-shaped path.
    const corner: LngLat[] = [...Array.from({ length: 51 }, (_, i) => at(i * 2, 0)), ...Array.from({ length: 50 }, (_, i) => at(100, (i + 1) * 2))];
    const s = smoothLine(corner, { toleranceM: 1 });
    const nearCorner = s.map(xy).reduce((best, p) => Math.min(best, Math.hypot(p.x - 100, p.y - 0)), Infinity);
    expect(nearCorner).toBeGreaterThan(1); // the sharp vertex was cut off...
    expect(nearCorner).toBeLessThan(20); // ...but only slightly
  });

  it('keeps a closed loop closed', () => {
    const r = rng(9);
    const loop: LngLat[] = [];
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * 2 * Math.PI;
      loop.push(at(60 * Math.cos(a) + (r() - 0.5) * 4, 60 * Math.sin(a) + (r() - 0.5) * 4));
    }
    loop[loop.length - 1] = loop[0]!;
    const s = smoothLine(loop);
    expect(s[0]).toEqual(s[s.length - 1]);
    expect(s.length).toBeGreaterThan(8);
  });

  it('returns short inputs unchanged and never produces NaN', () => {
    expect(smoothLine([])).toEqual([]);
    expect(smoothLine([at(0, 0)])).toEqual([[LNG0, LAT0]]);
    expect(smoothLine([at(0, 0), at(10, 0)])).toHaveLength(2);
    const same = smoothLine([at(0, 0), at(0, 0), at(0, 0), at(0, 0)]);
    expect(same.flat().every(Number.isFinite)).toBe(true);
  });

  it('handles a very long trace quickly', () => {
    const r = rng(1);
    const long = Array.from({ length: 20_000 }, (_, i) => at(i * 0.5, Math.sin(i / 300) * 80 + (r() - 0.5) * 4));
    const t0 = Date.now();
    const s = smoothLine(long);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(s.length).toBeGreaterThan(10);
    expect(s.length).toBeLessThan(long.length);
  });
});

const distTo = (pts: readonly LngLat[], x: number, y: number) => Math.min(...pts.map(xy).map((p) => Math.hypot(p.x - x, p.y - y)));
/** Largest change of direction between consecutive segments, in degrees. */
function sharpestTurn(pts: readonly LngLat[]): number {
  const p = pts.map(xy).filter((q, i, a) => i === 0 || Math.hypot(q.x - a[i - 1]!.x, q.y - a[i - 1]!.y) > 1e-3);
  let worst = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const h1 = Math.atan2(p[i]!.y - p[i - 1]!.y, p[i]!.x - p[i - 1]!.x);
    const h2 = Math.atan2(p[i + 1]!.y - p[i]!.y, p[i + 1]!.x - p[i]!.x);
    worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))));
  }
  return (worst * 180) / Math.PI;
}

describe('corner accuracy', () => {
  it('stays within a few metres of the corner between two long streets', () => {
    // 1 Hz walking fixes along two 200 m streets. Cutting a fixed fraction of each edge would miss by ~35 m.
    const route: LngLat[] = [...Array.from({ length: 143 }, (_, i) => at(i * 1.4, 0)), ...Array.from({ length: 143 }, (_, i) => at(200, i * 1.4))];
    const s = smoothLine(route);
    expect(distTo(s, 200, 0)).toBeLessThan(6);
    expect(sharpestTurn(s)).toBeLessThan(15);
  });

  it('does not smear corners when fixes are far apart', () => {
    const sparse: LngLat[] = [at(0, 0), at(40, 0), at(80, 0), at(80, 40), at(80, 80)];
    expect(distTo(smoothLine(sparse), 80, 0)).toBeLessThan(3);
  });

  it('draws a noisy circular path as a continuous curve, not a visible polygon', () => {
    const r = rng(3);
    const circle = Array.from({ length: 560 }, (_, i) => {
      const a = (i / 560) * 2 * Math.PI;
      return at(126 * Math.cos(a) + (r() - 0.5) * 3, 126 * Math.sin(a) + (r() - 0.5) * 3);
    });
    const s = smoothLine(circle);
    expect(sharpestTurn(s)).toBeLessThan(20);
    for (const c of s) expect(Math.abs(Math.hypot(xy(c).x, xy(c).y) - 126)).toBeLessThan(7);
  });
});

describe('smoothRing', () => {
  const square: LngLat[] = [at(0, 0), at(150, 0), at(150, 150), at(0, 150), at(0, 0)];

  it('rounds every corner, including the one where the ring starts, and stays closed', () => {
    const s = smoothRing(square);
    expect(s[0]).toEqual(s[s.length - 1]);
    for (const [x, y] of [[0, 0], [150, 0], [150, 150], [0, 150]] as const) {
      expect(distTo(s, x, y)).toBeGreaterThan(0.5);
      expect(distTo(s, x, y)).toBeLessThan(3);
    }
    expect(sharpestTurn(s)).toBeLessThan(15);
  });

  it('keeps straight shared borders exactly on the border', () => {
    for (const c of smoothRing(square)) {
      const p = xy(c);
      expect(p.x).toBeGreaterThan(-0.01);
      expect(p.x).toBeLessThan(150.01);
    }
  });

  it('leaves degenerate rings alone', () => {
    expect(smoothRing([])).toEqual([]);
    const repeated = smoothRing([at(0, 0), at(0, 0), at(5, 5), at(0, 0)]);
    expect(repeated.flat().every(Number.isFinite)).toBe(true);
  });

  it('smooths holes and every part of a MultiPolygon', () => {
    const hole: LngLat[] = [at(50, 50), at(50, 90), at(90, 90), at(90, 50), at(50, 50)];
    const out = smoothPolygons({ type: 'MultiPolygon', coordinates: [[square, hole], [square]] });
    expect(out.map((p) => p.length)).toEqual([2, 1]);
    expect(out[0]![1]!.length).toBeGreaterThan(hole.length);
    expect(smoothPolygons({ type: 'Polygon', coordinates: [square] })).toHaveLength(1);
  });
});
