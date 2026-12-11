import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_RULES, validateGameRules, type GameRules } from './gameRules.js';

describe('validateGameRules', () => {
  it('accepts the default rules', () => {
    expect(validateGameRules(DEFAULT_GAME_RULES)).toBeNull();
  });

  it('rejects suspicious speed above max speed', () => {
    const bad: GameRules = {
      ...DEFAULT_GAME_RULES,
      activities: {
        ...DEFAULT_GAME_RULES.activities,
        walking: { ...DEFAULT_GAME_RULES.activities.walking, maxSpeedMps: 3, suspiciousSpeedMps: 4 },
      },
    };
    expect(validateGameRules(bad)).toMatch(/walking/);
  });

  it('rejects non-positive per-activity minimums', () => {
    const bad: GameRules = {
      ...DEFAULT_GAME_RULES,
      activities: {
        ...DEFAULT_GAME_RULES.activities,
        cycling: { ...DEFAULT_GAME_RULES.activities.cycling, minEnclosedAreaM2: 0 },
      },
    };
    expect(validateGameRules(bad)).toMatch(/cycling.*minimums/);
  });

  it('encodes the approved per-activity minimums and takeover threshold', () => {
    const { walking, running, cycling } = DEFAULT_GAME_RULES.activities;
    expect([walking.minRouteDistanceM, walking.minEnclosedAreaM2]).toEqual([300, 2500]);
    expect([running.minRouteDistanceM, running.minEnclosedAreaM2]).toEqual([300, 2500]);
    expect([cycling.minRouteDistanceM, cycling.minEnclosedAreaM2]).toEqual([500, 5000]);
    expect(DEFAULT_GAME_RULES.territory.takeoverMinOverlapFraction).toBe(0.5);
  });

  it('rejects an out-of-range takeover fraction', () => {
    const bad: GameRules = { ...DEFAULT_GAME_RULES, territory: { ...DEFAULT_GAME_RULES.territory, takeoverMinOverlapFraction: 1.5 } };
    expect(validateGameRules(bad)).toMatch(/takeoverMinOverlapFraction/);
  });

  it('orders activity speed limits walking < running < cycling', () => {
    const a = DEFAULT_GAME_RULES.activities;
    expect(a.walking.maxSpeedMps).toBeLessThan(a.running.maxSpeedMps);
    expect(a.running.maxSpeedMps).toBeLessThan(a.cycling.maxSpeedMps);
  });
});
