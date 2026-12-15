import {
  analyzeRoute,
  InvalidGeometryError,
  multiAreaM2,
  polygonAreaM2,
  toMulti,
  intersection,
  type PolygonCoords,
  type RouteAnalysis,
  type RouteStatus,
} from '@fitness/geo-engine';
import { loop as _unused, rect } from '@fitness/geo-engine/testing';
import { makeTrace, squareWaypoints } from '@fitness/geo-engine/testing/traces';
import { MongoClient, MongoServerError, type Db } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTIONS } from './collections.js';
import { CaptureService, createCaptureService, type CaptureRequest } from './captureService.js';
import { CaptureError, lockCellKeys } from './lockCells.js';

void _unused;

let replSet: MongoMemoryReplSet;
let client: MongoClient;
let dbCounter = 0;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  client = await MongoClient.connect(replSet.getUri());
}, 120_000);

afterAll(async () => {
  await client?.close();
  await replSet?.stop();
});

async function setup(options: { newId?: () => string } = {}): Promise<{ svc: CaptureService; db: Db }> {
  const dbName = `capture_${++dbCounter}`;
  const svc = createCaptureService({ client, dbName, ...options });
  await svc.ensureIndexes();
  return { svc, db: client.db(dbName) };
}

function analysisFor(polygons: PolygonCoords[], status: RouteStatus = 'valid'): RouteAnalysis {
  return {
    validation: {
      status,
      reasons: [],
      stats: {
        rawPoints: 0, keptPoints: 0, malformedDropped: 0, reordered: 0, duplicateTimestampsDropped: 0,
        lowAccuracyDropped: 0, missingAccuracy: 0, mockedPoints: 0, duplicateLocationsDropped: 0, outliersDropped: 0,
        gapCount: 0, gapSeconds: 0, distanceM: 640, durationS: 480, avgSpeedMps: 1.3,
      },
      points: [],
    },
    loopDetection: {
      loops: polygons.map((p, i) => ({
        ring: p[0]!,
        areaM2: polygonAreaM2(p),
        perimeterM: 400,
        compactness: 0.78,
        closure: 'proximity' as const,
        startPointIndex: i * 100,
        endPointIndex: i * 100 + 99,
      })),
      discarded: [],
      discardedCount: 0,
      inputPoints: 0,
      simplifiedPoints: 0,
    },
    eligibleForCapture: status === 'valid',
  };
}

let sessionCounter = 0;
function request(userId: string, polygons: PolygonCoords[], extra: Partial<CaptureRequest> = {}): CaptureRequest {
  return {
    userId,
    sessionId: `session-${++sessionCounter}`,
    activity: 'walking',
    analysis: analysisFor(polygons),
    ...extra,
  };
}

const area = (x0: number, y0: number, x1: number, y1: number): number => polygonAreaM2(rect(x0, y0, x1, y1));
const near = (actual: number, expected: number, tolerance = 0.005): void => {
  expect(Math.abs(actual - expected) / expected).toBeLessThan(tolerance);
};

interface ActiveTerritory {
  _id: string;
  ownerId: string;
  geometry: { type: 'Polygon'; coordinates: PolygonCoords };
  areaM2: number;
}
async function activeTerritories(db: Db): Promise<ActiveTerritory[]> {
  return db.collection<ActiveTerritory>(COLLECTIONS.territories).find({ status: 'active' } as never).toArray() as Promise<ActiveTerritory[]>;
}
function totalArea(list: ActiveTerritory[], owner?: string): number {
  return list.filter((t) => owner === undefined || t.ownerId === owner).reduce((s, t) => s + t.areaM2, 0);
}
function maxOverlap(list: ActiveTerritory[]): number {
  let worst = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      worst = Math.max(worst, multiAreaM2(intersection(toMulti(list[i]!.geometry), toMulti(list[j]!.geometry))));
    }
  }
  return worst;
}

describe('claiming and persistence', () => {
  it('claims unowned land and persists territory, history, route history and the capture event', async () => {
    const { svc, db } = await setup();
    const req = request('alice', [rect(0, 0, 100, 100)], { idempotencyKey: 'key-1' });
    const result = await svc.capture(req);

    expect(result.outcome).toBe('applied');
    if (result.outcome === 'ineligible') throw new Error('unexpected');
    expect(result.replayed).toBe(false);
    near(result.totals.areaGainedM2, area(0, 0, 100, 100));

    const territories = await activeTerritories(db);
    expect(territories).toHaveLength(1);
    expect(territories[0]).toMatchObject({ ownerId: 'alice', status: 'active' });
    near(territories[0]!.areaM2, area(0, 0, 100, 100));

    const history = await db.collection(COLLECTIONS.territoryHistory).find().toArray();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ action: 'claimed', ownerId: 'alice', previousOwnerId: null, sessionId: req.sessionId });

    const event = await db.collection(COLLECTIONS.captureEvents).findOne({ sessionId: req.sessionId });
    expect(event).toMatchObject({ userId: 'alice', outcome: 'applied', activity: 'walking' });
    expect(event!.route.loops).toHaveLength(1);
    expect(event!.route.validationStatus).toBe('valid');
    expect(await db.collection(COLLECTIONS.idempotencyRecords).countDocuments({ userId: 'alice', key: 'key-1' })).toBe(1);
  });

  it('finds existing territory through the 2dsphere index and ignores distant territory', async () => {
    const { svc, db } = await setup();
    await svc.capture(request('bob', [rect(5000, 5000, 5100, 5100)])); // far away
    await svc.capture(request('carol', [rect(0, 0, 100, 100)]));
    const result = await svc.capture(request('alice', [rect(-10, -10, 110, 110)])); // takes carol's
    if (result.outcome === 'ineligible') throw new Error('unexpected');
    expect(result.loops[0]!.enemyDecisions.map((d) => d.ownerId)).toEqual(['carol']);
    const territories = await activeTerritories(db);
    expect(territories.find((t) => t.ownerId === 'bob')).toBeDefined();
  });
});

describe('idempotency', () => {
  it('returns the original result when the same session is submitted again, with no extra territory', async () => {
    const { svc, db } = await setup();
    const req = request('alice', [rect(0, 0, 100, 100)]);
    const first = await svc.capture(req);
    const second = await svc.capture({ ...req, idempotencyKey: 'a-different-key' });
    if (first.outcome === 'ineligible' || second.outcome === 'ineligible') throw new Error('unexpected');
    expect(second.replayed).toBe(true);
    expect(second.captureEventId).toBe(first.captureEventId);
    expect(second.totals).toEqual(first.totals);
    expect(await db.collection(COLLECTIONS.captureEvents).countDocuments()).toBe(1);
    expect(await activeTerritories(db)).toHaveLength(1);
  });

  it('awards territory exactly once when the same session is submitted 10 times concurrently', async () => {
    const { svc, db } = await setup();
    const req = request('alice', [rect(0, 0, 100, 100)]);
    const results = await Promise.all(Array.from({ length: 10 }, () => svc.capture(req)));
    const fresh = results.filter((r) => r.outcome !== 'ineligible' && !r.replayed);
    expect(fresh).toHaveLength(1);
    expect(new Set(results.map((r) => (r.outcome === 'ineligible' ? '' : r.captureEventId))).size).toBe(1);
    expect(await db.collection(COLLECTIONS.captureEvents).countDocuments()).toBe(1);
    expect(await db.collection(COLLECTIONS.territoryHistory).countDocuments()).toBe(1);
    const territories = await activeTerritories(db);
    expect(territories).toHaveLength(1);
    near(totalArea(territories), area(0, 0, 100, 100));
  });

  it('rejects an idempotency key reused for a different session', async () => {
    const { svc } = await setup();
    await svc.capture(request('alice', [rect(0, 0, 100, 100)], { idempotencyKey: 'shared' }));
    await expect(svc.capture(request('alice', [rect(500, 0, 600, 100)], { idempotencyKey: 'shared' }))).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('refuses to replay a session that belongs to another user', async () => {
    const { svc } = await setup();
    const req = request('alice', [rect(0, 0, 100, 100)]);
    await svc.capture(req);
    await expect(svc.capture({ ...req, userId: 'mallory' })).rejects.toMatchObject({ code: 'SESSION_BELONGS_TO_ANOTHER_USER' });
  });

  it('counts a session with duplicate loops only once', async () => {
    const { svc, db } = await setup();
    const result = await svc.capture(request('alice', [rect(0, 0, 100, 100), rect(0, 0, 100, 100)]));
    if (result.outcome === 'ineligible') throw new Error('unexpected');
    expect(result.loops.map((l) => l.status)).toEqual(['applied', 'no_change']);
    const territories = await activeTerritories(db);
    expect(territories).toHaveLength(1);
    near(totalArea(territories), area(0, 0, 100, 100));
  });
});

describe('eligibility, validation and rollback', () => {
  it.each(['needs_verification', 'suspicious', 'invalid', 'incomplete'] as RouteStatus[])(
    'never captures automatically for a %s route',
    async (status) => {
      const { svc, db } = await setup();
      const result = await svc.capture({ ...request('alice', [rect(0, 0, 100, 100)]), analysis: analysisFor([rect(0, 0, 100, 100)], status) });
      expect(result).toMatchObject({ outcome: 'ineligible', reason: `route_${status}` });
      expect(await db.collection(COLLECTIONS.territories).countDocuments()).toBe(0);
      expect(await db.collection(COLLECTIONS.captureEvents).countDocuments()).toBe(0);
    },
  );

  it('reports no_loops for a valid route without loops', async () => {
    const { svc } = await setup();
    expect(await svc.capture(request('alice', []))).toMatchObject({ outcome: 'ineligible', reason: 'no_loops' });
  });

  it('rejects an invalid (bow-tie) loop before writing anything', async () => {
    const { svc, db } = await setup();
    const r = rect(0, 0, 100, 100)[0]!;
    const bowtie: PolygonCoords = [[r[0]!, r[2]!, r[1]!, r[3]!, r[0]!]];
    await expect(svc.capture(request('alice', [bowtie]))).rejects.toBeInstanceOf(InvalidGeometryError);
    expect(await db.collection(COLLECTIONS.territories).countDocuments()).toBe(0);
    expect(await db.collection(COLLECTIONS.regionLocks).countDocuments()).toBe(0);
  });

  it('rejects a capture that would span too many lock cells', async () => {
    const { svc } = await setup();
    await expect(svc.capture(request('alice', [rect(0, 0, 1_000_000, 1_000_000)]))).rejects.toMatchObject({ code: 'AREA_TOO_LARGE' });
  });

  it('rejects malformed requests', async () => {
    const { svc } = await setup();
    await expect(svc.capture({ ...request('', [rect(0, 0, 100, 100)]) })).rejects.toBeInstanceOf(CaptureError);
    await expect(svc.capture({ ...request('alice', [rect(0, 0, 100, 100)]), activity: 'flying' as never })).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });

  it('rolls back every write when a late step fails (territory, locks and event all revert)', async () => {
    let n = 0;
    const { svc, db } = await setup({ newId: () => `id-${++n}` });
    // Make the history insert fail with a duplicate key AFTER the territory has already been written.
    await db.collection(COLLECTIONS.territoryHistory).insertMany(
      Array.from({ length: 12 }, (_, i) => ({
        _id: `id-${i + 1}` as never,
        territoryId: 'x',
        captureEventId: 'x',
        sessionId: 'x',
        action: 'claimed',
        ownerId: 'x',
        at: new Date(),
      })),
    );
    const failure = await svc.capture(request('alice', [rect(0, 0, 100, 100)])).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(MongoServerError);
    expect(await db.collection(COLLECTIONS.territories).countDocuments()).toBe(0);
    expect(await db.collection(COLLECTIONS.captureEvents).countDocuments()).toBe(0);
    expect(await db.collection(COLLECTIONS.regionLocks).countDocuments()).toBe(0);
    expect(await db.collection(COLLECTIONS.idempotencyRecords).countDocuments()).toBe(0);
  });
});

describe('taking territory', () => {
  it('transfers only the captured part, keeps the rest with the owner, and records ownership history', async () => {
    const { svc, db } = await setup();
    await svc.capture(request('alice', [rect(0, 0, 100, 100)])); // alice owns the enemy territory
    const result = await svc.capture(request('bob', [rect(-20, -20, 80, 150)])); // 80% of it
    if (result.outcome === 'ineligible') throw new Error('unexpected');
    expect(result.loops[0]!.enemyDecisions[0]).toMatchObject({ ownerId: 'alice', captured: true });

    const territories = await activeTerritories(db);
    near(totalArea(territories, 'alice'), area(80, 0, 100, 100), 0.01);
    near(totalArea(territories, 'alice') + result.totals.capturedFromEnemiesM2, area(0, 0, 100, 100), 0.005);
    expect(maxOverlap(territories)).toBeLessThan(0.05);

    const history = await db.collection(COLLECTIONS.territoryHistory).find().toArray();
    const cut = history.find((h) => h.action === 'cut')!;
    expect(cut).toMatchObject({ ownerId: 'alice', previousOwnerId: 'alice' });
    expect(cut.areaAfterM2).toBeLessThan(cut.areaBeforeM2);
    expect(cut.previousGeometry).toBeTruthy();
    const claimed = history.find((h) => h.action === 'claimed' && h.ownerId === 'bob')!;
    expect(claimed.capturedFrom[0]).toMatchObject({ ownerId: 'alice' });
  });

  it('does not capture below the threshold and leaves the owner\'s territory unchanged', async () => {
    const { svc, db } = await setup();
    await svc.capture(request('alice', [rect(0, 0, 100, 100)]));
    const before = (await activeTerritories(db))[0]!;
    const result = await svc.capture(request('bob', [rect(-50, 0, 40, 100)])); // 40%
    if (result.outcome === 'ineligible') throw new Error('unexpected');
    expect(result.loops[0]!.enemyDecisions[0]!.captured).toBe(false);
    const alice = (await activeTerritories(db)).find((t) => t.ownerId === 'alice')!;
    expect(alice.geometry).toEqual(before.geometry);
    near(totalArea(await activeTerritories(db), 'bob'), area(-50, 0, 0, 100), 0.01);
  });

  it('retires a fully captured territory without deleting it, keeping its history', async () => {
    const { svc, db } = await setup();
    await svc.capture(request('alice', [rect(0, 0, 100, 100)]));
    await svc.capture(request('bob', [rect(-10, -10, 110, 110)]));
    const retired = await db.collection(COLLECTIONS.territories).find({ status: 'retired' }).toArray();
    expect(retired).toHaveLength(1);
    expect(retired[0]!.geometry).toBeUndefined();
    const lost = await db.collection(COLLECTIONS.territoryHistory).findOne({ action: 'lost' });
    expect(lost).toMatchObject({ ownerId: 'alice', territoryId: retired[0]!._id });
    expect(lost!.previousGeometry).toBeTruthy();
  });

  it('merges a captor\'s overlapping territories into one document', async () => {
    const { svc, db } = await setup();
    await svc.capture(request('alice', [rect(0, 0, 100, 100)]));
    await svc.capture(request('alice', [rect(150, 0, 250, 100)]));
    await svc.capture(request('alice', [rect(50, 0, 200, 100)]));
    const territories = await activeTerritories(db);
    expect(territories).toHaveLength(1);
    near(territories[0]!.areaM2, area(0, 0, 250, 100));
    expect(await db.collection(COLLECTIONS.territories).countDocuments({ status: 'retired' })).toBe(1);
  });
});

describe('concurrent captures', () => {
  it('keeps territories disjoint and loses no land when two users claim overlapping unowned land at once', async () => {
    const { svc, db } = await setup();
    await Promise.all([
      svc.capture(request('alice', [rect(0, 0, 100, 100)])),
      svc.capture(request('bob', [rect(70, 0, 170, 100)])),
    ]);
    const territories = await activeTerritories(db);
    expect(maxOverlap(territories)).toBeLessThan(0.05);
    near(totalArea(territories), area(0, 0, 170, 100), 0.005); // the union, neither doubled nor lost
    expect(new Set(territories.map((t) => t.ownerId))).toEqual(new Set(['alice', 'bob']));
  });

  it('serializes simultaneous takeovers of one territory into a consistent ownership chain', async () => {
    const { svc, db } = await setup();
    await svc.capture(request('alice', [rect(0, 0, 100, 100)]));
    await Promise.all([
      svc.capture(request('bob', [rect(-10, -10, 110, 110)])),
      svc.capture(request('carol', [rect(-10, -10, 110, 110)])),
    ]);

    const territories = await activeTerritories(db);
    expect(territories).toHaveLength(1);
    const winner = territories[0]!.ownerId;
    const loser = winner === 'bob' ? 'carol' : 'bob';
    near(territories[0]!.areaM2, area(-10, -10, 110, 110));

    // Whoever committed second took the land from whoever committed first, who took it from alice.
    const history = await db.collection(COLLECTIONS.territoryHistory).find({ action: 'claimed' }).toArray();
    const byOwner = (owner: string) => history.find((h) => h.ownerId === owner && h.capturedFrom);
    expect(byOwner(winner)!.capturedFrom[0].ownerId).toBe(loser);
    expect(byOwner(loser)!.capturedFrom[0].ownerId).toBe('alice');
    expect(await db.collection(COLLECTIONS.territoryHistory).countDocuments({ action: 'lost' })).toBe(2);
    expect(await db.collection(COLLECTIONS.captureEvents).countDocuments()).toBe(3);
  });

  it('lets captures in distant regions proceed independently', async () => {
    const { svc, db } = await setup();
    const users = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
    await Promise.all(users.map((u, i) => svc.capture(request(u, [rect(i * 5000, 0, i * 5000 + 100, 100)]))));
    const territories = await activeTerritories(db);
    expect(territories).toHaveLength(6);
    near(totalArea(territories), 6 * area(0, 0, 100, 100));
  });

  it('stays consistent under many random overlapping captures at once', async () => {
    const { svc, db } = await setup();
    const users = ['a', 'b', 'c', 'd'];
    const jobs = Array.from({ length: 12 }, (_, i) =>
      svc.capture(request(users[i % users.length]!, [rect((i % 4) * 40, (i % 3) * 30, (i % 4) * 40 + 90, (i % 3) * 30 + 80)])),
    );
    await Promise.all(jobs);
    const territories = await activeTerritories(db);
    expect(maxOverlap(territories)).toBeLessThan(0.1);
    expect(await db.collection(COLLECTIONS.captureEvents).countDocuments()).toBe(12);
    // Every active territory is a valid polygon with a recomputed area that matches its geometry.
    for (const t of territories) near(t.areaM2, polygonAreaM2(t.geometry.coordinates), 0.0001);
  }, 60_000);
});

describe('end to end: noisy GPS trace -> validation -> loop detection -> capture', () => {
  it('lets a second walker take 60% of the first walker\'s loop, from raw GPS points', async () => {
    const { svc, db } = await setup();
    const walk = (x: number) =>
      analyzeRoute(makeTrace({ waypoints: squareWaypoints(x, 0, 150), speedMps: 1.4, noiseM: 1.5, seed: x + 3 }), 'walking');

    const first = walk(0);
    const second = walk(60); // overlaps x 60..150 of the first loop = 60% of its area
    expect(first.eligibleForCapture).toBe(true);
    expect(second.eligibleForCapture).toBe(true);

    await svc.capture({ userId: 'alice', sessionId: 's-alice', activity: 'walking', analysis: first });
    const result = await svc.capture({ userId: 'bob', sessionId: 's-bob', activity: 'walking', analysis: second });
    if (result.outcome === 'ineligible') throw new Error('unexpected');

    const decision = result.loops[0]!.enemyDecisions[0]!;
    expect(decision.ownerId).toBe('alice');
    expect(decision.ratio).toBeGreaterThan(0.5);
    expect(decision.captured).toBe(true);

    const territories = await activeTerritories(db);
    near(totalArea(territories, 'alice'), 0.4 * 22_500, 0.12);
    near(totalArea(territories, 'bob'), 22_500, 0.08);
    expect(maxOverlap(territories)).toBeLessThan(0.1);
  });
});

describe('lockCellKeys', () => {
  it('returns sorted cell keys covering the box and rejects oversized areas', () => {
    expect(lockCellKeys([0.005, 0.005, 0.015, 0.005], 0.01, 10)).toEqual(['0:0', '1:0']);
    expect(lockCellKeys([0.005, 0.005, 0.005, 0.005], 0.01, 10)).toEqual(['0:0']);
    expect(() => lockCellKeys([0, 0, 1, 1], 0.01, 400)).toThrow(CaptureError);
  });

  it('gives overlapping loops at least one shared cell, including loops that only meet on a cell boundary', () => {
    const a = lockCellKeys([0.005, 0.005, 0.01, 0.012], 0.01, 100);
    const b = lockCellKeys([0.01, 0.0, 0.02, 0.02], 0.01, 100);
    expect(a.filter((k) => b.includes(k)).length).toBeGreaterThan(0);
  });
});
