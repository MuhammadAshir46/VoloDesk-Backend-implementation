/**
 * @file src/modules/risks/risk.worker.ts
 * @description Consolidated BullMQ queue, worker, daily cron fan-out, and evaluation runner
 * for Phase 12 PIRAE (Chunk 12-B).
 *
 * Frozen decisions:
 *  - 12B-D1 / Q5: Queue + worker + cron + runners combined in one module
 *  - 12B-D3: `__setPiraeWorkerForceStartForTest` hook bypasses frozen `env.NODE_ENV`
 *  - 12B-D5 / DEC-12x-01..05: Critical risk inbox notifications wired post-sync via
 *    `notifications` barrel (active project Managers only, 24h cooldown DB dedupe)
 *  - 12B-D6 / D12: `stopPiraeWorker()` closes worker + queue only, NEVER `closeBullmqConnection()`
 *  - E-035: Zero audit_logs writes
 */

import { Queue, Worker, type Job, type JobsOptions } from 'bullmq';
import { env } from '../../config/env.js';
import { prisma } from '../../core/db/prisma.js';
import { logger } from '../../core/logger/index.js';
import { getBullmqConnection } from '../../infra/redis/bullmq.js';
import {
  createInTransaction,
  emitPendingNotifications,
  type CreateNotificationInput,
  type RiskCriticalNotificationPayload,
} from '../notifications/index.js';
import { evaluateProject, listActiveProjectIds } from './risk.evaluator.js';
import {
  PIRAE_SYSTEM_ACTOR_ID,
  publishRiskDetected,
  publishRiskUpdated,
} from './risk.publisher.js';
import { sync, type SyncResult } from './risk.repository.js';
import type { RiskSeverity } from './risk.types.js';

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

const CRITICAL_NOTIFY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Phase 12.x-BE — Dispatch `RISK_CRITICAL` inbox notifications to active
 * project Managers when a Critical risk is detected or escalated.
 *
 * Best-effort: any failure is logged and swallowed — never fails or retries
 * the BullMQ evaluation job. Zero audit_logs writes (E-035). Zero operational
 * table mutations (DC-08).
 */
async function notifyCriticalRisks(
  projectId: string,
  result: SyncResult,
  now: Date,
): Promise<void> {
  try {
    // Trigger filter — Critical detected OR escalated to Critical
    const criticalItems = [
      ...result.detected
        .filter((d) => d.severity === 'Critical')
        .map((d) => ({
          id: d.id,
          riskType: d.riskType,
          reason: d.reason,
          trigger: 'detected' as const,
          priorSeverity: undefined as RiskSeverity | undefined,
        })),
      ...result.updated
        .filter((u) => u.severity === 'Critical' && u.priorSeverity !== 'Critical')
        .map((u) => ({
          id: u.id,
          riskType: u.riskType,
          reason: u.reason,
          trigger: 'escalated' as const,
          priorSeverity: u.priorSeverity,
        })),
    ];

    // Fast path — zero DB queries when no Critical activity
    if (criticalItems.length === 0) {
      return;
    }

    // Active project Manager recipients (Q1 — DEC-12x-02)
    const recipients = await prisma.projectMember.findMany({
      where: {
        projectId,
        role: 'Manager',
        user: { isActive: true },
      },
      select: { userId: true },
    });

    if (recipients.length === 0) {
      logger.debug(
        { projectId },
        'PIRAE critical risk notification: no active PM recipients (skipped)',
      );
      return;
    }

    // Load project title (may be null if deleted between sync and notify)
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { title: true },
    });

    if (!project) {
      logger.warn({ projectId }, 'PIRAE critical risk notification: project not found (skipped)');
      return;
    }

    const recipientIds = recipients.map((r) => r.userId);
    const riskIds = criticalItems.map((c) => c.id);
    const cooldownCutoff = new Date(now.getTime() - CRITICAL_NOTIFY_COOLDOWN_MS);

    // 24h cooldown DB dedupe (Q2 — DEC-12x-04) + insert inside transaction
    const pending = await prisma.$transaction(async (tx) => {
      const recentRows = await tx.$queryRaw<Array<{ userId: string; riskId: string }>>`
        SELECT
          user_id AS "userId",
          payload->>'riskId' AS "riskId"
        FROM notifications
        WHERE user_id = ANY(${recipientIds}::uuid[])
          AND type = 'RISK_CRITICAL'
          AND created_at >= ${cooldownCutoff}::timestamptz
          AND payload->>'riskId' = ANY(${riskIds}::text[])
      `;

      const suppressed = new Set(recentRows.map((r) => `${r.userId}:${r.riskId}`));

      const inputs: CreateNotificationInput[] = [];
      for (const recipient of recipients) {
        for (const item of criticalItems) {
          const key = `${recipient.userId}:${item.id}`;
          if (suppressed.has(key)) {
            continue;
          }

          const payload: RiskCriticalNotificationPayload = {
            projectId,
            projectTitle: project.title,
            riskId: item.id,
            riskType: item.riskType,
            severity: 'Critical',
            reason: item.reason,
            trigger: item.trigger,
            ...(item.priorSeverity !== undefined && {
              priorSeverity: item.priorSeverity,
            }),
            actorId: PIRAE_SYSTEM_ACTOR_ID,
            actorName: 'PIRAE',
          };

          inputs.push({
            userId: recipient.userId,
            type: 'RISK_CRITICAL',
            payload,
            dedupeKey: item.id,
          });
        }
      }

      if (inputs.length === 0) {
        return [];
      }

      return createInTransaction(tx, PIRAE_SYSTEM_ACTOR_ID, inputs);
    });

    // Post-commit best-effort emit (only if there was something to emit)
    if (pending.length > 0) {
      await emitPendingNotifications(pending, PIRAE_SYSTEM_ACTOR_ID);
    }
  } catch (err: unknown) {
    logger.warn({ err, projectId }, 'PIRAE critical risk notification failed (non-fatal)');
  }
}

/**
 * Evaluates a single project, synchronizes `risk_assessments`, emits strict
 * D5 real-time events, and dispatches best-effort `RISK_CRITICAL` inbox
 * notifications (Phase 12.x-BE). Zero audit writes (E-035).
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

  // Phase 12.x-BE: dispatch Critical risk inbox notifications (best-effort)
  await notifyCriticalRisks(projectId, result, now);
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
