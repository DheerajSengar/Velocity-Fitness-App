import type { GpsPoint } from '@fitness/geo-engine';
import type { RawFix } from './types';

/** Structural subset of expo-location's LocationObject, so this module has no runtime dependency on it. */
export interface LocationLike {
  readonly coords: {
    readonly latitude: number;
    readonly longitude: number;
    readonly altitude: number | null;
    readonly accuracy: number | null;
    readonly speed: number | null;
    readonly heading: number | null;
  };
  readonly timestamp: number;
  readonly mocked?: boolean;
}

export function locationToFix(loc: LocationLike): RawFix {
  return {
    latitude: loc.coords.latitude,
    longitude: loc.coords.longitude,
    timestamp: loc.timestamp,
    accuracy: loc.coords.accuracy,
    speed: loc.coords.speed,
    altitude: loc.coords.altitude,
    heading: loc.coords.heading,
    mocked: loc.mocked === true,
  };
}

export type FixRejection = 'malformed' | 'out_of_order' | 'duplicate_timestamp';

export type FixDecision = { readonly ok: true; readonly point: GpsPoint } | { readonly ok: false; readonly reason: FixRejection };

/** OS "unknown" values are negative or NaN: treat as absent rather than as a real measurement. */
function optionalNonNegative(v: number | null): number | undefined {
  return v !== null && Number.isFinite(v) && v >= 0 ? v : undefined;
}

function optionalFinite(v: number | null): number | undefined {
  return v !== null && Number.isFinite(v) ? v : undefined;
}

/**
 * Storage policy: keep every structurally valid, strictly time-ordered fix. Low accuracy and stationary
 * fixes are deliberately KEPT: the server needs them for gap analysis and for the poor-GPS-quality ratio,
 * and silently discarding them on the device would hide exactly the evidence it uses to judge the route.
 */
export function decideFix(fix: RawFix, lastTimestamp: number | null): FixDecision {
  const { latitude, longitude, timestamp } = fix;
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(timestamp) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180 ||
    timestamp <= 0
  ) {
    return { ok: false, reason: 'malformed' };
  }
  // A (0,0) fix is the classic "no position yet" sentinel on some Android providers.
  if (latitude === 0 && longitude === 0) return { ok: false, reason: 'malformed' };
  if (lastTimestamp !== null) {
    if (timestamp === lastTimestamp) return { ok: false, reason: 'duplicate_timestamp' };
    if (timestamp < lastTimestamp) return { ok: false, reason: 'out_of_order' };
  }
  const point: GpsPoint = {
    lat: latitude,
    lng: longitude,
    timestamp,
    ...(optionalNonNegative(fix.accuracy) !== undefined && { accuracy: optionalNonNegative(fix.accuracy) }),
    ...(optionalNonNegative(fix.speed) !== undefined && { speed: optionalNonNegative(fix.speed) }),
    ...(optionalFinite(fix.altitude) !== undefined && { altitude: optionalFinite(fix.altitude) }),
    ...(optionalNonNegative(fix.heading) !== undefined && { heading: optionalNonNegative(fix.heading) }),
    ...(fix.mocked && { mocked: true }),
  };
  return { ok: true, point };
}
