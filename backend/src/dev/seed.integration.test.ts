import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SocialService } from '../modules/social/socialService.js';
import { createCaptureService } from '../modules/territory/captureService.js';
import { seedDemo } from './seed.js';

let replSet: MongoMemoryReplSet;
let client: MongoClient;
beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  client = await MongoClient.connect(replSet.getUri());
}, 120_000);
afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, 60_000);

it('creates a consistent demo world, can be repeated, and leaves real players alone', async () => {
  const db = client.db('seed');
  const social = new SocialService(db, createCaptureService({ client, dbName: 'seed' }));
  await social.ensureIndexes();
  const real = await social.createUser('Real Player');

  await seedDemo(db, social);
  await seedDemo(db, social);

  const { posts } = await social.feed(real.id, { scope: 'all', limit: 50 });
  expect(posts).toHaveLength(7);
  expect(posts.every((p) => p.user.isDemo && p.createdAt <= Date.now())).toBe(true);
  // Every looped activity wins land, and the second Inner Circle run takes it from its first owner.
  expect(posts.filter((p) => p.gainedM2 > 10_000)).toHaveLength(6);
  expect(posts.find((p) => p.title === 'Taking back the Circle')!.takenFromOthersM2).toBeGreaterThan(30_000);

  const land = await social.territories(real.id, [77.1, 28.5, 77.3, 28.7]);
  expect(land.map((t) => t.owner.name).sort()).toEqual(expect.arrayContaining(['Kabir Singh', 'Meera Iyer', 'Rohan Das', 'Zoya Khan']));
  expect(await social.getUser(real.id)).not.toBeNull();

  await seedDemo(db, social, { near: { lat: 51.5, lng: -0.12 } });
  expect(await social.territories(real.id, [77.1, 28.5, 77.3, 28.7])).toEqual([]);
  expect((await social.territories(real.id, [-0.2, 51.4, 0, 51.6])).length).toBeGreaterThan(4);
}, 60_000);
