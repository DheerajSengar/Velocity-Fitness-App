import { analyzeRoute, type ActivityType, type DetectedLoop, type GpsPoint } from '@fitness/geo-engine';

export interface LiveArea {
  readonly areaM2: number;
  readonly loops: readonly DetectedLoop[];
}

export const NO_AREA: LiveArea = { areaM2: 0, loops: [] };

/**
 * Local ESTIMATE of enclosed area for the live readout, using the same engine the server runs. It does not
 * mean territory was captured: capture happens server-side, after validation and against current ownership.
 */
export function estimateLiveArea(points: readonly GpsPoint[], activity: ActivityType): LiveArea {
  if (points.length < 10) return NO_AREA;
  const { loopDetection } = analyzeRoute(points, activity);
  const loops = loopDetection.loops;
  return { areaM2: loops.reduce((sum, l) => sum + l.areaM2, 0), loops };
}