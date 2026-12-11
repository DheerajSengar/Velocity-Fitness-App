import { describe, expect, it } from 'vitest';
import { planCapture, type TerritoryRecord } from './captureEngine.js';
import { DEFAULT_GAME_RULES, type GameRules } from './gameRules.js';
import { InvalidGeometryError, polygonAreaM2 } from './territoryGeometry.js';
import { mulberry32 } from './testing/traces.js';
import { UNIT, applyPlan, counterIds, loop, maxPairOverlapM2, rect, territory, totalAreaM2 } from './testing/territoryFixtures.js';

const plan = (
  userId: string,
  loops: ReturnType<typeof loop>[],
  territories: TerritoryRecord[] = [],
  rules: GameRules = DEFAULT_GAME_RULES,
) => planCapture({ userId, loops, territories, newId: counterIds(), now: 1_000, rules });

const near = (actual: number, expected: number, tolerance = 0.002): void => {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(tolerance);
};
const area = (x0: number, y0: number, x1: number, y1: number): number => polygonAreaM2(rect(x0, y0, x1, y1));

describe('claiming and expanding', () => {
  it('claims unowned land: one new territory, one history entry, nothing retired', () => {
    const p = plan('B', [loop(rect(0, 0, 100, 100))]);
    expect(p.createdIds).toHaveLength(1);
    expect(p.upserts).toHaveLength(1);
    expect(p.upserts[0]!.ownerId).toBe('B');
    near(p.upserts[0]!.areaM2, area(0, 0, 100, 100));
    expect(p.retired).toEqual([]);
    expect(p.history.map((h) => [h.action, h.previousOwnerId])).toEqual([['claimed', null]]);
    near(p.totals.unownedClaimedM2, area(0, 0, 100, 100));
    expect(p.totals.capturedFromEnemiesM2).toBe(0);
  });

  it('expands the captor\'s own overlapping territory and keeps its id', () => {
    const own = territory('own1', 'B', rect(0, 0, 100, 100));
    const p = plan('B', [loop(rect(50, 0, 150, 100))], [own]);
    expect(p.createdIds).toEqual([]);
    expect(p.upserts.map((t) => t.id)).toEqual(['own1']);
    near(p.upserts[0]!.areaM2, area(0, 0, 150, 100));
    near(p.totals.areaGainedM2, area(100, 0, 150, 100), 0.01);
    expect(p.history.map((h) => h.action)).toEqual(['expanded']);
  });

  it('changes nothing when the loop lies entirely inside the captor\'s own territory', () => {
    const own = territory('own1', 'B', rect(0, 0, 200, 200));
    const p = plan('B', [loop(rect(50, 50, 150, 150))], [own]);
    expect(p.upserts).toEqual([]);
    expect(p.history).toEqual([]);
    expect(p.loops[0]!.status).toBe('no_change');
    expect(p.loops[0]!.enemyDecisions).toEqual([]);
  });

  it('never treats the captor\'s own territory as an enemy, even when fully covered', () => {
    const own = territory('own1', 'B', rect(0, 0, 100, 100));
    const p = plan('B', [loop(rect(-10, -10, 110, 110))], [own]);
    expect(p.loops[0]!.enemyDecisions).toEqual([]);
    expect(p.history.every((h) => h.capturedFrom === undefined)).toBe(true);
    near(p.upserts[0]!.areaM2, area(-10, -10, 110, 110));
  });

  it('merges two of the captor\'s territories bridged by a loop into the oldest one', () => {
    const t1 = territory('t1', 'B', rect(0, 0, 100, 100), 1);
    const t2 = territory('t2', 'B', rect(150, 0, 250, 100), 2);
    const p = plan('B', [loop(rect(50, 0, 200, 100))], [t2, t1]);
    expect(p.upserts.map((t) => t.id)).toEqual(['t1']);
    expect(p.retired).toEqual([{ id: 't2', mergedInto: 't1' }]);
    near(p.upserts[0]!.areaM2, area(0, 0, 250, 100));
    expect(p.history.map((h) => h.action).sort()).toEqual(['expanded', 'merged']);
  });

  it('keeps merely adjacent territories of the same owner separate', () => {
    const t1 = territory('t1', 'B', rect(0, 0, 100, 100));
    const p = plan('B', [loop(rect(100, 0, 200, 100))], [t1]);
    expect(p.createdIds).toHaveLength(1);
    expect(p.upserts.map((t) => t.id)).not.toContain('t1');
    expect(p.retired).toEqual([]);
  });
});

describe('several loops in one session', () => {
  it('counts a duplicated loop only once', () => {
    const p = plan('B', [loop(rect(0, 0, 100, 100), 0), loop(rect(0, 0, 100, 100), 50)]);
    expect(p.createdIds).toHaveLength(1);
    expect(p.loops.map((l) => l.status)).toEqual(['applied', 'no_change']);
    near(p.totals.areaGainedM2, area(0, 0, 100, 100));
  });

  it('counts overlapping loops once and merges them into a single territory', () => {
    const p = plan('B', [loop(rect(0, 0, 100, 100), 0), loop(rect(50, 0, 150, 100), 50)]);
    expect(p.createdIds).toHaveLength(1);
    expect(p.upserts).toHaveLength(1);
    near(p.upserts[0]!.areaM2, area(0, 0, 150, 100));
    near(p.totals.areaGainedM2, area(0, 0, 150, 100), 0.01);
    expect(p.history.map((h) => h.action)).toEqual(['claimed', 'expanded']);
  });

  it('applies loops in route order regardless of the order they are supplied', () => {
    const small = loop(rect(0, 0, 50, 100), 0);
    const large = loop(rect(25, 0, 150, 100), 90);
    const a = plan('B', [small, large]);
    const b = plan('B', [large, small]);
    expect(a.history[0]!.areaAfterM2).toBeCloseTo(b.history[0]!.areaAfterM2, 3);
    near(a.history[0]!.areaAfterM2, area(0, 0, 50, 100));
    expect(a.totals.areaGainedM2).toBeCloseTo(b.totals.areaGainedM2, 3);
  });

  it('evaluates a later loop against land the earlier loop just captured', () => {
    const enemy = territory('e1', 'A', rect(0, 0, 100, 100));
    // Loop 1 takes 60% of the enemy; loop 2 then overlaps what is now the captor's own land.
    const p = plan('B', [loop(rect(-10, 0, 60, 100), 0), loop(rect(0, 0, 90, 100), 10)], [enemy]);
    expect(p.loops[0]!.enemyDecisions[0]!.captured).toBe(true);
    expect(p.loops[1]!.enemyDecisions.map((d) => d.ownerId)).not.toContain('B');
  });
});

describe('capturing enemy territory', () => {
  const enemy = territory('e1', 'A', rect(0, 0, 100, 100));

  it('captures a fully covered enemy territory and retires it', () => {
    const p = plan('B', [loop(rect(-10, -10, 110, 110))], [enemy]);
    expect(p.loops[0]!.enemyDecisions[0]).toMatchObject({ territoryId: 'e1', captured: true });
    near(p.loops[0]!.enemyDecisions[0]!.ratio, 1);
    expect(p.retired).toEqual([{ id: 'e1' }]);
    expect(p.history.map((h) => h.action).sort()).toEqual(['claimed', 'lost']);
    const claimed = p.history.find((h) => h.action === 'claimed')!;
    expect(claimed.capturedFrom).toEqual([{ territoryId: 'e1', ownerId: 'A', capturedAreaM2: expect.any(Number) }]);
    near(p.totals.capturedFromEnemiesM2, area(0, 0, 100, 100));
  });

  it('captures at exactly 50% (inclusive threshold), leaving the other half to the owner', () => {
    const p = plan('B', [loop(rect(-50, 0, 50, 100))], [enemy]);
    const d = p.loops[0]!.enemyDecisions[0]!;
    expect(d.ratio).toBeCloseTo(0.5, 6);
    expect(d.captured).toBe(true);
    const after = applyPlan([enemy], p);
    near(totalAreaM2(after, 'A'), area(50, 0, 100, 100), 0.005);
  });

  it('does not capture at 49.9% and leaves the enemy territory byte-for-byte unchanged', () => {
    const p = plan('B', [loop(rect(-50, 0, 49.9, 100))], [enemy]);
    expect(p.loops[0]!.enemyDecisions[0]!.captured).toBe(false);
    expect(p.upserts.map((t) => t.id)).not.toContain('e1');
    expect(p.retired).toEqual([]);
    expect(p.history.filter((h) => h.territoryId === 'e1')).toEqual([]);
    // The captor still claims the unowned part of the loop, but none of the enemy's land.
    const after = applyPlan([enemy], p);
    near(totalAreaM2(after, 'B'), area(-50, 0, 0, 100), 0.005);
    expect(maxPairOverlapM2(after)).toBeLessThan(0.01);
  });

  it('captures at 50.1%', () => {
    const p = plan('B', [loop(rect(-50, 0, 50.1, 100))], [enemy]);
    expect(p.loops[0]!.enemyDecisions[0]!.captured).toBe(true);
  });

  it('measures the threshold against the ENEMY territory area, not the loop area', () => {
    // The loop is huge (460 x 500) and covers only 60 x 100 of the small enemy territory:
    // 60% of the enemy's area, but about 2.6% of the loop's area.
    const p = plan('B', [loop(rect(-400, -400, 60, 100))], [enemy]);
    const d = p.loops[0]!.enemyDecisions[0]!;
    expect(d.ratio).toBeCloseTo(0.6, 3);
    expect(d.captured).toBe(true);
    // Conversely, a loop that is entirely inside a big enemy territory but under 50% of it fails.
    const big = territory('big', 'A', rect(0, 0, 400, 400));
    const small = plan('B', [loop(rect(100, 100, 200, 200))], [big]);
    expect(small.loops[0]!.enemyDecisions[0]!.captured).toBe(false);
  });

  it('transfers only the intersection on a partial capture and keeps the rest with the owner', () => {
    const p = plan('B', [loop(rect(-20, -20, 80, 150))], [enemy]);
    expect(p.loops[0]!.enemyDecisions[0]!.captured).toBe(true);
    const after = applyPlan([enemy], p);
    const aArea = totalAreaM2(after, 'A');
    near(aArea, area(80, 0, 100, 100), 0.005);
    near(aArea + p.totals.capturedFromEnemiesM2, enemy.areaM2, 0.002);
    expect(p.history.map((h) => h.action).sort()).toEqual(['claimed', 'cut']);
    expect(maxPairOverlapM2(after)).toBeLessThan(0.01);
  });

  it('splits a cut that leaves two pieces: the largest keeps the id, the other becomes a new territory', () => {
    // A band across the middle takes 60% and leaves a 25-tall strip below and a 15-tall strip above.
    const p = plan('B', [loop(rect(-10, 25, 110, 85))], [enemy]);
    const after = applyPlan([enemy], p);
    const aOwned = after.filter((t) => t.ownerId === 'A');
    expect(aOwned).toHaveLength(2);
    expect(aOwned.find((t) => t.id === 'e1')!.areaM2).toBeGreaterThan(aOwned.find((t) => t.id !== 'e1')!.areaM2);
    near(aOwned.find((t) => t.id === 'e1')!.areaM2, area(0, 0, 100, 25), 0.005);
    expect(p.history.map((h) => h.action).sort()).toEqual(['claimed', 'cut', 'split']);
    expect(p.history.find((h) => h.action === 'split')!.relatedTerritoryId).toBe('e1');
  });

  it('leaves a polygon with a hole when the loop sits inside the enemy territory', () => {
    const p = plan('B', [loop(rect(10, 10, 90, 90))], [enemy]); // 64% of the enemy
    const e = applyPlan([enemy], p).find((t) => t.id === 'e1')!;
    expect(e.geometry.coordinates).toHaveLength(2);
    near(e.areaM2, area(0, 0, 100, 100) - area(10, 10, 90, 90), 0.005);
  });

  it('decides each enemy territory independently', () => {
    const e1 = territory('e1', 'A', rect(0, 0, 100, 100));
    const e2 = territory('e2', 'C', rect(150, 0, 250, 100));
    const p = plan('B', [loop(rect(-50, 0, 190, 100))], [e1, e2]); // 100% of e1, 40% of e2
    const byId = Object.fromEntries(p.loops[0]!.enemyDecisions.map((d) => [d.territoryId, d]));
    expect(byId.e1!.captured).toBe(true);
    expect(byId.e2!.captured).toBe(false);
    const after = applyPlan([e1, e2], p);
    expect(after.find((t) => t.id === 'e2')).toEqual(e2);
    near(totalAreaM2(after, 'B'), area(-50, 0, 150, 100), 0.005); // loop minus e2's overlap
    expect(maxPairOverlapM2(after)).toBeLessThan(0.01);
  });

  it('ignores an adjacent territory that only shares an edge with the loop', () => {
    const neighbour = territory('adjacent1', 'A', rect(100, 0, 200, 100));
    const p = plan('B', [loop(rect(0, 0, 100, 100))], [neighbour]);
    expect(p.loops[0]!.enemyDecisions).toEqual([]);
    expect(p.upserts.map((t) => t.id)).not.toContain('adjacent1');
    near(totalAreaM2(applyPlan([neighbour], p), 'B'), area(0, 0, 100, 100));
  });

  it('merges captured land with the captor\'s own territory into one territory', () => {
    const own = territory('own1', 'B', rect(-100, 0, 0, 100));
    const p = plan('B', [loop(rect(-20, 0, 80, 100))], [own, enemy]); // takes 80% of the enemy, overlaps own
    const after = applyPlan([own, enemy], p);
    expect(after.filter((t) => t.ownerId === 'B').map((t) => t.id)).toEqual(['own1']);
    near(totalAreaM2(after, 'B'), area(-100, 0, 80, 100), 0.005);
    expect(p.history.find((h) => h.action === 'expanded')!.capturedFrom).toHaveLength(1);
  });

  it('drops a leftover sliver smaller than the minimum fragment and records it', () => {
    const p = plan('B', [loop(rect(-10, -10, 99.995, 110))], [enemy]);
    const actions = p.history.map((h) => h.action);
    expect(actions).toContain('fragment_dropped');
    expect(actions).toContain('lost');
    expect(p.retired).toEqual([{ id: 'e1' }]);
  });

  it('applies a configurable takeover threshold', () => {
    const rules = (fraction: number): GameRules => ({
      ...DEFAULT_GAME_RULES,
      territory: { ...DEFAULT_GAME_RULES.territory, takeoverMinOverlapFraction: fraction },
    });
    const forty = loop(rect(-50, 0, 40, 100)); // 40% of the enemy
    expect(plan('B', [forty], [enemy], rules(0.3)).loops[0]!.enemyDecisions[0]!.captured).toBe(true);
    expect(plan('B', [forty], [enemy], rules(0.5)).loops[0]!.enemyDecisions[0]!.captured).toBe(false);
    const eighty = loop(rect(-50, 0, 80, 100));
    expect(plan('B', [eighty], [enemy], rules(0.9)).loops[0]!.enemyDecisions[0]!.captured).toBe(false);
  });
});

describe('geometry validation and determinism', () => {
  it('rejects a self-intersecting (bow-tie) loop and plans nothing', () => {
    const bowtie = rect(0, 0, 1, 1);
    bowtie[0] = [bowtie[0]![0]!, bowtie[0]![2]!, bowtie[0]![1]!, bowtie[0]![3]!, bowtie[0]![0]!];
    expect(() => plan('B', [loop(bowtie)])).toThrow(InvalidGeometryError);
  });

  it('rejects an unclosed ring, too few positions and non-finite coordinates', () => {
    const open = rect(0, 0, 100, 100);
    open[0]!.pop();
    expect(() => plan('B', [loop(open)])).toThrow(InvalidGeometryError);
    expect(() => plan('B', [{ ring: [[1, 1], [2, 2], [1, 1]], startPointIndex: 0 }])).toThrow(InvalidGeometryError);
    const nan = rect(0, 0, 100, 100);
    nan[0]![1] = [Number.NaN, 28.6];
    expect(() => plan('B', [loop(nan)])).toThrow(InvalidGeometryError);
  });

  it('produces identical output for identical input', () => {
    const territories = [territory('e1', 'A', rect(0, 0, 100, 100)), territory('o1', 'B', rect(-100, 0, 0, 100))];
    const loops = [loop(rect(-20, 0, 80, 100), 0), loop(rect(40, -10, 140, 60), 30)];
    expect(JSON.stringify(plan('B', loops, territories))).toBe(JSON.stringify(plan('B', loops, territories)));
  });

  it('keeps the map consistent over 200 random scenarios (no overlaps, areas conserved)', () => {
    const rand = mulberry32(2026);
    const owners = ['A', 'C', 'D'];
    const failures: string[] = [];
    for (let run = 0; run < 200; run++) {
      // A 3x3 grid of 100-unit cells, randomly populated and owned; the captor ('B') owns some too.
      const existing: TerritoryRecord[] = [];
      for (let gx = 0; gx < 3; gx++) {
        for (let gy = 0; gy < 3; gy++) {
          if (rand() < 0.6) {
            const owner = rand() < 0.25 ? 'B' : owners[Math.floor(rand() * owners.length)]!;
            existing.push(territory(`g${gx}${gy}`, owner, rect(gx * 100, gy * 100, gx * 100 + 100, gy * 100 + 100), gx * 3 + gy));
          }
        }
      }
      const x0 = rand() * 250 - 20;
      const y0 = rand() * 250 - 20;
      const loops = [loop(rect(x0, y0, x0 + 40 + rand() * 160, y0 + 40 + rand() * 160), 0)];
      if (rand() < 0.5) loops.push(loop(rect(x0 + 30, y0 + 30, x0 + 150, y0 + 150), 10));

      const p = plan('B', loops, existing);
      const after = applyPlan(existing, p);
      const overlap = maxPairOverlapM2(after);
      const gained = totalAreaM2(after, 'B') - totalAreaM2(existing, 'B');
      const dropped = p.history.filter((h) => h.action === 'fragment_dropped').reduce((s, h) => s + h.areaBeforeM2, 0);
      const enemyBefore = totalAreaM2(existing) - totalAreaM2(existing, 'B');
      const enemyAfter = totalAreaM2(after) - totalAreaM2(after, 'B');
      if (overlap > 0.05) failures.push(`run ${run}: territories overlap by ${overlap.toFixed(3)} m2`);
      if (Math.abs(gained - p.totals.areaGainedM2) > 0.5) failures.push(`run ${run}: gain ${gained} != reported ${p.totals.areaGainedM2}`);
      if (Math.abs(enemyBefore - enemyAfter - p.totals.capturedFromEnemiesM2 - dropped) > 0.5) {
        failures.push(`run ${run}: enemy area not conserved`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('reports the unit scale used by fixtures (sanity check for the tests above)', () => {
    expect(UNIT).toBe(1e-5);
    near(area(0, 0, 100, 100), 100 * 1.1 * 100 * 0.98 * 1000 / 1000, 0.1);
  });
});
