import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../../src/app.js';
import { healthRegistry } from '../../../src/core/health/registry.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { redisLifecycle } from '../../../src/infra/redis/client.js';

describe('Package B — health liveness, readiness, and backward-compatible /health', () => {
  beforeEach(() => {
    healthRegistry.reset();
    healthRegistry.setReady(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /health/live always returns 200 { status: "ok" } even when deps are down', async () => {
    healthRegistry.setReady(false);
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('DB down'));
    vi.spyOn(redisLifecycle, 'verifyReady').mockResolvedValue({
      ready: false,
      clients: { main: 'down', publisher: 'down', subscriber: 'down', jti: 'down' },
    });

    const app = createApp();
    const res = await request(app).get('/health/live');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /health/ready returns 200 when all dependencies are up and app is ready', async () => {
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ '?column?': 1 }]);
    vi.spyOn(redisLifecycle, 'verifyReady').mockResolvedValue({
      ready: true,
      clients: { main: 'up', publisher: 'up', subscriber: 'up', jti: 'up' },
    });

    const app = createApp();
    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ready: true,
      dependencies: expect.objectContaining({
        pg: 'up',
        redis_main: 'up',
        redis_pub: 'up',
        redis_sub: 'up',
        redis_jti: 'up',
      }),
    });
  });

  it('GET /health/ready returns 503 when PostgreSQL is down', async () => {
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(
      new Error('Connection refused for postgresql://admin:supersecret@db.internal:5432/app'),
    );
    vi.spyOn(redisLifecycle, 'verifyReady').mockResolvedValue({
      ready: true,
      clients: { main: 'up', publisher: 'up', subscriber: 'up', jti: 'up' },
    });

    const app = createApp();
    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.ready).toBe(false);
    expect(res.body.dependencies.pg).toBe('down');
    expect(res.body.dependencies.redis_main).toBe('up');
  });

  it('GET /health/ready returns 503 when any Redis client is down', async () => {
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ '?column?': 1 }]);
    vi.spyOn(redisLifecycle, 'verifyReady').mockResolvedValue({
      ready: false,
      clients: { main: 'up', publisher: 'up', subscriber: 'down', jti: 'up' },
    });

    const app = createApp();
    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.ready).toBe(false);
    expect(res.body.dependencies.pg).toBe('up');
    expect(res.body.dependencies.redis_sub).toBe('down');
  });

  it('GET /health/ready returns 503 when app is shutting down (setReady(false))', async () => {
    healthRegistry.setReady(false);
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ '?column?': 1 }]);
    vi.spyOn(redisLifecycle, 'verifyReady').mockResolvedValue({
      ready: true,
      clients: { main: 'up', publisher: 'up', subscriber: 'up', jti: 'up' },
    });

    const app = createApp();
    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.ready).toBe(false);
  });

  it('GET /health preserves original backward-compatible response shape', async () => {
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ '?column?': 1 }]);
    vi.spyOn(redisLifecycle.getClient(), 'ping').mockResolvedValue('PONG');

    const app = createApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        status: 'healthy',
        timestamp: expect.any(String),
        uptimeSeconds: expect.any(Number),
        components: {
          database: 'up',
          redis: 'up',
        },
      },
    });
  });

  it('mounts health explicitly at /api/v1/health rather than /api/v1 root', async () => {
    vi.spyOn(prisma, '$queryRaw').mockResolvedValue([{ '?column?': 1 }]);
    vi.spyOn(redisLifecycle, 'verifyReady').mockResolvedValue({
      ready: true,
      clients: { main: 'up', publisher: 'up', subscriber: 'up', jti: 'up' },
    });

    const app = createApp();
    const v1LiveRes = await request(app).get('/api/v1/health/live');
    expect(v1LiveRes.status).toBe(200);
    expect(v1LiveRes.body).toEqual({ status: 'ok' });

    const v1ReadyRes = await request(app).get('/api/v1/health/ready');
    expect(v1ReadyRes.status).toBe(200);
    expect(v1ReadyRes.body.ready).toBe(true);

    const v1RootRes = await request(app).get('/api/v1/');
    expect(v1RootRes.status).not.toBe(200);
    expect(v1RootRes.body?.data?.components).toBeUndefined();
  });

  it('exposes no secrets, URLs, or stack traces in /health/ready response', async () => {
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(
      new Error('Auth failed for postgresql://user:topsecret@db.host:5432/prod'),
    );
    vi.spyOn(redisLifecycle, 'verifyReady').mockRejectedValue(
      new Error('Auth failed for rediss://default:redis_secret_token@redis.host:6380'),
    );

    const app = createApp();
    const res = await request(app).get('/health/ready');

    const serialized = JSON.stringify(res.body);
    expect(res.status).toBe(503);
    expect(serialized).not.toContain('topsecret');
    expect(serialized).not.toContain('redis_secret_token');
    expect(serialized).not.toContain('postgresql://');
    expect(serialized).not.toContain('rediss://');
    expect(serialized).not.toContain('stack');
    expect(Object.keys(res.body).sort()).toEqual(['dependencies', 'ready']);
  });
});
