/**
 * @file src/modules/attachments/middleware/rate-limit.middleware.ts
 * @description Per-user atomic Redis rate limiter for attachment uploads (Phase 9 Package D).
 */

import type { Request, Response, NextFunction } from 'express';
import { redisLifecycle } from '../../../infra/redis/client.js';
import { logger } from '../../../core/logger/index.js';
import { sendError } from '../../../core/responses/index.js';
import { ERROR_CODES } from '../../../core/errors/codes.js';
import { ATTACHMENT_RATE_LIMIT_PER_MIN } from '../attachments.constants.js';

const WINDOW_SECONDS = 60;
const KEY_PREFIX = 'rate:attach:';

/**
 * D2 fix: Atomic INCR + EXPIRE via Lua.
 * Prevents permanent lockout if EXPIRE fails after INCR (race: key persists
 * with no TTL forever -> user permanently rate-limited).
 */
const RATE_LIMIT_LUA = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return count
`;

export async function attachmentRateLimit(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  // D2 fix: req.user guaranteed by authenticate middleware (runs first)
  const userId = req.user!.id;
  const key = `${KEY_PREFIX}${userId}`;

  try {
    const client = redisLifecycle.getClient();
    const count = (await client.eval(
      RATE_LIMIT_LUA,
      1,
      key,
      WINDOW_SECONDS,
    )) as number;

    if (count > ATTACHMENT_RATE_LIMIT_PER_MIN) {
      const ttl = await client.ttl(key);
      const retryAfter = Math.max(1, ttl);
      res.setHeader('Retry-After', String(retryAfter));
      res.setHeader('X-RateLimit-Limit', String(ATTACHMENT_RATE_LIMIT_PER_MIN));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader(
        'X-RateLimit-Reset',
        String(Math.floor(Date.now() / 1000) + retryAfter),
      );
      sendError(
        res,
        429,
        ERROR_CODES.RATE_LIMIT_EXCEEDED,
        `Attachment upload rate limit exceeded (${ATTACHMENT_RATE_LIMIT_PER_MIN}/min)`,
      );
      return;
    }

    res.setHeader('X-RateLimit-Limit', String(ATTACHMENT_RATE_LIMIT_PER_MIN));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(ATTACHMENT_RATE_LIMIT_PER_MIN - count),
    );
    next();
  } catch (err) {
    // D12 (A0.14 = FAIL-CLOSED auth): fail-open catch block (auth already blocks on Redis outage)
    logger.error(
      { err },
      'Rate limit check failed — failing open (auth is fail-closed)',
    );
    res.setHeader('X-RateLimit-Limit', String(ATTACHMENT_RATE_LIMIT_PER_MIN));
    res.setHeader('X-RateLimit-Remaining', String(ATTACHMENT_RATE_LIMIT_PER_MIN));
    res.setHeader('X-RateLimit-Reset', '0');
    next();
  }
}
