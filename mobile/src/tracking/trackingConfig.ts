import { DEFAULT_GAME_RULES } from '@fitness/geo-engine';

/**
 * Client-side tracking configuration. These are device capture settings, NOT game rules: the game rules
 * (accuracy limits, speed limits, minimums) live in @fitness/geo-engine and are enforced by the server.
 */
export const TRACKING_CONFIG = {
  /**
   * Request a fix at least this often (Android `timeInterval`). distanceInterval is 0 on purpose: a user
   * standing at a traffic light must keep producing heartbeat fixes, otherwise the server's gap analysis
   * would read the pause as a GPS outage.
   */
  locationTimeIntervalMs: 1000,
  distanceIntervalM: 0,
  /** Display-only filter. Stored data is never filtered by accuracy, only by structural validity. */
  displayMaxAccuracyM: DEFAULT_GAME_RULES.gps.maxHorizontalAccuracyM,
  displayMinSpacingM: DEFAULT_GAME_RULES.gps.minPointSpacingM,
  /** After this many consecutive rejected-as-jump fixes the live line re-anchors on the new position. */
  displayMaxConsecutiveJumps: 3,
  /** No accepted fix for this long shows "searching for GPS". */
  gpsStaleAfterMs: 15_000,
  foregroundService: {
    title: 'Fitness Game is tracking your route',
    body: 'Location is recorded while this activity is running.',
    color: '#1B7F5C',
  },
} as const;
