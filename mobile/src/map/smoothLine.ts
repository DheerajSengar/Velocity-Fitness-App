/** [lng, lat] */
export type LngLat = readonly [number, number];

export interface SmoothOptions {
  /** Douglas-Peucker tolerance in metres: wobble smaller than this is flattened away. */
  readonly toleranceM?: number;
  /** Moving-average half-window (in fixes) applied first to average out GPS noise. 0 disables it. */
  readonly averageHalfWindow?: number;
  /** Chaikin corner-cutting passes: each one rounds the corners further. */
  readonly iterations?: number;
}

const M_PER_DEG_LAT = 111_320;

/**
 * Turns a jittery GPS trace into a clean drawable line: simplify (drop noise), then round the corners.
 * DISPLAY ONLY. The recorded points and every measurement (distance, loops, area) use the unsmoothed data.
 * The first and last points are kept exactly, so a closed loop stays closed.
 */
export function smoothLine(coords: readonly LngLat[], { toleranceM = 3, iterations = 2, averageHalfWindow = 3 }: SmoothOptions = {}): Array<[number, number]> {
  if (coords.length < 3) return coords.map((c) => [c[0], c[1]]);

  // Local flat projection in metres around the first point (fine at walking/running scale).
  const lat0 = coords[0]![1];
  const lng0 = coords[0]![0];
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  const pts = coords.map((c) => ({ x: (c[0] - lng0) * kx, y: (c[1] - lat0) * M_PER_DEG_LAT }));

  let kept = simplify(movingAverage(pts, averageHalfWindow), toleranceM);
  for (let i = 0; i < iterations && kept.length >= 3; i++) kept = chaikin(kept);

  return kept.map((p) => [lng0 + p.x / kx, lat0 + p.y / M_PER_DEG_LAT] as [number, number]);
}

interface P {
  x: number;
  y: number;
}

/**
 * Averages each point with its neighbours so random GPS error (a few metres either way) cancels out before
 * simplifying. The window shrinks near the ends, and the first/last points are left untouched.
 */
function movingAverage(pts: readonly P[], half: number): P[] {
  if (half <= 0) return pts.slice();
  const n = pts.length;
  return pts.map((p, i) => {
    if (i === 0 || i === n - 1) return p;
    const h = Math.min(half, i, n - 1 - i);
    let x = 0;
    let y = 0;
    for (let j = i - h; j <= i + h; j++) {
      x += pts[j]!.x;
      y += pts[j]!.y;
    }
    const c = 2 * h + 1;
    return { x: x / c, y: y / c };
  });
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

/** One Chaikin pass: replace each corner with two points at 1/4 and 3/4 of the edge. Endpoints are preserved. */
function chaikin(pts: readonly P[]): P[] {
  const out: P[] = [pts[0]!];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y }, { x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
  }
  out.push(pts[pts.length - 1]!);
  return out;
}
