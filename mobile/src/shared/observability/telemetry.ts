export type TelemetryKind = 'event' | 'error';

export interface TelemetryRecord {
  readonly id: number;
  readonly timestamp: string;
  readonly kind: TelemetryKind;
  readonly name: string;
  readonly data?: Record<string, string | number | boolean>;
}

const MAX_EVENTS = 100;
let seq = 0;
const buffer: TelemetryRecord[] = [];
const listeners = new Set<() => void>();

function push(record: TelemetryRecord): void {
  buffer.push(record);
  if (buffer.length > MAX_EVENTS) buffer.shift();
  for (const fn of listeners) fn();
}

export function recordEvent(name: string, data?: Record<string, string | number | boolean>): void {
  push({
    id: ++seq,
    timestamp: new Date().toISOString(),
    kind: 'event',
    name,
    ...(data ? { data } : {}),
  });
}

export function recordError(source: string, err: unknown, extra?: Record<string, string | number | boolean>): void {
  const message = err instanceof Error ? err.message : String(err);
  push({
    id: ++seq,
    timestamp: new Date().toISOString(),
    kind: 'error',
    name: source,
    data: { message, ...extra },
  });
}

export function getRecentEvents(): readonly TelemetryRecord[] {
  return [...buffer];
}

export function clearEvents(): void {
  buffer.length = 0;
  for (const fn of listeners) fn();
}

export function subscribeTelemetry(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Installs a non-intrusive global JS error listener on React Native's `ErrorUtils`
 * while preserving the existing default handler.
 */
export function installGlobalErrorCapture(): () => void {
  const g = globalThis as {
    ErrorUtils?: {
      getGlobalHandler?: () => (err: unknown, isFatal?: boolean) => void;
      setGlobalHandler?: (fn: (err: unknown, isFatal?: boolean) => void) => void;
    };
  };
  const eu = g.ErrorUtils;
  if (!eu?.getGlobalHandler || !eu?.setGlobalHandler) return () => undefined;

  const prev = eu.getGlobalHandler();
  const wrapped = (err: unknown, isFatal?: boolean) => {
    recordError('global_js_error', err, { fatal: Boolean(isFatal) });
    prev?.(err, isFatal);
  };
  eu.setGlobalHandler(wrapped);
  return () => eu.setGlobalHandler?.(prev);
}
