import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp, type AppDeps } from './app.js';
import { loadEnv } from './config/env.js';
import { setLogSink } from './shared/observability.js';

describe('app', () => {
  const app = createApp();

  it('reports health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('returns a structured 404 for unknown routes', async () => {
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects malformed JSON without leaking internals', async () => {
    const res = await request(app).post('/health').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toMatch(/SyntaxError|at /);
  });

  it('rejects oversized bodies with 413', async () => {
    const res = await request(app).post('/health').send({ blob: 'x'.repeat(300_000) });
    expect(res.status).toBe(413);
  });

  it('propagates or generates X-Request-Id and emits structured access logs', async () => {
    const lines: string[] = [];
    const restore = setLogSink((_lvl, line) => lines.push(line));
    try {
      const res1 = await request(app).get('/health');
      expect(res1.headers['x-request-id']).toBeTruthy();

      const res2 = await request(app).get('/health').set('X-Request-Id', 'trace-abc-123');
      expect(res2.headers['x-request-id']).toBe('trace-abc-123');
    } finally {
      restore();
    }
    const parsed = lines.map((l) => JSON.parse(l) as { msg: string; requestId?: string; status?: number });
    expect(parsed.some((p) => p.msg === 'http_request' && p.requestId === 'trace-abc-123' && p.status === 200)).toBe(true);
  });

  it('exposes /metrics in Prometheus format', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('http_requests_total');
    expect(res.text).toContain('process_uptime_seconds');
  });

  it('reports /ready 503 when no checkReady is wired and 200/503 based on dependency health', async () => {
    const noDepsRes = await request(app).get('/ready');
    expect(noDepsRes.status).toBe(503);

    const fakeDeps = { social: {} as AppDeps['social'], jwtSecret: 'x'.repeat(32) };
    const healthyApp = createApp({ ...fakeDeps, checkReady: async () => true });
    const okRes = await request(healthyApp).get('/ready');
    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({ status: 'ready' });

    const failingApp = createApp({
      ...fakeDeps,
      checkReady: async () => {
        throw new Error('mongo down');
      },
    });
    const failRes = await request(failingApp).get('/ready');
    expect(failRes.status).toBe(503);
    expect(failRes.body.status).toBe('not_ready');
  });
});

describe('loadEnv', () => {
  it('accepts a valid environment', () => {
    const env = loadEnv({ MONGODB_URI: 'mongodb://localhost:27017/?replicaSet=rs0', JWT_SECRET: 'a'.repeat(32) });
    expect(env.PORT).toBe(3000);
    expect(env.MONGODB_DB_NAME).toBe('fitness');
  });

  it('reports every problem and rejects a short JWT secret', () => {
    expect(() => loadEnv({ JWT_SECRET: 'short' })).toThrow(/MONGODB_URI.*JWT_SECRET|JWT_SECRET.*MONGODB_URI/);
  });

  it('rejects a non-MongoDB connection string', () => {
    expect(() => loadEnv({ MONGODB_URI: 'postgres://x', JWT_SECRET: 'a'.repeat(32) })).toThrow(/MONGODB_URI/);
  });
});
