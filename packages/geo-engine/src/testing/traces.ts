import { EARTH_RADIUS_M } from '../geometry.js';

/** Deterministic PRNG so tests never flake. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export const ORIGIN = { lat: 28.6139, lng: 77.209 };
export const T0 = Date.UTC(2026, 0, 1, 6, 0, 0);

export interface TraceOptions {
  /** Waypoints in metres east/north of ORIGIN. */
  waypoints: ReadonlyArray<readonly [number, number]>;
  speedMps?: number;
  intervalS?: number;
  /** Std-dev of position noise in metres. */
  noiseM?: number;
  /** Reported accuracy; null omits the field. */
  accuracy?: number | null;
  seed?: number;
  startTime?: number;
}

export interface TracePoint {
  lat: number;
  lng: number;
  timestamp: number;
  accuracy?: number;
}

export function metersToLatLng(x: number, y: number): { lat: number; lng: number } {
  const deg = 180 / Math.PI;
  return {
    lat: ORIGIN.lat + (y / EARTH_RADIUS_M) * deg,
    lng: ORIGIN.lng + (x / (EARTH_RADIUS_M * Math.cos((ORIGIN.lat * Math.PI) / 180))) * deg,
  };
}

/** Samples a polyline at a constant speed, adding seeded Gaussian noise. */
export function makeTrace(opts: TraceOptions): TracePoint[] {
  const speed = opts.speedMps ?? 1.4;
  const interval = opts.intervalS ?? 1;
  const noise = opts.noiseM ?? 0;
  const accuracy = opts.accuracy === undefined ? 5 : opts.accuracy;
  const rand = mulberry32(opts.seed ?? 1);
  const start = opts.startTime ?? T0;
  const out: TracePoint[] = [];

  const emit = (x: number, y: number, tS: number): void => {
    const nx = x + (noise > 0 ? gaussian(rand) * noise : 0);
    const ny = y + (noise > 0 ? gaussian(rand) * noise : 0);
    const { lat, lng } = metersToLatLng(nx, ny);
    out.push({ lat, lng, timestamp: start + Math.round(tS * 1000), ...(accuracy === null ? {} : { accuracy }) });
  };

  const step = speed * interval;
  let t = 0;
  let carry = 0; // distance already travelled toward the next sample
  const wp = opts.waypoints;
  emit(wp[0]![0], wp[0]![1], t);
  for (let i = 1; i < wp.length; i++) {
    const [x0, y0] = wp[i - 1]!;
    const [x1, y1] = wp[i]!;
    const len = Math.hypot(x1 - x0, y1 - y0);
    let pos = step - carry;
    while (pos <= len) {
      t += interval;
      const f = len === 0 ? 0 : pos / len;
      emit(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, t);
      pos += step;
    }
    carry = len - (pos - step);
  }
  return out;
}

/** Axis-aligned square starting and ending at (x, y), counter-clockwise. */
export function squareWaypoints(x: number, y: number, size: number): Array<[number, number]> {
  return [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
    [x, y],
  ];
}
