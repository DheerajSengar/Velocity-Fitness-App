import { DEFAULT_GAME_RULES, type GameRules } from './gameRules.js';
import {
  InvalidGeometryError,
  assertValidAreaGeometry,
  difference,
  intersection,
  multiAreaM2,
  polygonAreaM2,
  polygonGeometry,
  splitPolygons,
  toMulti,
  union,
  validateAreaGeometry,
  type AreaGeometry,
  type MultiPolygonCoords,
  type PolygonCoords,
  type PolygonGeometry,
  type Position,
} from './territoryGeometry.js';

/**
 * Numerical tolerance for the capture-ratio comparison. Area ratios come from floating-point spherical
 * area maths, so a loop covering exactly half a territory can compute as 0.49999999999999994.
 * The tolerance is far below anything a GPS route can produce and is not a gameplay setting.
 */
const RATIO_EPSILON = 1e-9;

export interface TerritoryRecord {
  readonly id: string;
  readonly ownerId: string;
  readonly geometry: PolygonGeometry;
  readonly areaM2: number;
  /** Epoch ms. Used only as a deterministic tie-break when merging. */
  readonly createdAt: number;
}

export type HistoryAction =
  | 'claimed' // new territory created for the captor
  | 'expanded' // captor's existing territory grew
  | 'merged' // captor's territory absorbed into another of the captor's territories
  | 'cut' // owner kept part of a territory, part was captured
  | 'split' // a cut left several pieces; this territory is a new piece
  | 'lost' // owner lost the whole territory
  | 'fragment_dropped'; // leftover piece smaller than minFragmentAreaM2 was discarded

export interface CapturedFrom {
  readonly territoryId: string;
  readonly ownerId: string;
  readonly capturedAreaM2: number;
}

export interface HistoryEntry {
  readonly territoryId: string;
  readonly action: HistoryAction;
  readonly loopIndex: number;
  readonly ownerId: string;
  /** Owner before this change; null for brand-new land. */
  readonly previousOwnerId: string | null;
  readonly areaBeforeM2: number;
  readonly areaAfterM2: number;
  readonly previousGeometry: AreaGeometry | null;
  readonly newGeometry: AreaGeometry | null;
  readonly relatedTerritoryId?: string;
  readonly capturedFrom?: readonly CapturedFrom[];
}

export interface EnemyDecision {
  readonly territoryId: string;
  readonly ownerId: string;
  /** Enemy territory area before this loop. This is the denominator of the capture ratio. */
  readonly territoryAreaM2: number;
  readonly overlapAreaM2: number;
  readonly ratio: number;
  readonly captured: boolean;
}

export interface LoopOutcome {
  readonly loopIndex: number;
  readonly loopAreaM2: number;
  readonly status: 'applied' | 'no_change';
  /** Net increase of the captor's total area from this loop. */
  readonly areaGainedM2: number;
  readonly capturedFromEnemiesM2: number;
  readonly unownedClaimedM2: number;
  readonly enemyDecisions: readonly EnemyDecision[];
}

export interface CapturePlan {
  /** Final state of every territory that was created or changed (excludes retired ones). */
  readonly upserts: readonly TerritoryRecord[];
  readonly createdIds: readonly string[];
  readonly retired: ReadonlyArray<{ readonly id: string; readonly mergedInto?: string }>;
  readonly history: readonly HistoryEntry[];
  readonly loops: readonly LoopOutcome[];
  readonly totals: {
    readonly areaGainedM2: number;
    readonly capturedFromEnemiesM2: number;
    readonly unownedClaimedM2: number;
  };
}

export interface LoopInput {
  /** Closed ring, [lng, lat]. */
  readonly ring: ReadonlyArray<readonly [number, number]>;
  /** Route order. Loops are applied in ascending order. */
  readonly startPointIndex: number;
}

export interface CaptureInput {
  readonly userId: string;
  readonly loops: readonly LoopInput[];
  /** Latest active territories. May be a superset of those near the loops. */
  readonly territories: readonly TerritoryRecord[];
  readonly newId: () => string;
  readonly now: number;
  readonly rules?: GameRules;
}

function bboxOverlaps(a: MultiPolygonCoords, b: MultiPolygonCoords): boolean {
  const box = (m: MultiPolygonCoords): [number, number, number, number] => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of m) for (const r of p) for (const [x, y] of r) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return [x0, y0, x1, y1];
  };
  const [ax0, ay0, ax1, ay1] = box(a);
  const [bx0, by0, bx1, by1] = box(b);
  return ax0 <= bx1 && bx0 <= ax1 && ay0 <= by1 && by0 <= ay1;
}

function geometryOf(p: PolygonCoords): PolygonGeometry {
  return polygonGeometry(p);
}

/**
 * Pure, deterministic capture planner. Given the captor's loops and the latest territories it returns
 * exactly which territories change, with a full audit trail. It performs no I/O; the caller persists the
 * plan atomically.
 *
 * Rules (see docs/GAME_RULES.md):
 *  - An enemy territory is captured when overlapArea / enemyTerritoryArea >= takeoverMinOverlapFraction,
 *    where the denominator is that territory's area BEFORE the loop. Only the overlapping part moves; the
 *    owner keeps the rest.
 *  - Below the threshold nothing is taken: the owner keeps the whole territory and the loop claims only
 *    the remaining land.
 *  - Unowned land inside the loop is claimed.
 *  - The captor's own territory is never an enemy. Overlapping own territories are merged into one;
 *    territories that merely touch are left separate.
 *  - Loops are applied one after another in route order against the state left by the previous loop, so a
 *    duplicate or overlapping loop adds only genuinely new area and cannot be counted twice.
 *
 * Invalid loop geometry throws InvalidGeometryError and nothing is planned.
 */
export function planCapture(input: CaptureInput): CapturePlan {
  const rules = input.rules ?? DEFAULT_GAME_RULES;
  const { userId, newId } = input;
  const minFragment = rules.territory.minFragmentAreaM2;
  const threshold = rules.territory.takeoverMinOverlapFraction;

  const working = new Map<string, TerritoryRecord>(input.territories.map((t) => [t.id, t]));
  const original = new Map(working);
  const touched = new Set<string>();
  const created = new Set<string>();
  const retired = new Map<string, string | undefined>();
  const history: HistoryEntry[] = [];
  const loopOutcomes: LoopOutcome[] = [];

  const active = (): TerritoryRecord[] => [...working.values()].filter((t) => !retired.has(t.id));
  const put = (t: TerritoryRecord): void => {
    working.set(t.id, t);
    touched.add(t.id);
  };
  const makeRecord = (id: string, ownerId: string, polygon: PolygonCoords, createdAt: number): TerritoryRecord => ({
    id,
    ownerId,
    geometry: geometryOf(polygon),
    areaM2: polygonAreaM2(polygon),
    createdAt,
  });

  const ordered = input.loops
    .map((loop, originalIndex) => ({ loop, originalIndex }))
    .sort((a, b) => a.loop.startPointIndex - b.loop.startPointIndex || a.originalIndex - b.originalIndex);

  ordered.forEach(({ loop }, loopIndex) => {
    const loopPolygon: PolygonCoords = [loop.ring.map(([x, y]) => [x, y] as Position)];
    const loopGeometry: PolygonGeometry = { type: 'Polygon', coordinates: loopPolygon };
    assertValidAreaGeometry(loopGeometry);
    const L: MultiPolygonCoords = [loopPolygon];
    const loopAreaM2 = multiAreaM2(L);

    const candidates = active().filter((t) => bboxOverlaps(L, toMulti(t.geometry)));
    const enemies = candidates.filter((t) => t.ownerId !== userId).sort((a, b) => (a.id < b.id ? -1 : 1));
    const own = candidates
      .filter((t) => t.ownerId === userId)
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

    // 1. Decide, per enemy territory, whether it is captured.
    const decisions: EnemyDecision[] = [];
    const capturedEnemies: Array<{ territory: TerritoryRecord; overlapM2: number }> = [];
    const holdouts: MultiPolygonCoords[] = [];
    for (const enemy of enemies) {
      const enemyMulti = toMulti(enemy.geometry);
      const overlapM2 = multiAreaM2(intersection(L, enemyMulti));
      if (overlapM2 < minFragment) continue; // disjoint, or only touching along an edge
      const territoryAreaM2 = multiAreaM2(enemyMulti);
      const ratio = overlapM2 / territoryAreaM2;
      const captured = ratio >= threshold - RATIO_EPSILON;
      decisions.push({
        territoryId: enemy.id,
        ownerId: enemy.ownerId,
        territoryAreaM2,
        overlapAreaM2: overlapM2,
        ratio,
        captured,
      });
      if (captured) capturedEnemies.push({ territory: enemy, overlapM2 });
      else holdouts.push(enemyMulti);
    }

    // 2. Land this loop can claim: the loop minus enemy territories that keep their land.
    const claimable = difference(L, ...holdouts);
    const claimableArea = multiAreaM2(claimable);
    if (claimableArea < minFragment) {
      loopOutcomes.push({
        loopIndex,
        loopAreaM2,
        status: 'no_change',
        areaGainedM2: 0,
        capturedFromEnemiesM2: 0,
        unownedClaimedM2: 0,
        enemyDecisions: decisions,
      });
      return;
    }

    // 3. Merge with the captor's overlapping territories.
    const absorbed = own.filter((t) => multiAreaM2(intersection(claimable, toMulti(t.geometry))) >= minFragment);
    const merged = union(claimable, ...absorbed.map((t) => toMulti(t.geometry)));
    const mergedArea = multiAreaM2(merged);
    const ownBefore = absorbed.reduce((sum, t) => sum + multiAreaM2(toMulti(t.geometry)), 0);
    const areaGainedM2 = mergedArea - ownBefore;

    if (areaGainedM2 < minFragment && capturedEnemies.length === 0) {
      loopOutcomes.push({
        loopIndex,
        loopAreaM2,
        status: 'no_change',
        areaGainedM2: 0,
        capturedFromEnemiesM2: 0,
        unownedClaimedM2: 0,
        enemyDecisions: decisions,
      });
      return;
    }

    // 4. Apply enemy cuts: the owner keeps whatever lies outside the loop.
    const capturedFrom: CapturedFrom[] = capturedEnemies.map(({ territory, overlapM2 }) => ({
      territoryId: territory.id,
      ownerId: territory.ownerId,
      capturedAreaM2: overlapM2,
    }));
    for (const { territory } of capturedEnemies) {
      const before = territory.areaM2;
      const remaining = splitPolygons(difference(toMulti(territory.geometry), L));
      const kept = remaining.filter((p) => polygonAreaM2(p) >= minFragment);
      const dropped = remaining.filter((p) => polygonAreaM2(p) < minFragment);

      if (kept.length === 0) {
        retired.set(territory.id, undefined);
        touched.add(territory.id);
        history.push({
          territoryId: territory.id,
          action: 'lost',
          loopIndex,
          ownerId: territory.ownerId,
          previousOwnerId: territory.ownerId,
          areaBeforeM2: before,
          areaAfterM2: 0,
          previousGeometry: territory.geometry,
          newGeometry: null,
        });
      } else {
        const [largest, ...rest] = kept;
        const updated = makeRecord(territory.id, territory.ownerId, largest!, territory.createdAt);
        put(updated);
        history.push({
          territoryId: territory.id,
          action: 'cut',
          loopIndex,
          ownerId: territory.ownerId,
          previousOwnerId: territory.ownerId,
          areaBeforeM2: before,
          areaAfterM2: updated.areaM2,
          previousGeometry: territory.geometry,
          newGeometry: updated.geometry,
        });
        for (const piece of rest) {
          const fragment = makeRecord(newId(), territory.ownerId, piece, input.now);
          put(fragment);
          created.add(fragment.id);
          history.push({
            territoryId: fragment.id,
            action: 'split',
            loopIndex,
            ownerId: territory.ownerId,
            previousOwnerId: territory.ownerId,
            areaBeforeM2: 0,
            areaAfterM2: fragment.areaM2,
            previousGeometry: null,
            newGeometry: fragment.geometry,
            relatedTerritoryId: territory.id,
          });
        }
      }
      for (const piece of dropped) {
        history.push({
          territoryId: territory.id,
          action: 'fragment_dropped',
          loopIndex,
          ownerId: territory.ownerId,
          previousOwnerId: territory.ownerId,
          areaBeforeM2: polygonAreaM2(piece),
          areaAfterM2: 0,
          previousGeometry: geometryOf(piece),
          newGeometry: null,
          relatedTerritoryId: territory.id,
        });
      }
    }

    // 5. Write the captor's territories: one per connected piece of the merged area.
    const pieces = splitPolygons(merged);
    const claimedPieces = new Map<number, TerritoryRecord[]>();
    for (const t of absorbed) {
      let bestIndex = 0;
      let bestOverlap = -1;
      pieces.forEach((piece, index) => {
        const overlap = multiAreaM2(intersection([piece], toMulti(t.geometry)));
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestIndex = index;
        }
      });
      claimedPieces.set(bestIndex, [...(claimedPieces.get(bestIndex) ?? []), t]);
    }
    const capturedList = capturedFrom.length > 0 ? { capturedFrom } : {};
    pieces.forEach((piece, index) => {
      const group = claimedPieces.get(index) ?? [];
      if (group.length === 0) {
        const record = makeRecord(newId(), userId, piece, input.now);
        put(record);
        created.add(record.id);
        history.push({
          territoryId: record.id,
          action: 'claimed',
          loopIndex,
          ownerId: userId,
          previousOwnerId: null,
          areaBeforeM2: 0,
          areaAfterM2: record.areaM2,
          previousGeometry: null,
          newGeometry: record.geometry,
          ...capturedList,
        });
        return;
      }
      const [keep, ...absorbedAway] = group; // group is already ordered oldest first
      const updated = makeRecord(keep!.id, userId, piece, keep!.createdAt);
      if (Math.abs(updated.areaM2 - keep!.areaM2) >= minFragment || absorbedAway.length > 0) {
        put(updated);
        history.push({
          territoryId: updated.id,
          action: 'expanded',
          loopIndex,
          ownerId: userId,
          previousOwnerId: userId,
          areaBeforeM2: keep!.areaM2,
          areaAfterM2: updated.areaM2,
          previousGeometry: keep!.geometry,
          newGeometry: updated.geometry,
          ...capturedList,
        });
      }
      for (const gone of absorbedAway) {
        retired.set(gone.id, updated.id);
        touched.add(gone.id);
        history.push({
          territoryId: gone.id,
          action: 'merged',
          loopIndex,
          ownerId: userId,
          previousOwnerId: userId,
          areaBeforeM2: gone.areaM2,
          areaAfterM2: 0,
          previousGeometry: gone.geometry,
          newGeometry: null,
          relatedTerritoryId: updated.id,
        });
      }
    });

    const capturedFromEnemiesM2 = capturedFrom.reduce((s, c) => s + c.capturedAreaM2, 0);
    loopOutcomes.push({
      loopIndex,
      loopAreaM2,
      status: 'applied',
      areaGainedM2,
      capturedFromEnemiesM2,
      unownedClaimedM2: Math.max(0, areaGainedM2 - capturedFromEnemiesM2),
      enemyDecisions: decisions,
    });
  });

  const upserts = [...touched]
    .filter((id) => !retired.has(id))
    .map((id) => working.get(id)!)
    .filter((t) => created.has(t.id) || original.get(t.id)?.geometry !== t.geometry)
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const totals = loopOutcomes.reduce(
    (acc, l) => ({
      areaGainedM2: acc.areaGainedM2 + l.areaGainedM2,
      capturedFromEnemiesM2: acc.capturedFromEnemiesM2 + l.capturedFromEnemiesM2,
      unownedClaimedM2: acc.unownedClaimedM2 + l.unownedClaimedM2,
    }),
    { areaGainedM2: 0, capturedFromEnemiesM2: 0, unownedClaimedM2: 0 },
  );

  return {
    upserts,
    createdIds: [...created],
    retired: [...retired].map(([id, mergedInto]) => (mergedInto === undefined ? { id } : { id, mergedInto })),
    history,
    loops: loopOutcomes,
    totals,
  };
}

export { InvalidGeometryError, validateAreaGeometry };
