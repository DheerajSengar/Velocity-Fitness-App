import type { GpsPoint } from '@fitness/geo-engine';
import { decideFix, type FixRejection } from './fixes';
import type { SqlDriver } from './sqlDriver';
import { TrackingError, type ActivityType, type RawFix, type SessionRecord, type SessionStatus, type TrackingMode } from './types';

export interface AppendResult {
  readonly accepted: readonly GpsPoint[];
  readonly rejected: Readonly<Record<FixRejection, number>>;
}

interface SessionRow {
  id: string;
  activity: ActivityType;
  status: SessionStatus;
  tracking_mode: TrackingMode;
  started_at: number;
  ended_at: number | null;
  last_seq: number;
  interruptions: number;
  paused_ms: number;
  paused_at: number | null;
}

interface PointRow {
  lat: number;
  lng: number;
  ts: number;
  accuracy: number | null;
  speed: number | null;
  altitude: number | null;
  heading: number | null;
  mocked: number;
}

const SCHEMA_VERSION = 3;

export const SCHEMA_V1 = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL,
  activity TEXT NOT NULL CHECK (activity IN ('walking','running','cycling')),
  status TEXT NOT NULL CHECK (status IN ('active','interrupted','finished')),
  tracking_mode TEXT NOT NULL CHECK (tracking_mode IN ('background','foreground')),
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  last_seq INTEGER NOT NULL DEFAULT 0,
  interruptions INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE points (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  ts INTEGER NOT NULL,
  accuracy REAL,
  speed REAL,
  altitude REAL,
  heading REAL,
  mocked INTEGER NOT NULL DEFAULT 0,
  synced INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, seq),
  UNIQUE (session_id, ts)
);
CREATE INDEX idx_sessions_status ON sessions(status);
`;

/** v2: time spent paused is stored so durations stay correct after a restart. */
const SCHEMA_V2 = `
ALTER TABLE sessions ADD COLUMN paused_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN paused_at INTEGER;
`;

/** v3: small key-value table for profile and app settings. */
const SCHEMA_V3 = `
CREATE TABLE kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

function toSession(r: SessionRow): SessionRecord {
  return {
    id: r.id,
    activity: r.activity,
    status: r.status,
    trackingMode: r.tracking_mode,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    lastSeq: r.last_seq,
    interruptions: r.interruptions,
    pausedMs: r.paused_ms,
    pausedAt: r.paused_at,
  };
}

function toPoint(r: PointRow): GpsPoint {
  return {
    lat: r.lat,
    lng: r.lng,
    timestamp: r.ts,
    ...(r.accuracy !== null && { accuracy: r.accuracy }),
    ...(r.speed !== null && { speed: r.speed }),
    ...(r.altitude !== null && { altitude: r.altitude }),
    ...(r.heading !== null && { heading: r.heading }),
    ...(r.mocked === 1 && { mocked: true }),
  };
}

/**
 * Durable local store for sessions and their raw GPS points. Every point is written in its own committed
 * transaction batch, so a crash or kill loses at most the batch in flight. All writes go through one
 * in-process queue so concurrent callers (UI + background task) cannot interleave sequence numbers.
 */
export class RouteStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: SqlDriver) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Creates or migrates the schema. Safe to call on every start. */
  init(): Promise<void> {
    return this.serial(async () => {
      const row = await this.db.first<{ user_version: number }>('PRAGMA user_version');
      const version = row?.user_version ?? 0;
      if (version > SCHEMA_VERSION) {
        throw new Error(`Local database version ${version} is newer than this app supports (${SCHEMA_VERSION}).`);
      }
      if (version === 0) await this.db.exec('PRAGMA journal_mode = WAL;');
      if (version < SCHEMA_VERSION) {
        await this.db.transaction(async (tx) => {
          if (version < 1) await tx.exec(SCHEMA_V1);
          if (version < 2) await tx.exec(SCHEMA_V2);
          if (version < 3) await tx.exec(SCHEMA_V3);
        });
        await this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
      }
      await this.db.exec('PRAGMA foreign_keys = ON;');
    });
  }

  createSession(s: { id: string; activity: ActivityType; trackingMode: TrackingMode; startedAt: number }): Promise<SessionRecord> {
    return this.serial(async () => {
      await this.db.run(
        `INSERT INTO sessions (id, activity, status, tracking_mode, started_at) VALUES (?, ?, 'active', ?, ?)`,
        [s.id, s.activity, s.trackingMode, s.startedAt],
      );
      return { id: s.id, activity: s.activity, status: 'active', trackingMode: s.trackingMode, startedAt: s.startedAt, endedAt: null, lastSeq: 0, interruptions: 0, pausedMs: 0, pausedAt: null };
    });
  }

  getSession(id: string): Promise<SessionRecord | null> {
    return this.serial(async () => {
      const r = await this.db.first<SessionRow>('SELECT * FROM sessions WHERE id = ?', [id]);
      return r ? toSession(r) : null;
    });
  }

  /** The unfinished session, if any (active or interrupted). At most one is ever created. */
  getUnfinishedSession(): Promise<SessionRecord | null> {
    return this.serial(async () => {
      const r = await this.db.first<SessionRow>(
        `SELECT * FROM sessions WHERE status IN ('active','interrupted') ORDER BY started_at DESC LIMIT 1`,
      );
      return r ? toSession(r) : null;
    });
  }

  /**
   * Validates and stores fixes for an ACTIVE session, in order. Returns what was kept so callers can update
   * the UI without re-reading the table. Fixes for a session that is not active are ignored.
   */
  appendFixes(sessionId: string, fixes: readonly RawFix[]): Promise<AppendResult> {
    return this.serial(() =>
      this.db.transaction(async (tx) => {
        const rejected: Record<FixRejection, number> = { malformed: 0, out_of_order: 0, duplicate_timestamp: 0 };
        const session = await tx.first<SessionRow>('SELECT * FROM sessions WHERE id = ?', [sessionId]);
        if (!session || session.status !== 'active') return { accepted: [], rejected };

        const lastRow = await tx.first<{ ts: number | null }>('SELECT MAX(ts) AS ts FROM points WHERE session_id = ?', [sessionId]);
        let lastTs = lastRow?.ts ?? null;
        let seq = session.last_seq;
        const accepted: GpsPoint[] = [];

        // Deliver in timestamp order so one out-of-order batch does not discard good fixes.
        const ordered = [...fixes].sort((a, b) => a.timestamp - b.timestamp);
        for (const fix of ordered) {
          const d = decideFix(fix, lastTs);
          if (!d.ok) {
            rejected[d.reason] += 1;
            continue;
          }
          seq += 1;
          const p = d.point;
          await tx.run(
            `INSERT INTO points (session_id, seq, lat, lng, ts, accuracy, speed, altitude, heading, mocked)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [sessionId, seq, p.lat, p.lng, p.timestamp, p.accuracy ?? null, p.speed ?? null, p.altitude ?? null, p.heading ?? null, p.mocked ? 1 : 0],
          );
          lastTs = p.timestamp;
          accepted.push(p);
        }
        if (accepted.length > 0) await tx.run('UPDATE sessions SET last_seq = ? WHERE id = ?', [seq, sessionId]);
        return { accepted, rejected };
      }),
    );
  }

  getPoints(sessionId: string): Promise<GpsPoint[]> {
    return this.serial(async () => {
      const rows = await this.db.all<PointRow>(
        'SELECT lat, lng, ts, accuracy, speed, altitude, heading, mocked FROM points WHERE session_id = ? ORDER BY seq',
        [sessionId],
      );
      return rows.map(toPoint);
    });
  }

  /** `at` is when tracking actually stopped (now for a user pause, the last fix time after a kill). */
  markInterrupted(id: string, at: number): Promise<void> {
    return this.serial(async () => {
      await this.db.run(
        `UPDATE sessions SET status = 'interrupted', interruptions = interruptions + 1, paused_at = ? WHERE id = ? AND status = 'active'`,
        [at, id],
      );
    });
  }

  reactivate(id: string, mode: TrackingMode, now: number): Promise<void> {
    return this.serial(async () => {
      const r = await this.db.run(
        `UPDATE sessions SET status = 'active', tracking_mode = ?,
           paused_ms = paused_ms + MAX(0, ? - COALESCE(paused_at, ?)), paused_at = NULL
         WHERE id = ? AND status = 'interrupted'`,
        [mode, now, now, id],
      );
      if (r.changes === 0) throw new TrackingError('BAD_STATE', 'Only an interrupted session can be resumed.');
    });
  }

  finish(id: string, endedAt: number): Promise<void> {
    return this.serial(async () => {
      await this.db.run(
        `UPDATE sessions SET status = 'finished', ended_at = ?,
           paused_ms = paused_ms + CASE WHEN paused_at IS NULL THEN 0 ELSE MAX(0, ? - paused_at) END, paused_at = NULL
         WHERE id = ? AND status != 'finished'`,
        [endedAt, endedAt, id],
      );
    });
  }

  /** Newest first. */
  listSessions(status: SessionStatus): Promise<SessionRecord[]> {
    return this.serial(async () => {
      const rows = await this.db.all<SessionRow>('SELECT * FROM sessions WHERE status = ? ORDER BY started_at DESC', [status]);
      return rows.map(toSession);
    });
  }

  getLastTimestamp(sessionId: string): Promise<number | null> {
    return this.serial(async () => {
      const r = await this.db.first<{ ts: number | null }>('SELECT MAX(ts) AS ts FROM points WHERE session_id = ?', [sessionId]);
      return r?.ts ?? null;
    });
  }

  /** Inserts an already-finished session with its points in one transaction. Used for imported/demo data. */
  importFinishedSession(s: { id: string; activity: ActivityType; startedAt: number; endedAt: number }, points: readonly GpsPoint[]): Promise<void> {
    return this.serial(() =>
      this.db.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO sessions (id, activity, status, tracking_mode, started_at, ended_at, last_seq) VALUES (?, ?, 'finished', 'background', ?, ?, ?)`,
          [s.id, s.activity, s.startedAt, s.endedAt, points.length],
        );
        let seq = 0;
        for (const p of points) {
          seq += 1;
          await tx.run(
            `INSERT INTO points (session_id, seq, lat, lng, ts, accuracy, speed, altitude, heading, mocked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [s.id, seq, p.lat, p.lng, p.timestamp, p.accuracy ?? null, p.speed ?? null, p.altitude ?? null, p.heading ?? null, p.mocked ? 1 : 0],
          );
        }
      }),
    );
  }

  /** Deletes every FINISHED session whose id starts with `prefix`. Unfinished sessions are never touched. */
  deleteFinishedByPrefix(prefix: string): Promise<number> {
    return this.serial(() =>
      this.db.transaction(async (tx) => {
        const like = `${prefix.replace(/[\\%_]/g, '\\$&')}%`;
        await tx.run(`DELETE FROM points WHERE session_id IN (SELECT id FROM sessions WHERE status = 'finished' AND id LIKE ? ESCAPE '\\')`, [like]);
        const r = await tx.run(`DELETE FROM sessions WHERE status = 'finished' AND id LIKE ? ESCAPE '\\'`, [like]);
        return r.changes;
      }),
    );
  }

  getSetting(key: string): Promise<string | null> {
    return this.serial(async () => (await this.db.first<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]))?.value ?? null);
  }

  setSetting(key: string, value: string): Promise<void> {
    return this.serial(async () => {
      await this.db.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);
    });
  }

  /** Deletes every FINISHED session and its points. Unfinished sessions and settings are kept. Returns how many sessions. */
  deleteAllFinished(): Promise<number> {
    return this.serial(() =>
      this.db.transaction(async (tx) => {
        await tx.run(`DELETE FROM points WHERE session_id IN (SELECT id FROM sessions WHERE status = 'finished')`);
        return (await tx.run(`DELETE FROM sessions WHERE status = 'finished'`)).changes;
      }),
    );
  }

  /** Permanently removes a session and its points. Only for sessions the user explicitly discards. */
  deleteSession(id: string): Promise<void> {
    return this.serial(() =>
      this.db.transaction(async (tx) => {
        await tx.run('DELETE FROM points WHERE session_id = ?', [id]);
        await tx.run('DELETE FROM sessions WHERE id = ?', [id]);
      }),
    );
  }
}
