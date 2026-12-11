/** A sanitized GPS fix. `timestamp` is epoch milliseconds (UTC). */
export interface GpsPoint {
  readonly lat: number;
  readonly lng: number;
  readonly timestamp: number;
  /** Horizontal accuracy radius in metres, when the device reported one. */
  readonly accuracy?: number;
  readonly speed?: number;
  readonly altitude?: number;
  readonly heading?: number;
  /** True when the OS reports the fix came from a mock-location provider (Android). Client-reported, so spoofable. */
  readonly mocked?: boolean;
}

export type RouteStatus = 'valid' | 'invalid' | 'incomplete' | 'suspicious' | 'needs_verification';

/** reject -> invalid, suspicious -> suspicious, verify -> needs_verification, incomplete -> incomplete, info -> no effect */
export type ReasonSeverity = 'reject' | 'suspicious' | 'verify' | 'incomplete' | 'info';

export interface ValidationReason {
  readonly code: string;
  readonly severity: ReasonSeverity;
  readonly message: string;
  readonly details?: Readonly<Record<string, number | string>>;
}

export interface RouteStats {
  rawPoints: number;
  keptPoints: number;
  malformedDropped: number;
  reordered: number;
  duplicateTimestampsDropped: number;
  lowAccuracyDropped: number;
  missingAccuracy: number;
  mockedPoints: number;
  duplicateLocationsDropped: number;
  outliersDropped: number;
  gapCount: number;
  gapSeconds: number;
  distanceM: number;
  durationS: number;
  avgSpeedMps: number;
}

export interface RouteValidationResult {
  readonly status: RouteStatus;
  readonly reasons: readonly ValidationReason[];
  readonly stats: Readonly<RouteStats>;
  /** Cleaned, chronologically ordered points. Empty when the route was rejected before cleaning. */
  readonly points: readonly GpsPoint[];
}

export interface DetectedLoop {
  /** Closed GeoJSON ring, [lng, lat], counter-clockwise, first == last. */
  readonly ring: ReadonlyArray<readonly [number, number]>;
  /** Geodesic area in square metres. */
  readonly areaM2: number;
  readonly perimeterM: number;
  /** 4*pi*area/perimeter^2 */
  readonly compactness: number;
  /** crossing: the path crossed or touched itself. proximity: the path came back within the closure tolerance. */
  readonly closure: 'crossing' | 'proximity';
  /** Indices into the cleaned point list where the loop starts and ends. */
  readonly startPointIndex: number;
  readonly endPointIndex: number;
}

export type DiscardReason = 'degenerate_ring' | 'self_intersecting_ring' | 'below_min_area' | 'degenerate_shape';

export interface DiscardedLoop {
  readonly reason: DiscardReason;
  readonly areaM2: number;
  readonly closure: 'crossing' | 'proximity';
  readonly startPointIndex: number;
  readonly endPointIndex: number;
}

export interface LoopDetectionResult {
  readonly loops: readonly DetectedLoop[];
  /** Candidate closed regions that were found but rejected (capped at 50 entries). */
  readonly discarded: readonly DiscardedLoop[];
  readonly discardedCount: number;
  readonly inputPoints: number;
  readonly simplifiedPoints: number;
}
