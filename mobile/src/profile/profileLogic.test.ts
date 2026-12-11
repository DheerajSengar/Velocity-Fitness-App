import { describe, expect, it } from 'vitest';
import type { RouteSummary } from '../routes/routeSummary';
import { DEFAULT_NAME, MAX_NAME_LENGTH, avatarColor, distanceUnit, distanceValue, initials, lifetimeStats, sanitizeName, speedUnit, speedValue } from './profileLogic';

describe('units', () => {
  it('formats km and miles', () => {
    expect(distanceValue(1609.344, 'mi')).toBe('1.00');
    expect(distanceValue(2500, 'km')).toBe('2.50');
    expect(distanceUnit('mi')).toBe('MI');
    expect(distanceUnit('km')).toBe('KM');
  });
  it('formats speeds from m/s', () => {
    expect(speedValue(10, 'km')).toBe('36.0');
    expect(speedValue(10, 'mi')).toBe('22.4');
    expect(speedUnit('mi')).toBe('MPH');
    expect(speedUnit('km')).toBe('KM/H');
  });
});

describe('sanitizeName', () => {
  it('trims, collapses whitespace and strips control characters', () => {
    expect(sanitizeName('  Asha   Rao\n\t')).toBe('Asha Rao');
    expect(sanitizeName('A\u0000B\u001fC')).toBe('ABC');
  });
  it('falls back to the default for empty or whitespace-only input', () => {
    expect(sanitizeName('')).toBe(DEFAULT_NAME);
    expect(sanitizeName('   \n ')).toBe(DEFAULT_NAME);
  });
  it('caps the length and keeps emoji intact', () => {
    expect(sanitizeName('x'.repeat(100))).toHaveLength(MAX_NAME_LENGTH);
    expect(sanitizeName('Runner 🏃')).toBe('Runner 🏃');
  });
});

describe('initials and avatar colour', () => {
  it('uses first and last word, or the first two letters of a single word', () => {
    expect(initials('asha rao')).toBe('AR');
    expect(initials('Asha Devi Rao')).toBe('AR');
    expect(initials('Player')).toBe('PL');
    expect(initials('')).toBe('PL');
  });
  it('gives the same colour for the same name', () => {
    expect(avatarColor('Asha')).toBe(avatarColor('Asha'));
    expect(avatarColor('Asha')).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('lifetimeStats', () => {
  const route = (o: Partial<RouteSummary>): RouteSummary => ({
    id: 'r', activity: 'walking', startedAt: 0, durationS: 600, distanceM: 1000, areaM2: 0, loops: [], line: [], status: 'valid', eligible: false, pointCount: 10, ...o,
  });
  const loop = (areaM2: number) => ({ ring: [], areaM2, perimeterM: 0, compactness: 1, closure: 'proximity' as const, startPointIndex: 0, endPointIndex: 1 });

  it('totals distance, time and counts by activity', () => {
    const s = lifetimeStats([route({ id: 'a' }), route({ id: 'b', activity: 'running', distanceM: 2000, durationS: 300 })]);
    expect(s).toMatchObject({ routes: 2, walks: 1, runs: 1, distanceM: 3000, movingS: 900, loops: 0, bestLoopM2: 0 });
  });
  it('counts loops only from routes that qualified, and tracks the best', () => {
    const s = lifetimeStats([
      route({ id: 'a', eligible: true, loops: [loop(3000), loop(9000)] }),
      route({ id: 'b', eligible: false, loops: [loop(50_000)] }),
    ]);
    expect(s).toMatchObject({ loops: 2, bestLoopM2: 9000, totalLoopM2: 12_000 });
  });
  it('excludes demo routes entirely', () => {
    const s = lifetimeStats([route({ id: 'demo-walk-loop', eligible: true, loops: [loop(20_000)] }), route({ id: 'real' })]);
    expect(s).toMatchObject({ routes: 1, loops: 0, distanceM: 1000 });
  });
  it('is all zeros for no routes', () => {
    expect(lifetimeStats([])).toEqual({ routes: 0, walks: 0, runs: 0, distanceM: 0, movingS: 0, loops: 0, bestLoopM2: 0, totalLoopM2: 0 });
  });
});