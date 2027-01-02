/**
 * @file tests/setup/global-setup.ts
 * @description Vitest parent-process fail-fast infrastructure preflight.
 *
 * Uses short-lived temporary probe clients (never imports app singletons from
 * src/infra/redis/client.ts or src/core/db/prisma.ts) and disconnects each
 * probe client immediately in finally blocks.
 *
 * Automatically skips when SKIP_INFRA_PREFLIGHT=1 or when CLI path arguments
 * strictly target offline unit directories (tests/unit/config/, tests/unit/infra/),
 * keeping CI's offline `checks` job green.
 */

import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { env } from '../../src/config/env.js';

const PREFLIGHT_TIMEOUT_MS = 3000;

const VALUE_FLAGS = new Set([
  '--reporter',
  '--config',
  '-c',
  '--root',
  '-r',
  '--dir',
  '--project',
  '--mode',
  '--pool',
  '--environment',
  '--outputFile',
  '--testNamePattern',
  '-t',
  '--exclude',
  '--shard',
  '--maxThreads',
  '--minThreads',
  '--maxForks',
  '--minForks',
  '--retry',
  '--testTimeout',
  '--hookTimeout',
  '--teardownTimeout',
  '--coverage.provider',
  '--coverage.reporter',
  '--bail',
  '--sequence.seed',
  '--mergeReports',
]);

const SUBCOMMANDS = new Set(['run', 'watch', 'dev', 'related']);

const OFFLINE_ONLY_PATTERN = /^(?:.*\/)?tests\/unit\/(?:config|infra)(?:\/|$)/;

/**
 * Returns true when infra preflight should be skipped:
 * - explicit opt-out via SKIP_INFRA_PREFLIGHT=1, OR
 * - all positional CLI path arguments resolve strictly inside tests/unit/config or tests/unit/infra.
 */
export function shouldSkipInfraPreflight(argv: string[]): boolean {
  if (process.env.SKIP_INFRA_PREFLIGHT === '1') {
    return true;
  }

  const rawArgs = argv.slice(2);
  const pathArgs: string[] = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const token = rawArgs[i]!;

    if (pathArgs.length === 0 && SUBCOMMANDS.has(token)) {
      continue;
    }

    if (token.startsWith('-')) {
      if (!token.includes('=') && VALUE_FLAGS.has(token)) {
        i++; // skip flag value token
      }
      continue;
    }

    const normalized = token.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (normalized.length > 0) {
      pathArgs.push(normalized);
    }
  }

  if (pathArgs.length === 0) {
    return false;
  }

  return pathArgs.every((arg) => OFFLINE_ONLY_PATTERN.test(arg));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function getRedactedDbHost(databaseUrl: string): string {
  try {
    const parsed = new URL(databaseUrl);
    return parsed.host || 'unknown-host';
  } catch {
    return 'unknown-host';
  }
}

async function probePostgres(): Promise<void> {
  const host = getRedactedDbHost(env.DATABASE_URL);
  const tempPrisma = new PrismaClient();
  try {
    await withTimeout(
      tempPrisma.$queryRaw`SELECT 1`,
      PREFLIGHT_TIMEOUT_MS,
      `[test-setup] PostgreSQL unreachable at ${host} (timed out after ${PREFLIGHT_TIMEOUT_MS}ms)`,
    );
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`[test-setup] PostgreSQL unreachable at ${host}: ${detail}`);
  } finally {
    await tempPrisma.$disconnect().catch(() => {});
  }
}

async function probeRedisDb(db: number, label: string): Promise<void> {
  const client = new Redis(env.REDIS_URL, {
    db,
    connectTimeout: PREFLIGHT_TIMEOUT_MS,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
  });
  client.on('error', () => {
    // Prevent unhandled error noise; failure surfaces cleanly via ping() rejection.
  });

  try {
    await withTimeout(
      client.ping(),
      PREFLIGHT_TIMEOUT_MS,
      `[test-setup] ${label} unreachable (timed out after ${PREFLIGHT_TIMEOUT_MS}ms)`,
    );
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`[test-setup] ${label} unreachable: ${detail}`);
  } finally {
    try {
      client.disconnect(false);
    } catch {
      // Best-effort teardown of temporary probe client
    }
  }
}

export async function setup(): Promise<() => Promise<void>> {
  if (shouldSkipInfraPreflight(process.argv)) {
    console.log('[test-setup] infra preflight SKIPPED (offline unit run)');
    return async () => {};
  }

  await probePostgres();
  await probeRedisDb(env.REDIS_DB, `Redis DB ${env.REDIS_DB} (REDIS_DB)`);
  await probeRedisDb(env.REDIS_JTI_DB, `Redis DB ${env.REDIS_JTI_DB} (REDIS_JTI_DB)`);

  return async () => {};
}
