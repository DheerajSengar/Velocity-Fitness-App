import { DEFAULT_GAME_RULES, haversineM, type ActivityType, type GpsPoint } from '@fitness/geo-engine';
import { TRACKING_CONFIG } from './trackingConfig';

export type GpsQuality = 'good' | 'fair' | 'poor' | 'searching';

export interface LiveSnapshot {
  /** Approximate distance for on-screen feedback. The server recomputes it authoritatively. */
  readonly distanceM: number;
  /** [lng, lat] vertices of the line drawn on the map. */
  readonly line: ReadonlyArray<readonly [number, number]>;
  readonly lastPoint: GpsPoint | null;
  readonly storedPoints: number;
  /** Current speed in m/s (0 when standing still or unknown). */
  readonly speedMps: number;
}

/**
 * Display-only accumulator for the live map line and distance. It filters aggressively to look right
 * on screen (poor accuracy, jitter, impossible jumps) while the stored route stays unfiltered.
 */
export class LiveTrack {
  private line: Array<readonly [number, number]> = [];
  private anchor: GpsPoint | null = null;
  private last: GpsPoint | null = null;
  private distance = 0;
  private stored = 0;
  private consecutiveJumps = 0;
  private prev: GpsPoint | null = null;
  private speed = 0;

  constructor(private readonly activity: ActivityType) {}

  static fromPoints(activity: ActivityType, points: readonly GpsPoint[]): LiveTrack {
    const t = new LiveTrack(activity);
    for (const p of points) t.add(p);
    return t;
  }

  add(p: GpsPoint): void {
    this.stored += 1;
    this.speed = estimateSpeedMps(this.prev, p, this.activity);
    this.prev = p;
    this.last = p;
    if (p.accuracy !== undefined && p.accuracy > TRACKING_CONFIG.displayMaxAccuracyM) return;

    if (this.anchor === null) {
      this.anchor = p;
      this.line.push([p.lng, p.lat]);
      return;
    }
    const d = haversineM(this.anchor, p);
    // Within the noise floor of the last drawn point: GPS jitter while standing still.
    const noise = Math.max(TRACKING_CONFIG.displayMinSpacingM, (p.accuracy ?? 0) / 2);
    if (d < noise) return;

    const dt = (p.timestamp - this.anchor.timestamp) / 1000;
    const maxSpeed = DEFAULT_GAME_RULES.activities[this.activity].maxSpeedMps;
    // Allow the position uncertainty of both fixes when judging whether the jump is physically possible.
    const slack = (p.accuracy ?? 0) + (this.anchor.accuracy ?? 0);
    if (dt > 0 && Math.max(0, d - slack) / dt > maxSpeed) {
      this.consecutiveJumps += 1;
      if (this.consecutiveJumps < TRACKING_CONFIG.displayMaxConsecutiveJumps) return;
      // Several fixes in a row agree on the new place: trust it and restart the line there without adding distance.
      this.consecutiveJumps = 0;
      this.anchor = p;
      this.line.push([p.lng, p.lat]);
      return;
    }
    this.consecutiveJumps = 0;
    this.distance += d;
    this.anchor = p;
    this.line.push([p.lng, p.lat]);
  }

  snapshot(): LiveSnapshot {
    return { distanceM: this.distance, line: this.line.slice(), lastPoint: this.last, storedPoints: this.stored, speedMps: this.speed };
  }
}

export function gpsQuality(last: GpsPoint | null, now: number): GpsQuality {
  if (last === null || now - last.timestamp > TRACKING_CONFIG.gpsStaleAfterMs) return 'searching';
  const acc = last.accuracy;
  if (acc === undefined) return 'fair';
  if (acc <= 15) return 'good';
  if (acc <= TRACKING_CONFIG.displayMaxAccuracyM) return 'fair';
  return 'poor';
}

/**
 * Speed for the on-screen readout. Prefers the OS-reported speed; otherwise derives it from the last two fixes.
 * Movement inside the GPS noise floor reads as 0, so a stationary user doesn't show a jittering 1-2 km/h.
 */
export function estimateSpeedMps(prev: GpsPoint | null, p: GpsPoint, activity: ActivityType): number {
  const max = DEFAULT_GAME_RULES.activities[activity].maxSpeedMps;
  if (p.speed !== undefined) return p.speed < 0.3 ? 0 : Math.min(p.speed, max);
  if (!prev) return 0;
  const dt = (p.timestamp - prev.timestamp) / 1000;
  if (dt <= 0 || dt > 10) return 0;
  const d = haversineM(prev, p);
  if (d < Math.max(TRACKING_CONFIG.displayMinSpacingM, (p.accuracy ?? 0) / 2)) return 0;
  const v = d / dt;
  return v > max ? 0 : v;
}