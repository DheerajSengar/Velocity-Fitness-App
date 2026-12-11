import type { GpsPoint } from '@fitness/geo-engine';
import type { ActivityType } from '../tracking/types';

/**
 * SYNTHETIC TEST DATA for exercising the Routes and Territories screens without walking.
 * Nothing here is real: every id starts with DEMO_PREFIX so it can always be told apart and removed,
 * and "other players" below are invented names with invented territory shapes.
 */
export const DEMO_PREFIX = 'demo-';

export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

export interface DemoSession {
  readonly id: string;
  readonly activity: ActivityType;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly points: GpsPoint[];
}

export interface DemoTerritory {
  readonly id: string;
  readonly owner: string;
  /** Closed ring, [lng, lat]. */
  readonly ring: Array<[number, number]>;
  readonly color: string;
}

type XY = readonly [number, number];

const M_PER_DEG_LAT = 111_320;

function toLatLng(center: LatLng, x: number, y: number): LatLng {
  return { lat: center.lat + y / M_PER_DEG_LAT, lng: center.lng + x / (M_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180)) };
}

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One fix per second along the waypoints at constant speed, with seeded position noise and a plausible accuracy. */
function walk(center: LatLng, waypoints: readonly XY[], speedMps: number, startTime: number, seed: number, noiseM = 1.2): GpsPoint[] {
  const rand = prng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
  const out: GpsPoint[] = [];
  let t = 0;
  let carry = 0;
  const emit = (x: number, y: number) => {
    const p = toLatLng(center, x + gauss() * noiseM, y + gauss() * noiseM);
    out.push({ lat: p.lat, lng: p.lng, timestamp: startTime + t * 1000, accuracy: 4 + Math.round(rand() * 4), speed: speedMps });
  };
  emit(waypoints[0]![0], waypoints[0]![1]);
  for (let i = 1; i < waypoints.length; i++) {
    const [x0, y0] = waypoints[i - 1]!;
    const [x1, y1] = waypoints[i]!;
    const len = Math.hypot(x1 - x0, y1 - y0);
    let pos = speedMps - carry;
    while (pos <= len) {
      t += 1;
      const f = pos / len;
      emit(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f);
      pos += speedMps;
    }
    carry = len - (pos - speedMps);
  }
  return out;
}

const HOUR = 3_600_000;

/** Four routes around `center`: a walked loop, an L-shaped run loop, an out-and-back (no loop), and a big walked loop. */
export function generateDemoSessions(center: LatLng, now: number): DemoSession[] {
  const defs: Array<{ id: string; activity: ActivityType; agoH: number; speed: number; seed: number; path: XY[] }> = [
    { id: 'walk-loop', activity: 'walking', agoH: 26, speed: 1.4, seed: 11, path: [[0, 0], [140, 0], [140, 110], [0, 110], [0, 0]] },
    { id: 'run-loop', activity: 'running', agoH: 50, speed: 2.8, seed: 12, path: [[220, -40], [420, -40], [420, 60], [340, 60], [340, 110], [220, 110], [220, -40]] },
    { id: 'out-and-back', activity: 'walking', agoH: 74, speed: 1.5, seed: 13, path: [[0, 160], [0, 400], [0, 160]] },
    { id: 'big-walk', activity: 'walking', agoH: 98, speed: 1.5, seed: 14, path: [[-330, 0], [-170, 0], [-170, 160], [-330, 160], [-330, 0]] },
  ];
  return defs.map((d) => {
    const startedAt = now - d.agoH * HOUR;
    const points = walk(center, d.path, d.speed, startedAt, d.seed);
    return { id: DEMO_PREFIX + d.id, activity: d.activity, startedAt, endedAt: points[points.length - 1]!.timestamp, points };
  });
}

/** Invented neighbours' territories, placed beside (not on top of) the demo routes above. */
export function generateDemoTerritories(center: LatLng): DemoTerritory[] {
  const defs: Array<{ id: string; owner: string; color: string; xy: XY[] }> = [
    { id: 'aarav', owner: 'Demo · Aarav', color: '#E08A2F', xy: [[150, 140], [330, 140], [350, 260], [190, 300], [140, 230]] },
    { id: 'meera', owner: 'Demo · Meera', color: '#8A4FD6', xy: [[-340, -200], [-120, -190], [-90, -60], [-260, -40], [-350, -110]] },
    { id: 'kabir', owner: 'Demo · Kabir', color: '#2FB5A0', xy: [[450, -120], [640, -100], [660, 60], [500, 90]] },
    { id: 'zoya', owner: 'Demo · Zoya', color: '#D64F8A', xy: [[-100, -330], [100, -300], [80, -180], [-110, -200]] },
  ];
  return defs.map((d) => {
    const ring = d.xy.map(([x, y]) => {
      const p = toLatLng(center, x, y);
      return [p.lng, p.lat] as [number, number];
    });
    ring.push(ring[0]!);
    return { id: DEMO_PREFIX + d.id, owner: d.owner, ring, color: d.color };
  });
}

export function isDemoId(id: string): boolean {
  return id.startsWith(DEMO_PREFIX);
}
