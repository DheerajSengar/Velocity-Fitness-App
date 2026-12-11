export type ActivityType = 'walking' | 'running' | 'cycling';

export interface ActivityRules {
  /** Fastest plausible sustained speed (m/s). Above this a segment is an impossible jump. */
  readonly maxSpeedMps: number;
  /** Speed (m/s) above which a segment is only suspicious, not rejected. Must be <= maxSpeedMps. */
  readonly suspiciousSpeedMps: number;
  /** Minimum total validated route distance (m) for a capture. */
  readonly minRouteDistanceM: number;
  /** Minimum enclosed loop area (m2, geodesic) for a capture. */
  readonly minEnclosedAreaM2: number;
}

export interface GameRules {
  readonly activities: Readonly<Record<ActivityType, ActivityRules>>;
  readonly gps: {
    /** Points with horizontal accuracy worse than this (m) are dropped, not fatal. */
    readonly maxHorizontalAccuracyM: number;
    /** A time gap longer than this (s) between points counts as a GPS gap. */
    readonly maxGapSeconds: number;
    /** Fraction of the route allowed to sit inside GPS gaps before verification is required. */
    readonly maxGapFraction: number;
    /** Points closer than this (m) to the previous kept point are treated as duplicates. */
    readonly minPointSpacingM: number;
    /** Hard cap on submitted points per route; larger submissions are rejected outright. */
    readonly maxPoints: number;
    /**
     * Speed is also measured over at least this many seconds. Per-fix accuracy allowances hide fast
     * movement between two fixes taken a second apart, but not over a longer window.
     */
    readonly speedWindowSeconds: number;
    /** More consecutive impossible-speed points than this means real movement, not a GPS glitch. */
    readonly maxConsecutiveOutliers: number;
    /** Fraction of points dropped as outliers/malformed above which the route is rejected or suspicious. */
    readonly maxOutlierFraction: number;
    /** Fraction of route distance travelled above suspiciousSpeedMps that makes a route suspicious. */
    readonly suspiciousDistanceFraction: number;
    /** Fraction of points dropped for poor accuracy above which the route needs verification. */
    readonly maxLowAccuracyFraction: number;
  };
  readonly session: {
    readonly minDurationSeconds: number;
  };
  readonly loop: {
    /** End point within this distance (m) of an earlier point closes the loop. */
    readonly closureToleranceM: number;
    /** Simplification tolerance (m) applied before loop detection. */
    readonly simplifyToleranceM: number;
    /**
     * Minimum isoperimetric quotient 4*pi*area/perimeter^2 (circle = 1, square = 0.785).
     * Rejects thin out-and-back "loops" whose area comes only from GPS width.
     */
    readonly minCompactness: number;
  };
  readonly territory: {
    /**
     * Enemy territory is captured when intersectionArea / enemyTerritoryArea >= this value (inclusive).
     * Initial balancing default, not a permanent rule.
     */
    readonly takeoverMinOverlapFraction: number;
    /**
     * Numerical-robustness only: polygon fragments smaller than this (m2) left over from a cut are
     * discarded and the discard is recorded in history. Not a gameplay rule.
     */
    readonly minFragmentAreaM2: number;
    /** Concurrency lock grid: cell size in degrees (0.01 is roughly 1.1 km). Engineering setting, not gameplay. */
    readonly lockCellDegrees: number;
    /** A capture needing more lock cells than this is rejected as too large. */
    readonly maxLockCells: number;
  };
}

/**
 * Initial balancing defaults, not permanent rules. Takeover threshold and per-activity minimums are
 * product-approved starting values; GPS thresholds are engineering estimates to tune with real traces.
 */
export const DEFAULT_GAME_RULES: GameRules = {
  activities: {
    walking: { maxSpeedMps: 3.5, suspiciousSpeedMps: 2.8, minRouteDistanceM: 300, minEnclosedAreaM2: 2500 },
    running: { maxSpeedMps: 8.5, suspiciousSpeedMps: 6.5, minRouteDistanceM: 300, minEnclosedAreaM2: 2500 },
    cycling: { maxSpeedMps: 18, suspiciousSpeedMps: 14, minRouteDistanceM: 500, minEnclosedAreaM2: 5000 },
  },
  gps: {
    maxHorizontalAccuracyM: 30,
    maxGapSeconds: 20,
    maxGapFraction: 0.2,
    minPointSpacingM: 2,
    maxPoints: 20_000,
    speedWindowSeconds: 20,
    maxConsecutiveOutliers: 3,
    maxOutlierFraction: 0.1,
    suspiciousDistanceFraction: 0.2,
    maxLowAccuracyFraction: 0.5,
  },
  session: { minDurationSeconds: 120 },
  loop: {
    closureToleranceM: 25,
    simplifyToleranceM: 3,
    minCompactness: 0.1,
  },
  territory: { takeoverMinOverlapFraction: 0.5, minFragmentAreaM2: 1, lockCellDegrees: 0.01, maxLockCells: 400 },
};

/** Returns an error message for an internally inconsistent rule set, or null if valid. */
export function validateGameRules(rules: GameRules): string | null {
  for (const [type, a] of Object.entries(rules.activities)) {
    if (a.suspiciousSpeedMps > a.maxSpeedMps) return `${type}: suspiciousSpeedMps exceeds maxSpeedMps`;
    if (a.maxSpeedMps <= 0) return `${type}: maxSpeedMps must be positive`;
    if (a.minRouteDistanceM <= 0 || a.minEnclosedAreaM2 <= 0) return `${type}: minimums must be positive`;
  }
  const f = rules.territory.takeoverMinOverlapFraction;
  if (f <= 0 || f > 1) return 'territory.takeoverMinOverlapFraction must be in (0, 1]';
  if (rules.territory.lockCellDegrees <= 0 || rules.territory.maxLockCells < 1) return 'territory lock grid settings must be positive';
  if (rules.territory.minFragmentAreaM2 < 0) return 'territory.minFragmentAreaM2 must not be negative';
  if (rules.loop.closureToleranceM <= 0) return 'loop.closureToleranceM must be positive';
  for (const key of ['maxGapFraction', 'maxOutlierFraction', 'suspiciousDistanceFraction', 'maxLowAccuracyFraction'] as const) {
    if (rules.gps[key] < 0 || rules.gps[key] > 1) return `gps.${key} must be in [0, 1]`;
  }
  if (rules.gps.speedWindowSeconds <= 0) return 'gps.speedWindowSeconds must be positive';
  if (rules.gps.maxPoints < 2) return 'gps.maxPoints must be at least 2';
  if (rules.gps.maxConsecutiveOutliers < 0) return 'gps.maxConsecutiveOutliers must not be negative';
  if (rules.loop.minCompactness < 0 || rules.loop.minCompactness > 1) return 'loop.minCompactness must be in [0, 1]';
  return null;
}

