/**
 * @file src/modules/risks/risk.retention.ts
 * @description 365-day (>= 12 months) retention worker for resolved `risk_assessments` (SRS §6.3, line 899).
 *
 * Mirrors `src/modules/notifications/notifications.retention.ts`:
 * - Repeatable daily job at 03:00 UTC (offset from PIRAE 00:00 and notifications 02:00)
 * - Bounded batch deletes (`BATCH_SIZE = 1000`), `status = 'Resolved'` ONLY
 * - Guarded by `NODE_ENV !== 'test'`
 * - CRITICAL (Blocker 3): Does NOT call `closeBullmqConnection()` — `stopRetentionWorker()`
 *   runs last in `src/server.ts` and owns closing the shared BullMQ connection.
 */

import { Queue, Worker, type Job } from 'bullmq';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/index.js';
import { getBullmqConnection } from '../../infra/redis/bullmq.js';
import { deleteResolvedOlderThanBatch } from './risk.repository.js';

const QUEUE_NAME = 'risk-assessments-retention';
const JOB_NAME = 'purge';
const JOB_ID = 'risk-assessments-retention-daily';
const CRON_PATTERN = '0 3 * * *'; // daily at 03:00 UTC
const RETENTION_DAYS = 365;
const RETENTION_MS = RETENTION_DAYS * 86_400_000;
const BATCH_SIZE = 1000;

let queue: Queue | null = null;
let worker: Worker | null = null;

/**
 * Processes risk retention in bounded batches. Exported for testing.
 * Loops until a batch deletes fewer than `BATCH_SIZE` rows.
 *
 * @param cutoff Resolved rows older than `cutoff` are purged (`Open` rows are never deleted)
 * @returns Total number of rows deleted across all batches
 */
export async function processRiskRetentionBatch(cutoff: Date): Promise<number> {
  let total = 0;
  while (true) {
    const deleted = await deleteResolvedOlderThanBatch(cutoff, BATCH_SIZE);
    total += deleted;
    if (deleted < BATCH_SIZE) break;
  }
  return total;
}

/**
 * Starts the risk retention worker and schedules the daily repeatable job.
 * No-op in `NODE_ENV=test`. Idempotent.
 */
export function startRiskRetentionWorker(): void {
  if (env.NODE_ENV === 'test') {
    logger.debug('Risk retention worker skipped (NODE_ENV=test)');
    return;
  }
  if (worker) {
    logger.warn('Risk retention worker already started');
    return;
  }

  const base = getBullmqConnection();

  queue = new Queue(QUEUE_NAME, { connection: base.duplicate() });
  worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      logger.info({ jobId: job.id }, 'Risk retention job started');
      const cutoff = new Date(Date.now() - RETENTION_MS);
      const deleted = await processRiskRetentionBatch(cutoff);
      logger.info(
        { jobId: job.id, deleted, cutoff: cutoff.toISOString() },
        'Risk retention job completed',
      );
      return { deleted };
    },
    { connection: base.duplicate() },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Risk retention job failed');
  });
  worker.on('error', (err) => {
    logger.error({ err }, 'Risk retention worker error');
  });

  // Schedule repeatable job (idempotent upsert by repeat key + jobId)
  void queue
    .add(
      JOB_NAME,
      {},
      {
        repeat: { pattern: CRON_PATTERN },
        jobId: JOB_ID,
      },
    )
    .catch((err: unknown) => {
      logger.warn({ err }, 'Failed to schedule risk retention repeatable job');
    });

  logger.info(
    { cron: CRON_PATTERN, retentionDays: RETENTION_DAYS, batchSize: BATCH_SIZE },
    'Risk retention worker started',
  );
}

/**
 * Stops the risk retention worker and closes its queue.
 * Intentionally does NOT call `closeBullmqConnection()` — `stopRetentionWorker()`
 * runs last in `src/server.ts` and owns tearing down the shared connection.
 */
export async function stopRiskRetentionWorker(): Promise<void> {
  if (worker) {
    try {
      await worker.close();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error while closing risk retention worker');
    }
    worker = null;
  }
  if (queue) {
    try {
      await queue.close();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error while closing risk retention queue');
    }
    queue = null;
  }
}
