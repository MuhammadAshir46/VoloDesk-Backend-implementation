/**
 * @file src/modules/attachments/cleanup/attachments.cleanup.ts
 * @description BullMQ repeatable jobs for Phase 9 cleanup:
 * - F2 orphan scan (daily 02:00 UTC)
 * - F3 temp file cleanup (hourly at :15)
 * - F4 soft-delete purge (daily 03:00 UTC)
 *
 * Phase 13 refactor notes:
 * - F2 uses env.STORAGE_LOCAL_PATH directly (couples to local storage).
 *   S3 migration requires StorageAdapter.listKeys() extension + S3 impl,
 *   OR dedicated S3 cleanup service.
 * - F3 .incoming/ cleanup is local-storage-only; S3 has no .incoming.
 *
 * Testability notes (Fix 9 — Prisma Proxy corruption):
 * - NEVER call `vi.spyOn(prisma.attachment, 'delete')` in tests. Prisma's
 *   model accessor is a Proxy; `mockRestore()` corrupts the underlying
 *   property, causing subsequent `prisma.attachment.delete is not a function`
 *   errors in every other test sharing the same Vitest worker.
 * - Use `__dbDeleteAttachment` (below) as the mock seam instead — plain
 *   function, `mockRestore()` is safe.
 */

import { Queue, Worker, type Job } from 'bullmq';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Prisma } from '@prisma/client';
import { getBullmqConnection } from '../../../infra/redis/bullmq.js';
import { logger } from '../../../core/logger/index.js';
import { env } from '../../../config/env.js';
import { prisma } from '../../../core/db/prisma.js';
import { getStorageAdapter } from '../storage/storage-factory.js';
import { MULTER_TEMP_DIR } from '../middleware/multer.config.js';
import {
  ORPHAN_GRACE_PERIOD_HOURS,
  TEMP_FILE_MAX_AGE_HOURS,
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
} from '../attachments.constants.js';

// ─── Queue names ────────────────────────────────────────────────────────
// BullMQ v5+ rejects `:` in queue names (Redis key namespacing conflict).
const ORPHAN_QUEUE = 'attachments-orphan-scan';
const TEMP_QUEUE = 'attachments-temp-cleanup';
const PURGE_QUEUE = 'attachments-soft-delete-purge';

// ─── Cron patterns ──────────────────────────────────────────────────────
const ORPHAN_CRON = '0 2 * * *'; // 02:00 UTC daily
const TEMP_CRON = '15 * * * *'; // hourly at :15
const PURGE_CRON = '0 3 * * *'; // 03:00 UTC daily

// ─── F4 batch size ──────────────────────────────────────────────────────
const PURGE_BATCH_SIZE = 100;

/**
 * Fix 9 (v2): DI seam for tests.
 *
 * Why not `export const __dbDeleteAttachment = ...` + `vi.spyOn(module, ...)`?
 * Vitest does NOT intercept a module's internal self-calls (e.g.
 * `processSoftDeletePurge` calling `__dbDeleteAttachment`). And spying on
 * `prisma.attachment.*` corrupts the Prisma Proxy on `mockRestore()`.
 *
 * Solution: swap the IMPL through a setter. `__dbDeleteAttachment` stays as
 * the stable call site (no changes in `processSoftDeletePurge`), while tests
 * replace the underlying behavior without touching Prisma's Proxy.
 */
let __dbDeleteImpl: (id: string) => Promise<unknown> = (id) =>
  prisma.attachment.delete({ where: { id } });

export const __dbDeleteAttachment = (id: string): Promise<unknown> => __dbDeleteImpl(id);

/** Test-only: pass a vi.fn() to intercept, or null to restore real impl. */
export function __setDbDeleteImplForTest(fn: ((id: string) => Promise<unknown>) | null): void {
  __dbDeleteImpl = fn ?? ((id: string) => prisma.attachment.delete({ where: { id } }));
}

// ─── Processors (exported for direct testing) ───────────────────────────

/**
 * F2 — Orphan scan.
 *
 * Fix 2 (perf): Loads ALL storageKeys into a Set once (1 DB query) — avoids
 * per-file full-table scan. Before: 10k files x 10k rows = 100M ops.
 * After: 1 query + N Set lookups (O(1) each) -> ~100ms total.
 *
 * Fix 1 (A0.6 / Option B): Walks env.STORAGE_LOCAL_PATH/attachments directly
 * (Package B frozen, no StorageAdapter.listKeys interface extension).
 */
export async function processOrphanScan(): Promise<{
  scanned: number;
  orphaned: number;
  deleted: number;
}> {
  const storage = getStorageAdapter();
  const graceCutoff = new Date(Date.now() - ORPHAN_GRACE_PERIOD_HOURS * 60 * 60 * 1000);

  // Fix 2: single query to fetch all DB storageKeys
  const dbRows = await prisma.attachment.findMany({
    select: { storageKey: true },
  });
  const dbKeys = new Set(dbRows.map((r) => r.storageKey));
  logger.debug({ dbKeysCount: dbKeys.size }, 'F2: loaded DB storage keys');

  const attachmentsBase = path.join(env.STORAGE_LOCAL_PATH, 'attachments');

  let scanned = 0;
  let orphaned = 0;
  let deleted = 0;

  async function* walkDir(
    dir: string,
    relativeBase: string,
  ): AsyncGenerator<{ key: string; mtime: Date }> {
    let handle; // Fix F-A: inline inference — fs.Dir does not exist on promises namespace
    try {
      handle = await fs.opendir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for await (const entry of handle) {
      // Fix 7: defensive exclusion — skip dotfiles at any level
      if (entry.name.startsWith('.')) continue;

      const full = path.join(dir, entry.name);
      const rel = `${relativeBase}/${entry.name}`;

      if (entry.isDirectory()) {
        yield* walkDir(full, rel);
      } else if (entry.isFile()) {
        const stat = await fs.stat(full);
        yield { key: rel, mtime: stat.mtime };
      }
    }
  }

  for await (const entry of walkDir(attachmentsBase, 'attachments')) {
    scanned += 1;
    // Skip in-flight files within grace period
    if (entry.mtime > graceCutoff) continue;

    if (!dbKeys.has(entry.key)) {
      orphaned += 1;
      try {
        await storage.delete(entry.key);
        deleted += 1;
      } catch (err) {
        logger.warn({ err, storageKey: entry.key }, 'F2: failed to delete orphan file');
      }
    }
  }

  logger.info(
    {
      scanned,
      orphaned,
      deleted,
      gracePeriodHours: ORPHAN_GRACE_PERIOD_HOURS,
      completedAt: new Date().toISOString(),
    },
    'F2: orphan scan complete',
  );
  return { scanned, orphaned, deleted };
}

/**
 * F3 — Temp cleanup.
 * Deletes stale multer temp files + storage .incoming/*.part files.
 */
export async function processTempCleanup(): Promise<{
  multerDeleted: number;
  incomingDeleted: number;
}> {
  const ageCutoff = Date.now() - TEMP_FILE_MAX_AGE_HOURS * 60 * 60 * 1000;

  let multerDeleted = 0;
  let incomingDeleted = 0;

  // Multer temp dir (flat structure — no subdirs per multer config)
  try {
    const entries = await fs.readdir(MULTER_TEMP_DIR);
    for (const name of entries) {
      const fullPath = path.join(MULTER_TEMP_DIR, name);
      try {
        const stat = await fs.stat(fullPath);
        if (stat.isFile() && stat.mtimeMs < ageCutoff) {
          await fs.unlink(fullPath);
          multerDeleted += 1;
        }
      } catch (err) {
        logger.warn({ err, file: fullPath }, 'F3: multer per-file error');
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn({ err, dir: MULTER_TEMP_DIR }, 'F3: multer temp dir unreadable');
    }
  }

  // Storage .incoming/*.part files
  const incomingDir = path.join(env.STORAGE_LOCAL_PATH, '.incoming');
  try {
    const entries = await fs.readdir(incomingDir);
    for (const name of entries) {
      if (!name.endsWith('.part')) continue;
      const fullPath = path.join(incomingDir, name);
      try {
        const stat = await fs.stat(fullPath);
        if (stat.isFile() && stat.mtimeMs < ageCutoff) {
          await fs.unlink(fullPath);
          incomingDeleted += 1;
        }
      } catch (err) {
        logger.warn({ err, file: fullPath }, 'F3: incoming per-file error');
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn({ err, dir: incomingDir }, 'F3: .incoming dir unreadable');
    }
  }

  logger.info(
    {
      multerDeleted,
      incomingDeleted,
      ageHours: TEMP_FILE_MAX_AGE_HOURS,
      completedAt: new Date().toISOString(),
    },
    'F3: temp cleanup complete',
  );
  return { multerDeleted, incomingDeleted };
}

/**
 * F4 — Soft-delete purge (DEC-922 30-day window).
 *
 * Fix 3 (cursor correctness + perf): Cursor via `where: { id: { gt: cursorId } }`
 * instead of Prisma `cursor: { id }` + `skip: 1`. Prisma's cursor API breaks when
 * the cursor row is deleted in the SAME batch (deleted row can no longer be
 * referenced as a cursor). Using `id > cursorId` works whether the row still
 * exists or not — critical because F4 deletes rows as it iterates.
 *
 * Fix 8 (simplify): File delete first (idempotent on ENOENT — Package B verified),
 * then DB row. No storage.exists() round-trip.
 *
 * Fix 9 (test seam): DB delete goes through `__dbDeleteAttachment` wrapper so
 * tests can mock the failure path without corrupting the Prisma Proxy.
 */
export async function processSoftDeletePurge(): Promise<{
  purged: number;
  errors: number;
}> {
  const storage = getStorageAdapter();
  const cutoff = new Date(Date.now() - SOFT_DELETE_RESTORE_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  let purged = 0;
  let errors = 0;
  let cursorId: string | undefined;

  while (true) {
    // Fix 3: use id > cursorId (survives row deletion in same run)
    const where: Prisma.AttachmentWhereInput = {
      deletedAt: { lt: cutoff },
      ...(cursorId ? { id: { gt: cursorId } } : {}),
    };

    const batch = await prisma.attachment.findMany({
      where,
      select: { id: true, storageKey: true },
      orderBy: { id: 'asc' },
      take: PURGE_BATCH_SIZE,
    });

    if (batch.length === 0) break;

    for (const row of batch) {
      // Fix 8: file first (idempotent on ENOENT — Package B verified)
      try {
        await storage.delete(row.storageKey);
      } catch (err) {
        // ─── DEBUG: F4 storage.delete failure (diagnostic) ───────────────
        // eslint-disable-next-line no-console
        console.error('[F4] storage.delete FAILED:', {
          attachmentId: row.id,
          storageKey: row.storageKey,
          errCode: (err as NodeJS.ErrnoException)?.code,
          errMessage: (err as Error)?.message,
          errStack: (err as Error)?.stack,
        });
        // ─────────────────────────────────────────────────────────────────
        errors += 1;
        logger.warn(
          { err, attachmentId: row.id, storageKey: row.storageKey },
          'F4: file delete failed — skip row, retry next daily run',
        );
        continue;
      }

      // File gone; delete DB row via wrapper (Fix 9: test seam)
      try {
        await __dbDeleteAttachment(row.id);
        purged += 1;
      } catch (dbErr) {
        // ─── DEBUG: F4 prisma.delete failure (diagnostic) ────────────────
        // eslint-disable-next-line no-console
        console.error('[F4] prisma.attachment.delete FAILED:', {
          attachmentId: row.id,
          dbErrCode: (dbErr as { code?: string })?.code,
          dbErrMessage: (dbErr as Error)?.message,
          dbErrStack: (dbErr as Error)?.stack,
        });
        // ─────────────────────────────────────────────────────────────────
        errors += 1;
        logger.error(
          { dbErr, attachmentId: row.id },
          'F4: DB delete failed after file removed — orphan file, F2 catches next day',
        );
      }
    }

    const lastRow = batch[batch.length - 1];
    if (!lastRow || batch.length < PURGE_BATCH_SIZE) break;
    cursorId = lastRow.id;
  }

  logger.info(
    {
      purged,
      errors,
      cutoff: cutoff.toISOString(),
      retentionDays: SOFT_DELETE_RESTORE_WINDOW_DAYS,
      completedAt: new Date().toISOString(),
    },
    'F4: soft-delete purge complete',
  );
  return { purged, errors };
}

// ─── Lifecycle with test override (Fix 5) ──────────────────────────────

/**
 * Fix 5: injectable override — env.NODE_ENV is Zod-parsed at module load,
 * vi.stubEnv('NODE_ENV', ...) does NOT change it.
 */
let __forceCleanupWorkersForTest: boolean | null = null;

export function __setCleanupWorkersForceStartForTest(v: boolean | null): void {
  __forceCleanupWorkersForTest = v;
}

let orphanQueue: Queue | null = null;
let orphanWorker: Worker | null = null;
let tempQueue: Queue | null = null;
let tempWorker: Worker | null = null;
let purgeQueue: Queue | null = null;
let purgeWorker: Worker | null = null;

export function startAttachmentsCleanupWorker(): void {
  const shouldStart = __forceCleanupWorkersForTest ?? env.NODE_ENV !== 'test';

  if (!shouldStart) {
    logger.debug('Attachments cleanup workers skipped (NODE_ENV=test)');
    return;
  }
  if (orphanWorker || tempWorker || purgeWorker) {
    logger.warn('Attachments cleanup workers already started');
    return;
  }

  const base = getBullmqConnection();

  // F2 — Orphan scan
  orphanQueue = new Queue(ORPHAN_QUEUE, { connection: base.duplicate() });
  orphanWorker = new Worker(
    ORPHAN_QUEUE,
    async (job: Job) => {
      logger.info({ jobId: job.id }, 'F2: orphan scan job started');
      return processOrphanScan();
    },
    { connection: base.duplicate() },
  );
  orphanWorker.on('failed', (job, err) =>
    logger.error({ jobId: job?.id, err }, 'F2: orphan scan job failed'),
  );
  void orphanQueue
    .add('scan', {}, { repeat: { pattern: ORPHAN_CRON }, jobId: 'attachments-orphan-daily' })
    .catch((err) => logger.warn({ err }, 'F2: failed to schedule repeatable job'));

  // F3 — Temp cleanup
  tempQueue = new Queue(TEMP_QUEUE, { connection: base.duplicate() });
  tempWorker = new Worker(
    TEMP_QUEUE,
    async (job: Job) => {
      logger.info({ jobId: job.id }, 'F3: temp cleanup job started');
      return processTempCleanup();
    },
    { connection: base.duplicate() },
  );
  tempWorker.on('failed', (job, err) =>
    logger.error({ jobId: job?.id, err }, 'F3: temp cleanup job failed'),
  );
  void tempQueue
    .add('cleanup', {}, { repeat: { pattern: TEMP_CRON }, jobId: 'attachments-temp-hourly' })
    .catch((err) => logger.warn({ err }, 'F3: failed to schedule repeatable job'));

  // F4 — Purge
  purgeQueue = new Queue(PURGE_QUEUE, { connection: base.duplicate() });
  purgeWorker = new Worker(
    PURGE_QUEUE,
    async (job: Job) => {
      logger.info({ jobId: job.id }, 'F4: purge job started');
      return processSoftDeletePurge();
    },
    { connection: base.duplicate() },
  );
  purgeWorker.on('failed', (job, err) =>
    logger.error({ jobId: job?.id, err }, 'F4: purge job failed'),
  );
  void purgeQueue
    .add('purge', {}, { repeat: { pattern: PURGE_CRON }, jobId: 'attachments-purge-daily' })
    .catch((err) => logger.warn({ err }, 'F4: failed to schedule repeatable job'));

  logger.info(
    {
      orphanCron: ORPHAN_CRON,
      tempCron: TEMP_CRON,
      purgeCron: PURGE_CRON,
    },
    'Attachments cleanup workers started',
  );
}

export async function stopAttachmentsCleanupWorker(): Promise<void> {
  const closeWorker = async (w: Worker | null, name: string) => {
    if (!w) return;
    try {
      await w.close();
    } catch (err) {
      logger.warn({ err, worker: name }, 'Error closing cleanup worker');
    }
  };
  const closeQueue = async (q: Queue | null, name: string) => {
    if (!q) return;
    try {
      await q.close();
    } catch (err) {
      logger.warn({ err, queue: name }, 'Error closing cleanup queue');
    }
  };

  await closeWorker(orphanWorker, 'orphan');
  await closeWorker(tempWorker, 'temp');
  await closeWorker(purgeWorker, 'purge');
  await closeQueue(orphanQueue, 'orphan');
  await closeQueue(tempQueue, 'temp');
  await closeQueue(purgeQueue, 'purge');

  orphanWorker = null;
  orphanQueue = null;
  tempWorker = null;
  tempQueue = null;
  purgeWorker = null;
  purgeQueue = null;

  logger.info('Attachments cleanup workers stopped');
}
