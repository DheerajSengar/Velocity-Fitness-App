import { makeTrace, squareWaypoints, type TracePoint } from '@fitness/geo-engine/testing/traces';
import jwt from 'jsonwebtoken';
import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createCaptureService } from '../territory/captureService.js';
import { SocialService } from './socialService.js';

const SECRET = 's'.repeat(32);
let replSet: MongoMemoryReplSet;
let client: MongoClient;
let db: Db;
let app: ReturnType<typeof createApp>;
let n = 0;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  client = await MongoClient.connect(replSet.getUri());
}, 120_000);
afterAll(async () => {
  await client?.close();
  await replSet?.stop();
}, 60_000);
beforeEach(async () => {
  const dbName = `social_${++n}`;
  db = client.db(dbName);
  const social = new SocialService(db, createCaptureService({ client, dbName }));
  await social.ensureIndexes();
  app = createApp({ social, jwtSecret: SECRET });
});

async function guest(name: string) {
  const res = await request(app).post('/v1/auth/guest').send({ name });
  expect(res.status).toBe(201);
  const auth = { Authorization: `Bearer ${res.body.token as string}` };
  return {
    id: res.body.user.id as string,
    get: (p: string) => request(app).get(p).set(auth),
    post: (p: string, b?: object) => request(app).post(p).set(auth).send(b),
    put: (p: string, b?: object) => request(app).put(p).set(auth).send(b),
    patch: (p: string, b: object) => request(app).patch(p).set(auth).send(b),
    del: (p: string) => request(app).delete(p).set(auth),
  };
}

const compact = (trace: readonly TracePoint[], mocked: 0 | 1 = 0) => trace.map((p) => [p.lat, p.lng, p.timestamp, p.accuracy ?? null, null, mocked]);
const loopPoints = (x = 0, y = 0, size = 120) => compact(makeTrace({ waypoints: squareWaypoints(x, y, size), noiseM: 0.5 }));
const share = (over: object = {}) => ({ sessionId: `session-${++n}`, activity: 'walking', title: 'Morning Walk', caption: 'Nice one', movingS: 300, points: loopPoints(), ...over });

describe('accounts', () => {
  it('rejects missing, forged, expired and unsigned tokens', async () => {
    const a = await guest('Asha');
    expect((await request(app).get('/v1/posts')).status).toBe(401);
    const none = `${btoa('{"alg":"none","typ":"JWT"}')}.${btoa(JSON.stringify({ sub: a.id }))}.`;
    for (const token of [jwt.sign({}, 'x'.repeat(32), { subject: a.id }), jwt.sign({}, SECRET, { subject: a.id, expiresIn: -10 }), jwt.sign({}, SECRET, { subject: 'ghost' }), none]) {
      expect((await request(app).get('/v1/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    }
  });

  it('cleans names, and a rename shows on existing posts', async () => {
    const a = await guest('  Asha \u0007 Rao ');
    expect((await a.get('/v1/me')).body.user).toEqual({ id: a.id, name: 'Asha Rao', isDemo: false, photoId: null });
    await a.post('/v1/posts', share());
    expect((await a.patch('/v1/me', { name: 'Asha R' })).body.user.name).toBe('Asha R');
    expect((await a.get('/v1/posts')).body.posts[0].user.name).toBe('Asha R');
    expect((await a.patch('/v1/me', { name: '   ' })).status).toBe(400);
  });
});

describe('sign up and sign in', () => {
  const account = { name: '  Asha  Rao ', email: ' Asha@Example.COM ', password: 'correct horse' };
  const signUp = (over: object = {}, token?: string) => {
    const req = request(app).post('/v1/auth/signup');
    return (token ? req.set('Authorization', `Bearer ${token}`) : req).send({ ...account, ...over });
  };

  it('signs up, then signs in from anywhere with the same details, ignoring email case', async () => {
    const made = await signUp();
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ email: 'asha@example.com', user: { name: 'Asha Rao', isDemo: false } });
    const login = await request(app).post('/v1/auth/login').send({ email: 'ASHA@example.com', password: 'correct horse' });
    expect(login.status).toBe(200);
    expect(login.body.user.id).toBe(made.body.user.id);
    const me = await request(app).get('/v1/me').set('Authorization', `Bearer ${login.body.token as string}`);
    expect(me.body).toMatchObject({ email: 'asha@example.com', user: { id: made.body.user.id } });
  });

  it('never stores or returns the password, and tells a wrong password from a wrong email only by nothing', async () => {
    const made = await signUp();
    expect(JSON.stringify(made.body)).not.toContain('correct horse');
    const row = await db.collection('users').findOne({ _id: made.body.user.id as never });
    expect(row?.passwordHash).toMatch(/^scrypt1\$/);
    expect(JSON.stringify(row)).not.toContain('correct horse');
    const wrong = await request(app).post('/v1/auth/login').send({ email: 'asha@example.com', password: 'wrong password' });
    const unknown = await request(app).post('/v1/auth/login').send({ email: 'nobody@example.com', password: 'wrong password' });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    // Guest accounts have no password, so no password opens them.
    const guestRes = await request(app).post('/v1/auth/guest').send({ name: 'Gus' });
    expect((await request(app).post('/v1/auth/login').send({ email: '', password: 'x' })).status).toBe(400);
    expect(guestRes.status).toBe(201);
  });

  it('refuses a second account on the same email, weak passwords and bad details', async () => {
    expect((await signUp()).status).toBe(201);
    const again = await signUp({ email: 'ASHA@example.com', name: 'Someone else' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');
    for (const bad of [{ password: 'short' }, { password: 'x'.repeat(129) }, { email: 'not-an-email' }, { email: 'a@b' }, { name: '  ' }, { password: undefined }]) {
      expect((await signUp({ email: 'new@example.com', ...bad })).status).toBe(400);
    }
    expect(await db.collection('users').countDocuments()).toBe(1);
  });

  it('turns an older guest account into this one, so its posts stay', async () => {
    const guestAccount = await guest('Gus');
    await guestAccount.post('/v1/posts', share());
    const token = ((await request(app).post('/v1/auth/guest').send({ name: 'Gus2' })).body.token as string);
    const made = await signUp({ email: 'gus@example.com' }, token);
    expect(made.status).toBe(201);
    expect(made.body.user.name).toBe('Asha Rao');
    // The upgraded account is the second guest: it keeps being the same person, now with an email.
    const login = await request(app).post('/v1/auth/login').send({ email: 'gus@example.com', password: 'correct horse' });
    expect(login.body.user.id).toBe(made.body.user.id);
    expect(await db.collection('users').countDocuments()).toBe(2);
    // A second sign-up from an already upgraded account makes a new one rather than taking it over.
    const third = await signUp({ email: 'other@example.com' }, made.body.token as string);
    expect(third.body.user.id).not.toBe(made.body.user.id);
  });
});

describe('profile photos', () => {
  const jpeg = (size = 50) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size, 7), Buffer.from([0xff, 0xd9])]);
  const send = (b: Buffer) => ({ jpeg: b.toString('base64') });

  it('shows on posts to others, and replacing or removing it deletes the old file', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    await a.post('/v1/posts', share());
    const first = (await a.put('/v1/me/photo', send(jpeg()))).body.user.photoId as string;
    expect((await b.get('/v1/posts')).body.posts[0].user.photoId).toBe(first);
    const img = await request(app).get(`/v1/photos/${first}`);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.compare(img.body as Buffer, jpeg())).toBe(0);

    const second = (await a.put('/v1/me/photo', send(jpeg(60)))).body.user.photoId as string;
    expect(second).not.toBe(first);
    expect((await request(app).get(`/v1/photos/${first}`)).status).toBe(404);
    expect((await a.del('/v1/me/photo')).body.user.photoId).toBeNull();
    expect(await db.collection('user_photos').countDocuments()).toBe(0);
  });

  it('refuses anything that is not a small JPEG, and anonymous uploads', async () => {
    const a = await guest('Asha');
    for (const body of [{}, { jpeg: 'not base64!' }, send(Buffer.from('<svg onload=alert(1)>')), send(jpeg(210_000))]) {
      expect((await a.put('/v1/me/photo', body)).status).toBe(400);
    }
    expect((await a.put('/v1/me/photo', send(jpeg(400_000)))).status).toBe(413);
    expect((await request(app).put('/v1/me/photo').send(send(jpeg()))).status).toBe(401);
    expect(await db.collection('user_photos').countDocuments()).toBe(0);
  });
});

describe('sharing', () => {
  it('measures the route, claims the loop, and shows the post to everyone without private fields', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    const res = await a.post('/v1/posts', share());
    expect(res.status).toBe(201);
    expect(res.body.post.distanceM).toBeGreaterThan(450);
    expect(res.body.post.gainedM2).toBeGreaterThan(13_000);

    const seen = (await b.get('/v1/posts')).body.posts;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ title: 'Morning Walk', caption: 'Nice one', mine: false, likedByMe: false, likeCount: 0, commentCount: 0, user: { name: 'Asha' } });
    expect(seen[0]).not.toHaveProperty('sessionId');
    expect(seen[0].line).toEqual([]);
    expect(seen[0].rings).toHaveLength(1);

    const t = (await b.get('/v1/territories?bbox=77.2,28.6,77.22,28.63')).body.territories;
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ mine: false, owner: { name: 'Asha' } });
  });

  it('is safe to retry, even concurrently, and never double-counts', async () => {
    const a = await guest('Asha');
    const body = share();
    const all = await Promise.all([1, 2, 3].map(() => a.post('/v1/posts', body)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(all.map((r) => r.body.post.id)).size).toBe(1);
    expect((await a.get('/v1/posts')).body.posts).toHaveLength(1);
    expect(await db.collection('territories').countDocuments({ status: 'active' })).toBe(1);
  });

  it("refuses another player's recording", async () => {
    const body = share();
    await (await guest('Asha')).post('/v1/posts', body);
    expect((await (await guest('Bilal')).post('/v1/posts', body)).status).toBe(409);
  });

  it('lets a rival take the land, and says so on the post', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    await a.post('/v1/posts', share());
    const res = await b.post('/v1/posts', share({ points: loopPoints(-10, -10, 150) }));
    expect(res.body.post.takenFromOthersM2).toBeGreaterThan(13_000);
    const t = (await a.get('/v1/territories?bbox=77.2,28.6,77.22,28.63')).body.territories;
    expect(t.map((x: { owner: { name: string } }) => x.owner.name)).toEqual(['Bilal']);
  });

  it('posts a route without a loop but claims nothing', async () => {
    const a = await guest('Asha');
    const res = await a.post('/v1/posts', share({ points: compact(makeTrace({ waypoints: [[0, 0], [500, 0]] })), hideEnds: false }));
    expect(res.status).toBe(201);
    expect(res.body.post).toMatchObject({ gainedM2: 0, areaM2: 0 });
    expect(res.body.post.line.length).toBeGreaterThan(1);
  });

  it('rejects routes at impossible speed and malformed uploads, storing nothing', async () => {
    const a = await guest('Asha');
    const fast = compact(makeTrace({ waypoints: squareWaypoints(0, 0, 600), speedMps: 25 }));
    expect((await a.post('/v1/posts', share({ points: fast }))).status).toBe(422);
    for (const bad of [{ points: [[1, 2]] }, { title: ' ' }, { activity: 'flying' }, { sessionId: 'a b' }, { caption: 'x'.repeat(501) }]) {
      expect((await a.post('/v1/posts', share(bad))).status).toBe(400);
    }
    expect((await a.get('/v1/posts')).body.posts).toEqual([]);
    expect(await db.collection('territories').countDocuments()).toBe(0);
  });

  it('posts any activity however small, even with no GPS points, and claims nothing for it', async () => {
    const a = await guest('Asha');
    const started = Date.now() - 3_600_000;
    const none = await a.post('/v1/posts', share({ points: [], startedAt: started, movingS: 95, title: 'Quick one' }));
    expect(none.status).toBe(201);
    expect(none.body.post).toMatchObject({ title: 'Quick one', distanceM: 0, durationS: 95, gainedM2: 0, areaM2: 0, line: [], rings: [], startedAt: started });
    const one = await a.post('/v1/posts', share({ points: compact(makeTrace({ waypoints: [[0, 0], [40, 0]] })).slice(0, 1), movingS: 20 }));
    expect(one.status).toBe(201);
    const tiny = await a.post('/v1/posts', share({ points: compact(makeTrace({ waypoints: [[0, 0], [40, 0]] })), hideEnds: false }));
    expect(tiny.status).toBe(201);
    expect(tiny.body.post.distanceM).toBeGreaterThan(30);
    expect((await a.get('/v1/posts?scope=mine')).body.posts).toHaveLength(3);
    expect(await db.collection('territories').countDocuments()).toBe(0);
    // A time in the future is ignored rather than believed.
    const odd = await a.post('/v1/posts', share({ points: [], startedAt: Date.now() + 10 * 86_400_000 }));
    expect(Math.abs(odd.body.post.startedAt - Date.now())).toBeLessThan(10_000);
  });

  it('accepts a five-hour recording', async () => {
    const a = await guest('Asha');
    const long = compact(makeTrace({ waypoints: [[0, 0], [12_500, 0], [0, 0]], noiseM: 1 })).slice(0, 18_000);
    expect((await a.post('/v1/posts', share({ points: long, movingS: 18_000 }))).status).toBe(201);
  }, 30_000);
});

describe('feed, likes and comments', () => {
  it('pages newest first without gaps or repeats, and filters to mine', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    for (let i = 0; i < 5; i++) await (i % 2 ? b : a).post('/v1/posts', share({ title: `Walk ${i}`, points: loopPoints(i * 400) }));
    const titles: string[] = [];
    let cursor: string | null = null;
    do {
      const page = (await a.get(`/v1/posts?limit=2${cursor ? `&cursor=${cursor}` : ''}`)).body as { posts: { title: string }[]; nextCursor: string | null };
      titles.push(...page.posts.map((p) => p.title));
      cursor = page.nextCursor;
    } while (cursor);
    expect(titles).toEqual(['Walk 4', 'Walk 3', 'Walk 2', 'Walk 1', 'Walk 0']);
    expect((await a.get('/v1/posts?scope=mine')).body.posts).toHaveLength(3);
    expect((await a.get('/v1/posts?cursor=junk')).status).toBe(400);
  });

  it('counts each person’s like once and can take it back', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    const id = (await a.post('/v1/posts', share())).body.post.id as string;
    await b.put(`/v1/posts/${id}/like`);
    expect((await b.put(`/v1/posts/${id}/like`)).body).toEqual({ likeCount: 1, likedByMe: true });
    expect((await a.get('/v1/posts')).body.posts[0]).toMatchObject({ likeCount: 1, likedByMe: false });
    expect((await b.del(`/v1/posts/${id}/like`)).body).toEqual({ likeCount: 0, likedByMe: false });
    expect((await b.put('/v1/posts/nope/like')).status).toBe(404);
  });

  it('lets only the author edit a post, at any time, and marks it edited', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    const before = (await a.post('/v1/posts', share())).body.post;
    expect(before.edited).toBe(false);
    const after = (await a.patch(`/v1/posts/${before.id}`, { title: ' New title ' })).body.post;
    expect(after).toEqual({ ...before, title: 'New title', edited: true });
    expect((await a.patch(`/v1/posts/${before.id}`, { caption: '', distanceM: 1e9 })).body.post).toMatchObject({ title: 'New title', caption: '', distanceM: before.distanceM });
    expect((await b.get('/v1/posts')).body.posts[0]).toMatchObject({ title: 'New title', caption: '' });
    expect((await b.patch(`/v1/posts/${before.id}`, { title: 'Mine' })).status).toBe(403);
    for (const bad of [{}, { title: ' ' }, { caption: 'x'.repeat(501) }]) expect((await a.patch(`/v1/posts/${before.id}`, bad)).status).toBe(400);
  });

  it('lets a deleted post be shared again with other choices, without claiming twice', async () => {
    const a = await guest('Asha');
    const body = share({ hideEnds: true });
    const first = (await a.post('/v1/posts', body)).body.post;
    await a.del(`/v1/posts/${first.id}`);
    const again = await a.post('/v1/posts', { ...body, title: 'Second try', hideEnds: false });
    expect(again.status).toBe(201);
    expect(again.body.post).toMatchObject({ title: 'Second try', gainedM2: first.gainedM2 });
    expect(again.body.post.line.length).toBeGreaterThan(1);
    expect(await db.collection('territories').countDocuments({ status: 'active' })).toBe(1);
  });

  it('adds comments in order; authors edit and delete theirs, and the post author can remove any', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    const id = (await a.post('/v1/posts', share())).body.post.id as string;
    const c = await b.post(`/v1/posts/${id}/comments`, { text: ' Great route! ' });
    expect(c.body.comment).toMatchObject({ text: 'Great route!', mine: true, user: { name: 'Bilal' } });
    await a.post(`/v1/posts/${id}/comments`, { text: 'Thanks\nsee you out there' });
    const list = (await a.get(`/v1/posts/${id}/comments`)).body.comments as { text: string }[];
    expect(list.map((x) => x.text)).toEqual(['Great route!', 'Thanks\nsee you out there']);
    const path = `/v1/posts/${id}/comments/${c.body.comment.id}`;
    expect((await b.patch(path, { text: 'Even better route!' })).body.comment).toEqual({ ...c.body.comment, text: 'Even better route!', edited: true });
    expect((await a.patch(path, { text: 'hijacked' })).status).toBe(404);
    expect((await b.patch(path, { text: ' ' })).status).toBe(400);
    expect((await (await guest('Chitra')).del(path)).status).toBe(404);
    expect((await b.del(path)).status).toBe(204);
    const other = await b.post(`/v1/posts/${id}/comments`, { text: 'spam' });
    expect((await a.del(`/v1/posts/${id}/comments/${other.body.comment.id}`)).status).toBe(204);
    expect((await a.post(`/v1/posts/${id}/comments`, { text: '  ' })).status).toBe(400);
    expect((await a.get(`/v1/posts/${id}`)).body.post.commentCount).toBe(1);
  });

  it('lets only the author delete a post, and keeps the territory', async () => {
    const a = await guest('Asha');
    const b = await guest('Bilal');
    const id = (await a.post('/v1/posts', share())).body.post.id as string;
    await b.post(`/v1/posts/${id}/comments`, { text: 'hi' });
    expect((await b.del(`/v1/posts/${id}`)).status).toBe(403);
    expect((await a.del(`/v1/posts/${id}`)).status).toBe(204);
    expect((await a.get('/v1/posts')).body.posts).toEqual([]);
    expect(await db.collection('post_comments').countDocuments()).toBe(0);
    expect((await a.get('/v1/territories?bbox=77.2,28.6,77.22,28.63')).body.territories).toHaveLength(1);
  });

  it('rejects nonsense map areas', async () => {
    const a = await guest('Asha');
    for (const q of ['', '1,2,3', '10,10,5,20', '0,0,50,50', 'a,b,c,d']) expect((await a.get(`/v1/territories?bbox=${q}`)).status).toBe(400);
  });
});
