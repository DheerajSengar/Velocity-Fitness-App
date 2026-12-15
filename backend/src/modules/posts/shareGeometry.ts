import { haversineM, smoothLine, smoothRing, type LngLat, type RouteAnalysis } from '@fitness/geo-engine';

/** Nothing closer than this to where the route started or finished is published when the author hides the ends. */
export const HIDDEN_END_M = 100;

const metres = (a: LngLat, b: LngLat) => haversineM({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });

/**
 * Cuts each end back to where the route first got `radiusM` away from it, measured in a straight line: path length
 * would hide less than promised, because GPS noise makes a path longer than the ground it covers.
 */
export function trimEnds(line: readonly LngLat[], radiusM: number): LngLat[] {
  const start = line[0];
  const end = line[line.length - 1];
  if (!start || !end) return [];
  const from = line.findIndex((p) => metres(p, start) >= radiusM);
  const to = line.findLastIndex((p) => metres(p, end) >= radiusM);
  return from === -1 || to - from < 1 ? [] : line.slice(from, to + 1);
}
/**
 * The shapes other people see. Trimming a loop would leave a gap centred exactly on the hidden start, so when the
 * ends are hidden a looped route is published as its closed outline only, which has no start.
 */
export function publicShapes(analysis: RouteAnalysis, hideEnds: boolean): { line: Array<[number, number]>; rings: Array<Array<[number, number]>> } {
  const rings = analysis.loopDetection.loops.map((l) => smoothRing(l.ring));
  const raw = analysis.validation.points.map((p): LngLat => [p.lng, p.lat]);
  if (!hideEnds) return { line: smoothLine(raw), rings };
  return { line: rings.length > 0 ? [] : smoothLine(trimEnds(raw, HIDDEN_END_M)), rings };
}
