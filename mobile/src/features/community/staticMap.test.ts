import { describe, expect, it } from 'vitest';
import { encodePolyline, staticMapUrl, thin } from './staticMap';

describe('static map', () => {
  it('encodes the reference polyline from the format documentation', () => {
    expect(encodePolyline([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]])).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  });

  it('thins long lines but keeps both ends', () => {
    const t = thin(Array.from({ length: 1001 }, (_, i) => i), 50);
    expect([t.length, t[0], t.at(-1)]).toEqual([50, 0, 1000]);
    expect(new Set(t).size).toBe(50);
  });

  const base = { color: '#4169E1', width: 360, height: 200, token: 'pk.x' };
  it('stays within the URL limit for a very long, many-looped route', () => {
    const wiggle = Array.from({ length: 20_000 }, (_, i): [number, number] => [77 + Math.sin(i) / 50, 28 + Math.cos(i * 1.3) / 50]);
    const url = staticMapUrl({ ...base, line: wiggle, rings: Array.from({ length: 10 }, () => wiggle.slice(0, 900)) })!;
    expect(url.length).toBeLessThan(8192);
  });

  it('returns nothing when there is no shape to draw', () => {
    expect(staticMapUrl({ ...base, line: [], rings: [] })).toBeNull();
    expect(staticMapUrl({ ...base, line: [[77, 28]], rings: [] })).toBeNull();
  });
});
