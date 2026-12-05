import http from 'http';
import { createApp } from '../app.js';
import { logger } from '../core/logger/index.js';
import { prisma, connectDatabaseOrFail, disconnectDatabase } from '../core/db/prisma.js';
import { redisLifecycle } from '../infra/redis/client.js';
import { startRealtimeSubscriberOrFail } from '../infra/redis/subscriber.js';
import type { RedisInfrastructure } from '../infra/redis/lifecycle.js';
import { initSocketGateway, type AppSocketServer } from '../realtime/gateway.js';
import { healthRegistry } from '../core/health/registry.js';
import { setShutdownContext } from './shutdown.js';

export interface BootstrapResult {
  server: http.Server;
  io: AppSocketServer;
  redis: RedisInfrastructure;
  prisma: typeof prisma;
}

export function sanitizeBootstrapError(err: unknown): { name: string; message: string } {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message
        .replace(/\b(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s,'"]+/gi, '[REDACTED_URL]')
        .replace(/(password|token|secret)=([^\s&'"]+)/gi, '$1=[REDACTED]'),
    };
  }
  return {
    name: 'Error',
    message: String(err).replace(
      /\b(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s,'"]+/gi,
      '[REDACTED_URL]',
    ),
  };
}

function listenServer(server: http.Server, port: number, host: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      if (typeof server.off === 'function') {
        server.off('error', onError);
      }
      reject(err);
    };

    if (typeof server.once === 'function') {
      server.once('error', onError);
    }

    server.listen(port, host, () => {
      if (typeof server.off === 'function') {
        server.off('error', onError);
      }
      resolve();
    });
  });
}

export async function bootstrap(): Promise<BootstrapResult> {
  let server: http.Server | null = null;
  let io: AppSocketServer | null = null;
  let dbConnected = false;

  try {
    // 1. Validate environment configuration (Package A)
    const { env } = await import('../config/env.js');

    // 2. Connect PostgreSQL (fail fast if unreachable)
    await connectDatabaseOrFail();
    dbConnected = true;

    // 3. Connect all 4 Redis clients (fail fast if any unreachable)
    await redisLifecycle.connectAll();

    // 4. Verify realtime Pub/Sub subscriber before Socket.IO/HTTP listen
    await startRealtimeSubscriberOrFail();

    // 5. Create Express app, HTTP server, and attach Socket.IO gateway
    const app = createApp();
    server = http.createServer(app);
    io = await initSocketGateway(server);
    healthRegistry.setDependency('socket_io', 'up');

    // 6. Start HTTP listener only after all dependencies and realtime bus are ready
    await listenServer(server, env.PORT, env.HOST);

    logger.info(
      `🚀 FYP Project Management Platform Backend listening at http://${env.HOST}:${env.PORT}`,
    );
    logger.info(`📋 Health probe available at: http://${env.HOST}:${env.PORT}/health`);
    logger.info(`📡 API v1 routes mounted at: http://${env.HOST}:${env.PORT}/api/v1`);

    // 7. Mark application ready and bind shutdown context
    healthRegistry.setReady(true);
    setShutdownContext({
      server,
      io,
      redis: redisLifecycle,
      disconnectDb: disconnectDatabase,
    });

    return {
      server,
      io,
      redis: redisLifecycle,
      prisma,
    };
  } catch (err: unknown) {
    healthRegistry.setReady(false);
    healthRegistry.setDependency('socket_io', 'down');

    logger.fatal({ err: sanitizeBootstrapError(err) }, 'Startup sequence failed; cleaning up');

    if (io) {
      try {
        io.close();
      } catch {
        // Ignore cleanup errors during failed startup
      }
    }

    if (server) {
      try {
        server.close();
      } catch {
        // Ignore cleanup errors during failed startup
      }
    }

    try {
      await redisLifecycle.disconnectAll();
    } catch {
      // Ignore cleanup errors during failed startup
    }

    if (dbConnected) {
      try {
        await disconnectDatabase();
      } catch {
        // Ignore cleanup errors during failed startup
      }
    }

    throw err;
  }
}
