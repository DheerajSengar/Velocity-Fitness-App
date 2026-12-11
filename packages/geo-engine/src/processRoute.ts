import { DEFAULT_GAME_RULES, type ActivityType, type GameRules } from './gameRules.js';
import { detectLoops } from './loopDetection.js';
import type { LoopDetectionResult, RouteValidationResult } from './types.js';
import { validateRoute } from './validateRoute.js';

export interface RouteAnalysis {
  readonly validation: RouteValidationResult;
  readonly loopDetection: LoopDetectionResult;
  /**
   * True only when the route is fully valid AND contains at least one accepted loop.
   * Suspicious or needs_verification routes are never auto-eligible: they require review.
   */
  readonly eligibleForCapture: boolean;
}

/** Validates a raw route and, unless it was rejected, detects its closed loops. */
export function analyzeRoute(
  raw: readonly unknown[],
  activity: ActivityType,
  rules: GameRules = DEFAULT_GAME_RULES,
): RouteAnalysis {
  const validation = validateRoute(raw, activity, rules);
  const emptyLoops: LoopDetectionResult = { loops: [], discarded: [], discardedCount: 0, inputPoints: 0, simplifiedPoints: 0 };
  const loopDetection = validation.status === 'invalid' ? emptyLoops : detectLoops(validation.points, activity, rules);
  return {
    validation,
    loopDetection,
    eligibleForCapture: validation.status === 'valid' && loopDetection.loops.length > 0,
  };
}
