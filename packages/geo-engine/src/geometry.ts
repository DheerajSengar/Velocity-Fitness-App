export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

/** Point in a local planar frame, in metres (x = east, y = north). */
export interface Vec {
  readonly x: number;
  readonly y: number;
}

export const EARTH_RADIUS_M = 6_371_008.8;
const DEG = Math.PI / 180;
const INTERSECTION_EPS = 1e-9;

export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Equirectangular projection around a fixed origin. Distortion is negligible at loop scale
 * (< ~0.1% for features under 5 km), and it keeps segment maths exact and cheap.
 */
export class LocalProjection {
  private readonly cosLat: number;

  constructor(
    readonly lat0: number,
    readonly lng0: number,
  ) {
    this.cosLat = Math.cos(lat0 * DEG);
  }

  toXY(p: LatLng): Vec {
    return {
      x: EARTH_RADIUS_M * this.cosLat * (p.lng - this.lng0) * DEG,
      y: EARTH_RADIUS_M * (p.lat - this.lat0) * DEG,
    };
  }

  /** Returns GeoJSON order: [longitude, latitude]. */
  toLngLat(v: Vec): [number, number] {
    return [this.lng0 + v.x / (EARTH_RADIUS_M * this.cosLat) / DEG, this.lat0 + v.y / EARTH_RADIUS_M / DEG];
  }
}

export function dist(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export interface SegmentHit {
  readonly point: Vec;
  /** Position along the first segment, 0..1. */
  readonly t: number;
  /** Position along the second segment, 0..1. */
  readonly u: number;
}

/** Intersection of segments ab and cd, endpoints included. Parallel/collinear segments return null. */
export function segmentIntersection(a: Vec, b: Vec, c: Vec, d: Vec): SegmentHit | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t < -INTERSECTION_EPS || t > 1 + INTERSECTION_EPS || u < -INTERSECTION_EPS || u > 1 + INTERSECTION_EPS) {
    return null;
  }
  return { point: { x: a.x + t * rx, y: a.y + t * ry }, t, u };
}

export interface PointSegmentProjection {
  readonly dist: number;
  /** Position of the closest point along the segment, 0..1. */
  readonly t: number;
  readonly point: Vec;
}

export function pointSegment(p: Vec, a: Vec, b: Vec): PointSegmentProjection {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  const raw = len2 === 0 ? 0 : ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
  const t = Math.min(1, Math.max(0, raw));
  const point = { x: a.x + t * abx, y: a.y + t * aby };
  return { dist: dist(p, point), t, point };
}

/**
 * Douglas-Peucker simplification. Returns the indices of retained points (first and last always kept).
 * Iterative, so very long routes cannot overflow the call stack.
 * Time: O(n log n) average, O(n^2) worst case. Space: O(n).
 */
export function douglasPeucker(points: readonly Vec[], tolerance: number): number[] {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = pointSegment(points[i]!, points[start]!, points[end]!).dist;
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxIdx !== -1 && maxDist > tolerance) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }
  const result: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) result.push(i);
  return result;
}

/** Signed shoelace area of an implicitly closed ring. Positive = counter-clockwise. */
export function signedArea(ring: readonly Vec[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function ringPerimeter(ring: readonly Vec[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) sum += dist(ring[i]!, ring[(i + 1) % ring.length]!);
  return sum;
}

/** True if no two non-adjacent edges of the implicitly closed ring touch or cross. O(n^2). */
export function isSimpleRing(ring: readonly Vec[]): boolean {
  const n = ring.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentIntersection(a, b, ring[j]!, ring[(j + 1) % n]!)) return false;
    }
  }
  return true;
}
