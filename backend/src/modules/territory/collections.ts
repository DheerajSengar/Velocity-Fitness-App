import type { Db } from 'mongodb';

export const COLLECTIONS = {
  territories: 'territories',
  territoryHistory: 'territory_history',
  captureEvents: 'capture_events',
  idempotencyRecords: 'idempotency_records',
  regionLocks: 'region_locks',
} as const;

const geometrySchema = {
  bsonType: 'object',
  required: ['type', 'coordinates'],
  properties: { type: { enum: ['Polygon', 'MultiPolygon'] }, coordinates: { bsonType: 'array' } },
};

/**
 * MongoDB has no foreign keys or CHECK constraints, so structural rules are enforced here (JSON Schema
 * validators and unique indexes) and behavioural rules in the capture service.
 */
const VALIDATORS: Record<string, Record<string, unknown>> = {
  [COLLECTIONS.territories]: {
    bsonType: 'object',
    required: ['ownerId', 'status', 'createdAt', 'updatedAt', 'version'],
    properties: {
      ownerId: { bsonType: 'string', minLength: 1 },
      status: { enum: ['active', 'retired'] },
      areaM2: { bsonType: 'number', minimum: 0 },
      version: { bsonType: 'number', minimum: 1 },
      geometry: geometrySchema,
    },
    // An active territory must have geometry and area; a retired one has its geometry removed.
    oneOf: [
      { properties: { status: { enum: ['active'] } }, required: ['geometry', 'areaM2'] },
      { properties: { status: { enum: ['retired'] } }, required: ['retiredAt'] },
    ],
  },
  [COLLECTIONS.territoryHistory]: {
    bsonType: 'object',
    required: ['territoryId', 'captureEventId', 'sessionId', 'action', 'ownerId', 'at'],
    properties: {
      action: { enum: ['claimed', 'expanded', 'merged', 'cut', 'split', 'lost', 'fragment_dropped'] },
    },
  },
  [COLLECTIONS.captureEvents]: {
    bsonType: 'object',
    required: ['sessionId', 'userId', 'outcome', 'createdAt'],
    properties: { outcome: { enum: ['applied', 'no_change'] } },
  },
  [COLLECTIONS.idempotencyRecords]: {
    bsonType: 'object',
    required: ['userId', 'key', 'sessionId', 'createdAt'],
  },
};

/** Creates collections (with validators) and indexes. Safe to call repeatedly. */
export async function ensureTerritoryCollections(db: Db): Promise<void> {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const name of Object.values(COLLECTIONS)) {
    if (existing.has(name)) continue;
    const validator = VALIDATORS[name];
    await db.createCollection(name, validator ? { validator: { $jsonSchema: validator }, validationAction: 'error' } : {});
  }

  await db.collection(COLLECTIONS.territories).createIndex({ geometry: '2dsphere' });
  await db.collection(COLLECTIONS.territories).createIndex({ ownerId: 1, status: 1 });
  await db.collection(COLLECTIONS.territoryHistory).createIndex({ territoryId: 1, at: 1 });
  await db.collection(COLLECTIONS.territoryHistory).createIndex({ captureEventId: 1 });
  // One capture per play session, ever: this is what stops a session awarding territory twice.
  await db.collection(COLLECTIONS.captureEvents).createIndex({ sessionId: 1 }, { unique: true });
  await db.collection(COLLECTIONS.captureEvents).createIndex({ userId: 1, createdAt: -1 });
  await db.collection(COLLECTIONS.idempotencyRecords).createIndex({ userId: 1, key: 1 }, { unique: true });
}
