import { analyzeRoute, type DetectedLoop, type GpsPoint, type RouteStatus } from '@fitness/geo-engine';
import { smoothLine } from '../map/smoothLine';
import { LiveTrack } from '../tracking/liveTrack';
import type { ActivityType, SessionRecord } from '../tracking/types';

export interface RouteSummary {
  readonly id: string;
  readonly activity: ActivityType;
  readonly startedAt: number;
  /** Moving time: excludes time spent paused. */
  readonly durationS: number;
  readonly distanceM: number;
  readonly areaM2: number;
  readonly loops: readonly DetectedLoop[];
  /** [lng, lat] vertices for drawing: cleaned of jitter and jumps, then smoothed. Display only. */
  readonly line: ReadonlyArray<readonly [number, number]>;
  readonly status: RouteStatus;
  readonly eligible: boolean;
  readonly pointCount: number;
}

/**
 * Everything the Routes screen shows about one finished session, computed locally with the shared engine.
 * This is a preview: the server re-validates the raw points and alone decides whether territory is captured.
 */
export function summarizeRoute(session: SessionRecord, points: readonly GpsPoint[]): RouteSummary {
  const analysis = analyzeRoute(points, session.activity);
  const loops = analysis.loopDetection.loops;
  const endedAt = session.endedAt ?? session.startedAt;
  return {
    id: session.id,
    activity: session.activity,
    startedAt: session.startedAt,
    durationS: Math.max(0, Math.round((endedAt - session.startedAt - session.pausedMs) / 1000)),
    distanceM: analysis.validation.stats.distanceM,
    areaM2: loops.reduce((sum, l) => sum + l.areaM2, 0),
    loops,
    line: smoothLine(LiveTrack.fromPoints(session.activity, points).snapshot().line),
    status: analysis.validation.status,
    eligible: analysis.eligibleForCapture,
    pointCount: points.length,
  };
}
