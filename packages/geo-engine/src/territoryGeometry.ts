import area from '@turf/area';
import { clipping, type ClipMulti } from './clipping.js';
import { isSimpleRing, segmentIntersection, type Vec } from './geometry.js';

export type Position = [number, number];
export type Ring = Position[];
/** One exterior ring followed by zero or more hole rings. */
export type PolygonCoords = Ring[];
export type MultiPolygonCoords = PolygonCoords[];

export interface PolygonGeometry {
  type: 'Polygon';
  coordinates: PolygonCoords;
}
export interface MultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: MultiPolygonCoords;
}
export type AreaGeometry = PolygonGeometry | MultiPolygonGeometry;

/** Floating-point area of a collinear ring is ~1e-9, not exactly 0, so compare against a tiny threshold. */
const DEGENERATE_RING_AREA_M2 = 1e-4;

export class InvalidGeometryError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid geometry: ${problems.join('; ')}`);
    this.name = 'InvalidGeometryError';
  }
}

export class GeometryOperationError extends Error {
  constructor(operation: string, cause: unknown) {
    super(`Geometry operation "${operation}" failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'GeometryOperationError';
  }
}

export function toMulti(g: AreaGeometry): MultiPolygonCoords {
  return g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
}

export function polygonAreaM2(p: PolygonCoords): number {
  return p.length === 0 ? 0 : area({ type: 'Polygon', coordinates: p });
}

/**
 * Geodesic area in square metres, computed by Turf (spherical formula, radius 6,378,137 m).
 * Holes are subtracted. Orientation does not matter.
 */
export function multiAreaM2(m: MultiPolygonCoords): number {
  let sum = 0;
  for (const p of m) sum += polygonAreaM2(p);
  return sum;
}

function guard<T>(operation: string, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw new GeometryOperationError(operation, error);
  }
}

export function intersection(a: MultiPolygonCoords, b: MultiPolygonCoords): MultiPolygonCoords {
  if (a.length === 0 || b.length === 0) return [];
  return guard('intersection', () => clipping.intersection(a as ClipMulti, b as ClipMulti)) as MultiPolygonCoords;
}

export function difference(a: MultiPolygonCoords, ...clips: MultiPolygonCoords[]): MultiPolygonCoords {
  if (a.length === 0) return [];
  const nonEmpty = clips.filter((c) => c.length > 0);
  if (nonEmpty.length === 0) return a;
  return guard('difference', () => clipping.difference(a as ClipMulti, ...(nonEmpty as ClipMulti[]))) as MultiPolygonCoords;
}

export function union(...parts: MultiPolygonCoords[]): MultiPolygonCoords {
  const nonEmpty = parts.filter((p) => p.length > 0);
  if (nonEmpty.length === 0) return [];
  const [first, ...rest] = nonEmpty;
  return guard('union', () => clipping.union(first as ClipMulti, ...(rest as ClipMulti[]))) as MultiPolygonCoords;
}

function firstCoordinate(p: PolygonCoords): Position {
  return p[0]?.[0] ?? [0, 0];
}

/** Splits into single polygons, largest first. Ties break on the first coordinate so order is deterministic. */
export function splitPolygons(m: MultiPolygonCoords): PolygonCoords[] {
  return m
    .map((polygon) => ({ polygon, areaM2: polygonAreaM2(polygon) }))
    .sort((x, y) => {
      if (y.areaM2 !== x.areaM2) return y.areaM2 - x.areaM2;
      const a = firstCoordinate(x.polygon);
      const b = firstCoordinate(y.polygon);
      return a[0] - b[0] || a[1] - b[1];
    })
    .map((e) => e.polygon);
}

function pointInRing(p: Position, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function ringProblems(ring: unknown, label: string): string[] {
  if (!Array.isArray(ring) || ring.length < 4) return [`${label}: a ring needs at least 4 positions`];
  const problems: string[] = [];
  for (const pos of ring) {
    if (!Array.isArray(pos) || pos.length < 2 || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) {
      return [`${label}: positions must be finite [lng, lat] pairs`];
    }
    if (pos[0] < -180 || pos[0] > 180 || pos[1] < -90 || pos[1] > 90) {
      return [`${label}: position outside the valid longitude/latitude range`];
    }
  }
  const r = ring as Ring;
  for (let i = 1; i < r.length; i++) {
    if (r[i]![0] === r[i - 1]![0] && r[i]![1] === r[i - 1]![1]) return [`: duplicate consecutive vertices`];
  }
  const first = r[0]!;
  const last = r[r.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) return [`${label}: ring is not closed`];
  const open: Vec[] = r.slice(0, -1).map(([x, y]) => ({ x, y }));
  if (!isSimpleRing(open)) problems.push(`${label}: ring crosses or touches itself`);
  if (polygonAreaM2([r]) < DEGENERATE_RING_AREA_M2) problems.push(`${label}: ring has zero area`);
  return problems;
}

function holeProblems(shell: Ring, hole: Ring, label: string): string[] {
  if (!hole.every((p) => pointInRing(p, shell) || shell.some((s) => s[0] === p[0] && s[1] === p[1]))) {
    return [`${label}: hole lies outside its exterior ring`];
  }
  for (let i = 0; i < hole.length - 1; i++) {
    for (let j = 0; j < shell.length - 1; j++) {
      const hit = segmentIntersection(
        { x: hole[i]![0], y: hole[i]![1] },
        { x: hole[i + 1]![0], y: hole[i + 1]![1] },
        { x: shell[j]![0], y: shell[j]![1] },
        { x: shell[j + 1]![0], y: shell[j + 1]![1] },
      );
      if (hit) return [`${label}: hole touches or crosses its exterior ring`];
    }
  }
  return [];
}

/**
 * Strict structural validation. Returns a list of problems (empty = valid).
 * Nothing is repaired: ambiguous or self-touching geometry is reported, never silently changed.
 */
export function validateAreaGeometry(g: unknown): string[] {
  if (typeof g !== 'object' || g === null) return ['geometry must be an object'];
  const { type, coordinates } = g as { type?: unknown; coordinates?: unknown };
  let polygons: unknown[];
  if (type === 'Polygon') polygons = [coordinates];
  else if (type === 'MultiPolygon' && Array.isArray(coordinates)) polygons = coordinates;
  else return ['geometry type must be Polygon or MultiPolygon'];

  const problems: string[] = [];
  const valid: PolygonCoords[] = [];
  polygons.forEach((poly, pi) => {
    if (!Array.isArray(poly) || poly.length === 0) {
      problems.push(`polygon ${pi}: needs an exterior ring`);
      return;
    }
    const before = problems.length;
    poly.forEach((ring, ri) => problems.push(...ringProblems(ring, `polygon ${pi} ring ${ri}`)));
    if (problems.length === before) {
      const p = poly as PolygonCoords;
      for (let ri = 1; ri < p.length; ri++) problems.push(...holeProblems(p[0]!, p[ri]!, `polygon ${pi} hole ${ri}`));
      if (problems.length === before) valid.push(p);
    }
  });
  if (problems.length === 0 && valid.length > 1) {
    for (let a = 0; a < valid.length; a++) {
      for (let b = a + 1; b < valid.length; b++) {
        if (multiAreaM2(intersection([valid[a]!], [valid[b]!])) > 0) problems.push(`polygons ${a} and ${b} overlap`);
      }
    }
  }
  return problems;
}

export function assertValidAreaGeometry(g: unknown): asserts g is AreaGeometry {
  const problems = validateAreaGeometry(g);
  if (problems.length > 0) throw new InvalidGeometryError(problems);
}

export function polygonGeometry(p: PolygonCoords): PolygonGeometry {
  return { type: 'Polygon', coordinates: p };
}

/** Bounding box [minLng, minLat, maxLng, maxLat]. */
export function boundingBox(m: MultiPolygonCoords): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of m) {
    for (const ring of p) {
      for (const [x, y] of ring) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  return [minX, minY, maxX, maxY];
}
