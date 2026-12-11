import { beforeEach, describe, expect, it } from 'vitest';
import { analyzeRoute } from '@fitness/geo-engine';
import { makeTrace, squareWaypoints } from '@fitness/geo-engine/testing/traces';
import { RouteStore } from './routeStore';
import { NodeSqliteDriver } from './testing/nodeSqliteDriver';
import { TrackingService, type LocationPlatform } from './trackingService';
import type { RawFix, TrackingMode } from './types';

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

class FakePlatform implements LocationPlatform {
  running = false;
  startedWith: TrackingMode | null = null;
  failStart = false;
  failStop = false;
  sink: ((f: RawFix[]) => void) | null = null;
  async start(mode: TrackingMode, onFixes: (f: RawFix[]) => void) {
    if (this.failStart) throw new Error('no GPS hardware');
    this.running = true;
    this.startedWith = mode;
    this.sink = onFixes;
  }
  async stop() {
    if (this.failStop) throw new Error('service already gone');
    this.running = false;
  }
  async isRunning() {
    return this.running;
  }
}

let driver: NodeSqliteDriver;
let store: RouteStore;
let platform: FakePlatform;
let service: TrackingService;
let clock = T;
let idCounter = 0;

async function build(): Promise<TrackingService> {
  store = new RouteStore(driver);
  await store.init();
  return new TrackingService({ store, platform, newId: () => `id-${++idCounter}`, now: () => clock });
}

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  platform = new FakePlatform();
  clock = T;
  idCounter = 0;
  service = await build();
});

describe('start / ingest / stop', () => {
  it('records a session end to end', async () => {
    const s = await service.start('walking', 'background');
    expect(platform.running).toBe(true);
    expect(platform.startedWith).toBe('background');
    expect(await service.ingest([fix(0), fix(1), fix(2)])).toBe(3);
    clock = T + 60_000;
    const done = await service.stop();
    expect(platform.running).toBe(false);
    expect(done).toMatchObject({ id: s.id, status: 'finished', endedAt: T + 60_000, lastSeq: 3 });
    expect(await service.getPoints(s.id)).toHaveLength(3);
  });

  it('refuses to start while another session is unfinished', async () => {
    await service.start('walking', 'background');
    await expect(service.start('running', 'background')).rejects.toMatchObject({ code: 'SESSION_EXISTS' });
  });

  it('allows a new session once the previous one is finished', async () => {
    await service.start('walking', 'background');
    await service.stop();
    await expect(service.start('cycling', 'foreground')).resolves.toMatchObject({ activity: 'cycling', trackingMode: 'foreground' });
  });

  it('removes the half-created session if the platform cannot start', async () => {
    platform.failStart = true;
    await expect(service.start('walking', 'background')).rejects.toMatchObject({ code: 'PLATFORM_START_FAILED' });
    expect(await store.getUnfinishedSession()).toBeNull();
    platform.failStart = false;
    await expect(service.start('walking', 'background')).resolves.toBeDefined();
  });

  it('ignores fixes when there is no active session', async () => {
    expect(await service.ingest([fix(0)])).toBe(0);
    await service.start('walking', 'background');
    await service.stop();
    expect(await service.ingest([fix(1)])).toBe(0);
  });

  it('ingests foreground-watcher fixes passed to the platform sink', async () => {
    const s = await service.start('walking', 'foreground');
    platform.sink!([fix(0)]);
    platform.sink!([fix(1)]);
    await new Promise((r) => setTimeout(r, 20));
    expect(await service.getPoints(s.id)).toHaveLength(2);
  });

  it('still finishes the session if stopping the OS service throws', async () => {
    const s = await service.start('walking', 'background');
    await service.ingest([fix(0)]);
    platform.failStop = true;
    const done = await service.stop();
    expect(done.status).toBe('finished');
    expect(await service.getPoints(s.id)).toHaveLength(1);
  });

  it('stop with nothing to stop is an error, not a silent success', async () => {
    await expect(service.stop()).rejects.toMatchObject({ code: 'NO_ACTIVE_SESSION' });
  });

  it('notifies subscribers with only the accepted points, and unsubscribes cleanly', async () => {
    const s = await service.start('walking', 'background');
    const seen: number[] = [];
    const off = service.subscribe((id, pts) => {
      expect(id).toBe(s.id);
      seen.push(pts.length);
    });
    await service.ingest([fix(0), fix(1)]);
    await service.ingest([fix(1), fix(2)]); // fix(1) is a duplicate
    off();
    await service.ingest([fix(3)]);
    expect(seen).toEqual([2, 1]);
  });
});

describe('pause', () => {
  it('stops OS tracking, keeps the points, and can be resumed into the same session', async () => {
    const s = await service.start('cycling', 'background');
    await service.ingest([fix(0), fix(1)]);
    const paused = await service.pause();
    expect(paused.status).toBe('interrupted');
    expect(platform.running).toBe(false);
    expect(await service.ingest([fix(2)])).toBe(0); // nothing is recorded while paused
    await service.resume('background');
    expect(await service.ingest([fix(40)])).toBe(1);
    expect((await service.getPoints(s.id)).map((p) => p.timestamp)).toEqual([T, T + 1000, T + 40_000]);
  });

  it('cannot pause when nothing is active or when already paused', async () => {
    await expect(service.pause()).rejects.toMatchObject({ code: 'NO_ACTIVE_SESSION' });
    await service.start('walking', 'background');
    await service.pause();
    await expect(service.pause()).rejects.toMatchObject({ code: 'BAD_STATE' });
  });

  it('records paused time so the finished session carries it', async () => {
    const s = await service.start('walking', 'background');
    await service.ingest([fix(0)]);
    clock = T + 10_000;
    await service.pause();
    clock = T + 70_000;
    await service.resume('background');
    clock = T + 100_000;
    const done = await service.stop();
    expect(done).toMatchObject({ id: s.id, pausedMs: 60_000, endedAt: T + 100_000 });
  });

  it('lists only finished sessions and refuses to delete an unfinished one', async () => {
    const a = await service.start('walking', 'background');
    await expect(service.deleteFinished(a.id)).rejects.toMatchObject({ code: 'BAD_STATE' });
    await service.stop();
    expect((await service.listFinished()).map((x) => x.id)).toEqual([a.id]);
    await service.deleteFinished(a.id);
    expect(await service.listFinished()).toEqual([]);
  });

  it('a paused session can be finished', async () => {
    await service.start('walking', 'background');
    await service.ingest([fix(0)]);
    await service.pause();
    expect((await service.stop()).status).toBe('finished');
  });
});

describe('recovery', () => {
  it('returns null when nothing was in progress', async () => {
    expect(await service.recover()).toBeNull();
  });

  it('dates a kill-induced pause from the last fix, not from when the app reopened', async () => {
    const s = await service.start('walking', 'background');
    await service.ingest([fix(0), fix(5)]);
    platform.running = false;
    clock = T + 3_600_000;
    const r = await (await build()).recover();
    expect(r?.session).toMatchObject({ id: s.id, pausedAt: T + 5000 });
  });

  it('marks an active session interrupted when OS tracking is no longer running (app was killed)', async () => {
    const s = await service.start('walking', 'background');
    await service.ingest([fix(0), fix(1)]);
    platform.running = false;
    const restarted = await build(); // new process: same database, fresh objects
    const r = await restarted.recover();
    expect(r?.trackingStillRunning).toBe(false);
    expect(r?.session).toMatchObject({ id: s.id, status: 'interrupted', interruptions: 1 });
    expect(await restarted.getPoints(s.id)).toHaveLength(2); // nothing lost, nothing discarded
  });

  it('leaves the session active when the OS service is still running', async () => {
    await service.start('walking', 'background');
    const restarted = await build();
    const r = await restarted.recover();
    expect(r?.trackingStillRunning).toBe(true);
    expect(r?.session.status).toBe('active');
  });

  it('does not ingest into an interrupted session until it is resumed', async () => {
    await service.start('walking', 'background');
    await service.ingest([fix(0)]);
    platform.running = false;
    await service.recover();
    expect(await service.ingest([fix(1)])).toBe(0);
    await service.resume('background');
    expect(platform.running).toBe(true);
    expect(await service.ingest([fix(2)])).toBe(1);
  });

  it('resume keeps one route across the break', async () => {
    const s = await service.start('walking', 'background');
    await service.ingest([fix(0), fix(1)]);
    platform.running = false;
    await service.recover();
    await service.resume('foreground');
    await service.ingest([fix(60), fix(61)]);
    const pts = await service.getPoints(s.id);
    expect(pts.map((p) => p.timestamp)).toEqual([T, T + 1000, T + 60_000, T + 61_000]);
    expect((await service.getSession(s.id))?.trackingMode).toBe('foreground');
  });

  it('resume of a session that is not interrupted is rejected', async () => {
    await service.start('walking', 'background');
    await expect(service.resume('background')).rejects.toMatchObject({ code: 'BAD_STATE' });
  });

  it('failed resume leaves the session interrupted rather than falsely active', async () => {
    await service.start('walking', 'background');
    platform.running = false;
    await service.recover();
    platform.failStart = true;
    await expect(service.resume('background')).rejects.toMatchObject({ code: 'PLATFORM_START_FAILED' });
    expect((await store.getUnfinishedSession())?.status).toBe('interrupted');
  });

  it('discard removes the unfinished session and its points', async () => {
    const s = await service.start('walking', 'background');
    await service.ingest([fix(0)]);
    await service.discard();
    expect(await store.getSession(s.id)).toBeNull();
    expect(platform.running).toBe(false);
  });
});

describe('recorded route feeds the shared engine', () => {
  it('a noisy walked square, delivered in batches through the service, is valid and eligible for capture', async () => {
    const trace = makeTrace({ waypoints: squareWaypoints(0, 0, 90), speedMps: 1.5, noiseM: 2, accuracy: 6, seed: 7, startTime: T });
    const s = await service.start('walking', 'background');
    for (let i = 0; i < trace.length; i += 5) {
      const batch: RawFix[] = trace.slice(i, i + 5).map((p) => ({
        latitude: p.lat,
        longitude: p.lng,
        timestamp: p.timestamp,
        accuracy: p.accuracy ?? null,
        speed: null,
        altitude: null,
        heading: null,
        mocked: false,
      }));
      await service.ingest(batch);
    }
    clock = trace[trace.length - 1]!.timestamp;
    await service.stop();
    const stored = await service.getPoints(s.id);
    expect(stored).toHaveLength(trace.length);
    const analysis = analyzeRoute(stored, 'walking');
    expect(analysis.validation.status).toBe('valid');
    expect(analysis.loopDetection.loops.length).toBeGreaterThan(0);
    expect(analysis.eligibleForCapture).toBe(true);
  });

  it('mock-location fixes survive storage and make the route suspicious', async () => {
    const trace = makeTrace({ waypoints: squareWaypoints(0, 0, 90), speedMps: 1.5, accuracy: 6, startTime: T });
    const s = await service.start('walking', 'background');
    await service.ingest(trace.map((p) => ({ latitude: p.lat, longitude: p.lng, timestamp: p.timestamp, accuracy: 6, speed: null, altitude: null, heading: null, mocked: true })));
    const analysis = analyzeRoute(await service.getPoints(s.id), 'walking');
    expect(analysis.validation.status).toBe('suspicious');
    expect(analysis.validation.reasons.map((r) => r.code)).toContain('mock_location_reported');
    expect(analysis.eligibleForCapture).toBe(false);
  });
});
