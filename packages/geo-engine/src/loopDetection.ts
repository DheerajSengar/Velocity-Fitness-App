import area from '@turf/area';
import {
  LocalProjection,
  dist,
  douglasPeucker,
  isSimpleRing,
  pointSegment,
  ringPerimeter,
  segmentIntersection,
  signedArea,
  type LatLng,
  type SegmentHit,
  type Vec,
} from './geometry.js';
import { DEFAULT_GAME_RULES, type ActivityType, type GameRules } from './gameRules.js';
import type { DetectedLoop, DiscardedLoop, DiscardReason, LoopDetectionResult } from './types.js';

const MAX_DISCARDED_RECORDS = 50;
const COORD_DECIMALS = 7;
const MERGE_EPS_M = 1e-6;
/** Below-minimum regions smaller than this fraction of the minimum area are treated as jitter, not recorded. */
const NOISE_RECORD_FRACTION = 0.1;

interface PathNode {
  readonly v: Vec;
  /** Index into the cleaned input points this node derives from. */
  readonly src: number;
  /** Cumulative path length (m) from the first node. */
  readonly arc: number;
}

function round(n: number): number {
  const f = 10 ** COORD_DECIMALS;
  return Math.round(n * f) / f;
}

/**
 * Finds closed regions in a cleaned, chronologically ordered route.
 *
 * Algorithm ("loop erasure"):
 *  1. Project to a local metre grid and simplify with Douglas-Peucker (removes GPS jitter, shrinks n).
 *  2. Walk the simplified points keeping a working path that is always a simple (non-self-crossing)
 *     polyline. For each new point:
 *     a. Crossing: if the new segment crosses or touches an earlier non-adjacent segment, the sub-path
 *        from the crossing back to the end is a closed region. The innermost crossing is taken first.
 *     b. Proximity: otherwise, if the new point is within `closureToleranceM` of an earlier segment and
 *        the path between them is at least 2*sqrt(pi*minArea) long (the shortest perimeter that can
 *        enclose the minimum area), the path has returned to itself without crossing. The loop closes at
 *        the FIRST such point, not the closest approach: scanning on for a closer point also follows the
 *        route along a shared out-and-back approach street and produces a self-overlapping ring.
 *     c. Each region is evaluated (simple ring, geodesic area, compactness). It is then removed from
 *        the working path whether accepted or discarded, so noise kinks and out-and-back spurs cannot
 *        corrupt later loops and every accepted loop is a simple polygon.
 *  3. Accepted rings are returned counter-clockwise as closed GeoJSON [lng, lat] rings.
 *
 * Complexity: with n cleaned points and m <= n simplified points, simplification is O(n log n) on
 * average (O(n^2) worst case) and the walk is O(m^2) (each point is tested against the working path).
 * Space is O(n). Typical routes simplify to a few hundred points, and gps.maxPoints bounds worst-case n.
 *
 * Known limitations: a route that laps the same loop twice yields two near-identical loops (deduplicate
 * when merging territories); closure by proximity may cut the corner by up to `closureToleranceM`, so a
 * loop that is walked right back to the start point is slightly larger than one that stops 25 m short.
 */
export function detectLoops(
  points: readonly LatLng[],
  activity: ActivityType,
  rules: GameRules = DEFAULT_GAME_RULES,
): LoopDetectionResult {
  const loops: DetectedLoop[] = [];
  const discarded: DiscardedLoop[] = [];
  let discardedCount = 0;
  const result = (simplified: number): LoopDetectionResult => ({
    loops,
    discarded,
    discardedCount,
    inputPoints: points.length,
    simplifiedPoints: simplified,
  });
  if (points.length < 3) return result(points.length);

  const act = rules.activities[activity];
  const tol = rules.loop.closureToleranceM;
  const minArc = 2 * Math.sqrt(Math.PI * act.minEnclosedAreaM2);

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }
  const proj = new LocalProjection((minLat + maxLat) / 2, (minLng + maxLng) / 2);
  const xy = points.map((p) => proj.toXY(p));
  const nodes = douglasPeucker(xy, rules.loop.simplifyToleranceM).map((i) => ({ v: xy[i]!, src: i }));

  const path: PathNode[] = [];
  const push = (v: Vec, src: number): void => {
    const last = path[path.length - 1];
    if (last && dist(last.v, v) < MERGE_EPS_M) return;
    path.push({ v, src, arc: last ? last.arc + dist(last.v, v) : 0 });
  };

  const evaluate = (
    ring: readonly Vec[],
    closure: 'crossing' | 'proximity',
    startPointIndex: number,
    endPointIndex: number,
  ): void => {
    const reject = (reason: DiscardReason, areaM2: number): void => {
      discardedCount++;
      // GPS jitter produces many tiny kinks; count them all but only record meaningful ones.
      const meaningful = reason !== 'below_min_area' || areaM2 >= act.minEnclosedAreaM2 * NOISE_RECORD_FRACTION;
      if (meaningful && discarded.length < MAX_DISCARDED_RECORDS) {
        discarded.push({ reason, areaM2: Math.round(areaM2), closure, startPointIndex, endPointIndex });
      }
    };
    if (ring.length < 3) return reject('degenerate_ring', 0);
    if (!isSimpleRing(ring)) return reject('self_intersecting_ring', 0);

    // Normalize to counter-clockwise (RFC 7946 exterior ring orientation).
    const oriented = signedArea(ring) >= 0 ? [...ring] : [...ring].reverse();
    const lngLat = oriented.map((v) => {
      const [lng, lat] = proj.toLngLat(v);
      return [round(lng), round(lat)] as const;
    });
    const closed = [...lngLat, lngLat[0]!];
    const areaM2 = area({ type: 'Polygon', coordinates: [closed.map((c) => [...c])] });
    const perimeterM = ringPerimeter(oriented);
    const compactness = perimeterM > 0 ? (4 * Math.PI * areaM2) / perimeterM ** 2 : 0;

    if (areaM2 < act.minEnclosedAreaM2) return reject('below_min_area', areaM2);
    if (compactness < rules.loop.minCompactness) return reject('degenerate_shape', areaM2);
    loops.push({
      ring: closed,
      areaM2,
      perimeterM,
      compactness,
      closure,
      startPointIndex,
      endPointIndex,
    });
  };

  push(nodes[0]!.v, nodes[0]!.src);
  let i = 1;
  while (i < nodes.length) {
    const cur = nodes[i]!;

    // (a) Crossings. Each peel strictly shortens the path, so this terminates.
    for (;;) {
      const last = path[path.length - 1]!;
      let hitIndex = -1;
      let hit: SegmentHit | null = null;
      for (let j = path.length - 3; j >= 0; j--) {
        hit = segmentIntersection(last.v, cur.v, path[j]!.v, path[j + 1]!.v);
        if (hit) {
          hitIndex = j;
          break;
        }
      }
      if (!hit) break;
      const ring = [hit.point, ...path.slice(hitIndex + 1).map((n) => n.v)];
      evaluate(ring, 'crossing', path[hitIndex + 1]!.src, cur.src);
      path.length = hitIndex + 1;
      push(hit.point, cur.src);
    }

    // (b) Proximity closure.
    const last = path[path.length - 1]!;
    const curArc = last.arc + dist(last.v, cur.v);
    let best: { j: number; d: number; q: Vec } | null = null;
    for (let j = 0; j < path.length - 1; j++) {
      const a = path[j]!;
      const b = path[j + 1]!;
      const pr = pointSegment(cur.v, a.v, b.v);
      if (pr.dist > tol) continue;
      if (curArc - (a.arc + pr.t * (b.arc - a.arc)) < minArc) continue;
      if (!best || pr.dist < best.d) best = { j, d: pr.dist, q: pr.point };
    }
    if (best) {
      const ringNodes = path.slice(best.j + 1);
      const ringPoints = [...ringNodes.map((n) => n.v), cur.v];
      // The closing edge (cur -> q) may cut through jitter near the closure point. If it crosses an
      // earlier ring edge, the true closure is that crossing: the stretch before it stays on the path.
      let closurePoint = best.q;
      let tail: PathNode[] = [];
      let ring: Vec[] = [best.q, ...ringPoints];
      for (let k = 0; k <= ringPoints.length - 3; k++) {
        const h = segmentIntersection(cur.v, best.q, ringPoints[k]!, ringPoints[k + 1]!);
        if (h) {
          closurePoint = h.point;
          tail = ringNodes.slice(0, k + 1);
          ring = [h.point, ...ringPoints.slice(k + 1)];
          break;
        }
      }
      evaluate(ring, 'proximity', (tail.length > 0 ? ringNodes[tail.length]! : ringNodes[0]!).src, cur.src);
      path.length = best.j + 1;
      push(best.q, cur.src);
      for (const t of tail) push(t.v, t.src);
      if (tail.length > 0) push(closurePoint, cur.src);
      i++;
      continue;
    }

    push(cur.v, cur.src);
    i++;
  }

  return result(nodes.length);
}

/** GeoJSON Polygon for an accepted loop. Coordinates are [lng, lat]. */
export function loopToGeoJson(loop: DetectedLoop): { type: 'Polygon'; coordinates: number[][][] } {
  return { type: 'Polygon', coordinates: [loop.ring.map((c) => [c[0], c[1]])] };
}
