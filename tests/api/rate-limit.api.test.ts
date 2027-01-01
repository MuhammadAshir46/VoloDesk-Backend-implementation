/**
 * @file tests/api/rate-limit.api.test.ts
 * @description Real-HTTP API tests for global apiRateLimit, strict authRateLimit,
 * health endpoint bypass, and fail-open behavior (Phase 13-C).
 *
 * Requires live Redis (and PostgreSQL for /health/ready). Cleans up all `rate:api:*`
 * and `rate:auth:*` keys after every test.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { __setRateLimitForceEnableForTest } from '../../src/core/middleware/rateLimit.js';
import { redis, redisLifecycle } from '../../src/infra/redis/client.js';
import { ERROR_CODES } from '../../src/core/errors/codes.js';

const app = createApp();

async function cleanupRateLimitKeys(): Promise<void> {
  const [apiKeys, authKeys] = await Promise.all([
    redis.keys('rate:api:*'),
    redis.keys('rate:auth:*'),
  ]);
  const allKeys = [...apiKeys, ...authKeys];
  if (allKeys.length > 0) {
    await redis.del(...allKeys);
  }
}

describe('Rate Limiting API (Phase 13-C)', () => {
  beforeEach(async () => {
    await cleanupRateLimitKeys();
    __setRateLimitForceEnableForTest(true);
  });

  afterEach(async () => {
    __setRateLimitForceEnableForTest(false);
    vi.restoreAllMocks();
    await cleanupRateLimitKeys();
  });

  it('apiRateLimit allows 100 requests and returns 429 on 101st request', async () => {
    for (let i = 1; i <= 100; i += 1) {
      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('X-Forwarded-For', '198.51.100.10');
      expect(res.status).not.toBe(429);
      expect(res.headers['x-ratelimit-limit']).toBe('100');
      expect(res.headers['x-ratelimit-remaining']).toBe(String(100 - i));
    }

    const blocked = await request(app)
      .get('/api/v1/auth/me')
      .set('X-Forwarded-For', '198.51.100.10');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
  });

  it('authRateLimit allows 10 POST /login attempts and returns 429 on 11th', async () => {
    for (let i = 1; i <= 10; i += 1) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.20')
        .send({});
      expect(res.status).not.toBe(429);
      expect(res.headers['x-ratelimit-limit']).toBe('10');
    }

    const blocked = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.20')
      .send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('authRateLimit isolates limits per client IP via trust proxy (X-Forwarded-For)', async () => {
    for (let i = 1; i <= 10; i += 1) {
      await request(app)
        .post('/api/v1/auth/refresh')
        .set('X-Forwarded-For', '198.51.100.31')
        .send({});
    }

    const blockedIp = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', '198.51.100.31')
      .send({});
    expect(blockedIp.status).toBe(429);

    const otherIp = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', '198.51.100.32')
      .send({});
    expect(otherIp.status).not.toBe(429);
  });

  it('all 6 health endpoints bypass rate limiting (no X-RateLimit-Limit header)', async () => {
    const healthPaths = [
      '/health',
      '/health/live',
      '/health/ready',
      '/api/v1/health',
      '/api/v1/health/live',
      '/api/v1/health/ready',
    ];

    for (const healthPath of healthPaths) {
      const res = await request(app)
        .get(healthPath)
        .set('X-Forwarded-For', '198.51.100.40');
      expect(res.status).not.toBe(429);
      expect(res.headers['x-ratelimit-limit']).toBeUndefined();
    }
  });

  it('liveness health endpoints stay accessible even after API IP quota is exhausted', async () => {
    await redis.set('rate:api:198.51.100.50', '105', 'EX', 60);

    const apiRes = await request(app)
      .get('/api/v1/auth/me')
      .set('X-Forwarded-For', '198.51.100.50');
    expect(apiRes.status).toBe(429);

    const liveRes = await request(app)
      .get('/api/v1/health/live')
      .set('X-Forwarded-For', '198.51.100.50');
    expect(liveRes.status).toBe(200);
  });

  it('fails open and allows request when Redis eval fails during rate limit check', async () => {
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue({
      eval: vi.fn(async () => {
        throw new Error('ECONNRESET');
      }),
      ttl: vi.fn(async () => 0),
    } as never);

    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('X-Forwarded-For', '198.51.100.60');
    expect(res.status).not.toBe(429);
    expect(res.headers['x-ratelimit-reset']).toBe('0');
  });
});
