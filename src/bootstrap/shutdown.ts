import type http from 'http';
import { logger } from '../core/logger/index.js';
import { healthRegistry } from '../core/health/registry.js';
import { disconnectDatabase } from '../core/db/prisma.js';
import { redisLifecycle } from '../infra/redis/client.js';
import { closeBullmqConnection } from '../infra/redis/bullmq.js';

export interface ClosableSocketServer {
  close: (cb?: (err?: Error) => void) => void;
}

export interface ShutdownContext {
  server: http.Server | null;
  io: ClosableSocketServer | null;
  closeBullmq?: () => Promise<void>;
  redis: { disconnectAll: () => Promise<void> };
  disconnectDb: () => Promise<void>;
  exit?: (code: number) => void;
  drainTimeoutMs?: number;
}

const DEFAULT_DRAIN_TIMEOUT_MS = 30000;

let isShuttingDown = false;
let shutdownPromise: Promise<void> | null = null;
let activeContext: ShutdownContext | null = null;

export function setShutdownContext(context: ShutdownContext): void {
  activeContext = context;
}

export function resetShutdownForTest(): void {
  isShuttingDown = false;
  shutdownPromise = null;
  activeContext = null;
}

export async function drainRequests(
  server: http.Server | null,
  timeoutMs: number = DEFAULT_DRAIN_TIMEOUT_MS,
): Promise<void> {
  if (!server) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };

    const timer = setTimeout(() => {
      logger.warn({ timeoutMs }, 'HTTP request drain deadline reached; continuing shutdown');
      finish();
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    try {
      server.close(() => {
        finish();
      });
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
    } catch {
      finish();
    }
  });
}

export async function shutdown(signal: string, overrideContext?: ShutdownContext): Promise<void> {
  if (isShuttingDown) {
    return shutdownPromise ?? Promise.resolve();
  }
  isShuttingDown = true;

  const ctx: ShutdownContext = overrideContext ??
    activeContext ?? {
      server: null,
      io: null,
      closeBullmq: closeBullmqConnection,
      redis: redisLifecycle,
      disconnectDb: disconnectDatabase,
    };

  const drainTimeoutMs = ctx.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;
  const exitFn = ctx.exit ?? ((code: number) => process.exit(code));

  shutdownPromise = (async () => {
    logger.info({ signal }, 'Shutdown initiated');
    healthRegistry.setReady(false);
    healthRegistry.setDependency('socket_io', 'down');

    // Stop accepting new HTTP connections and wait for in-flight requests up to 30s
    await drainRequests(ctx.server, drainTimeoutMs);

    // Close Socket.IO server
    if (ctx.io) {
      try {
        ctx.io.close();
      } catch (err: unknown) {
        logger.warn({ err }, 'Error while closing Socket.IO server');
      }
    }

    // Close BullMQ shared connection (no-op if already closed by stopRetentionWorker)
    if (ctx.closeBullmq) {
      try {
        await ctx.closeBullmq();
      } catch (err: unknown) {
        logger.warn({ err }, 'closeBullmq failed during shutdown');
      }
    }

    // Close all 4 Redis clients in order: subscriber -> publisher -> jti -> main
    try {
      await ctx.redis.disconnectAll();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error while disconnecting Redis clients');
    }

    // Disconnect Prisma client
    try {
      await ctx.disconnectDb();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error while disconnecting PostgreSQL client');
    }

    logger.info({ signal }, 'Graceful shutdown complete');
    exitFn(0);
  })();

  return shutdownPromise;
}
