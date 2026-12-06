/**
 * @file src/modules/notifications/notifications.retention.ts
 * @description 180-day retention worker for notifications (SRS §6.3).
 * DEC-809: repeatable daily job at 02:00 UTC, NODE_ENV !== 'test' guard.
 */

import { Queue, Worker, type Job } from 'bullmq';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/index.js';
import { getBullmqConnection, closeBullmqConnection } from '../../infra/redis/bullmq.js';
import { deleteOlderThanBatch } from './notifications.repository.js';

const QUEUE_NAME = 'notifications-retention';
const JOB_NAME = 'purge';
const JOB_ID = 'notifications-retention-daily';
const CRON_PATTERN = '0 2 * * *'; // daily at 02:00 UTC
const RETENTION_DAYS = 180;
const RETENTION_MS = RETENTION_DAYS * 86_400_000;
const BATCH_SIZE = 1000;

let queue: Queue | null = null;
let worker: Worker | null = null;

/**
 * Processes retention in bounded batches. Exported for unit testing.
 * Loops until a batch returns < BATCH_SIZE, meaning no more eligible rows.
 *
 * @param cutoff Rows with `createdAt < cutoff` are deleted
 * @returns Total number of rows deleted across all batches
 */
export async function processRetentionBatch(cutoff: Date): Promise<number> {
  let total = 0;
  while (true) {
    const deleted = await deleteOlderThanBatch(cutoff, BATCH_SIZE);
    total += deleted;
    if (deleted < BATCH_SIZE) break;
  }
  return total;
}

/**
 * Starts the retention worker + schedules the repeatable job.
 * No-op in test environment (DEC-809).
 * Idempotent — safe to call multiple times.
 */
export function startRetentionWorker(): void {
  if (env.NODE_ENV === 'test') {
    logger.debug('Retention worker skipped (NODE_ENV=test)');
    return;
  }
  if (worker) {
    logger.warn('Retention worker already started');
    return;
  }

  const base = getBullmqConnection();

  queue = new Queue(QUEUE_NAME, { connection: base.duplicate() });
  worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      logger.info({ jobId: job.id }, 'Retention job started');
      const cutoff = new Date(Date.now() - RETENTION_MS);
      const deleted = await processRetentionBatch(cutoff);
      logger.info(
        { jobId: job.id, deleted, cutoff: cutoff.toISOString() },
        'Retention job completed',
      );
      return { deleted };
    },
    { connection: base.duplicate() },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Retention job failed');
  });
  worker.on('error', (err) => {
    logger.error({ err }, 'Retention worker error');
  });

  // Schedule repeatable job (idempotent — repeatable jobs are upserted by repeat key)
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
      logger.warn({ err }, 'Failed to schedule retention repeatable job');
    });

  logger.info(
    { cron: CRON_PATTERN, retentionDays: RETENTION_DAYS, batchSize: BATCH_SIZE },
    'Retention worker started',
  );
}

/**
 * Stops the worker, closes the queue, and closes the BullMQ connection.
 * Idempotent.
 */
export async function stopRetentionWorker(): Promise<void> {
  if (worker) {
    try {
      await worker.close();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error while closing retention worker');
    }
    worker = null;
  }
  if (queue) {
    try {
      await queue.close();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error while closing retention queue');
    }
    queue = null;
  }
  await closeBullmqConnection();
}
