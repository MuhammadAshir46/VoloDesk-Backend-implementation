/**
 * @file src/modules/risks/risk.repository.ts
 * @description Data-access layer for Phase 12 PIRAE `risk_assessments`.
 *
 * Frozen decisions:
 *  - DC-08: assertRiskOnlyWrite('risk_assessments', 'INSERT'|'UPDATE') before every write
 *  - E-033: P2002 catch on concurrent INSERT (idx_risk_open_unique) + updateMany Open guard
 *  - D9: Auto-resolve clears Open risks with ` (condition cleared by PIRAE)` suffix
 *  - D14: Update Open risks when |Δscore| >= 5 OR severity changed
 *  - E-035: Zero audit_logs writes in repository
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';
import { assertRiskOnlyWrite } from './dc08-tripwire.js';
import { toRiskSeverity, toRiskType } from './risk.mapper.js';
import type {
  RiskAssessmentWithRelations,
  RiskCandidate,
  RiskSeverity,
  RiskTrendBucket,
  RiskType,
} from './risk.types.js';
import type { ListRisksQuery } from './risk.validation.js';

const SCORE_CHANGE_EMIT_THRESHOLD = 5;
const LATEST_FOR_PROJECT_LIMIT = 200;
const AUTO_RESOLVE_SUFFIX = ' (condition cleared by PIRAE)';

const RISK_RELATIONS_INCLUDE = {
  project: { select: { id: true, title: true } },
  task: { select: { id: true, title: true, status: true, priority: true } },
  affectedUser: { select: { id: true, fullName: true, email: true } },
} as const;

export interface SyncDetectedItem {
  id: string;
  riskType: RiskType;
  severity: RiskSeverity;
  reason: string;
  projectId: string;
  targetKey: string;
}

export interface SyncUpdatedItem {
  id: string;
  riskType: RiskType;
  status: 'Open';
  resolvedAt: null;
  severity: RiskSeverity;
  priorSeverity: RiskSeverity;
  reason: string;
  projectId: string;
}

export interface SyncResolvedItem {
  id: string;
  status: 'Resolved';
  resolvedAt: string;
  severity: RiskSeverity;
  projectId: string;
}

export interface SyncResult {
  detected: SyncDetectedItem[];
  updated: SyncUpdatedItem[];
  resolved: SyncResolvedItem[];
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * Synchronizes freshly evaluated risk candidates with existing Open rows for a project.
 *
 * 1. New candidates → INSERT (catches P2002 race on partial unique index)
 * 2. Existing Open with |Δscore| >= 5 OR severity change → race-safe UPDATE
 * 3. Existing Open absent from candidates → race-safe auto-resolve
 */
export async function sync(
  projectId: string,
  candidates: ReadonlyArray<RiskCandidate>,
  now: Date,
): Promise<SyncResult> {
  const existingOpen = await prisma.riskAssessment.findMany({
    where: { projectId, status: 'Open' },
  });

  const existingByKey = new Map<string, (typeof existingOpen)[number]>();
  for (const row of existingOpen) {
    if (row.targetKey !== null) {
      existingByKey.set(`${row.riskType}:${row.targetKey}`, row);
    }
  }

  const seenKeys = new Set<string>();
  const detected: SyncDetectedItem[] = [];
  const updated: SyncUpdatedItem[] = [];
  const resolved: SyncResolvedItem[] = [];

  for (const candidate of candidates) {
    const key = `${candidate.riskType}:${candidate.targetKey}`;
    seenKeys.add(key);

    const prior = existingByKey.get(key);
    if (!prior) {
      assertRiskOnlyWrite('risk_assessments', 'INSERT');
      try {
        const created = await prisma.riskAssessment.create({
          data: {
            projectId,
            riskType: candidate.riskType,
            riskScore: candidate.riskScore,
            severity: candidate.severity,
            reason: candidate.reason,
            recommendation: candidate.recommendation,
            status: 'Open',
            targetKey: candidate.targetKey,
            taskId: candidate.taskId ?? null,
            affectedUserId: candidate.affectedUserId ?? null,
            generatedAt: now,
          },
        });

        detected.push({
          id: created.id,
          riskType: toRiskType(created.riskType),
          severity: toRiskSeverity(created.severity),
          reason: created.reason,
          projectId: created.projectId,
          targetKey: candidate.targetKey,
        });
      } catch (err: unknown) {
        if (isUniqueConstraintError(err)) {
          // E-033 concurrent insert race — another worker created this Open risk first.
          continue;
        }
        throw err;
      }
      continue;
    }

    const priorSeverity = toRiskSeverity(prior.severity);
    const scoreDelta = Math.abs(prior.riskScore - candidate.riskScore);
    const shouldUpdate =
      scoreDelta >= SCORE_CHANGE_EMIT_THRESHOLD || priorSeverity !== candidate.severity;

    if (!shouldUpdate) {
      continue;
    }

    assertRiskOnlyWrite('risk_assessments', 'UPDATE');
    const updateResult = await prisma.riskAssessment.updateMany({
      where: { id: prior.id, status: 'Open' },
      data: {
        riskScore: candidate.riskScore,
        severity: candidate.severity,
        reason: candidate.reason,
        recommendation: candidate.recommendation,
      },
    });

    if (updateResult.count > 0) {
      updated.push({
        id: prior.id,
        riskType: candidate.riskType,
        status: 'Open',
        resolvedAt: null,
        severity: candidate.severity,
        priorSeverity,
        reason: candidate.reason,
        projectId,
      });
    }
  }

  const resolvedAtIso = now.toISOString();
  for (const [key, prior] of existingByKey.entries()) {
    if (seenKeys.has(key)) {
      continue;
    }

    assertRiskOnlyWrite('risk_assessments', 'UPDATE');
    const resolveResult = await prisma.riskAssessment.updateMany({
      where: { id: prior.id, status: 'Open' },
      data: {
        status: 'Resolved',
        resolvedAt: now,
        reason: `${prior.reason}${AUTO_RESOLVE_SUFFIX}`,
      },
    });

    if (resolveResult.count > 0) {
      resolved.push({
        id: prior.id,
        status: 'Resolved',
        resolvedAt: resolvedAtIso,
        severity: toRiskSeverity(prior.severity),
        projectId,
      });
    }
  }

  return { detected, updated, resolved };
}

/**
 * Lists paginated risk assessments matching filters and optional project-ID scope restriction.
 */
export async function list(
  filters: ListRisksQuery,
  allowedProjectIds?: string[],
): Promise<{ rows: RiskAssessmentWithRelations[]; total: number }> {
  const where: Prisma.RiskAssessmentWhereInput = {};

  if (allowedProjectIds !== undefined) {
    if (filters.projectId !== undefined) {
      where.projectId = allowedProjectIds.includes(filters.projectId)
        ? filters.projectId
        : { in: [] };
    } else {
      where.projectId = { in: allowedProjectIds };
    }
  } else if (filters.projectId !== undefined) {
    where.projectId = filters.projectId;
  }

  if (filters.riskType !== undefined) {
    where.riskType = filters.riskType;
  }
  if (filters.severity !== undefined) {
    where.severity = filters.severity;
  }
  if (filters.status !== undefined) {
    where.status = filters.status;
  }
  if (filters.taskId !== undefined) {
    where.taskId = filters.taskId;
  }
  if (filters.affectedUserId !== undefined) {
    where.affectedUserId = filters.affectedUserId;
  }

  const skip = (filters.page - 1) * filters.limit;

  const [rows, total] = await Promise.all([
    prisma.riskAssessment.findMany({
      where,
      orderBy: [{ generatedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: filters.limit,
      include: RISK_RELATIONS_INCLUDE,
    }),
    prisma.riskAssessment.count({ where }),
  ]);

  return { rows, total };
}

/**
 * Fetches a single risk assessment by ID with joined project, task, and affectedUser relations.
 */
export async function findById(id: string): Promise<RiskAssessmentWithRelations | null> {
  return prisma.riskAssessment.findUnique({
    where: { id },
    include: RISK_RELATIONS_INCLUDE,
  });
}

/**
 * Fetches the latest risk assessments for a project (Open before Resolved, max 200).
 */
export async function latestForProject(projectId: string): Promise<RiskAssessmentWithRelations[]> {
  return prisma.riskAssessment.findMany({
    where: { projectId },
    orderBy: [{ status: 'asc' }, { generatedAt: 'desc' }],
    take: LATEST_FOR_PROJECT_LIMIT,
    include: RISK_RELATIONS_INCLUDE,
  });
}

/**
 * Returns all project IDs where `userId` holds any project membership role.
 */
export async function listMemberProjectIds(userId: string): Promise<string[]> {
  const rows = await prisma.projectMember.findMany({
    where: { userId },
    select: { projectId: true },
  });
  return rows.map((r) => r.projectId);
}

/**
 * Race-safe manual resolve inside caller transaction (DC-08 + E-033).
 * Returns `null` when the row is missing or already resolved.
 */
export async function resolveOpenById(
  tx: Prisma.TransactionClient,
  id: string,
  resolvedAt: Date,
): Promise<RiskAssessmentWithRelations | null> {
  assertRiskOnlyWrite('risk_assessments', 'UPDATE');
  const { count } = await tx.riskAssessment.updateMany({
    where: { id, status: 'Open' },
    data: { status: 'Resolved', resolvedAt },
  });
  if (count === 0) {
    return null;
  }
  return tx.riskAssessment.findUnique({
    where: { id },
    include: RISK_RELATIONS_INCLUDE,
  });
}

/**
 * Aggregates zero-filled daily UTC risk trend buckets for a project (Option B enhancement).
 * Mirrors `analytics.repository.ts:476-505` using `generate_series` + `date_trunc`.
 */
export async function getDailyTrendsByProject(
  projectId: string,
  days: number,
  now: Date,
): Promise<RiskTrendBucket[]> {
  type TrendSqlRow = {
    date: string;
    openCount: bigint | number | string;
    resolvedCount: bigint | number | string;
    criticalCount: bigint | number | string;
    highCount: bigint | number | string;
    mediumCount: bigint | number | string;
    lowCount: bigint | number | string;
    avgScore: bigint | number | string | null;
  };

  const rows = await prisma.$queryRaw<TrendSqlRow[]>`
    WITH day_series AS (
      SELECT generate_series(
        date_trunc('day', ${now}::timestamptz, 'UTC') - (${days}::int * interval '1 day'),
        date_trunc('day', ${now}::timestamptz, 'UTC'),
        '1 day'::interval
      ) AS day
    )
    SELECT
      to_char(ds.day, 'YYYY-MM-DD') AS "date",
      COUNT(ra.id) FILTER (WHERE ra.status = 'Open') AS "openCount",
      COUNT(ra.id) FILTER (WHERE ra.status = 'Resolved') AS "resolvedCount",
      COUNT(ra.id) FILTER (WHERE ra.severity = 'Critical') AS "criticalCount",
      COUNT(ra.id) FILTER (WHERE ra.severity = 'High') AS "highCount",
      COUNT(ra.id) FILTER (WHERE ra.severity = 'Medium') AS "mediumCount",
      COUNT(ra.id) FILTER (WHERE ra.severity = 'Low') AS "lowCount",
      COALESCE(AVG(ra.risk_score)::int, 0) AS "avgScore"
    FROM day_series ds
    LEFT JOIN risk_assessments ra
      ON date_trunc('day', ra.generated_at, 'UTC') = ds.day
      AND ra.project_id = ${projectId}::uuid
    GROUP BY ds.day
    ORDER BY ds.day ASC
  `;

  return rows.map((row) => ({
    date: row.date,
    openCount: Number(row.openCount),
    resolvedCount: Number(row.resolvedCount),
    criticalCount: Number(row.criticalCount),
    highCount: Number(row.highCount),
    mediumCount: Number(row.mediumCount),
    lowCount: Number(row.lowCount),
    avgScore: Number(row.avgScore ?? 0),
  }));
}

export interface CrossProjectWorkloadSource {
  user: { id: string; fullName: string; configuredCapacityHours: number };
  projects: Array<{
    projectId: string;
    projectTitle: string;
    activeTaskCount: number;
    assignedHours: number;
  }>;
}

/**
 * Fetches cross-project active workload source data for an active user (E-036 mitigation).
 * Returns `null` when the user does not exist or is inactive (D13). Excludes Archived projects (Q3).
 */
export async function getCrossProjectWorkloadSource(
  userId: string,
): Promise<CrossProjectWorkloadSource | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId, isActive: true },
    select: { id: true, fullName: true, configuredCapacityHours: true },
  });
  if (!user) {
    return null;
  }

  const memberships = await prisma.projectMember.findMany({
    where: {
      userId,
      project: { status: { not: 'Archived' } },
    },
    include: { project: { select: { id: true, title: true } } },
  });
  if (memberships.length === 0) {
    return { user, projects: [] };
  }

  const projectIds = memberships.map((m) => m.projectId);
  const tasks = await prisma.task.findMany({
    where: {
      projectId: { in: projectIds },
      status: { not: 'DONE' },
      assignees: { some: { userId } },
    },
    select: { projectId: true, estimatedEffort: true },
  });

  const aggByProject = new Map<string, { count: number; hours: number }>();
  for (const task of tasks) {
    const cur = aggByProject.get(task.projectId) ?? { count: 0, hours: 0 };
    cur.count += 1;
    cur.hours += Number(task.estimatedEffort);
    aggByProject.set(task.projectId, cur);
  }

  const projects = memberships.map((m) => {
    const agg = aggByProject.get(m.projectId) ?? { count: 0, hours: 0 };
    return {
      projectId: m.projectId,
      projectTitle: m.project.title,
      activeTaskCount: agg.count,
      assignedHours: agg.hours,
    };
  });

  return { user, projects };
}

/**
 * Deletes a bounded batch of `Resolved` risk_assessments older than `cutoff`
 * (SRS §6.3, line 899 — >= 12 months). NEVER deletes `Open` rows.
 */
export async function deleteResolvedOlderThanBatch(
  cutoff: Date,
  batchSize: number,
): Promise<number> {
  if (batchSize <= 0) {
    return 0;
  }

  const batch = await prisma.riskAssessment.findMany({
    where: {
      status: 'Resolved',
      OR: [
        { resolvedAt: { not: null, lt: cutoff } },
        { resolvedAt: null, generatedAt: { lt: cutoff } },
      ],
    },
    select: { id: true },
    take: batchSize,
  });

  if (batch.length === 0) {
    return 0;
  }

  assertRiskOnlyWrite('risk_assessments', 'DELETE');
  const result = await prisma.riskAssessment.deleteMany({
    where: { id: { in: batch.map((row) => row.id) } },
  });

  return result.count;
}

export const riskRepository = {
  sync,
  list,
  findById,
  latestForProject,
  listMemberProjectIds,
  resolveOpenById,
  getDailyTrendsByProject,
  getCrossProjectWorkloadSource,
  deleteResolvedOlderThanBatch,
} as const;

export type RiskRepository = typeof riskRepository;
