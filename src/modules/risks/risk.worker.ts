/**
 * @file src/modules/risks/risk.worker.ts
 * @description Consolidated BullMQ queue, worker, daily cron fan-out, and evaluation runner
 * for Phase 12 PIRAE (Chunk 12-B).
 *
 * Frozen decisions:
 *  - 12B-D1 / Q5: Queue + worker + cron + runners combined in one module
 *  - 12B-D3: `__setPiraeWorkerForceStartForTest` hook bypasses frozen `env.NODE_ENV`
 *  - 12B-D5: Q1/Q2 DEFERRED — zero notification imports or dispatches
 *  - 12B-D6 / D12: `stopPiraeWorker()` closes worker + queue only, NEVER `closeBullmqConnection()`
 *  - E-035: Zero audit_logs writes
 */

import { Queue, Worker, type Job, type JobsOptions } from 'bullmq';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/index.js';
import { getBullmqConnection } from '../../infra/redis/bullmq.js';
import { evaluateProject, listActiveProjectIds } from './risk.evaluator.js';
import { publishRiskDetected, publishRiskUpdated } from './risk.publisher.js';
import { sync } from './risk.repository.js';

const PIRAE_QUEUE_NAME = 'pirae';
const JOB_EVALUATE_PROJECT = 'evaluate:project';
const JOB_EVALUATE_ALL = 'evaluate:all';
const CRON_PATTERN = '0 0 * * *';
const CRON_TIMEZONE = 'UTC';
const CRON_JOB_ID = 'pirae:evaluate:all:daily';

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 3600, count: 500 },
  removeOnFail: { age: 86400, count: 1000 },
};

interface EvaluateProjectJobData {
  projectId: string;
}

type PiraeJobData = EvaluateProjectJobData | Record<string, never>;

let piraeQueue: Queue<PiraeJobData> | null = null;
let piraeWorker: Worker<PiraeJobData> | null = null;
let __forceStartForTest: boolean | null = null;

/**
 * Injectable test override — `env.NODE_ENV` is Zod-parsed at module load, so tests
 * use this hook to bypass the `NODE_ENV=test` guard (mirrors attachments cleanup worker).
 */
export function __setPiraeWorkerForceStartForTest(v: boolean | null): void {
  __forceStartForTest = v;
}

/**
 * Evaluates a single project, synchronizes `risk_assessments`, and emits strict
 * D5 real-time events. Zero audit writes (E-035). Zero notifications (Q1/Q2 deferred).
 */
export async function processProjectEvaluation(
  projectId: string,
  now: Date = new Date(),
): Promise<void> {
  const candidates = await evaluateProject(projectId, now);
  const result = await sync(projectId, candidates, now);

  for (const item of result.detected) {
    await publishRiskDetected(projectId, {
      riskId: item.id,
      riskType: item.riskType,
      severity: item.severity,
      reason: item.reason,
    });
  }

  for (const item of result.updated) {
    await publishRiskUpdated(projectId, {
      riskId: item.id,
      status: 'Open',
      resolvedAt: null,
    });
  }

  for (const item of result.resolved) {
    await publishRiskUpdated(projectId, {
      riskId: item.id,
      status: 'Resolved',
      resolvedAt: item.resolvedAt,
    });
  }
}

/**
 * Enqueues a deduplicated per-project evaluation job on the PIRAE BullMQ queue.
 */
export async function enqueueProjectEvaluation(projectId: string): Promise<void> {
  if (!piraeQueue) {
    if (env.NODE_ENV === 'test') {
      logger.debug(
        { projectId },
        'PIRAE queue not initialized; skipping evaluate:project enqueue (test mode)',
      );
    } else {
      logger.warn({ projectId }, 'PIRAE queue not initialized; skipping evaluate:project enqueue');
    }
    return;
  }

  try {
    await piraeQueue.add(
      JOB_EVALUATE_PROJECT,
      { projectId },
      {
        ...DEFAULT_JOB_OPTIONS,
        jobId: `evaluate:project:${projectId}`,
      },
    );
  } catch (err: unknown) {
    logger.warn({ err, projectId }, 'PIRAE evaluate:project enqueue failed (non-fatal)');
  }
}

/**
 * Starts the PIRAE BullMQ queue, worker, and daily UTC cron job.
 * Idempotent and non-fatal on startup failures.
 */
export async function startPiraeWorker(): Promise<void> {
  const shouldStart = __forceStartForTest ?? env.NODE_ENV !== 'test';
  if (!shouldStart) {
    logger.debug('PIRAE worker skipped (NODE_ENV=test)');
    return;
  }

  if (piraeWorker) {
    logger.warn('PIRAE worker already started');
    return;
  }

  try {
    const base = getBullmqConnection();

    piraeQueue = new Queue<PiraeJobData>(PIRAE_QUEUE_NAME, {
      connection: base.duplicate(),
    });

    piraeWorker = new Worker<PiraeJobData>(
      PIRAE_QUEUE_NAME,
      async (job: Job<PiraeJobData>) => {
        if (job.name === JOB_EVALUATE_ALL) {
          const projectIds = await listActiveProjectIds();
          for (const pid of projectIds) {
            await enqueueProjectEvaluation(pid);
          }
          logger.info(
            { jobId: job.id, enqueuedProjects: projectIds.length },
            'PIRAE cron fan-out complete',
          );
          return;
        }

        if (job.name === JOB_EVALUATE_PROJECT) {
          const data = job.data as EvaluateProjectJobData;
          if (typeof data.projectId === 'string' && data.projectId.length > 0) {
            await processProjectEvaluation(data.projectId);
          }
        }
      },
      {
        connection: base.duplicate(),
        concurrency: 5,
        limiter: { max: 30, duration: 60000 },
      },
    );

    piraeWorker.on('failed', (job, err) => {
      logger.error({ jobId: job?.id, jobName: job?.name, err }, 'PIRAE worker job failed');
    });

    piraeWorker.on('error', (err) => {
      logger.warn({ err }, 'PIRAE worker error');
    });

    await piraeQueue
      .add(
        JOB_EVALUATE_ALL,
        {},
        {
          ...DEFAULT_JOB_OPTIONS,
          repeat: { pattern: CRON_PATTERN, tz: CRON_TIMEZONE },
          jobId: CRON_JOB_ID,
        },
      )
      .catch((err: unknown) => {
        logger.warn({ err }, 'PIRAE failed to schedule daily repeatable cron job');
      });

    logger.info({ cron: CRON_PATTERN, tz: CRON_TIMEZONE, concurrency: 5 }, 'PIRAE worker started');
  } catch (err: unknown) {
    logger.warn({ err }, 'PIRAE worker failed to start (non-fatal)');
  }
}

/**
 * Gracefully stops the PIRAE worker and queue.
 * Does NOT call `closeBullmqConnection()` (D12 shared singleton owned by retention worker).
 */
export async function stopPiraeWorker(): Promise<void> {
  if (piraeWorker) {
    const worker = piraeWorker;
    piraeWorker = null;
    try {
      await worker.close();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error closing PIRAE worker');
    }
  }

  if (piraeQueue) {
    const queue = piraeQueue;
    piraeQueue = null;
    try {
      await queue.close();
    } catch (err: unknown) {
      logger.warn({ err }, 'Error closing PIRAE queue');
    }
  }

  logger.info('PIRAE worker stopped');
}
