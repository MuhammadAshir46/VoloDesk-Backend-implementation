import { PrismaClient } from '@prisma/client';
import { logger } from '../logger/index.js';
import { healthRegistry, withTimeout } from '../health/registry.js';

const DB_HEALTH_TIMEOUT_MS = 3000;

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: [
      { emit: 'event', level: 'query' },
      { emit: 'event', level: 'error' },
      { emit: 'event', level: 'info' },
      { emit: 'event', level: 'warn' },
    ],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

// Log query and error events in development mode
prisma.$on('error' as never, (e: { message: string }) => {
  logger.error({ err: e }, 'Prisma error');
});

healthRegistry.registerPgProbe(async () => {
  try {
    await withTimeout(
      prisma.$queryRaw`SELECT 1`,
      DB_HEALTH_TIMEOUT_MS,
      'PostgreSQL health probe timed out',
    );
    return 'up';
  } catch {
    return 'down';
  }
});

let disconnectPromise: Promise<void> | null = null;

export async function connectDatabaseOrFail(): Promise<void> {
  try {
    await withTimeout(
      prisma.$queryRaw`SELECT 1`,
      DB_HEALTH_TIMEOUT_MS,
      'PostgreSQL connection verification timed out after 3000ms',
    );
    healthRegistry.setDependency('pg', 'up');
    logger.info('Database connected successfully (PostgreSQL)');
  } catch (error: unknown) {
    healthRegistry.setDependency('pg', 'down');
    throw error;
  }
}

export async function connectDatabase(): Promise<boolean> {
  try {
    await connectDatabaseOrFail();
    return true;
  } catch (error: unknown) {
    logger.warn({ err: error }, 'PostgreSQL connection failed or database unavailable at startup');
    return false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (disconnectPromise) {
    return disconnectPromise;
  }

  disconnectPromise = (async () => {
    try {
      await prisma.$disconnect();
      logger.info('Database disconnected cleanly (PostgreSQL)');
    } catch (error: unknown) {
      logger.warn({ err: error }, 'Error while disconnecting PostgreSQL client');
    } finally {
      healthRegistry.setDependency('pg', 'down');
      disconnectPromise = null;
    }
  })();

  return disconnectPromise;
}
