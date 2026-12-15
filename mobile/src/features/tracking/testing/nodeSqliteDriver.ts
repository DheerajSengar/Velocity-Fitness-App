import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqlDriver, SqlValue } from '../sqlDriver';

/** TEST-ONLY driver: runs the real RouteStore SQL against Node's built-in SQLite. Never imported by app code. */
export class NodeSqliteDriver implements SqlDriver {
  private depth = 0;

  constructor(readonly db: DatabaseSync = new DatabaseSync(':memory:')) {}

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<{ changes: number }> {
    const r = this.db.prepare(sql).run(...(params as SQLInputValue[]));
    return { changes: Number(r.changes) };
  }

  async all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
  }

  async first<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | null> {
    return (this.db.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined) ?? null;
  }

  async transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T> {
    if (this.depth > 0) throw new Error('Nested transactions are not supported');
    this.depth++;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(this);
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
}
