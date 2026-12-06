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
      maxRetriesPerRequest: null, // REQUIRED by BullMQ for blocking ops
      enableReadyCheck: false, // BullMQ manages readiness
    });
    connection.on('error', (err: unknown) => {
      logger.warn({ err }, 'BullMQ Redis connection error');
    });
  }
  return connection;
}

/**
 * Idempotent close. Safe to call multiple times and when never connected.
 */
export async function closeBullmqConnection(): Promise<void> {
  if (!connection) return;
  const c = connection;
  connection = null;
  try {
    await c.quit();
  } catch (err: unknown) {
    logger.warn({ err }, 'Error while closing BullMQ connection');
  }
}
