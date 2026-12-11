import type { CapturePlan, LoopInput, TerritoryRecord } from '../captureEngine.js';
import { multiAreaM2, polygonAreaM2, toMulti, intersection, type PolygonCoords } from '../territoryGeometry.js';

/** One unit is 1e-5 degrees (about 1.1 m north-south, 0.98 m east-west near Delhi). */
export const UNIT = 1e-5;
const BASE_LNG = 77.2;
const BASE_LAT = 28.6;

/** Axis-aligned rectangle in unit coordinates, as a closed counter-clockwise polygon. */
export function rect(x0: number, y0: number, x1: number, y1: number): PolygonCoords {
  const p = (x: number, y: number): [number, number] => [BASE_LNG + x * UNIT, BASE_LAT + y * UNIT];
  return [[p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1), p(x0, y0)]];
}

export function territory(id: string, ownerId: string, polygon: PolygonCoords, createdAt = 0): TerritoryRecord {
  return { id, ownerId, geometry: { type: 'Polygon', coordinates: polygon }, areaM2: polygonAreaM2(polygon), createdAt };
}

export function loop(polygon: PolygonCoords, startPointIndex = 0): LoopInput {
  return { ring: polygon[0]!, startPointIndex };
}

export function counterIds(prefix = 'n'): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

/** Applies a plan to a territory list, the way a persistence layer would. */
export function applyPlan(before: readonly TerritoryRecord[], plan: CapturePlan): TerritoryRecord[] {
  const map = new Map(before.map((t) => [t.id, t]));
  for (const r of plan.retired) map.delete(r.id);
  for (const u of plan.upserts) map.set(u.id, u);
  return [...map.values()];
}

export function totalAreaM2(list: readonly TerritoryRecord[], ownerId?: string): number {
  return list.filter((t) => ownerId === undefined || t.ownerId === ownerId).reduce((s, t) => s + multiAreaM2(toMulti(t.geometry)), 0);
}

/** Largest pairwise overlap (m2) between any two territories. Should be ~0 for a consistent map. */
export function maxPairOverlapM2(list: readonly TerritoryRecord[]): number {
  let worst = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      worst = Math.max(worst, multiAreaM2(intersection(toMulti(list[i]!.geometry), toMulti(list[j]!.geometry))));
    }
  }
  return worst;
}
