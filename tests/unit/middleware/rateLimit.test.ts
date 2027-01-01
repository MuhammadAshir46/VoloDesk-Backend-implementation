/**
 * @file tests/unit/middleware/rateLimit.test.ts
 * @description Pure unit tests for global `apiRateLimit` and strict `authRateLimit`
 * middleware (Phase 13-C — NFR-SEC-08 / DEC-813).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import {
  apiRateLimit,
  authRateLimit,
  __setRateLimitForceEnableForTest,
} from '../../../src/core/middleware/rateLimit.js';
import { redisLifecycle } from '../../../src/infra/redis/client.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';

interface MockResponse {
  res: Response;
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
}

function createMockResponse(): MockResponse {
  const headers: Record<string, string> = {};
  const state: MockResponse = {
    headers,
    statusCode: 200,
    body: undefined,
    res: {} as Response,
  };

  state.res = {
    setHeader(name: string, value: string | number | readonly string[]) {
      headers[name.toLowerCase()] = String(value);
      return state.res;
    },
    status(code: number) {
      state.statusCode = code;
      return state.res;
    },
    json(payload: unknown) {
      state.body = payload;
      return state.res;
    },
  } as unknown as Response;

  return state;
}

function createMockRequest(ip: string = '203.0.113.10'): Request {
  return {
    ip,
    socket: { remoteAddress: ip },
  } as unknown as Request;
}

function createFakeRedisClient(evalFn: (...args: unknown[]) => Promise<number>, ttlValue = 45) {
  return {
    eval: vi.fn(evalFn),
    ttl: vi.fn(async () => ttlValue),
  };
}

describe('rateLimit middleware (Phase 13-C)', () => {
  beforeEach(() => {
    __setRateLimitForceEnableForTest(true);
  });

  afterEach(() => {
    __setRateLimitForceEnableForTest(false);
    vi.restoreAllMocks();
  });

  it('apiRateLimit allows first request and sets X-RateLimit-Limit / Remaining', async () => {
    const fake = createFakeRedisClient(async () => 1);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await apiRateLimit(createMockRequest(), mockRes.res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(mockRes.headers['x-ratelimit-limit']).toBe('100');
    expect(mockRes.headers['x-ratelimit-remaining']).toBe('99');
    expect(fake.eval).toHaveBeenCalledWith(expect.any(String), 1, 'rate:api:203.0.113.10', 60);
  });

  it('apiRateLimit blocks 101st request with 429 RATE_LIMIT_EXCEEDED', async () => {
    const fake = createFakeRedisClient(async () => 101, 42);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await apiRateLimit(createMockRequest(), mockRes.res, next);

    expect(next).not.toHaveBeenCalled();
    expect(mockRes.statusCode).toBe(429);
    expect(mockRes.body).toMatchObject({
      success: false,
      error: {
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      },
    });
  });

  it('apiRateLimit sets Retry-After, X-RateLimit-Remaining=0, and X-RateLimit-Reset on 429', async () => {
    const fake = createFakeRedisClient(async () => 101, 30);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    const beforeEpoch = Math.floor(Date.now() / 1000);
    await apiRateLimit(createMockRequest(), mockRes.res, next);

    expect(mockRes.headers['retry-after']).toBe('30');
    expect(mockRes.headers['x-ratelimit-limit']).toBe('100');
    expect(mockRes.headers['x-ratelimit-remaining']).toBe('0');
    const resetVal = Number(mockRes.headers['x-ratelimit-reset']);
    expect(resetVal).toBeGreaterThanOrEqual(beforeEpoch + 30);
  });

  it('apiRateLimit clamps Retry-After to at least 1 when Redis TTL returns -1', async () => {
    const fake = createFakeRedisClient(async () => 105, -1);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await apiRateLimit(createMockRequest(), mockRes.res, next);

    expect(mockRes.statusCode).toBe(429);
    expect(mockRes.headers['retry-after']).toBe('1');
  });

  it('apiRateLimit fails open when Redis throws and calls next()', async () => {
    const fake = createFakeRedisClient(async () => {
      throw new Error('Redis unavailable');
    });
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await apiRateLimit(createMockRequest(), mockRes.res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(mockRes.headers['x-ratelimit-limit']).toBe('100');
    expect(mockRes.headers['x-ratelimit-remaining']).toBe('100');
    expect(mockRes.headers['x-ratelimit-reset']).toBe('0');
  });

  it('authRateLimit allows 10th request within window', async () => {
    const fake = createFakeRedisClient(async () => 10);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await authRateLimit(createMockRequest('198.51.100.7'), mockRes.res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(mockRes.headers['x-ratelimit-limit']).toBe('10');
    expect(mockRes.headers['x-ratelimit-remaining']).toBe('0');
    expect(fake.eval).toHaveBeenCalledWith(expect.any(String), 1, 'rate:auth:198.51.100.7', 60);
  });

  it('authRateLimit blocks 11th request with 429 and auth message', async () => {
    const fake = createFakeRedisClient(async () => 11, 55);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await authRateLimit(createMockRequest('198.51.100.7'), mockRes.res, next);

    expect(next).not.toHaveBeenCalled();
    expect(mockRes.statusCode).toBe(429);
    expect(mockRes.headers['retry-after']).toBe('55');
    expect(mockRes.body).toMatchObject({
      success: false,
      error: {
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: expect.stringMatching(/Authentication rate limit exceeded/i),
      },
    });
  });

  it('skips rate limiting in NODE_ENV=test when forceEnableForTest is false without calling Redis', async () => {
    __setRateLimitForceEnableForTest(false);
    const spy = vi.spyOn(redisLifecycle, 'getClient');

    const mockRes = createMockResponse();
    const next = vi.fn() as NextFunction;

    await apiRateLimit(createMockRequest(), mockRes.res, next);
    await authRateLimit(createMockRequest(), mockRes.res, next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(spy).not.toHaveBeenCalled();
  });

  it('__setRateLimitForceEnableForTest toggles enforcement on and off cleanly', async () => {
    const fake = createFakeRedisClient(async () => 101, 10);
    vi.spyOn(redisLifecycle, 'getClient').mockReturnValue(fake as never);

    __setRateLimitForceEnableForTest(true);
    const blockedRes = createMockResponse();
    const blockedNext = vi.fn() as NextFunction;
    await apiRateLimit(createMockRequest(), blockedRes.res, blockedNext);
    expect(blockedRes.statusCode).toBe(429);
    expect(blockedNext).not.toHaveBeenCalled();

    __setRateLimitForceEnableForTest(false);
    const bypassedRes = createMockResponse();
    const bypassedNext = vi.fn() as NextFunction;
    await apiRateLimit(createMockRequest(), bypassedRes.res, bypassedNext);
    expect(bypassedNext).toHaveBeenCalledTimes(1);
  });
});
