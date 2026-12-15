import { randomUUID } from 'node:crypto';
import {
  DEFAULT_GAME_RULES,
  boundingBox,
  planCapture,
  validateAreaGeometry,
  InvalidGeometryError,
  type ActivityType,
  type CapturePlan,
  type GameRules,
  type LoopOutcome,
  type PolygonGeometry,
  type RouteAnalysis,
  type TerritoryRecord,
} from '@fitness/geo-engine';
import { MongoServerError, type ClientSession, type Db, type MongoClient } from 'mongodb';
import { z } from 'zod';
import { COLLECTIONS, ensureTerritoryCollections } from './collections.js';
import { CaptureError, lockCellKeys } from './lockCells.js';

const requestSchema = z.object({
  userId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  idempotencyKey: z.string().min(1).max(128).optional(),
  activity: z.enum(['walking', 'running', 'cycling']),
});

export interface CaptureRequest {
  /** Must come from a verified JWT, never from the request body. */
  userId: string;
  sessionId: string;
  idempotencyKey?: string;
  activity: ActivityType;
  /** Computed server-side from the stored route (never accepted from the client). */
  analysis: RouteAnalysis;
}

export interface CaptureTotals {
  areaGainedM2: number;
  capturedFromEnemiesM2: number;
  unownedClaimedM2: number;
}

export type CaptureResult =
  | {
      outcome: 'applied' | 'no_change';
      replayed: boolean;
      sessionId: string;
      captureEventId: string;
      loops: LoopOutcome[];
      totals: CaptureTotals;
    }
  | {
      outcome: 'ineligible';
      replayed: false;
      sessionId: string;
      /** e.g. route_needs_verification, route_suspicious, no_loops */
      reason: string;
    };

interface TerritoryDoc {
  _id: string;
  ownerId: string;
  geometry?: PolygonGeometry;
  areaM2?: number;
  status: 'active' | 'retired';
  createdAt: Date;
  updatedAt: Date;
  version: number;
  sourceSessionId?: string;
  retiredAt?: Date;
  mergedInto?: string;
}

interface CaptureEventDoc {
  _id: string;
  sessionId: string;
  userId: string;
  idempotencyKey?: string;
  outcome: 'applied' | 'no_change';
  activity: ActivityType;
  createdAt: Date;
  /** Route history: what was validated and which loops were found, kept even if territories later change. */
  route: {
    validationStatus: string;
    reasons: ReadonlyArray<{ code: string; severity: string }>;
    distanceM: number;
    durationS: number;
    loops: Array<{ ring: number[][]; areaM2: number; closure: string; startPointIndex: number; endPointIndex: number }>;
  };
  result: { loops: LoopOutcome[]; totals: CaptureTotals };
  createdTerritoryIds: string[];
  retiredTerritoryIds: string[];
}

export interface CaptureServiceOptions {
  client: MongoClient;
  dbName: string;
  rules?: GameRules;
  /** Injectable for deterministic tests. Defaults to UUID v4. */
  newId?: () => string;
  now?: () => Date;
}

const BBOX_PAD_DEGREES = 1e-7;

export class CaptureService {
  private readonly db: Db;
  private readonly rules: GameRules;
  private readonly newId: () => string;
  private readonly now: () => Date;

  constructor(private readonly options: CaptureServiceOptions) {
    this.db = options.client.db(options.dbName);
    this.rules = options.rules ?? DEFAULT_GAME_RULES;
    this.newId = options.newId ?? randomUUID;
    this.now = options.now ?? (() => new Date());
  }

  async ensureIndexes(): Promise<void> {
    await ensureTerritoryCollections(this.db);
  }

  /**
   * Applies a session's loops to the territory map.
   *
   * Guarantees:
   *  - Atomic: territory changes, history, the capture event and the idempotency record commit together or not at all.
   *  - Idempotent: a session can be captured once. Repeats, with any idempotency key, return the original result.
   *  - Concurrency-safe: captures over overlapping land serialize on region lock documents and always
   *    plan against the latest committed territories (read inside the transaction, after the locks).
   *  - Ineligible routes (anything but `valid`, including needs_verification) never touch the map.
   */
  async capture(request: CaptureRequest): Promise<CaptureResult> {
    const parsed = requestSchema.safeParse(request);
    if (!parsed.success) throw new CaptureError('INVALID_REQUEST', parsed.error.issues.map((i) => i.message).join('; '));
    const { userId, sessionId, idempotencyKey } = parsed.data;
    const { analysis } = request;

    const status = analysis.validation.status;
    if (status !== 'valid') return { outcome: 'ineligible', replayed: false, sessionId, reason: `route_${status}` };
    const loops = analysis.loopDetection.loops;
    if (loops.length === 0) return { outcome: 'ineligible', replayed: false, sessionId, reason: 'no_loops' };

    // Fail fast, before any database work.
    const polygons = loops.map((l) => ({ type: 'Polygon' as const, coordinates: [l.ring.map(([x, y]) => [x, y])] }));
    for (const polygon of polygons) {
      const problems = validateAreaGeometry(polygon);
      if (problems.length > 0) throw new InvalidGeometryError(problems);
    }
    const bbox = boundingBox(polygons.map((p) => p.coordinates as [number, number][][]));
    const cells = lockCellKeys(bbox, this.rules.territory.lockCellDegrees, this.rules.territory.maxLockCells);

    const events = this.db.collection<CaptureEventDoc>(COLLECTIONS.captureEvents);
    const prior = await events.findOne({ sessionId });
    if (prior) return this.replay(prior, userId);

    const session = this.options.client.startSession();
    try {
      const result = await session.withTransaction(
        () => this.run(session, { userId, sessionId, idempotencyKey, request, cells, bbox }),
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
      );
      return result;
    } catch (error) {
      // Lost a race on the unique session index: someone else's capture of this session committed first.
      if (error instanceof MongoServerError && error.code === 11000) {
        const winner = await events.findOne({ sessionId });
        if (winner) return this.replay(winner, userId);
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  private replay(event: CaptureEventDoc, userId: string): CaptureResult {
    if (event.userId !== userId) {
      throw new CaptureError('SESSION_BELONGS_TO_ANOTHER_USER', 'This session was captured by another user');
    }
    return {
      outcome: event.outcome,
      replayed: true,
      sessionId: event.sessionId,
      captureEventId: event._id,
      loops: event.result.loops,
      totals: event.result.totals,
    };
  }

  private async run(
    session: ClientSession,
    ctx: {
      userId: string;
      sessionId: string;
      idempotencyKey: string | undefined;
      request: CaptureRequest;
      cells: string[];
      bbox: [number, number, number, number];
    },
  ): Promise<CaptureResult> {
    const { userId, sessionId, idempotencyKey, request, cells, bbox } = ctx;
    const territories = this.db.collection<TerritoryDoc>(COLLECTIONS.territories);
    const events = this.db.collection<CaptureEventDoc>(COLLECTIONS.captureEvents);
    const idem = this.db.collection(COLLECTIONS.idempotencyRecords);
    const locks = this.db.collection<{ _id: string; version: number }>(COLLECTIONS.regionLocks);

    // 1. Lock first. Writing the lock documents before reading means a conflicting commit that lands after
    //    our snapshot is detected as a write conflict and this transaction is retried on fresh data.
    for (const key of cells) await locks.updateOne({ _id: key }, { $inc: { version: 1 } }, { upsert: true, session });

    // 2. Re-check idempotency under the lock.
    const prior = await events.findOne({ sessionId }, { session });
    if (prior) return this.replay(prior, userId);
    if (idempotencyKey) {
      const used = await idem.findOne({ userId, key: idempotencyKey }, { session });
      if (used && used.sessionId !== sessionId) {
        throw new CaptureError('IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different session');
      }
    }

    // 3. Read the latest territories around the loops. $geoIntersects is a candidate filter; the planner
    //    makes the authoritative decision with exact geometry.
    const [minX, minY, maxX, maxY] = bbox.map((v, i) => (i < 2 ? v - BBOX_PAD_DEGREES : v + BBOX_PAD_DEGREES));
    const docs = await territories
      .find(
        {
          status: 'active',
          geometry: {
            $geoIntersects: {
              $geometry: {
                type: 'Polygon',
                coordinates: [[[minX!, minY!], [maxX!, minY!], [maxX!, maxY!], [minX!, maxY!], [minX!, minY!]]],
              },
            },
          },
        },
        { session },
      )
      .toArray();
    const records: TerritoryRecord[] = docs.map((d) => ({
      id: d._id,
      ownerId: d.ownerId,
      geometry: d.geometry!,
      areaM2: d.areaM2!,
      createdAt: d.createdAt.getTime(),
    }));

    // 4. Plan (pure) and persist.
    const at = this.now();
    const plan = planCapture({
      userId,
      loops: request.analysis.loopDetection.loops.map((l) => ({ ring: l.ring, startPointIndex: l.startPointIndex })),
      territories: records,
      newId: this.newId,
      now: at.getTime(),
      rules: this.rules,
    });
    const eventId = this.newId();
    await this.persist(session, plan, { userId, sessionId, eventId, at });

    const outcome: 'applied' | 'no_change' = plan.upserts.length === 0 && plan.retired.length === 0 ? 'no_change' : 'applied';
    const analysis = request.analysis;
    await events.insertOne(
      {
        _id: eventId,
        sessionId,
        userId,
        ...(idempotencyKey ? { idempotencyKey } : {}),
        outcome,
        activity: request.activity,
        createdAt: at,
        route: {
          validationStatus: analysis.validation.status,
          reasons: analysis.validation.reasons.map((r) => ({ code: r.code, severity: r.severity })),
          distanceM: analysis.validation.stats.distanceM,
          durationS: analysis.validation.stats.durationS,
          loops: analysis.loopDetection.loops.map((l) => ({
            ring: l.ring.map(([x, y]) => [x, y]),
            areaM2: l.areaM2,
            closure: l.closure,
            startPointIndex: l.startPointIndex,
            endPointIndex: l.endPointIndex,
          })),
        },
        result: { loops: [...plan.loops], totals: { ...plan.totals } },
        createdTerritoryIds: [...plan.createdIds],
        retiredTerritoryIds: plan.retired.map((r) => r.id),
      },
      { session },
    );
    if (idempotencyKey) {
      await idem.updateOne(
        { userId, key: idempotencyKey },
        { $setOnInsert: { userId, key: idempotencyKey, sessionId, captureEventId: eventId, createdAt: at } },
        { upsert: true, session },
      );
    }

    return { outcome, replayed: false, sessionId, captureEventId: eventId, loops: [...plan.loops], totals: { ...plan.totals } };
  }

  private async persist(
    session: ClientSession,
    plan: CapturePlan,
    meta: { userId: string; sessionId: string; eventId: string; at: Date },
  ): Promise<void> {
    const territories = this.db.collection<TerritoryDoc>(COLLECTIONS.territories);
    const history = this.db.collection<{ _id: string; [field: string]: unknown }>(COLLECTIONS.territoryHistory);
    const created = new Set(plan.createdIds);

    for (const t of plan.upserts) {
      if (created.has(t.id)) {
        await territories.insertOne(
          {
            _id: t.id,
            ownerId: t.ownerId,
            geometry: t.geometry,
            areaM2: t.areaM2,
            status: 'active',
            createdAt: meta.at,
            updatedAt: meta.at,
            version: 1,
            sourceSessionId: meta.sessionId,
          },
          { session },
        );
      } else {
        const res = await territories.updateOne(
          { _id: t.id, status: 'active' },
          { $set: { geometry: t.geometry, areaM2: t.areaM2, ownerId: t.ownerId, updatedAt: meta.at }, $inc: { version: 1 } },
          { session },
        );
        if (res.matchedCount !== 1) throw new CaptureError('CONCURRENT_MODIFICATION', `Territory ${t.id} changed during capture`);
      }
    }
    for (const r of plan.retired) {
      const res = await territories.updateOne(
        { _id: r.id, status: 'active' },
        {
          $set: { status: 'retired', retiredAt: meta.at, updatedAt: meta.at, ...(r.mergedInto ? { mergedInto: r.mergedInto } : {}) },
          $unset: { geometry: '', areaM2: '' },
          $inc: { version: 1 },
        },
        { session },
      );
      if (res.matchedCount !== 1) throw new CaptureError('CONCURRENT_MODIFICATION', `Territory ${r.id} changed during capture`);
    }
    if (plan.history.length > 0) {
      await history.insertMany(
        plan.history.map((h) => ({
          _id: this.newId(),
          territoryId: h.territoryId,
          captureEventId: meta.eventId,
          sessionId: meta.sessionId,
          loopIndex: h.loopIndex,
          action: h.action,
          ownerId: h.ownerId,
          previousOwnerId: h.previousOwnerId,
          areaBeforeM2: h.areaBeforeM2,
          areaAfterM2: h.areaAfterM2,
          previousGeometry: h.previousGeometry,
          newGeometry: h.newGeometry,
          ...(h.relatedTerritoryId ? { relatedTerritoryId: h.relatedTerritoryId } : {}),
          ...(h.capturedFrom ? { capturedFrom: h.capturedFrom } : {}),
          at: meta.at,
        })),
        { session },
      );
    }
  }
}

export function createCaptureService(options: CaptureServiceOptions): CaptureService {
  return new CaptureService(options);
}
