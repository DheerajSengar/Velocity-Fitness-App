import { LocalProjection, douglasPeucker, haversineM } from './geometry.js';
import { DEFAULT_GAME_RULES, type ActivityType, type GameRules } from './gameRules.js';
import type {
  GpsPoint,
  ReasonSeverity,
  RouteStats,
  RouteStatus,
  RouteValidationResult,
  ValidationReason,
} from './types.js';

const SEVERITY_TO_STATUS: ReadonlyArray<readonly [ReasonSeverity, RouteStatus]> = [
  ['reject', 'invalid'],
  ['suspicious', 'suspicious'],
  ['verify', 'needs_verification'],
  ['incomplete', 'incomplete'],
];

function emptyStats(rawPoints: number): RouteStats {
  return {
    rawPoints,
    keptPoints: 0,
    malformedDropped: 0,
    reordered: 0,
    duplicateTimestampsDropped: 0,
    lowAccuracyDropped: 0,
    missingAccuracy: 0,
    mockedPoints: 0,
    duplicateLocationsDropped: 0,
    outliersDropped: 0,
    gapCount: 0,
    gapSeconds: 0,
    distanceM: 0,
    durationS: 0,
    avgSpeedMps: 0,
  };
}

/**
 * Route length measured on the Douglas-Peucker simplified path. Raw point-to-point length counts GPS
 * jitter as movement (a phone jiggling in place would "walk"), so jitter below the tolerance is ignored.
 */
function simplifiedLengthM(points: readonly GpsPoint[], toleranceM: number): number {
  if (points.length < 2) return 0;
  const lat0 = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const lng0 = points.reduce((s, p) => s + p.lng, 0) / points.length;
  const proj = new LocalProjection(lat0, lng0);
  const kept = douglasPeucker(points.map((p) => proj.toXY(p)), toleranceM);
  let total = 0;
  for (let i = 1; i < kept.length; i++) total += haversineM(points[kept[i - 1]!]!, points[kept[i]!]!);
  return total;
}

/**
 * Accuracy-adjusted speed between `p` and the most recent point in `history[0..end)` that is at least
 * `windowMs` earlier. Null when the history is too short to span the window.
 */
function windowedSpeed(history: readonly GpsPoint[], end: number, p: GpsPoint, windowMs: number): number | null {
  for (let k = end - 1; k >= 0; k--) {
    const a = history[k]!;
    if (p.timestamp - a.timestamp >= windowMs) {
      const dtS = (p.timestamp - a.timestamp) / 1000;
      return Math.max(0, haversineM(a, p) - (a.accuracy ?? 0) - (p.accuracy ?? 0)) / dtS;
    }
  }
  return null;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Converts one untrusted value into a GpsPoint, or null if it cannot be trusted structurally. */
function sanitizePoint(raw: unknown): GpsPoint | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const { lat, lng, timestamp } = r;
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng) || !isFiniteNumber(timestamp)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null; // "null island": a common bogus default fix
  if (timestamp <= 0) return null;
  const optional = (v: unknown): number | undefined => (isFiniteNumber(v) ? v : undefined);
  const accuracy = optional(r.accuracy);
  return {
    lat,
    lng,
    timestamp,
    ...(accuracy !== undefined && accuracy >= 0 ? { accuracy } : {}),
    ...(optional(r.speed) !== undefined ? { speed: optional(r.speed)! } : {}),
    ...(optional(r.altitude) !== undefined ? { altitude: optional(r.altitude)! } : {}),
    ...(optional(r.heading) !== undefined ? { heading: optional(r.heading)! } : {}),
    ...(r.mocked === true ? { mocked: true } : {}),
  };
}

/**
 * Deterministic, multi-stage validation of an untrusted GPS route.
 *
 * Stages: size cap -> sanitize -> chronological order -> accuracy filter -> duplicate/outlier filter
 * -> gap analysis -> speed analysis -> minimum duration/distance.
 *
 * Isolated glitches (a bad fix, a short accuracy dip) are dropped and counted rather than failing the
 * route, so genuine users are not punished for temporary GPS degradation. Only sustained or
 * widespread problems change the status.
 *
 * Speed checks subtract the reported accuracy of both fixes from the measured distance, because jitter
 * between two noisy fixes is not real movement. A spoofer can exploit this by reporting poor accuracy,
 * but the gain is bounded by the accuracy cap (gps.maxHorizontalAccuracyM) per segment.
 */
export function validateRoute(
  raw: readonly unknown[],
  activity: ActivityType,
  rules: GameRules = DEFAULT_GAME_RULES,
): RouteValidationResult {
  const reasons: ValidationReason[] = [];
  const add = (
    code: string,
    severity: ReasonSeverity,
    message: string,
    details?: Record<string, number | string>,
  ): void => {
    reasons.push({ code, severity, message, ...(details ? { details } : {}) });
  };
  const stats = emptyStats(Array.isArray(raw) ? raw.length : 0);
  const finish = (points: readonly GpsPoint[]): RouteValidationResult => {
    let status: RouteStatus = 'valid';
    for (const [severity, mapped] of SEVERITY_TO_STATUS) {
      if (reasons.some((r) => r.severity === severity)) {
        status = mapped;
        break;
      }
    }
    return { status, reasons, stats, points };
  };

  const { gps, session } = rules;
  const act = rules.activities[activity];

  if (!Array.isArray(raw)) {
    add('malformed_payload', 'reject', 'Route must be an array of points');
    return finish([]);
  }
  if (raw.length > gps.maxPoints) {
    add('too_many_points', 'reject', `Route has ${raw.length} points; the limit is ${gps.maxPoints}`, {
      points: raw.length,
      limit: gps.maxPoints,
    });
    return finish([]);
  }

  // 1. Sanitize untrusted input.
  const sanitized: GpsPoint[] = [];
  for (const item of raw) {
    const point = sanitizePoint(item);
    if (point) sanitized.push(point);
    else stats.malformedDropped++;
  }
  if (raw.length > 0 && stats.malformedDropped / raw.length > gps.maxOutlierFraction) {
    add('too_many_malformed_points', 'reject', 'Too many points had invalid coordinates or timestamps', {
      malformed: stats.malformedDropped,
      total: raw.length,
    });
    return finish([]);
  }
  if (stats.malformedDropped > 0) {
    add('malformed_points_dropped', 'info', `Dropped ${stats.malformedDropped} malformed point(s)`);
  }

  // 2. Chronological order. Stable sort keeps the result deterministic for equal timestamps.
  for (let i = 1; i < sanitized.length; i++) {
    if (sanitized[i]!.timestamp < sanitized[i - 1]!.timestamp) stats.reordered++;
  }
  if (stats.reordered > 0) add('points_reordered', 'info', `Re-ordered ${stats.reordered} out-of-order point(s)`);
  const ordered = sanitized
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.timestamp - b.p.timestamp || a.i - b.i)
    .map((e) => e.p);

  const unique: GpsPoint[] = [];
  for (const p of ordered) {
    if (unique.length > 0 && unique[unique.length - 1]!.timestamp === p.timestamp) {
      stats.duplicateTimestampsDropped++;
    } else {
      unique.push(p);
    }
  }

  // Mock-location providers are the commonest spoofing route on Android. The flag is client-reported
  // (a rooted device or modified app can hide it), so it is a cheap signal, not proof of honesty.
  stats.mockedPoints = unique.filter((p) => p.mocked === true).length;
  if (stats.mockedPoints > 0) {
    add('mock_location_reported', 'suspicious', 'The device reported mock-location fixes', { mocked: stats.mockedPoints });
  }

  // 3. Accuracy filter.
  const usable: GpsPoint[] = [];
  for (const p of unique) {
    if (p.accuracy === undefined) {
      stats.missingAccuracy++;
      usable.push(p);
    } else if (p.accuracy > gps.maxHorizontalAccuracyM) {
      stats.lowAccuracyDropped++;
    } else {
      usable.push(p);
    }
  }
  if (unique.length > 0 && stats.lowAccuracyDropped / unique.length > gps.maxLowAccuracyFraction) {
    add('poor_gps_quality', 'verify', 'A large share of points had poor GPS accuracy', {
      dropped: stats.lowAccuracyDropped,
      total: unique.length,
    });
  }
  if (unique.length > 0 && stats.missingAccuracy / unique.length > gps.maxOutlierFraction) {
    add('missing_accuracy', 'verify', 'Many points did not report GPS accuracy', { missing: stats.missingAccuracy });
  }

  // 4. Gap analysis on usable points. Measured before the duplicate filter so that standing still
  //    (points keep arriving) is not mistaken for signal loss.
  if (usable.length >= 2) {
    const spanS = (usable[usable.length - 1]!.timestamp - usable[0]!.timestamp) / 1000;
    for (let i = 1; i < usable.length; i++) {
      const dtS = (usable[i]!.timestamp - usable[i - 1]!.timestamp) / 1000;
      if (dtS > gps.maxGapSeconds) {
        stats.gapCount++;
        stats.gapSeconds += dtS;
      }
    }
    if (stats.gapCount > 0) {
      add('gps_gaps', 'info', `${stats.gapCount} GPS gap(s) totalling ${Math.round(stats.gapSeconds)} s`);
      if (spanS > 0 && stats.gapSeconds / spanS > gps.maxGapFraction) {
        add('excessive_gps_gaps', 'verify', 'GPS signal was missing for too much of the activity', {
          gapSeconds: Math.round(stats.gapSeconds),
          spanSeconds: Math.round(spanS),
        });
      }
    }
  }

  // 5. Duplicate-location and impossible-jump filter, compared against the last kept point.
  const kept: GpsPoint[] = [];
  let consecutiveOutliers = 0;
  for (const p of usable) {
    const last = kept[kept.length - 1];
    if (!last) {
      kept.push(p);
      continue;
    }
    const d = haversineM(last, p);
    if (d < gps.minPointSpacingM) {
      stats.duplicateLocationsDropped++;
      continue;
    }
    const dtS = (p.timestamp - last.timestamp) / 1000;
    const allowance = (last.accuracy ?? 0) + (p.accuracy ?? 0);
    const immediateSpeed = Math.max(0, d - allowance) / dtS;
    const sustainedSpeed = windowedSpeed(kept, kept.length, p, gps.speedWindowSeconds * 1000) ?? 0;
    const effectiveSpeed = Math.max(immediateSpeed, sustainedSpeed);
    if (effectiveSpeed > act.maxSpeedMps) {
      consecutiveOutliers++;
      stats.outliersDropped++;
      if (consecutiveOutliers > gps.maxConsecutiveOutliers) {
        if (kept.length === 1) {
          // The very first fix was the bad one: re-anchor on the current point instead of failing.
          kept[0] = p;
          consecutiveOutliers = 0;
          stats.outliersDropped -= gps.maxConsecutiveOutliers + 1;
          add('start_point_replaced', 'info', 'The first fix was inconsistent with later movement and was replaced');
          continue;
        }
        add('impossible_jump', 'reject', `Movement exceeded the ${activity} speed limit and did not recover`, {
          speedMps: Math.round(effectiveSpeed * 10) / 10,
          limitMps: act.maxSpeedMps,
        });
        return finish([]);
      }
      continue;
    }
    consecutiveOutliers = 0;
    kept.push(p);
  }
  if (usable.length > 0 && stats.outliersDropped / usable.length > gps.maxOutlierFraction) {
    add('excessive_outliers', 'suspicious', 'Too many points implied impossible movement', {
      outliers: stats.outliersDropped,
      total: usable.length,
    });
  }

  // 6. Distance, duration and speed profile of the cleaned route.
  stats.keptPoints = kept.length;
  let suspiciousDistanceM = 0;
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1]!;
    const b = kept[i]!;
    const d = haversineM(a, b);
    const dtS = (b.timestamp - a.timestamp) / 1000;
    const immediate = Math.max(0, d - (a.accuracy ?? 0) - (b.accuracy ?? 0)) / dtS;
    const sustained = windowedSpeed(kept, i, b, gps.speedWindowSeconds * 1000) ?? 0;
    if (Math.max(immediate, sustained) > act.suspiciousSpeedMps) suspiciousDistanceM += d;
  }
  stats.distanceM = simplifiedLengthM(kept, rules.loop.simplifyToleranceM);
  if (kept.length >= 2) {
    stats.durationS = (kept[kept.length - 1]!.timestamp - kept[0]!.timestamp) / 1000;
    stats.avgSpeedMps = stats.durationS > 0 ? stats.distanceM / stats.durationS : 0;
  }
  if (stats.distanceM > 0 && suspiciousDistanceM / stats.distanceM > gps.suspiciousDistanceFraction) {
    add('sustained_high_speed', 'suspicious', `Sustained speed above what is typical for ${activity}`, {
      suspiciousDistanceM: Math.round(suspiciousDistanceM),
      distanceM: Math.round(stats.distanceM),
    });
  }

  // 7. Minimums: the route may be genuine but not yet capture-worthy.
  if (kept.length < 3) {
    add('insufficient_points', 'incomplete', 'Not enough usable GPS points to form a route', { points: kept.length });
  } else {
    if (stats.durationS < session.minDurationSeconds) {
      add('too_short_duration', 'incomplete', `Activity shorter than ${session.minDurationSeconds} s`, {
        durationS: Math.round(stats.durationS),
      });
    }
    if (stats.distanceM < act.minRouteDistanceM) {
      add('too_short_distance', 'incomplete', `Route shorter than ${act.minRouteDistanceM} m for ${activity}`, {
        distanceM: Math.round(stats.distanceM),
      });
    }
  }

  return finish(kept);
}
