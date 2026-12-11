import { describe, expect, it } from 'vitest';
import { validateAreaGeometry } from '@fitness/geo-engine';
import { RouteStore } from '../tracking/routeStore';
import { NodeSqliteDriver } from '../tracking/testing/nodeSqliteDriver';
import { summarizeRoute } from '../routes/routeSummary';
import { DEMO_PREFIX, generateDemoSessions, generateDemoTerritories, isDemoId } from './demoData';

const CENTER = { lat: 28.6139, lng: 77.209 };
const NOW = 1_800_000_000_000;

describe('generateDemoSessions', () => {
  const sessions = generateDemoSessions(CENTER, NOW);

  it('is deterministic and every id is clearly marked as demo', () => {
    expect(generateDemoSessions(CENTER, NOW)).toEqual(sessions);
    expect(sessions.every((s) => isDemoId(s.id) && s.id.startsWith(DEMO_PREFIX))).toBe(true);
    expect(isDemoId('3f2a9c1e-real-session')).toBe(false);
  });

  it('produces time-ordered points inside each session, ending before now', () => {
    for (const s of sessions) {
      expect(s.points.length).toBeGreaterThan(60);
      const ts = s.points.map((p) => p.timestamp);
      expect(ts).toEqual([...ts].sort((a, b) => a - b));
      expect(new Set(ts).size).toBe(ts.length);
      expect(s.endedAt).toBeLessThan(NOW);
    }
  });

  it('the loop routes pass the real engine and qualify; the out-and-back does not', () => {
    const by = (id: string) => sessions.find((s) => s.id === DEMO_PREFIX + id)!;
    const summarize = (id: string) => {
      const s = by(id);
      return summarizeRoute({ id: s.id, activity: s.activity, status: 'finished', trackingMode: 'background', startedAt: s.startedAt, endedAt: s.endedAt, lastSeq: s.points.length, interruptions: 0, pausedMs: 0, pausedAt: null }, s.points);
    };
    for (const id of ['walk-loop', 'run-loop', 'big-walk']) {
      const r = summarize(id);
      expect(r.status, id).toBe('valid');
      expect(r.eligible, id).toBe(true);
      expect(r.areaM2, id).toBeGreaterThan(2500);
    }
    const ob = summarize('out-and-back');
    expect(ob.loops).toEqual([]);
    expect(ob.eligible).toBe(false);
  });
});

describe('generateDemoTerritories', () => {
  const territories = generateDemoTerritories(CENTER);

  it('are closed, valid area geometries with distinct invented owners', () => {
    expect(territories.length).toBeGreaterThanOrEqual(3);
    expect(new Set(territories.map((t) => t.owner)).size).toBe(territories.length);
    for (const t of territories) {
      expect(t.ring[0]).toEqual(t.ring[t.ring.length - 1]);
      expect(t.owner.startsWith('Demo')).toBe(true);
      expect(validateAreaGeometry({ type: 'Polygon', coordinates: [t.ring] }), t.id).toEqual([]);
    }
  });
});

describe('demo data in the store', () => {
  it('imports finished sessions, lists them, and clears only demo ones', async () => {
    const store = new RouteStore(new NodeSqliteDriver());
    await store.init();
    await store.createSession({ id: 'real-1', activity: 'walking', trackingMode: 'background', startedAt: NOW });
    await store.finish('real-1', NOW + 1);
    for (const d of generateDemoSessions(CENTER, NOW)) await store.importFinishedSession(d, d.points);

    const finished = await store.listSessions('finished');
    expect(finished).toHaveLength(5);
    const demo = finished.find((s) => s.id === 'demo-walk-loop')!;
    expect(demo.lastSeq).toBe((await store.getPoints('demo-walk-loop')).length);

    expect(await store.deleteFinishedByPrefix('demo-')).toBe(4);
    expect((await store.listSessions('finished')).map((s) => s.id)).toEqual(['real-1']);
    expect(await store.getPoints('demo-walk-loop')).toEqual([]);
  });

  it('never deletes an unfinished session even if its id matches the prefix', async () => {
    const store = new RouteStore(new NodeSqliteDriver());
    await store.init();
    await store.createSession({ id: 'demo-live', activity: 'walking', trackingMode: 'background', startedAt: NOW });
    expect(await store.deleteFinishedByPrefix('demo-')).toBe(0);
    expect(await store.getSession('demo-live')).not.toBeNull();
  });

  it('importing the same id twice fails instead of duplicating', async () => {
    const store = new RouteStore(new NodeSqliteDriver());
    await store.init();
    const d = generateDemoSessions(CENTER, NOW)[0]!;
    await store.importFinishedSession(d, d.points);
    await expect(store.importFinishedSession(d, d.points)).rejects.toThrow();
    expect(await store.getPoints(d.id)).toHaveLength(d.points.length);
  });
});