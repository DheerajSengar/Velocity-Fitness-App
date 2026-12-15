/**
 * One-command local backend: `npm run dev:local -w @fitness/backend`
 *
 * Starts a private MongoDB replica set (captures need transactions, which a standalone MongoDB does not support),
 * keeps its data in backend/.data, and adds sample players the first time. Development only.
 *
 *   --reseed              replace the sample players
 *   --near=28.61,77.21    put the sample territories around this point
 *   --no-seed             start without sample players
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../app.js';
import { SOCIAL_COLLECTIONS } from '../shared/db/socialCollections.js';
import { SocialService } from '../modules/social/socialService.js';
import { createCaptureService } from '../modules/territory/captureService.js';
import { seedDemo } from './seed.js';

const { values: args } = parseArgs({ options: { reseed: { type: 'boolean' }, 'no-seed': { type: 'boolean' }, near: { type: 'string' } } });
const near = args.near?.split(',').map(Number);
if (near && (near.length !== 2 || !near.every(Number.isFinite) || Math.abs(near[0]!) > 80 || Math.abs(near[1]!) > 179)) {
  throw new Error('--near must look like 28.61,77.21 (latitude,longitude)');
}

const PORT = Number(process.env.PORT ?? 3000);
const MONGO_PORT = 27117;
const DB_NAME = 'fitness';
const dataDir = path.resolve(import.meta.dirname, '../../.data');
const dbPath = path.join(dataDir, 'db');
mkdirSync(dbPath, { recursive: true });

// Kept between runs so phones stay signed in.
const secretFile = path.join(dataDir, 'jwt-secret');
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('hex'), { mode: 0o600 });
const jwtSecret = readFileSync(secretFile, 'utf8').trim();

const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1, name: 'fitness-local', storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: MONGO_PORT, dbPath, args: ['--wiredTigerCacheSizeGB', '0.25'] }],
});
const client = await MongoClient.connect(replSet.getUri());
const db = client.db(DB_NAME);
const social = new SocialService(db, createCaptureService({ client, dbName: DB_NAME }));
await social.ensureIndexes();

const hasDemo = (await db.collection(SOCIAL_COLLECTIONS.users).countDocuments({ isDemo: true })) > 0;
if (!args['no-seed'] && (args.reseed || near || !hasDemo)) {
  const n = await seedDemo(db, social, near ? { near: { lat: near[0]!, lng: near[1]! } } : {});
  console.log(`Added ${n.users} sample players and ${n.posts} activities`);
}

const server = createApp({ social, jwtSecret }).listen(PORT, () => {
  const lan = Object.values(networkInterfaces()).flat().filter((i) => i?.family === 'IPv4' && !i.internal).map((i) => `http://${i!.address}:${PORT}`);
  console.log(`Backend ready: http://localhost:${PORT}  ${lan.join('  ')}`);
});

async function shutdown(): Promise<void> {
  server.close();
  await client.close();
  await replSet.stop({ doCleanup: false });
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
