import { describe, expect, it } from 'vitest';
import {
  boundingBox,
  difference,
  intersection,
  multiAreaM2,
  polygonAreaM2,
  splitPolygons,
  union,
  validateAreaGeometry,
  type MultiPolygonCoords,
  type PolygonCoords,
} from './territoryGeometry.js';
import { rect } from './testing/territoryFixtures.js';

const poly = (coordinates: PolygonCoords) => ({ type: 'Polygon' as const, coordinates });
const m = (...p: PolygonCoords[]): MultiPolygonCoords => p;

describe('validateAreaGeometry', () => {
  it('accepts a simple polygon, a polygon with a hole and a multipolygon of disjoint parts', () => {
    expect(validateAreaGeometry(poly(rect(0, 0, 100, 100)))).toEqual([]);
    const withHole: PolygonCoords = [rect(0, 0, 100, 100)[0]!, rect(20, 20, 80, 80)[0]!];
    expect(validateAreaGeometry(poly(withHole))).toEqual([]);
    expect(validateAreaGeometry({ type: 'MultiPolygon', coordinates: [rect(0, 0, 10, 10), rect(50, 50, 60, 60)] })).toEqual([]);
  });

  it.each([
    ['null', null, /object/],
    ['wrong type', { type: 'Point', coordinates: [1, 1] }, /Polygon or MultiPolygon/],
    ['a ring that is not closed', poly([rect(0, 0, 10, 10)[0]!.slice(0, 4)]), /not closed/],
    ['a ring with too few positions', poly([[[1, 1], [2, 2], [1, 1]]]), /at least 4/],
    ['non-finite coordinates', poly([[[Number.NaN, 1], [2, 2], [3, 1], [Number.NaN, 1]]]), /finite/],
    ['out-of-range latitude', poly([[[10, 95], [11, 95], [11, 96], [10, 95]]]), /range/],
    ['a zero-area ring', poly([[[10, 10], [11, 10], [12, 10], [10, 10]]]), /zero area|touches/],
  ])('rejects %s', (_name, geometry, message) => {
    const problems = validateAreaGeometry(geometry);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join(' ')).toMatch(message);
  });

  it('rejects a self-intersecting bow-tie ring', () => {
    const r = rect(0, 0, 100, 100)[0]!;
    const bowtie: PolygonCoords = [[r[0]!, r[2]!, r[1]!, r[3]!, r[0]!]];
    expect(validateAreaGeometry(poly(bowtie)).join(' ')).toMatch(/crosses or touches itself/);
  });

  it('rejects a hole outside its shell and a hole that crosses the shell', () => {
    const outside: PolygonCoords = [rect(0, 0, 100, 100)[0]!, rect(200, 200, 220, 220)[0]!];
    expect(validateAreaGeometry(poly(outside)).join(' ')).toMatch(/outside/);
    const crossing: PolygonCoords = [rect(0, 0, 100, 100)[0]!, rect(80, 20, 120, 60)[0]!];
    expect(validateAreaGeometry(poly(crossing)).length).toBeGreaterThan(0);
  });

  it('rejects a multipolygon whose members overlap', () => {
    const overlapping = { type: 'MultiPolygon' as const, coordinates: [rect(0, 0, 100, 100), rect(50, 50, 150, 150)] };
    expect(validateAreaGeometry(overlapping).join(' ')).toMatch(/overlap/);
  });
});

describe('clipping operations', () => {
  const a = m(rect(0, 0, 100, 100));
  const b = m(rect(50, 0, 150, 100));

  it('intersection, union and difference have consistent areas (inclusion-exclusion)', () => {
    const i = multiAreaM2(intersection(a, b));
    const u = multiAreaM2(union(a, b));
    expect(Math.abs(multiAreaM2(a) + multiAreaM2(b) - i - u)).toBeLessThan(0.05);
    expect(Math.abs(multiAreaM2(difference(a, b)) - (multiAreaM2(a) - i))).toBeLessThan(0.05);
  });

  it('gives zero area for disjoint and merely adjacent polygons', () => {
    expect(multiAreaM2(intersection(a, m(rect(200, 0, 300, 100))))).toBe(0);
    expect(multiAreaM2(intersection(a, m(rect(100, 0, 200, 100))))).toBe(0);
  });

  it('keeps empty inputs safe', () => {
    expect(intersection([], a)).toEqual([]);
    expect(difference([], a)).toEqual([]);
    expect(difference(a, [])).toEqual(a);
    expect(union()).toEqual([]);
  });

  it('subtracts a hole from the area', () => {
    const donut: PolygonCoords = [rect(0, 0, 100, 100)[0]!, rect(25, 25, 75, 75)[0]!];
    const expected = polygonAreaM2(rect(0, 0, 100, 100)) - polygonAreaM2(rect(25, 25, 75, 75));
    expect(Math.abs(polygonAreaM2(donut) - expected)).toBeLessThan(0.05);
  });

  it('orders split polygons largest first and is stable', () => {
    const parts = m(rect(0, 0, 10, 10), rect(100, 0, 150, 50), rect(300, 0, 320, 20));
    const sorted = splitPolygons(parts);
    expect(sorted.map((p) => Math.round(polygonAreaM2(p)))).toEqual(
      [...sorted.map((p) => Math.round(polygonAreaM2(p)))].sort((x, y) => y - x),
    );
    expect(splitPolygons([...parts].reverse())).toEqual(sorted);
  });

  it('computes a bounding box', () => {
    const [minX, minY, maxX, maxY] = boundingBox(m(rect(0, 0, 100, 50)));
    expect(maxX).toBeGreaterThan(minX);
    expect(maxY).toBeGreaterThan(minY);
    expect(maxX - minX).toBeCloseTo(100e-5, 9);
  });
});
