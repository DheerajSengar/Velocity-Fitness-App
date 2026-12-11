import { describe, expect, it } from 'vitest';
import { decideFix, locationToFix } from './fixes';
import type { RawFix } from './types';

const fix = (o: Partial<RawFix> = {}): RawFix => ({
  latitude: 28.6139,
  longitude: 77.209,
  timestamp: 1_000_000,
  accuracy: 5,
  speed: 1.2,
  altitude: 200,
  heading: 90,
  mocked: false,
  ...o,
});

describe('decideFix', () => {
  it('accepts a good fix and maps fields', () => {
    const d = decideFix(fix(), null);
    expect(d).toEqual({ ok: true, point: { lat: 28.6139, lng: 77.209, timestamp: 1_000_000, accuracy: 5, speed: 1.2, altitude: 200, heading: 90 } });
  });

  it.each([
    ['NaN latitude', { latitude: NaN }],
    ['latitude > 90', { latitude: 91 }],
    ['longitude < -180', { longitude: -181 }],
    ['non-finite timestamp', { timestamp: Infinity }],
    ['zero timestamp', { timestamp: 0 }],
    ['null island (0,0)', { latitude: 0, longitude: 0 }],
  ])('rejects malformed: %s', (_n, o) => {
    expect(decideFix(fix(o), null)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('rejects duplicate and out-of-order timestamps', () => {
    expect(decideFix(fix({ timestamp: 5000 }), 5000)).toEqual({ ok: false, reason: 'duplicate_timestamp' });
    expect(decideFix(fix({ timestamp: 4000 }), 5000)).toEqual({ ok: false, reason: 'out_of_order' });
    expect(decideFix(fix({ timestamp: 5001 }), 5000).ok).toBe(true);
  });

  it('keeps low-accuracy fixes (the server needs them for gap and quality analysis)', () => {
    const d = decideFix(fix({ accuracy: 250 }), null);
    expect(d.ok && d.point.accuracy).toBe(250);
  });

  it('treats negative or null OS "unknown" values as absent, not as measurements', () => {
    const d = decideFix(fix({ accuracy: -1, speed: -1, heading: -1, altitude: null }), null);
    expect(d).toEqual({ ok: true, point: { lat: 28.6139, lng: 77.209, timestamp: 1_000_000 } });
  });

  it('passes the mock-location flag through only when true', () => {
    const on = decideFix(fix({ mocked: true }), null);
    const off = decideFix(fix({ mocked: false }), null);
    expect(on.ok && on.point.mocked).toBe(true);
    expect(off.ok && 'mocked' in off.point).toBe(false);
  });
});

describe('locationToFix', () => {
  it('maps an expo-location object and defaults mocked to false', () => {
    const f = locationToFix({
      coords: { latitude: 1, longitude: 2, altitude: null, accuracy: 3, speed: 4, heading: 5 },
      timestamp: 99,
    });
    expect(f).toEqual({ latitude: 1, longitude: 2, timestamp: 99, accuracy: 3, speed: 4, altitude: null, heading: 5, mocked: false });
  });

  it('preserves mocked: true', () => {
    const f = locationToFix({ coords: { latitude: 1, longitude: 2, altitude: 0, accuracy: 3, speed: 0, heading: 0 }, timestamp: 1, mocked: true });
    expect(f.mocked).toBe(true);
  });
});
