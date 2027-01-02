/**
 * @file src/infra/redis/bullmq.ts
 * @description Dedicated Redis connection for BullMQ queues and workers.
 * DEC-810: separate from `redisLifecycle` because BullMQ requires
 * `maxRetriesPerRequest: null` (blocking commands). Reusing `redisLifecycle`
 * (which sets `maxRetriesPerRequest: 3`) would hang worker operations.
 *
 * Connection is LAZY — created on first call, not on module import. This
 * ensures `NODE_ENV=test` runs do not open unnecessary Redis connections.
 */

import IORedis from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/index.js';

let connection: IORedis | null = null;

/**
 * Returns the shared BullMQ connection (lazy-initialized).
 * Do NOT close this directly — use `closeBullmqConnection()`.
 */
export function getBullmqConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(env.REDIS_URL, {
      db: env.REDIS_DB,
      maxRetriesPerRequest: null, // REQUIRED by BullMQ for blocking ops
      enableReadyCheck: false, // BullMQ manages readiness
    });
    connection.on('error', (err: unknown) => {
      logger.warn({ err }, 'BullMQ Redis connection error');
    });
  }
  return connection;
}

const CLOSE_QUIT_TIMEOUT_MS = 2000;

/**
 * Idempotent close. Safe to call multiple times and when never connected.
 */
export async function closeBullmqConnection(): Promise<void> {
  if (!connection) return;
  const c = connection;
  connection = null;

  if (c.status === 'end' || c.status === 'close') {
    try {
      c.disconnect(false);
    } catch {
      // Best-effort close for already-ended/closing client
    }
    return;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      c.quit(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`BullMQ Redis quit timed out after ${CLOSE_QUIT_TIMEOUT_MS}ms`));
        }, CLOSE_QUIT_TIMEOUT_MS);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      }),
    ]);
  } catch (err: unknown) {
    logger.warn({ err }, 'Error while closing BullMQ connection');
    try {
      c.disconnect(false);
    } catch {
      // Best-effort force close fallback
    }
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
