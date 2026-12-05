import { RedisInfrastructure } from './lifecycle.js';
import { healthRegistry } from '../../core/health/registry.js';

export const redisLifecycle = new RedisInfrastructure();

healthRegistry.registerRedisProbe(async () => {
  const report = await redisLifecycle.verifyReady();
  return {
    redis_main: report.clients.main,
    redis_pub: report.clients.publisher,
    redis_sub: report.clients.subscriber,
    redis_jti: report.clients.jti,
  };
});

/**
 * Main app Redis client — sessions (auth:refresh:*) + general use.
 * Uses configured REDIS_URL.
 */
export const redis = redisLifecycle.getClient();

/**
 * Pub/Sub publisher — publishes to rt:events channel.
 */
export const redisPublisher = redisLifecycle.getPublisher();

/**
 * Pub/Sub subscriber — subscribes to rt:events channel.
 */
export const redisSubscriber = redisLifecycle.getSubscriber();

/**
 * JTI blacklist Redis client.
 */
export const redisJti = redisLifecycle.getJtiClient();
