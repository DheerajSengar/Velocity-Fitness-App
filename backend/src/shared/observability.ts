import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly msg: string;
  readonly [key: string]: unknown;
}

export type LogSink = (level: LogLevel, line: string) => void;

const defaultSink: LogSink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

let activeSink: LogSink = defaultSink;

/** Overrides the log output sink (useful for unit tests). Returns a restore function. */
export function setLogSink(sink: LogSink): () => void {
  const prev = activeSink;
  activeSink = sink;
  return () => {
    activeSink = prev;
  };
}

function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return { value: String(err) };
}

export function log(level: LogLevel, msg: string, fields: Record<string, unknown> = {}): void {
  const safeFields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    safeFields[k] = k === 'err' || v instanceof Error ? serializeError(v) : v;
  }
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    msg,
    ...safeFields,
  };
  activeSink(level, JSON.stringify(entry));
}

export const logInfo = (msg: string, fields?: Record<string, unknown>) => log('info', msg, fields);
export const logWarn = (msg: string, fields?: Record<string, unknown>) => log('warn', msg, fields);
export const logError = (msg: string, fields?: Record<string, unknown>) => log('error', msg, fields);

/**
 * Lightweight in-memory HTTP metrics registry exposing Prometheus text format.
 */
export class MetricsRegistry {
  private readonly startedAtMs = Date.now();
  private totalRequests = 0;
  private totalErrors = 0;
  private totalDurationMs = 0;
  private readonly byStatusClass = new Map<string, number>();

  record(status: number, durationMs: number): void {
    this.totalRequests += 1;
    if (status >= 500) this.totalErrors += 1;
    this.totalDurationMs += Math.max(0, durationMs);
    const statusClass = `${Math.floor(status / 100)}xx`;
    this.byStatusClass.set(statusClass, (this.byStatusClass.get(statusClass) ?? 0) + 1);
  }

  snapshot() {
    return {
      totalRequests: this.totalRequests,
      totalErrors: this.totalErrors,
      totalDurationMs: this.totalDurationMs,
      uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      byStatusClass: Object.fromEntries(this.byStatusClass),
    };
  }

  toPrometheus(): string {
    const snap = this.snapshot();
    const mem = process.memoryUsage();
    const lines = [
      '# HELP http_requests_total Total number of HTTP requests handled.',
      '# TYPE http_requests_total counter',
      `http_requests_total ${snap.totalRequests}`,
      '# HELP http_errors_total Total number of HTTP 5xx responses.',
      '# TYPE http_errors_total counter',
      `http_errors_total ${snap.totalErrors}`,
      '# HELP http_request_duration_ms_sum Sum of HTTP request durations in milliseconds.',
      '# TYPE http_request_duration_ms_sum counter',
      `http_request_duration_ms_sum ${snap.totalDurationMs.toFixed(2)}`,
      '# HELP http_requests_by_status_total HTTP requests grouped by status class.',
      '# TYPE http_requests_by_status_total counter',
    ];
    for (const [cls, count] of Object.entries(snap.byStatusClass)) {
      lines.push(`http_requests_by_status_total{status_class="${cls}"} ${count}`);
    }
    lines.push(
      '# HELP process_uptime_seconds Process uptime in seconds.',
      '# TYPE process_uptime_seconds gauge',
      `process_uptime_seconds ${snap.uptimeSeconds}`,
      '# HELP process_resident_memory_bytes Resident set size in bytes.',
      '# TYPE process_resident_memory_bytes gauge',
      `process_resident_memory_bytes ${mem.rss}`,
    );
    return `${lines.join('\n')}\n`;
  }
}

export interface RequestWithId extends Request {
  requestId?: string;
}

/**
 * Attaches/propagates `X-Request-Id`, records request duration & status metrics,
 * and emits a structured JSON access log when the response finishes.
 */
export function observabilityMiddleware(metrics: MetricsRegistry) {
  return (req: RequestWithId, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id');
    const requestId = incoming && incoming.trim().length > 0 && incoming.length <= 128 ? incoming.trim() : randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      metrics.record(res.statusCode, durationMs);
      logInfo('http_request', {
        requestId,
        method: req.method,
        path: req.originalUrl || req.url,
        status: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
      });
    });

    next();
  };
}
