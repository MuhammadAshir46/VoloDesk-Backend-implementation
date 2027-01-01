/**
 * @file src/core/middleware/rateLimit.ts
 * @description Global API and auth-specific Redis rate limiters (NFR-SEC-08 / DEC-813 / FR-API-10).
 *
 * Mirrors `src/modules/attachments/middleware/rate-limit.middleware.ts`:
 * - Atomic Lua INCR + EXPIRE (prevents immortal keys without TTL)
 * - Fail-open on Redis errors (auth itself is fail-closed)
 * - Standard Retry-After + X-RateLimit-* headers
 * - Test bypass: skipped in NODE_ENV === 'test' unless `__setRateLimitForceEnableForTest(true)`
 */

import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { env } from '../../config/env.js';
import { RATE_LIMIT_POLICY } from '../../config/policy.js';
import { redisLifecycle } from '../../infra/redis/client.js';
import { logger } from '../logger/index.js';
import { sendError } from '../responses/index.js';
import { ERROR_CODES } from '../errors/codes.js';

const API_WINDOW_SECONDS = Math.max(1, Math.ceil(env.RATE_LIMIT_WINDOW_MS / 1000));
const API_MAX = env.RATE_LIMIT_MAX;
const AUTH_WINDOW_SECONDS = Math.max(1, Math.ceil(RATE_LIMIT_POLICY.AUTH_WINDOW_MS / 1000));
const AUTH_MAX = RATE_LIMIT_POLICY.AUTH_MAX_REQUESTS;

/**
 * Atomic INCR + EXPIRE via Lua.
 * Prevents permanent lockout if EXPIRE fails after INCR.
 */
const RATE_LIMIT_LUA = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return count
`;

let forceEnableForTest = false;

/**
 * Injectable test override — `env.NODE_ENV` is Zod-parsed at module load, so
 * dedicated rate-limit tests toggle this flag to exercise limiting while
 * existing test suites bypass throttling cleanly.
 */
export function __setRateLimitForceEnableForTest(enable: boolean): void {
  forceEnableForTest = enable;
}

interface LimiterOptions {
  keyPrefix: string;
  windowSeconds: number;
  maxRequests: number;
  message: string;
}

function createRedisRateLimiter(options: LimiterOptions): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (env.NODE_ENV === 'test' && !forceEnableForTest) {
      next();
      return;
    }

    const ip = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    const key = `${options.keyPrefix}${ip}`;

    try {
      const client = redisLifecycle.getClient();
      const count = (await client.eval(
        RATE_LIMIT_LUA,
        1,
        key,
        options.windowSeconds,
      )) as number;

      if (count > options.maxRequests) {
        const ttl = await client.ttl(key);
        const retryAfter = Math.max(1, ttl);
        res.setHeader('Retry-After', String(retryAfter));
        res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
        res.setHeader('X-RateLimit-Remaining', '0');
        res.setHeader(
          'X-RateLimit-Reset',
          String(Math.floor(Date.now() / 1000) + retryAfter),
        );
        sendError(res, 429, ERROR_CODES.RATE_LIMIT_EXCEEDED, options.message);
        return;
      }

      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - count)));
      next();
    } catch (err: unknown) {
      logger.error(
        { err, keyPrefix: options.keyPrefix },
        'Rate limit check failed — failing open (auth is fail-closed)',
      );
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(options.maxRequests));
      res.setHeader('X-RateLimit-Reset', '0');
      next();
    }
  };
}

/**
 * Global API v1 rate limiter (100 req / 1 min by default, aligned with Nginx api_limit).
 */
export const apiRateLimit = createRedisRateLimiter({
  keyPrefix: 'rate:api:',
  windowSeconds: API_WINDOW_SECONDS,
  maxRequests: API_MAX,
  message: `Rate limit exceeded (${API_MAX} requests per ${API_WINDOW_SECONDS}s window)`,
});

/**
 * Strict auth endpoint rate limiter (10 req / 1 min, aligned with Nginx auth_limit).
 * Mounted on brute-force-sensitive public routes: POST /login, POST /refresh.
 */
export const authRateLimit = createRedisRateLimiter({
  keyPrefix: 'rate:auth:',
  windowSeconds: AUTH_WINDOW_SECONDS,
  maxRequests: AUTH_MAX,
  message: `Authentication rate limit exceeded (${AUTH_MAX} requests per ${AUTH_WINDOW_SECONDS}s window)`,
});
