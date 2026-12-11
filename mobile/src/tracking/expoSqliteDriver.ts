import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { SqlDriver, SqlValue } from './sqlDriver';

class ExpoSqliteDriver implements SqlDriver {
  constructor(private readonly db: SQLiteDatabase) {}

  exec(sql: string): Promise<void> {
    return this.db.execAsync(sql);
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<{ changes: number }> {
    const r = await this.db.runAsync(sql, [...params]);
    return { changes: r.changes };
  }

  all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    return this.db.getAllAsync<T>(sql, [...params]);
  }

  first<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | null> {
    return this.db.getFirstAsync<T>(sql, [...params]);
  }

  transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T> {
    // Exclusive transaction: no other statement on this connection interleaves, and it rolls back on throw.
    let result!: T;
    return this.db
      .withExclusiveTransactionAsync(async (txn) => {
        result = await fn(new ExpoSqliteDriver(txn as unknown as SQLiteDatabase));
      })
      .then(() => result);
  }
}

export async function openExpoSqliteDriver(name = 'fitness-tracking.db'): Promise<SqlDriver> {
  const db = await openDatabaseAsync(name);
  // The background task and the UI can both write; wait for a lock instead of failing immediately.
  await db.execAsync('PRAGMA busy_timeout = 5000;');
  return new ExpoSqliteDriver(db);
}
