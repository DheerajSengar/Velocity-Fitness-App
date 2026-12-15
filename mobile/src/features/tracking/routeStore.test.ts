import { beforeEach, describe, expect, it } from 'vitest';
import { RouteStore, SCHEMA_V1 } from './routeStore';
import { NodeSqliteDriver } from './testing/nodeSqliteDriver';
import type { RawFix } from './types';

const T = 1_700_000_000_000;
const fix = (i: number, o: Partial<RawFix> = {}): RawFix => ({
  latitude: 28.6139 + i * 1e-5,
  longitude: 77.209,
  timestamp: T + i * 1000,
  accuracy: 5,
  speed: 1.4,
  altitude: null,
  heading: null,
  mocked: false,
  ...o,
});

let driver: NodeSqliteDriver;
let store: RouteStore;

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  store = new RouteStore(driver);
  await store.init();
});

const newSession = (id = 's1') => store.createSession({ id, activity: 'walking', trackingMode: 'background', startedAt: T });

describe('schema', () => {
  it('init is idempotent and sets the schema version', async () => {
    await store.init();
    await store.init();
    expect(await driver.first<{ user_version: number }>('PRAGMA user_version')).toEqual({ user_version: 3 });
  });

  it('refuses a database written by a newer app version', async () => {
    await driver.exec('PRAGMA user_version = 99;');
    await expect(new RouteStore(driver).init()).rejects.toThrow(/newer/);
  });

  it('enforces the activity and status checks at the database level', async () => {
    await expect(driver.run(`INSERT INTO sessions (id, activity, status, tracking_mode, started_at) VALUES ('x','flying','active','background',1)`)).rejects.toThrow();
  });
});

describe('appendFixes', () => {
  it('stores fixes in order with contiguous sequence numbers and round-trips optional fields', async () => {
    await newSession();
    const r = await store.appendFixes('s1', [fix(0), fix(1, { mocked: true, altitude: 210, heading: 45 }), fix(2, { accuracy: null, speed: null })]);
    expect(r.accepted).toHaveLength(3);
    const pts = await store.getPoints('s1');
    expect(pts.map((p) => p.timestamp)).toEqual([T, T + 1000, T + 2000]);
    expect(pts[1]).toMatchObject({ mocked: true, altitude: 210, heading: 45, accuracy: 5 });
    expect(pts[2]).not.toHaveProperty('accuracy');
    expect(pts[0]).not.toHaveProperty('mocked');
    expect((await store.getSession('s1'))?.lastSeq).toBe(3);
    const seqs = await driver.all<{ seq: number }>('SELECT seq FROM points ORDER BY seq');
    expect(seqs.map((s) => s.seq)).toEqual([1, 2, 3]);
  });

  it('sorts a batch delivered out of order instead of dropping it', async () => {
    await newSession();
    const r = await store.appendFixes('s1', [fix(2), fix(0), fix(1)]);
    expect(r.accepted.map((p) => p.timestamp)).toEqual([T, T + 1000, T + 2000]);
  });

  it('rejects fixes at or before the last stored timestamp, across batches, and counts reasons', async () => {
    await newSession();
    await store.appendFixes('s1', [fix(0), fix(1), fix(2)]);
    const r = await store.appendFixes('s1', [fix(1), fix(2), fix(3), fix(4, { latitude: NaN })]);
    expect(r.accepted.map((p) => p.timestamp)).toEqual([T + 3000]);
    expect(r.rejected).toEqual({ malformed: 1, out_of_order: 1, duplicate_timestamp: 1 });
    expect(await store.getPoints('s1')).toHaveLength(4);
  });

  it('dedupes a batch that is delivered twice (OS retry)', async () => {
    await newSession();
    const batch = [fix(0), fix(1), fix(2)];
    await store.appendFixes('s1', batch);
    const again = await store.appendFixes('s1', batch);
    expect(again.accepted).toHaveLength(0);
    expect(await store.getPoints('s1')).toHaveLength(3);
  });

  it('ignores fixes for unknown, interrupted and finished sessions', async () => {
    await newSession();
    expect((await store.appendFixes('nope', [fix(0)])).accepted).toHaveLength(0);
    await store.markInterrupted('s1', T + 5);
    expect((await store.appendFixes('s1', [fix(0)])).accepted).toHaveLength(0);
    await store.reactivate('s1', 'foreground', T + 20);
    expect((await store.appendFixes('s1', [fix(0)])).accepted).toHaveLength(1);
    await store.finish('s1', T + 9000);
    expect((await store.appendFixes('s1', [fix(5)])).accepted).toHaveLength(0);
  });

  it('keeps sessions separate', async () => {
    await newSession('a');
    await store.finish('a', T + 1);
    await newSession('b');
    await store.appendFixes('b', [fix(0)]);
    expect(await store.getPoints('a')).toHaveLength(0);
    expect(await store.getPoints('b')).toHaveLength(1);
  });

  it('serialises concurrent appends so sequence numbers never collide or skip', async () => {
    await newSession();
    const batches = Array.from({ length: 20 }, (_, b) => [fix(b * 3), fix(b * 3 + 1), fix(b * 3 + 2)]);
    const results = await Promise.all(batches.map((b) => store.appendFixes('s1', b)));
    const stored = await store.getPoints('s1');
    const accepted = results.reduce((n, r) => n + r.accepted.length, 0);
    expect(stored).toHaveLength(accepted);
    const seqs = (await driver.all<{ seq: number }>('SELECT seq FROM points ORDER BY seq')).map((r) => r.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    const ts = stored.map((p) => p.timestamp);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    expect((await store.getSession('s1'))?.lastSeq).toBe(accepted);
  });

  it('rolls back the whole batch if a write fails midway', async () => {
    await newSession();
    await driver.exec(`CREATE TRIGGER boom BEFORE INSERT ON points WHEN NEW.seq = 3 BEGIN SELECT RAISE(ABORT, 'disk full'); END;`);
    await expect(store.appendFixes('s1', [fix(0), fix(1), fix(2), fix(3)])).rejects.toThrow(/disk full/);
    expect(await store.getPoints('s1')).toHaveLength(0);
    expect((await store.getSession('s1'))?.lastSeq).toBe(0);
    // the failure must not wedge the queue
    await driver.exec('DROP TRIGGER boom');
    expect((await store.appendFixes('s1', [fix(0)])).accepted).toHaveLength(1);
  });
});

describe('session lifecycle and persistence', () => {
  it('reports the unfinished session and survives a "restart" (new store over the same database)', async () => {
    await newSession();
    await store.appendFixes('s1', [fix(0), fix(1)]);
    const reopened = new RouteStore(driver);
    await reopened.init();
    const s = await reopened.getUnfinishedSession();
    expect(s).toMatchObject({ id: 's1', status: 'active', lastSeq: 2 });
    expect(await reopened.getPoints('s1')).toHaveLength(2);
  });

  it('markInterrupted counts interruptions only once per active period', async () => {
    await newSession();
    await store.markInterrupted('s1', T + 10);
    await store.markInterrupted('s1', T + 11);
    expect((await store.getSession('s1'))?.interruptions).toBe(1);
    await store.reactivate('s1', 'background', T + 20);
    await store.markInterrupted('s1', T + 30);
    expect((await store.getSession('s1'))?.interruptions).toBe(2);
  });

  it('only an interrupted session can be reactivated', async () => {
    await newSession();
    await expect(store.reactivate('s1', 'background', T + 1)).rejects.toMatchObject({ code: 'BAD_STATE' });
  });

  it('finish records the end time and removes it from the unfinished set', async () => {
    await newSession();
    await store.finish('s1', T + 5000);
    expect(await store.getUnfinishedSession()).toBeNull();
    expect(await store.getSession('s1')).toMatchObject({ status: 'finished', endedAt: T + 5000 });
    await store.finish('s1', T + 99_000); // second finish must not move the end time
    expect((await store.getSession('s1'))?.endedAt).toBe(T + 5000);
  });

  it('deleteSession removes the session and all of its points', async () => {
    await newSession();
    await store.appendFixes('s1', [fix(0), fix(1)]);
    await store.deleteSession('s1');
    expect(await store.getSession('s1')).toBeNull();
    expect(await driver.first<{ n: number }>('SELECT COUNT(*) AS n FROM points')).toEqual({ n: 0 });
  });
});

describe('paused time, listing and migration', () => {
  it('accumulates paused time across pauses and excludes a pause that is still open when finishing', async () => {
    await newSession();
    await store.markInterrupted('s1', T + 10_000);
    await store.reactivate('s1', 'background', T + 40_000); // 30 s paused
    await store.markInterrupted('s1', T + 50_000);
    await store.finish('s1', T + 80_000); // finished while paused: 30 s more
    expect(await store.getSession('s1')).toMatchObject({ status: 'finished', pausedMs: 60_000, pausedAt: null, endedAt: T + 80_000 });
  });

  it('lists sessions by status, newest first, and reports the last fix time', async () => {
    await store.createSession({ id: 'old', activity: 'walking', trackingMode: 'background', startedAt: T });
    await store.finish('old', T + 1);
    await store.createSession({ id: 'new', activity: 'running', trackingMode: 'background', startedAt: T + 1000 });
    await store.appendFixes('new', [fix(3)]);
    await store.finish('new', T + 2000);
    expect((await store.listSessions('finished')).map((s) => s.id)).toEqual(['new', 'old']);
    expect(await store.listSessions('active')).toEqual([]);
    expect(await store.getLastTimestamp('new')).toBe(T + 3000);
    expect(await store.getLastTimestamp('old')).toBeNull();
  });

  it('migrates a v1 database in place without losing sessions or points', async () => {
    const old = new NodeSqliteDriver();
    await old.exec(SCHEMA_V1);
    await old.exec('PRAGMA user_version = 1;');
    await old.run(`INSERT INTO sessions (id, activity, status, tracking_mode, started_at, last_seq) VALUES ('v1','walking','finished','background',${T},1)`);
    await old.run(`INSERT INTO points (session_id, seq, lat, lng, ts) VALUES ('v1',1,28.6,77.2,${T})`);
    const migrated = new RouteStore(old);
    await migrated.init();
    expect(await old.first<{ user_version: number }>('PRAGMA user_version')).toEqual({ user_version: 3 });
    expect(await migrated.getSession('v1')).toMatchObject({ id: 'v1', pausedMs: 0, pausedAt: null });
    expect(await migrated.getPoints('v1')).toHaveLength(1);
  });
});

describe('settings and bulk delete', () => {
  it('stores, overwrites and reads settings; unknown keys are null', async () => {
    expect(await store.getSetting('profile.name')).toBeNull();
    await store.setSetting('profile.name', 'Asha');
    await store.setSetting('profile.name', 'Asha K');
    expect(await store.getSetting('profile.name')).toBe('Asha K');
  });

  it('deleteAllFinished removes finished sessions and points but keeps unfinished sessions and settings', async () => {
    await store.setSetting('settings.units', 'mi');
    await store.createSession({ id: 'a', activity: 'walking', trackingMode: 'background', startedAt: T });
    await store.appendFixes('a', [fix(0), fix(1)]);
    await store.finish('a', T + 5000);
    await store.createSession({ id: 'live', activity: 'running', trackingMode: 'background', startedAt: T + 9000 });
    await store.appendFixes('live', [fix(20)]);
    expect(await store.deleteAllFinished()).toBe(1);
    expect(await store.getSession('a')).toBeNull();
    expect(await store.getPoints('a')).toEqual([]);
    expect(await store.getPoints('live')).toHaveLength(1);
    expect(await store.getSetting('settings.units')).toBe('mi');
  });

  it('migrating a v2 database adds the settings table without touching sessions', async () => {
    const old = new NodeSqliteDriver();
    await old.exec(SCHEMA_V1);
    await old.exec('ALTER TABLE sessions ADD COLUMN paused_ms INTEGER NOT NULL DEFAULT 0; ALTER TABLE sessions ADD COLUMN paused_at INTEGER; PRAGMA user_version = 2;');
    await old.run(`INSERT INTO sessions (id, activity, status, tracking_mode, started_at) VALUES ('v2','running','finished','background',${T})`);
    const migrated = new RouteStore(old);
    await migrated.init();
    await migrated.setSetting('k', 'v');
    expect(await migrated.getSetting('k')).toBe('v');
    expect(await migrated.getSession('v2')).toMatchObject({ id: 'v2', activity: 'running' });
  });
});