import type { RouteSummary } from '../routes/routeSummary';

export type Units = 'km' | 'mi';

const M_PER_MI = 1609.344;

export function distanceValue(m: number, units: Units): string {
  return (units === 'mi' ? m / M_PER_MI : m / 1000).toFixed(2);
}

export function distanceUnit(units: Units): string {
  return units === 'mi' ? 'MI' : 'KM';
}

/** `mps` is metres per second. */
export function speedValue(mps: number, units: Units): string {
  return (units === 'mi' ? (mps * 3.6) / 1.609344 : mps * 3.6).toFixed(1);
}

export function speedUnit(units: Units): string {
  return units === 'mi' ? 'MPH' : 'KM/H';
}

export const MAX_NAME_LENGTH = 30;
export const DEFAULT_NAME = 'Player';

/** Cleans a display name: control characters out, whitespace collapsed, length capped. Empty becomes the default. */
export function sanitizeName(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  return cleaned === '' ? DEFAULT_NAME : cleaned;
}

export function initials(name: string): string {
  const parts = sanitizeName(name).split(' ').filter(Boolean);
  const letters = parts.length >= 2 ? parts[0]![0]! + parts[parts.length - 1]![0]! : parts[0]!.slice(0, 2);
  return letters.toUpperCase();
}

/** A stable avatar colour per name, from a fixed set that keeps white initials readable. */
const AVATAR_COLORS = ['#4169E1', '#7B4FD6', '#2B8CC4', '#C2549B', '#D17A2A', '#2E9C86'];
export function avatarColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

/** Colour of a player's land and routes on maps. The app's own accent is reserved for the person using it. */
export function playerColor(name: string, mine: boolean): string {
  if (mine) return AVATAR_COLORS[0]!;
  const c = avatarColor(name);
  return c === AVATAR_COLORS[0] ? '#D14B4B' : c;
}

export interface LifetimeStats {
  readonly routes: number;
  readonly walks: number;
  readonly runs: number;
  readonly distanceM: number;
  readonly movingS: number;
  readonly loops: number;
  readonly bestLoopM2: number;
  readonly totalLoopM2: number;
}

/** Totals over finished routes, from local data. Demo routes are excluded so they never inflate real stats. */
export function lifetimeStats(routes: readonly RouteSummary[]): LifetimeStats {
  const real = routes.filter((r) => !r.id.startsWith('demo-'));
  let loops = 0;
  let best = 0;
  let total = 0;
  for (const r of real) {
    if (!r.eligible) continue;
    for (const l of r.loops) {
      loops += 1;
      total += l.areaM2;
      best = Math.max(best, l.areaM2);
    }
  }
  return {
    routes: real.length,
    walks: real.filter((r) => r.activity === 'walking').length,
    runs: real.filter((r) => r.activity === 'running').length,
    distanceM: real.reduce((s, r) => s + r.distanceM, 0),
    movingS: real.reduce((s, r) => s + r.durationS, 0),
    loops,
    bestLoopM2: best,
    totalLoopM2: total,
  };
}