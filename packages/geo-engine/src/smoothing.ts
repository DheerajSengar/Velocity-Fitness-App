/** [lng, lat] */
export type LngLat = readonly [number, number];

export interface SmoothOptions {
  /** Douglas-Peucker tolerance in metres: wobble smaller than this is flattened away. */
  readonly toleranceM?: number;
  /** GPS noise is averaged out over this many metres of path either side of a fix. 0 disables it. */
  readonly averageRadiusM?: number;
  /** Furthest a rounded corner may move away from the real corner, in metres. */
  readonly maxCornerShiftM?: number;
}

const M_PER_DEG_LAT = 111_320;
/** One curve point per this much turning, so gentle bends stay cheap and sharp ones stay round. */
const RADIANS_PER_STEP = Math.PI / 20;

interface P {
  readonly x: number;
  readonly y: number;
}

/**
 * Turns a jittery GPS trace into a clean drawable line: average out noise, simplify, then round the corners.
 * DISPLAY ONLY. The recorded points and every measurement (distance, loops, area) use the unsmoothed data.
 * The first and last points are kept exactly.
 *
 * Every step is bounded in METRES rather than in points or fractions of an edge, so a corner between two long
 * streets stays on the corner (within maxCornerShiftM) however far apart the fixes are.
 */
export function smoothLine(coords: readonly LngLat[], { toleranceM = 3, averageRadiusM = 8, maxCornerShiftM = 2.5 }: SmoothOptions = {}): Array<[number, number]> {
  if (coords.length < 3) return coords.map((c) => [c[0], c[1]]);
  const { toXY, toLngLat } = projection(coords[0]!);
  const pts = simplify(average(coords.map(toXY), averageRadiusM), toleranceM);
  const out: P[] = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) roundCorner(pts[i - 1]!, pts[i]!, pts[i + 1]!, maxCornerShiftM, out);
  out.push(pts[pts.length - 1]!);
  return withExactEnds(out.map(toLngLat), coords);
}

/**
 * Rounds the corners of a closed polygon ring (first == last) for display. Rings come from the engine already
 * simplified, so only exactly redundant vertices are skipped and nothing is averaged: two territories sharing a
 * border are rounded identically along it and stay flush.
 */
export function smoothRing(ring: readonly LngLat[], { maxCornerShiftM = 2.5 }: Pick<SmoothOptions, 'maxCornerShiftM'> = {}): Array<[number, number]> {
  if (ring.length < 4) return ring.map((c) => [c[0], c[1]]);
  const { toXY, toLngLat } = projection(ring[0]!);
  const pts = ring.slice(0, -1).map(toXY);
  const n = pts.length;
  const out: P[] = [];
  for (let i = 0; i < n; i++) roundCorner(pts[(i + n - 1) % n]!, pts[i]!, pts[(i + 1) % n]!, maxCornerShiftM, out);
  const closed = out.map(toLngLat);
  closed.push([closed[0]![0], closed[0]![1]]);
  return closed;
}

type Geometry = { readonly type: 'Polygon'; readonly coordinates: readonly (readonly LngLat[])[] } | { readonly type: 'MultiPolygon'; readonly coordinates: readonly (readonly (readonly LngLat[])[])[] };

/** smoothRing applied to every ring (including holes) of a Polygon or MultiPolygon, as MultiPolygon coordinates. */
export function smoothPolygons(geometry: Geometry): Array<Array<Array<[number, number]>>> {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map((rings) => rings.map((r) => smoothRing(r)));
}

/** Local flat projection in metres around `origin` (fine at walking/running scale). */
function projection(origin: LngLat): { toXY: (c: LngLat) => P; toLngLat: (p: P) => [number, number] } {
  const [lng0, lat0] = origin;
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  return {
    toXY: (c) => ({ x: (c[0] - lng0) * kx, y: (c[1] - lat0) * M_PER_DEG_LAT }),
    toLngLat: (p) => [lng0 + p.x / kx, lat0 + p.y / M_PER_DEG_LAT],
  };
}

function withExactEnds(line: Array<[number, number]>, source: readonly LngLat[]): Array<[number, number]> {
  const first = source[0]!;
  const last = source[source.length - 1]!;
  line[0] = [first[0], first[1]];
  line[line.length - 1] = [last[0], last[1]];
  return line;
}

/**
 * Averages each fix with its neighbours within `radiusM` of path so random GPS error cancels out. The window is
 * symmetric (equal count either side), so it shrinks to nothing at the ends and across sparse stretches.
 */
function average(pts: readonly P[], radiusM: number): P[] {
  if (radiusM <= 0) return pts.slice();
  const n = pts.length;
  const arc = new Float64Array(n);
  for (let i = 1; i < n; i++) arc[i] = arc[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  return pts.map((p, i) => {
    let x = p.x;
    let y = p.y;
    let h = 0;
    while (i - h - 1 >= 0 && i + h + 1 < n && arc[i]! - arc[i - h - 1]! <= radiusM && arc[i + h + 1]! - arc[i]! <= radiusM) {
      h += 1;
      x += pts[i - h]!.x + pts[i + h]!.x;
      y += pts[i - h]!.y + pts[i + h]!.y;
    }
    return { x: x / (2 * h + 1), y: y / (2 * h + 1) };
  });
}

/**
 * Appends corner `v` (between `a` and `b`) to `out` as a quadratic curve. Cutting d metres along each edge moves
 * the middle of the curve d*sin(turn/2)/2 from the corner, so d is solved from the allowed shift and capped at half
 * an edge. Gentle bends therefore blend into one continuous curve while sharp ones stay tight.
 */
function roundCorner(a: P, v: P, b: P, maxShiftM: number, out: P[]): void {
  const la = Math.hypot(a.x - v.x, a.y - v.y);
  const lb = Math.hypot(b.x - v.x, b.y - v.y);
  if (la === 0 || lb === 0) {
    out.push(v);
    return;
  }
  const ua = { x: (a.x - v.x) / la, y: (a.y - v.y) / la };
  const ub = { x: (b.x - v.x) / lb, y: (b.y - v.y) / lb };
  const halfSin = Math.hypot(ua.x + ub.x, ua.y + ub.y) / 2; // sin(turn / 2)
  if (halfSin < 1e-3) {
    out.push(v); // straight on
    return;
  }
  const d = Math.min(la / 2, lb / 2, (2 * maxShiftM) / halfSin);
  const steps = Math.max(2, Math.ceil((2 * Math.asin(Math.min(1, halfSin))) / RADIANS_PER_STEP));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const wa = (1 - t) * (1 - t) * d;
    const wb = t * t * d;
    out.push({ x: v.x + ua.x * wa + ub.x * wb, y: v.y + ua.y * wa + ub.y * wb });
  }
}

/** Iterative Douglas-Peucker (no recursion, so very long traces cannot overflow the stack). */
function simplify(pts: readonly P[], tol: number): P[] {
  const n = pts.length;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let worstD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(pts[i]!, pts[a]!, pts[b]!);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst !== -1) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return pts.filter((_, i) => keep[i] === 1);
}

function distToSegment(p: P, a: P, b: P): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
