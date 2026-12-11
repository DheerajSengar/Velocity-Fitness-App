import { MongoClient, type Collection, type Document } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Square polygon (lng/lat, counter-clockwise, closed ring). */
function square(lng: number, lat: number, size: number) {
  return {
    type: 'Polygon' as const,
    coordinates: [[[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]]],
  };
}

describe('MongoDB infrastructure (real replica set)', () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let territories: Collection<Document>;
  let idempotency: Collection<Document>;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    client = await MongoClient.connect(replSet.getUri());
    const db = client.db('test');
    territories = await db.createCollection('territories');
    idempotency = await db.createCollection('idempotency_records');
    await territories.createIndex({ geometry: '2dsphere' });
    await idempotency.createIndex({ userId: 1, key: 1 }, { unique: true });
  }, 120_000);

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  });

  it('finds overlapping territories with $geoIntersects and ignores disjoint/adjacent-free ones', async () => {
    await territories.insertMany([
      { name: 'overlap', geometry: square(0.0005, 0.0005, 0.001) },
      { name: 'far', geometry: square(1, 1, 0.001) },
    ]);
    const hits = await territories.find({ geometry: { $geoIntersects: { $geometry: square(0, 0, 0.001) } } }).toArray();
    expect(hits.map((h) => h.name)).toEqual(['overlap']);
  });

  it('rolls back every write in a transaction when it aborts', async () => {
    const session = client.startSession();
    await expect(
      session.withTransaction(async () => {
        await territories.insertOne({ name: 'rolled-back', geometry: square(5, 5, 0.001) }, { session });
        throw new Error('simulated failure');
      }),
    ).rejects.toThrow('simulated failure');
    await session.endSession();
    expect(await territories.countDocuments({ name: 'rolled-back' })).toBe(0);
  });

  it('commits all writes in a transaction atomically', async () => {
    const session = client.startSession();
    await session.withTransaction(async () => {
      await territories.insertOne({ name: 'committed-a', geometry: square(6, 6, 0.001) }, { session });
      await territories.insertOne({ name: 'committed-b', geometry: square(7, 7, 0.001) }, { session });
    });
    await session.endSession();
    expect(await territories.countDocuments({ name: /^committed-/ })).toBe(2);
  });

  it('lets exactly one of many concurrent inserts win the same idempotency key', async () => {
    const attempts = await Promise.allSettled(
      Array.from({ length: 20 }, () => idempotency.insertOne({ userId: 'u1', key: 'same-key' })),
    );
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    expect(await idempotency.countDocuments({ userId: 'u1', key: 'same-key' })).toBe(1);
  });
});
