import { describe, expect, it } from 'vitest';
import { haversineM } from '@fitness/geo-engine';
import { analyzePlan, buildAutoLoop, pathLengthM, type Coord } from './planner';

const START = { lat: 28.6139, lng: 77.209 };
const M_LAT = 111_320;
const at = (x: number, y: number): Coord => [START.lng + x / (M_LAT * Math.cos((START.lat * Math.PI) / 180)), START.lat + y / M_LAT];

describe('analyzePlan', () => {
  it('measures a drawn rectangle: length, closing leg and enclosed area', () => {
    const sq = [at(0, 0), at(100, 0), at(100, 100), at(0, 100)];
    const a = analyzePlan(sq, 'walking');
    expect(a.distanceM).toBeGreaterThan(295);
    expect(a.distanceM).toBeLessThan(305);
    expect(a.closedDistanceM).toBeGreaterThan(395);
    expect(a.closedDistanceM).toBeLessThan(405);
    expect(a.areaM2).toBeGreaterThan(9800);
    expect(a.areaM2).toBeLessThan(10_200);
    expect(a.problems).toEqual([]);
    expect(a.meetsDistance && a.meetsArea).toBe(true);
  });

  it('uses the per-activity minimums from the game rules', () => {
    const small = [at(0, 0), at(40, 0), at(40, 40), at(0, 40)]; // ~160 m, 1,600 m2
    const a = analyzePlan(small, 'walking');
    expect(a.minDistanceM).toBe(300);
    expect(a.minAreaM2).toBe(2500);
    expect(a.meetsDistance).toBe(false);
    expect(a.meetsArea).toBe(false);
  });

  it('reports a self-crossing shape and gives it no area', () => {
    const bow = [at(0, 0), at(100, 100), at(100, 0), at(0, 100)];
    const a = analyzePlan(bow, 'running');
    expect(a.problems.length).toBeGreaterThan(0);
    expect(a.areaM2).toBe(0);
    expect(a.meetsArea).toBe(false);
  });

  it('needs three points to enclose anything', () => {
    expect(analyzePlan([], 'walking')).toMatchObject({ distanceM: 0, areaM2: 0, meetsDistance: false });
    const two = analyzePlan([at(0, 0), at(500, 0)], 'walking');
    expect(two.distanceM).toBeGreaterThan(495);
    expect(two.areaM2).toBe(0);
    expect(two.problems[0]).toMatch(/3 points/);
  });
});

describe('buildAutoLoop', () => {
  it.each([1000, 2000, 3000])('builds a %i m loop that starts at the start point and qualifies', (target) => {
    const loop = buildAutoLoop(START, target, 90);
    const first = { lat: loop[0]![1], lng: loop[0]![0] };
    expect(haversineM(first, START)).toBeLessThan(1);
    const a = analyzePlan(loop, 'walking');
    expect(a.closedDistanceM).toBeGreaterThan(target * 0.97);
    expect(a.closedDistanceM).toBeLessThan(target * 1.01);
    expect(a.problems).toEqual([]);
    expect(a.meetsDistance && a.meetsArea).toBe(true);
    expect(pathLengthM(loop)).toBeGreaterThan(0);
  });

  it('heads off in the requested direction: the loop lies on that side of the start', () => {
    const farthest = (bearing: number) => {
      const loop = buildAutoLoop(START, 2000, bearing);
      const cx = loop.reduce((s, p) => s + p[0], 0) / loop.length;
      const cy = loop.reduce((s, p) => s + p[1], 0) / loop.length;
      return { east: cx - START.lng, north: cy - START.lat };
    };
    expect(farthest(90).east).toBeGreaterThan(0);
    expect(Math.abs(farthest(90).north)).toBeLessThan(1e-5);
    expect(farthest(0).north).toBeGreaterThan(0);
    expect(farthest(180).north).toBeLessThan(0);
    expect(farthest(270).east).toBeLessThan(0);
  });
});
