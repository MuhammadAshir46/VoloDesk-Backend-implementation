/**
 * @file src/modules/analytics/analytics.service.ts
 * @description Read-only orchestration layer for Phase 10 Advanced Analytics.
 *
 * Coordinates repository queries (parallelized via `Promise.all` per NFR-PERF-01),
 * pure calculations (`analytics.calculator.ts`), and DTO transformations
 * (`analytics.mapper.ts`).
 *
 * READ-ONLY (NFR-DATA-01): no database mutations, no transactions, no audit writes,
 * and no realtime events.
 *
 * TIME DISCIPLINE (Decision V): each service function captures `const now = new Date()`
 * exactly ONCE and passes that same timestamp to every repository query, calculator call,
 * and `generatedAt` serialization for a consistent point-in-time snapshot.
 */

import { NotFoundError } from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import type { PaginationMeta } from '../../core/responses/index.js';
import { analyticsRepository } from './analytics.repository.js';
import * as calculator from './analytics.calculator.js';
import {
  toWorkloadDTO,
  toOverdueTaskDTO,
  toTrendBucketDTO,
  toRiskTrendBucketDTO,
  fillStatusDistribution,
  fillPriorityDistribution,
  fillRiskSeverity,
  fillRiskType,
  toTaskStatus,
} from './analytics.mapper.js';
import type {
  ProjectAnalyticsDTO,
  WorkloadEntryDTO,
  OverdueTaskDTO,
  TrendsDTO,
  DependenciesAnalyticsDTO,
  RiskTrendsDTO,
  BlockedTaskDTO,
} from './analytics.types.js';
import type { OverdueQuery } from './analytics.validation.js';

/**
 * FR-AN-01, FR-AN-02, FR-AN-03, FR-AN-04, FR-AN-06, FR-AN-07, FR-AN-09, FR-AN-10 —
 * Returns the aggregated analytics snapshot for a single project (non-paginated object).
 *
 * - Decision V: single `now` capture passed to all time-dependent calls.
 * - Decision G: `generatedAt = now.toISOString()`.
 * - Decision S: status, priority, and open risk breakdowns 0-filled via mapper.
 * - Decision U: `completionPercentage(totalTasks, completedTasks)` — total first.
 * - Decision D: `cycleTimeStats` consumes `{ firstCompletedAt, startDate, createdAt }`.
 * - Decision L: `sampleSize === 0` produces `null` cycle time stats; 0 open edges
 *   preserves `null` `averageOpenEdgeAgeHours`.
 * - Decision M: throws `NotFoundError(PROJECT_NOT_FOUND)` when project does not exist.
 */
export async function getProjectAnalytics(projectId: string): Promise<ProjectAnalyticsDTO> {
  const now = new Date();
  const project = await analyticsRepository.findProjectBasic(projectId);
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }

  const [
    statusRaw,
    priorityRaw,
    overdueTasks,
    cycleTimeRows,
    depSummary,
    riskStatusCounts,
    riskSeverityRaw,
    riskTypeRaw,
  ] = await Promise.all([
    analyticsRepository.countTasksByStatus(projectId),
    analyticsRepository.countTasksByPriority(projectId),
    analyticsRepository.countOverdueTasks(projectId, now),
    analyticsRepository.findCompletedForCycleTime(projectId),
    analyticsRepository.findDependencyBlockingSummary(projectId, now),
    analyticsRepository.countRisksByStatus(projectId),
    analyticsRepository.findRiskBreakdownBySeverity(projectId, 'Open'),
    analyticsRepository.findRiskBreakdownByType(projectId, 'Open'),
  ]);

  const statusDistribution = fillStatusDistribution(statusRaw);
  const priorityDistribution = fillPriorityDistribution(priorityRaw);
  const totalTasks =
    statusDistribution.TODO + statusDistribution.IN_PROGRESS + statusDistribution.DONE;
  const completedTasks = statusDistribution.DONE;
  const completionPercentage = calculator.completionPercentage(totalTasks, completedTasks);
  const cycleTime = calculator.cycleTimeStats(cycleTimeRows);

  return {
    projectId,
    generatedAt: now.toISOString(),
    completionPercentage,
    totalTasks,
    completedTasks,
    overdueTasks,
    statusDistribution,
    priorityDistribution,
    cycleTime,
    dependencyBlocking: {
      blockedTaskCount: depSummary.blockedTaskCount,
      openBlockerEdgeCount: depSummary.openBlockerEdgeCount,
      averageOpenEdgeAgeHours: depSummary.averageOpenEdgeAgeHours,
    },
    riskSummary: {
      totalOpen: riskStatusCounts.open,
      totalResolved: riskStatusCounts.resolved,
      openBySeverity: fillRiskSeverity(riskSeverityRaw),
      openByType: fillRiskType(riskTypeRaw),
    },
  };
}

/**
 * FR-AN-05 — Returns per-member workload metrics for a project (non-paginated array).
 *
 * - Decision V: single `now` capture passed to repository.
 * - Decision O: full task effort per assignee (enforced in repository).
 * - Decision M: throws `NotFoundError(PROJECT_NOT_FOUND)` when project does not exist.
 */
export async function getWorkload(projectId: string): Promise<WorkloadEntryDTO[]> {
  const now = new Date();
  const project = await analyticsRepository.findProjectBasic(projectId);
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }

  const rows = await analyticsRepository.findWorkloadPerMember(projectId, now);

  return rows.map((row) => {
    const ratio = calculator.workloadRatio(row.estimatedActiveHours, row.configuredCapacityHours);
    const severity = calculator.workloadSeverity(ratio);
    return toWorkloadDTO(row, ratio, severity);
  });
}

/**
 * FR-AN-02 — Returns paginated overdue tasks for a project (`{ rows, meta }`).
 *
 * - Decision V: single `now` capture passed to repository and calculator.
 * - Decision H: builds `PaginationMeta` with `totalPages = Math.ceil(total / query.limit)`.
 * - Decision T: computes `daysOverdue` per row via `calculator.daysOverdue(row.dueDate, now)`.
 * - Decision M: throws `NotFoundError(PROJECT_NOT_FOUND)` when project does not exist.
 */
export async function getOverdueTasks(
  projectId: string,
  query: OverdueQuery,
): Promise<{ rows: OverdueTaskDTO[]; meta: PaginationMeta }> {
  const now = new Date();
  const project = await analyticsRepository.findProjectBasic(projectId);
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }

  const { rows, total } = await analyticsRepository.findOverdueTasks(
    projectId,
    now,
    query.page,
    query.limit,
  );

  const dtos = rows.map((row) => {
    const daysOverdue = calculator.daysOverdue(row.dueDate, now);
    return toOverdueTaskDTO(row, daysOverdue);
  });

  const totalPages = Math.ceil(total / query.limit);

  return {
    rows: dtos,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}

/**
 * FR-AN-08 — Returns weekly task creation and completion trends (non-paginated object).
 *
 * - Decision V: single `now` capture passed to repository.
 * - Decision W: `weeks` is pre-validated by Zod (`1..52`, default `8`).
 * - Decision Y: repository buckets completions by immutable `first_completed_at`.
 * - Decision M: throws `NotFoundError(PROJECT_NOT_FOUND)` when project does not exist.
 */
export async function getTrends(projectId: string, weeks: number): Promise<TrendsDTO> {
  const now = new Date();
  const project = await analyticsRepository.findProjectBasic(projectId);
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }

  const rows = await analyticsRepository.findTrendsBuckets(projectId, weeks, now);

  return {
    projectId,
    weeks,
    buckets: rows.map(toTrendBucketDTO),
  };
}

/**
 * FR-AN-09 — Returns dependency-blocking summary and grouped blocked task details
 * (non-paginated object).
 *
 * - Decision V: single `now` capture passed to summary query and `blockerAgeHours`.
 * - Decision N5: computes each edge's `ageHours` here via
 *   `calculator.blockerAgeHours(edgeCreatedAt, now)`.
 * - Decision L: preserves `null` `averageOpenEdgeAgeHours` when 0 open edges exist.
 * - Decision 2B: sorts `blockedTasks` by `openBlockers.length` DESC with `taskId` ASC tie-breaker.
 * - Decision M: throws `NotFoundError(PROJECT_NOT_FOUND)` when project does not exist.
 */
export async function getDependencyAnalytics(projectId: string): Promise<DependenciesAnalyticsDTO> {
  const now = new Date();
  const project = await analyticsRepository.findProjectBasic(projectId);
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }

  const [summary, detailRows] = await Promise.all([
    analyticsRepository.findDependencyBlockingSummary(projectId, now),
    analyticsRepository.findBlockedTasksDetail(projectId),
  ]);

  const grouped = new Map<string, typeof detailRows>();
  for (const row of detailRows) {
    const arr = grouped.get(row.blockedTaskId);
    if (arr) {
      arr.push(row);
    } else {
      grouped.set(row.blockedTaskId, [row]);
    }
  }

  const blockedTasks: BlockedTaskDTO[] = [];
  for (const [blockedTaskId, group] of grouped) {
    const first = group[0];
    if (!first) continue;
    blockedTasks.push({
      taskId: blockedTaskId,
      taskTitle: first.blockedTaskTitle,
      taskStatus: toTaskStatus(first.blockedTaskStatus),
      openBlockers: group.map((r) => ({
        taskId: r.blockerTaskId,
        title: r.blockerTaskTitle,
        status: toTaskStatus(r.blockerTaskStatus),
        ageHours: calculator.blockerAgeHours(r.edgeCreatedAt, now),
      })),
    });
  }

  // Decision 2B — Sort by open blocker count descending (most-blocked task first).
  // Ties broken by taskId ASC for deterministic ordering across environments.
  blockedTasks.sort(
    (a, b) => b.openBlockers.length - a.openBlockers.length || a.taskId.localeCompare(b.taskId),
  );

  return {
    projectId,
    blockedTaskCount: summary.blockedTaskCount,
    openBlockerEdgeCount: summary.openBlockerEdgeCount,
    averageOpenEdgeAgeHours: summary.averageOpenEdgeAgeHours,
    blockedTasks,
  };
}

/**
 * FR-AN-10 — Returns weekly PIRAE risk trends and current open breakdowns
 * (non-paginated object).
 *
 * - Decision V: single `now` capture passed to repository.
 * - Decision E: `dataAvailable = totalRisks > 0` distinguishes pre-PIRAE empty state.
 * - Decision S: `currentOpenBySeverity` and `currentOpenByType` 0-filled via mapper.
 * - Decision W: `weeks` is pre-validated by Zod (`1..52`, default `8`).
 * - Decision L: empty `risk_assessments` yields zero-filled buckets and `dataAvailable: false`.
 * - Decision M: throws `NotFoundError(PROJECT_NOT_FOUND)` when project does not exist.
 */
export async function getRiskTrends(projectId: string, weeks: number): Promise<RiskTrendsDTO> {
  const now = new Date();
  const project = await analyticsRepository.findProjectBasic(projectId);
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }

  const [bucketRows, severityRaw, typeRaw, totalRisks] = await Promise.all([
    analyticsRepository.findRiskTrendsBuckets(projectId, weeks, now),
    analyticsRepository.findRiskBreakdownBySeverity(projectId, 'Open'),
    analyticsRepository.findRiskBreakdownByType(projectId, 'Open'),
    analyticsRepository.countTotalRisksForProject(projectId),
  ]);

  return {
    projectId,
    weeks,
    buckets: bucketRows.map(toRiskTrendBucketDTO),
    currentOpenBySeverity: fillRiskSeverity(severityRaw),
    currentOpenByType: fillRiskType(typeRaw),
    dataAvailable: totalRisks > 0,
  };
}

/**
 * Analytics domain service singleton (read-only).
 */
export const analyticsService = {
  getProjectAnalytics,
  getWorkload,
  getOverdueTasks,
  getTrends,
  getDependencyAnalytics,
  getRiskTrends,
} as const;
