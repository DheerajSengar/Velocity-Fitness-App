export * from './gameRules.js';
export * from './types.js';
export { haversineM, type LatLng } from './geometry.js';
export { validateRoute } from './validateRoute.js';
export { detectLoops, loopToGeoJson } from './loopDetection.js';
export { analyzeRoute, type RouteAnalysis } from './processRoute.js';
export * from './territoryGeometry.js';
export { planCapture, type CaptureInput, type CapturePlan, type LoopInput, type LoopOutcome, type EnemyDecision, type HistoryEntry, type HistoryAction, type TerritoryRecord, type CapturedFrom } from './captureEngine.js';
export { smoothLine, smoothPolygons, smoothRing, type LngLat, type SmoothOptions } from './smoothing.js';
