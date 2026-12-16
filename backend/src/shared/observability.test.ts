import { describe, expect, it } from 'vitest';
import { logError, logInfo, logWarn, MetricsRegistry, setLogSink } from './observability.js';

describe('structured logger', () => {
  it('writes valid JSON lines with level, timestamp, msg, and serialized errors', () => {
    const captured: Array<{ level: string; line: string }> = [];
    const restore = setLogSink((level, line) => captured.push({ level, line }));
    try {
      logInfo('server_started', { port: 3000 });
      logWarn('slow_query', { ms: 420 });
      logError('unhandled_error', { requestId: 'req-1', err: new Error('boom') });
    } finally {
      restore();
    }

    expect(captured).toHaveLength(3);
    const info = JSON.parse(captured[0]!.line) as Record<string, unknown>;
    expect(info.level).toBe('info');
    expect(info.msg).toBe('server_started');
    expect(info.port).toBe(3000);
    expect(typeof info.timestamp).toBe('string');

    const err = JSON.parse(captured[2]!.line) as { level: string; err: { name: string; message: string } };
    expect(err.level).toBe('error');
    expect(err.err.name).toBe('Error');
    expect(err.err.message).toBe('boom');
  });
});

describe('MetricsRegistry', () => {
  it('tracks request counts, errors, status classes, and Prometheus exposition format', () => {
    const metrics = new MetricsRegistry();
    metrics.record(200, 12.5);
    metrics.record(404, 3.25);
    metrics.record(500, 20.0);

    const snap = metrics.snapshot();
    expect(snap.totalRequests).toBe(3);
    expect(snap.totalErrors).toBe(1);
    expect(snap.byStatusClass).toEqual({ '2xx': 1, '4xx': 1, '5xx': 1 });

    const prom = metrics.toPrometheus();
    expect(prom).toContain('http_requests_total 3');
    expect(prom).toContain('http_errors_total 1');
    expect(prom).toContain('http_requests_by_status_total{status_class="2xx"} 1');
    expect(prom).toContain('http_requests_by_status_total{status_class="5xx"} 1');
    expect(prom).toContain('process_resident_memory_bytes');
  });
});
