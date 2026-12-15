import { DEFAULT_GAME_RULES, haversineM, polygonAreaM2, validateAreaGeometry, type ActivityType } from '@fitness/geo-engine';

/** [lng, lat] */
export type Coord = [number, number];
export interface LatLng {
  readonly lat: number;
  readonly lng: number;
}

export interface PlanAnalysis {
  readonly distanceM: number;
  /** Length including the closing leg back to the start. */
  readonly closedDistanceM: number;
  /** Area enclosed if the plan is closed back to its start; 0 if it cannot form a valid simple polygon. */
  readonly areaM2: number;
  /** Why the closed shape is not a usable polygon (self-crossing, too few points...). Empty when it is fine. */
  readonly problems: readonly string[];
  readonly meetsDistance: boolean;
  readonly meetsArea: boolean;
  readonly minDistanceM: number;
  readonly minAreaM2: number;
}

export function pathLengthM(points: readonly Coord[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) {
    d += haversineM({ lat: points[i - 1]![1], lng: points[i - 1]![0] }, { lat: points[i]![1], lng: points[i]![0] });
  }
  return d;
}

/**
 * Checks a planned route against the same minimums the game uses for `activity`, assuming the walker closes the
 * loop back to the start. This only previews the shape: a real capture is decided by the server from the GPS trace.
 */
export function analyzePlan(points: readonly Coord[], activity: ActivityType): PlanAnalysis {
  const rules = DEFAULT_GAME_RULES.activities[activity];
  const distanceM = pathLengthM(points);
  let closedDistanceM = distanceM;
  let areaM2 = 0;
  let problems: string[] = ['Add at least 3 points to enclose an area.'];
  if (points.length >= 3) {
    closedDistanceM = distanceM + pathLengthM([points[points.length - 1]!, points[0]!]);
    const ring: Coord[] = [...points.map((p) => [p[0], p[1]] as Coord), [points[0]![0], points[0]![1]]];
    problems = validateAreaGeometry({ type: 'Polygon', coordinates: [ring] });
    if (problems.length === 0) areaM2 = polygonAreaM2([ring]);
  }
  return {
    distanceM,
    closedDistanceM,
    areaM2,
    problems,
    meetsDistance: closedDistanceM >= rules.minRouteDistanceM,
    meetsArea: areaM2 >= rules.minEnclosedAreaM2,
    minDistanceM: rules.minRouteDistanceM,
    minAreaM2: rules.minEnclosedAreaM2,
  };
}

const M_PER_DEG_LAT = 111_320;

/**
 * A round loop of about `targetDistanceM` that starts and ends at `start`, heading off toward `bearingDeg`.
 * It is a geometric shape, NOT snapped to roads or paths: the user must adapt it to where it is safe to go.
 * Returns an open path (the closing leg back to the start is implied), [lng, lat].
 */
export function buildAutoLoop(start: LatLng, targetDistanceM: number, bearingDeg: number, segments = 24): Coord[] {
  const radius = targetDistanceM / (2 * Math.PI);
  const b = (bearingDeg * Math.PI) / 180;
  // Circle centre lies `radius` away from the start, in the bearing direction (x = east, y = north).
  const cx = Math.sin(b) * radius;
  const cy = Math.cos(b) * radius;
  const startAngle = Math.atan2(-cy, -cx); // direction from the centre back to the start point
  const out: Coord[] = [];
  for (let i = 0; i < segments; i++) {
    const a = startAngle - (2 * Math.PI * i) / segments; // clockwise
    const x = cx + radius * Math.cos(a);
    const y = cy + radius * Math.sin(a);
    out.push([start.lng + x / (M_PER_DEG_LAT * Math.cos((start.lat * Math.PI) / 180)), start.lat + y / M_PER_DEG_LAT]);
  }
  return out;
}
