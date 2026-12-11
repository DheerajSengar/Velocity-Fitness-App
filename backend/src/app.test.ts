import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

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
