import { analyzeRoute, haversineM, type LngLat } from '@fitness/geo-engine';
import { makeTrace, squareWaypoints } from '@fitness/geo-engine/testing/traces';
import { describe, expect, it } from 'vitest';
import { HIDDEN_END_M, publicShapes, trimEnds } from './shareGeometry.js';

const metres = (a: LngLat, b: LngLat) => haversineM({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });

describe('publicShapes', () => {
  const straight = makeTrace({ waypoints: [[0, 0], [600, 0]], noiseM: 1 });
  const loop = makeTrace({ waypoints: squareWaypoints(0, 0, 150), noiseM: 1 });

  it('cuts the hidden distance off both ends of an open route', () => {
    const start: LngLat = [straight[0]!.lng, straight[0]!.lat];
    const end: LngLat = [straight.at(-1)!.lng, straight.at(-1)!.lat];
    const { line } = publicShapes(analyzeRoute(straight, 'walking'), true);
    for (const p of line) {
      expect(metres(p, start)).toBeGreaterThan(HIDDEN_END_M - 1);
      expect(metres(p, end)).toBeGreaterThan(HIDDEN_END_M - 1);
    }
    expect(line.length).toBeGreaterThan(1);
  });

  it('publishes a hidden loop as its outline only, so no gap points at the start', () => {
    const s = publicShapes(analyzeRoute(loop, 'walking'), true);
    expect(s.line).toEqual([]);
    expect(s.rings).toHaveLength(1);
  });

  it('keeps the whole line when the author chooses to show it', () => {
    const s = publicShapes(analyzeRoute(loop, 'walking'), false);
    expect(s.line[0]).toEqual([loop[0]!.lng, loop[0]!.lat]);
  });

  it('shows nothing for a route too short to hide', () => {
    expect(trimEnds([[77, 28], [77.001, 28]], HIDDEN_END_M)).toEqual([]);
  });
});
