/**
 * @file src/modules/analytics/analytics.repository.ts
 * @description Data-access layer for Phase 10 Advanced Analytics.
 *
 * READ-ONLY: no writes, no audit rows, no realtime events, no transactions.
 * Analytics is a pure query surface — all mutations live in their respective
 * domain modules (tasks, projects, etc.).
 *
 * CROSS-MODULE CONTRACT:
 * - Does NOT import from analytics.calculator.ts (Chunk A — service-only)
 * - Does NOT import from tasks module (raw SQL only for cross-table reads)
 * - Does NOT touch Prisma schema or tasks module
 *
 * ENUM HANDLING (Decision N2): All status/priority/severity/risk-type values
 * are stored as VARCHAR(50) with PostgreSQL CHECK constraints — no Prisma enums.
 * Repo returns raw `string` for these; Chunk C mapper narrows to literal unions.
 *
 * TIME HANDLING (Decision V): No runtime clock calls inside repo. All time-dependent
 * functions accept `now: Date`. Raw SQL uses `${now}::timestamptz`, NEVER SQL
 * current-timestamp functions.
 * Exception: findBlockedTasksDetail returns raw `edgeCreatedAt` — Chunk C computes
 * age; no `now` param needed (Decision N5).
 *
 * MODULE-INTERNAL ROW TYPES (Decision N1): WorkloadRepoRow, OverdueTaskRow,
 * BlockedTaskDetailRow, TrendBucketRow, RiskTrendBucketRow are defined here
 * and exported for Chunk C consumption. They are NOT public DTOs.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';

// ============================================================================
// Repository-internal row types — NOT public DTOs (Decision N1).
// Exported for Chunk C (service/mapper) to consume as transformation input.
// ============================================================================

/**
 * Raw workload aggregation row (one per project member, LEFT JOIN — includes
 * 0-task members per Decision O/S).
 *
 * FR-AN-05 — Workload per member.
 * Decision O — estimatedActiveHours/estimatedCompletedHours sum FULL task effort
 *   per assignee (no division).
 * Decision S — activeTaskCount = TODO + IN_PROGRESS; highPriorityActiveCount =
 *   active tasks with priority HIGH or CRITICAL; estimatedCompletedHours =
 *   all-time DONE effort (no time window).
 */
export interface WorkloadRepoRow {
  userId: string;
  fullName: string;
  email: string;
  configuredCapacityHours: number;
  activeTaskCount: number;
  estimatedActiveHours: number;
  estimatedCompletedHours: number;
  overdueCount: number;
  highPriorityActiveCount: number;
}

/**
 * Raw overdue task row (paginated detail endpoint).
 *
 * FR-AN-02 — Overdue task list.
 * status/priority are raw strings (narrowed by Chunk C mapper).
 * assignees = list of task_assignees rows (multi-assignee supported).
 * Chunk C computes daysOverdue via calculator.
 */
export interface OverdueTaskRow {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: Date;
  assignees: { userId: string }[];
}

/**
 * Raw flattened blocker edge row (one row per open blocker edge).
 *
 * FR-AN-09 — Dependency blocking detail.
 * Flat shape — Chunk C groups by blockedTaskId and computes ageHours via
 * calculator (findBlockedTasksDetail does NOT accept `now` — Decision N5).
 */
export interface BlockedTaskDetailRow {
  blockedTaskId: string;
  blockedTaskTitle: string;
  blockedTaskStatus: string;
  blockerTaskId: string;
  blockerTaskTitle: string;
  blockerTaskStatus: string;
  edgeCreatedAt: Date;
}

/**
 * Weekly trend bucket row.
 *
 * FR-AN-08 — Completion trends.
 * Decision Y — completedCount and cumulativeCompleted use first_completed_at.
 * Decision S — cumulativeCompleted uses `<` boundary (excludes current periodEnd).
 * Decision B — bucket boundaries are Monday 00:00 UTC.
 */
export interface TrendBucketRow {
  periodStart: Date;
  periodEnd: Date;
  createdCount: number;
  completedCount: number;
  cumulativeCompleted: number;
}

/**
 * Weekly risk trend bucket row.
 *
 * FR-AN-10 — Project risk trends.
 * Empty risk_assessments -> all counts 0 (pre-PIRAE safe).
 * Decision B — Monday 00:00 UTC buckets.
 */
export interface RiskTrendBucketRow {
  periodStart: Date;
  periodEnd: Date;
  WORKLOAD: number;
  DELAY: number;
  DEPENDENCY: number;
  PRIORITY: number;
  total: number;
}

// ============================================================================
// Group 1 — Prisma-based queries
// ============================================================================

/**
 * FR-AN-01..10 — Verifies project exists. Chunk C uses this to return 404
 * before running aggregation queries.
 */
export async function findProjectBasic(
  projectId: string,
): Promise<{ id: string; status: string } | null> {
  return prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, status: true },
  });
}

/**
 * FR-AN-01, FR-AN-03 — Task status distribution.
 * Returns partial Record (only keys with count > 0). Chunk C fills missing
 * keys with 0 for the frozen TODO/IN_PROGRESS/DONE enum.
 */
export async function countTasksByStatus(projectId: string): Promise<Record<string, number>> {
  const rows = await prisma.task.groupBy({
    by: ['status'],
    where: { projectId },
    _count: { _all: true },
  });
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.status] = row._count._all;
  }
  return result;
}

/**
 * FR-AN-04 — Priority distribution.
 * Same partial-key contract as countTasksByStatus.
 */
export async function countTasksByPriority(projectId: string): Promise<Record<string, number>> {
  const rows = await prisma.task.groupBy({
    by: ['priority'],
    where: { projectId },
    _count: { _all: true },
  });
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.priority] = row._count._all;
  }
  return result;
}

/**
 * FR-AN-02 — Overdue task count.
 * Decision V — `now` is a parameter (not SQL clock).
 * Blocker 3 — `{ lt: now }` alone (codebase convention; NULL naturally excluded).
 */
export async function countOverdueTasks(projectId: string, now: Date): Promise<number> {
  return prisma.task.count({
    where: {
      projectId,
      status: { not: 'DONE' },
      dueDate: { lt: now },
    },
  });
}

/**
 * FR-AN-07 — Cycle time data source.
 * Decision D — filters on firstCompletedAt (NOT current completion timestamp).
 * Decision Y — historical first completion preserved across reopen cycles.
 * Returns raw rows; Chunk C computes cycleTimeHours via calculator.
 * No `now` needed — no time calculation in repo.
 */
export async function findCompletedForCycleTime(
  projectId: string,
): Promise<Array<{ firstCompletedAt: Date; startDate: Date | null; createdAt: Date }>> {
  const rows = await prisma.task.findMany({
    where: {
      projectId,
      firstCompletedAt: { not: null },
    },
    select: {
      firstCompletedAt: true,
      startDate: true,
      createdAt: true,
    },
  });

  const narrowed: Array<{ firstCompletedAt: Date; startDate: Date | null; createdAt: Date }> = [];
  for (const row of rows) {
    if (row.firstCompletedAt !== null) {
      narrowed.push({
        firstCompletedAt: row.firstCompletedAt,
        startDate: row.startDate,
        createdAt: row.createdAt,
      });
    }
  }
  return narrowed;
}

/**
 * FR-AN-02 — Overdue task detail list (paginated).
 * Decision H — page/limit validated by Chunk C Zod.
 * Blocker 3 — `{ lt: now }` alone.
 * Stable order: dueDate ASC, id ASC (deterministic pagination).
 * Chunk C computes daysOverdue via calculator (Decision T).
 */
export async function findOverdueTasks(
  projectId: string,
  now: Date,
  page: number,
  limit: number,
): Promise<{ rows: OverdueTaskRow[]; total: number }> {
  const where: Prisma.TaskWhereInput = {
    projectId,
    status: { not: 'DONE' },
    dueDate: { lt: now },
  };

  const skip = (page - 1) * limit;
  const take = limit;

  const [rawRows, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
      skip,
      take,
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueDate: true,
        assignees: { select: { userId: true } },
      },
    }),
    prisma.task.count({ where }),
  ]);

  const rows: OverdueTaskRow[] = [];
  for (const row of rawRows) {
    if (row.dueDate !== null) {
      rows.push({
        id: row.id,
        title: row.title,
        status: row.status,
        priority: row.priority,
        dueDate: row.dueDate,
        assignees: row.assignees,
      });
    }
  }

  return { rows, total };
}

// ============================================================================
// Group 2 — Raw SQL queries (complex aggregations)
// ============================================================================

/**
 * FR-AN-05 — Workload per member.
 * Decision O — FULL estimatedEffort per assignee (no division).
 * Decision O/S — LEFT JOIN from project_members (0-task members MUST appear).
 * Decision 1B — `AND u.is_active = true` filters inactive members from workload.
 *   Note: inactive users' historical tasks remain in project-level aggregates
 *   (/summary, /overdue, /trends, /dependencies, /risks) — only /workload
 *   excludes them.
 * Decision S — activeTaskCount = TODO + IN_PROGRESS; estimatedCompletedHours
 *   = all-time DONE; highPriorityActiveCount = HIGH or CRITICAL active tasks;
 *   overdueCount = non-DONE with dueDate < now.
 * Decision V — `now` passed via `${now}::timestamptz`.
 * Casts: ::int for counts, ::float8 for effort sums (JS number safety).
 */
export async function findWorkloadPerMember(
  projectId: string,
  now: Date,
): Promise<WorkloadRepoRow[]> {
  return prisma.$queryRaw<WorkloadRepoRow[]>`
    SELECT
      u.id AS "userId",
      u.full_name AS "fullName",
      u.email AS "email",
      u.configured_capacity_hours AS "configuredCapacityHours",
      COUNT(t.id) FILTER (WHERE t.status != 'DONE')::int AS "activeTaskCount",
      COALESCE(SUM(t.estimated_effort) FILTER (WHERE t.status != 'DONE'), 0)::float8 AS "estimatedActiveHours",
      COALESCE(SUM(t.estimated_effort) FILTER (WHERE t.status = 'DONE'), 0)::float8 AS "estimatedCompletedHours",
      COUNT(t.id) FILTER (WHERE t.status != 'DONE' AND t.due_date < ${now}::timestamptz)::int AS "overdueCount",
      COUNT(t.id) FILTER (WHERE t.status != 'DONE' AND t.priority IN ('HIGH', 'CRITICAL'))::int AS "highPriorityActiveCount"
    FROM project_members pm
    INNER JOIN users u ON u.id = pm.user_id
    LEFT JOIN task_assignees ta ON ta.user_id = pm.user_id
    LEFT JOIN tasks t ON t.id = ta.task_id AND t.project_id = pm.project_id
    WHERE pm.project_id = ${projectId}::uuid
      AND u.is_active = true
    GROUP BY u.id, u.full_name, u.email, u.configured_capacity_hours
    ORDER BY u.full_name ASC, u.id ASC
  `;
}

/**
 * FR-AN-09 — Dependency blocking summary.
 * Decision S — DEFENSIVE FILTER: BOTH blocking.status != 'DONE' AND
 *   blocked.status != 'DONE'. Prevents DONE tasks from inflating counts.
 * Decision L — AVG on empty -> null (PG native behavior, passed through).
 * Decision V — `now` passed via `${now}::timestamptz`.
 */
export async function findDependencyBlockingSummary(
  projectId: string,
  now: Date,
): Promise<{
  blockedTaskCount: number;
  openBlockerEdgeCount: number;
  averageOpenEdgeAgeHours: number | null;
}> {
  const rows = await prisma.$queryRaw<
    Array<{
      blockedTaskCount: number;
      openBlockerEdgeCount: number;
      averageOpenEdgeAgeHours: number | null;
    }>
  >`
    WITH open_edges AS (
      SELECT
        td.blocked_task_id,
        td.created_at AS edge_created_at
      FROM task_dependencies td
      INNER JOIN tasks bt ON bt.id = td.blocked_task_id
      INNER JOIN tasks b ON b.id = td.blocking_task_id
      WHERE bt.project_id = ${projectId}::uuid
        AND b.status != 'DONE'
        AND bt.status != 'DONE'
    )
    SELECT
      COUNT(DISTINCT blocked_task_id)::int AS "blockedTaskCount",
      COUNT(*)::int AS "openBlockerEdgeCount",
      AVG(EXTRACT(EPOCH FROM (${now}::timestamptz - edge_created_at)) / 3600.0)::float8 AS "averageOpenEdgeAgeHours"
    FROM open_edges
  `;

  const row = rows[0];
  if (!row) {
    return {
      blockedTaskCount: 0,
      openBlockerEdgeCount: 0,
      averageOpenEdgeAgeHours: null,
    };
  }
  return row;
}

/**
 * FR-AN-09 — Dependency blocking detail rows (flat — Chunk C groups).
 * Decision S — DEFENSIVE FILTER both sides (as #8).
 * Decision N5 — DOES NOT accept `now`; returns raw edgeCreatedAt; Chunk C
 *   computes age via calculator.
 * Returns empty array if no open blocker edges.
 */
export async function findBlockedTasksDetail(projectId: string): Promise<BlockedTaskDetailRow[]> {
  return prisma.$queryRaw<BlockedTaskDetailRow[]>`
    SELECT
      bt.id AS "blockedTaskId",
      bt.title AS "blockedTaskTitle",
      bt.status AS "blockedTaskStatus",
      b.id AS "blockerTaskId",
      b.title AS "blockerTaskTitle",
      b.status AS "blockerTaskStatus",
      td.created_at AS "edgeCreatedAt"
    FROM task_dependencies td
    INNER JOIN tasks bt ON bt.id = td.blocked_task_id
    INNER JOIN tasks b ON b.id = td.blocking_task_id
    WHERE bt.project_id = ${projectId}::uuid
      AND b.status != 'DONE'
      AND bt.status != 'DONE'
    ORDER BY bt.id ASC, td.created_at ASC
  `;
}

/**
 * FR-AN-08 — Completion trends (weekly buckets).
 * Decision B — date_trunc('week', ${now}::timestamptz, 'UTC') 3-arg.
 * Decision Y — completedCount AND cumulativeCompleted use first_completed_at.
 * Decision S — cumulativeCompleted uses `<` boundary (NOT `<=`).
 * Returns `weeks` buckets, oldest first, last bucket = current week.
 * Empty weeks emitted with 0s via generate_series + LEFT JOIN.
 */
export async function findTrendsBuckets(
  projectId: string,
  weeks: number,
  now: Date,
): Promise<TrendBucketRow[]> {
  const weeksMinus1 = weeks - 1;
  return prisma.$queryRaw<TrendBucketRow[]>`
    WITH buckets AS (
      SELECT generate_series(
        date_trunc('week', ${now}::timestamptz, 'UTC') - (${weeksMinus1}::int * interval '1 week'),
        date_trunc('week', ${now}::timestamptz, 'UTC'),
        '1 week'::interval
      ) AS period_start
    ),
    created_by_week AS (
      SELECT date_trunc('week', created_at, 'UTC') AS week_start,
             COUNT(*)::int AS cnt
      FROM tasks
      WHERE project_id = ${projectId}::uuid
      GROUP BY 1
    ),
    completed_by_week AS (
      SELECT date_trunc('week', first_completed_at, 'UTC') AS week_start,
             COUNT(*)::int AS cnt
      FROM tasks
      WHERE project_id = ${projectId}::uuid
        AND first_completed_at IS NOT NULL
      GROUP BY 1
    )
    SELECT
      b.period_start AS "periodStart",
      b.period_start + interval '1 week' AS "periodEnd",
      COALESCE(cbw.cnt, 0)::int AS "createdCount",
      COALESCE(compbw.cnt, 0)::int AS "completedCount",
      (SELECT COUNT(*)::int FROM tasks t
       WHERE t.project_id = ${projectId}::uuid
         AND t.first_completed_at IS NOT NULL
         AND t.first_completed_at < b.period_start + interval '1 week') AS "cumulativeCompleted"
    FROM buckets b
    LEFT JOIN created_by_week cbw ON cbw.week_start = b.period_start
    LEFT JOIN completed_by_week compbw ON compbw.week_start = b.period_start
    ORDER BY b.period_start ASC
  `;
}

/**
 * FR-AN-10 — Project risk trends (weekly buckets by risk_type).
 * Decision B — date_trunc('week', ${now}::timestamptz, 'UTC') 3-arg.
 * Empty risk_assessments -> all buckets 0s (pre-PIRAE safe).
 * Decision E — Chunk C sets dataAvailable based on countTotalRisksForProject.
 */
export async function findRiskTrendsBuckets(
  projectId: string,
  weeks: number,
  now: Date,
): Promise<RiskTrendBucketRow[]> {
  const weeksMinus1 = weeks - 1;
  return prisma.$queryRaw<RiskTrendBucketRow[]>`
    WITH buckets AS (
      SELECT generate_series(
        date_trunc('week', ${now}::timestamptz, 'UTC') - (${weeksMinus1}::int * interval '1 week'),
        date_trunc('week', ${now}::timestamptz, 'UTC'),
        '1 week'::interval
      ) AS period_start
    )
    SELECT
      b.period_start AS "periodStart",
      b.period_start + interval '1 week' AS "periodEnd",
      COUNT(ra.id) FILTER (WHERE ra.risk_type = 'WORKLOAD')::int AS "WORKLOAD",
      COUNT(ra.id) FILTER (WHERE ra.risk_type = 'DELAY')::int AS "DELAY",
      COUNT(ra.id) FILTER (WHERE ra.risk_type = 'DEPENDENCY')::int AS "DEPENDENCY",
      COUNT(ra.id) FILTER (WHERE ra.risk_type = 'PRIORITY')::int AS "PRIORITY",
      COUNT(ra.id)::int AS "total"
    FROM buckets b
    LEFT JOIN risk_assessments ra
      ON ra.project_id = ${projectId}::uuid
      AND date_trunc('week', ra.generated_at, 'UTC') = b.period_start
    GROUP BY b.period_start
    ORDER BY b.period_start ASC
  `;
}

// ============================================================================
// Group 3 — Risk breakdown queries (simple groupBy)
// ============================================================================

/**
 * FR-AN-10 — Risk breakdown by severity (current state).
 * Decision S — returned map may have partial keys; Chunk C fills 0s for
 *   frozen Low/Medium/High/Critical enum.
 */
export async function findRiskBreakdownBySeverity(
  projectId: string,
  status: 'Open' | 'Resolved',
): Promise<Record<string, number>> {
  const rows = await prisma.riskAssessment.groupBy({
    by: ['severity'],
    where: { projectId, status },
    _count: { _all: true },
  });
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.severity] = row._count._all;
  }
  return result;
}

/**
 * FR-AN-10 — Risk breakdown by risk_type (current state).
 * Same partial-key contract as findRiskBreakdownBySeverity.
 */
export async function findRiskBreakdownByType(
  projectId: string,
  status: 'Open' | 'Resolved',
): Promise<Record<string, number>> {
  const rows = await prisma.riskAssessment.groupBy({
    by: ['riskType'],
    where: { projectId, status },
    _count: { _all: true },
  });
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.riskType] = row._count._all;
  }
  return result;
}

/**
 * FR-AN-10 — Open vs resolved risk counts (all-time).
 */
export async function countRisksByStatus(
  projectId: string,
): Promise<{ open: number; resolved: number }> {
  const [open, resolved] = await Promise.all([
    prisma.riskAssessment.count({ where: { projectId, status: 'Open' } }),
    prisma.riskAssessment.count({ where: { projectId, status: 'Resolved' } }),
  ]);
  return { open, resolved };
}

/**
 * FR-AN-10 — Total risk count for project (any status).
 * Decision E — Chunk C uses this to set RiskTrendsDTO.dataAvailable = (count > 0).
 * Distinguishes "PIRAE hasn't run yet" (false) from "0 risks in this week" (true).
 */
export async function countTotalRisksForProject(projectId: string): Promise<number> {
  return prisma.riskAssessment.count({ where: { projectId } });
}

// ============================================================================
// Singleton export
// ============================================================================

export const analyticsRepository = {
  findProjectBasic,
  countTasksByStatus,
  countTasksByPriority,
  countOverdueTasks,
  findCompletedForCycleTime,
  findOverdueTasks,
  findWorkloadPerMember,
  findDependencyBlockingSummary,
  findBlockedTasksDetail,
  findTrendsBuckets,
  findRiskTrendsBuckets,
  findRiskBreakdownBySeverity,
  findRiskBreakdownByType,
  countRisksByStatus,
  countTotalRisksForProject,
} as const;
