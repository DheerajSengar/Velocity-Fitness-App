/**
 * Minimal async SQL surface the route store needs. It exists so the store logic can be unit-tested in Node
 * (against node:sqlite) and run on the device (against expo-sqlite) without change.
 */
export type SqlValue = string | number | null;

export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
  /** Runs `fn` atomically. Throwing rolls everything back. */
  transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T>;
}
