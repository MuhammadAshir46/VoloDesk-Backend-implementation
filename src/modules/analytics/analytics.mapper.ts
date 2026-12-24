/**
 * @file src/modules/analytics/analytics.mapper.ts
 * @description Pure synchronous transformation helpers for Phase 10 Advanced Analytics.
 *
 * Transforms raw repository row shapes and partial groupBy records into frozen public
 * DTOs defined in `analytics.types.ts`. Contains NO Prisma, Express, Redis, service,
 * or calculator imports — formatting and 0-fill normalization only.
 *
 * Traces to SRS v3.0 §4.11 (FR-AN-01..10) and Phase 10 Decisions N2, O, S.
 */

import type { TaskStatus, Priority } from '../tasks/index.js';
import type {
  StatusDistribution,
  PriorityDistribution,
  WorkloadEntryDTO,
  OverdueTaskDTO,
  TrendBucketDTO,
  RiskTrendBucketDTO,
  WorkloadSeverity,
  RiskSeverity,
  RiskType,
} from './analytics.types.js';
import type {
  WorkloadRepoRow,
  OverdueTaskRow,
  TrendBucketRow,
  RiskTrendBucketRow,
} from './analytics.repository.js';

/* -------------------------------------------------------------------------- */
/* Narrowing helpers (Decision N2 — VARCHAR(50) -> literal unions)            */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-02 / FR-AN-09 — Narrows a raw task status string to the frozen CA-01 enum.
 * Defensive default: `'TODO'` on unexpected value (matches `tasks.mapper.ts` pattern).
 */
export function toTaskStatus(value: string): TaskStatus {
  if (value === 'TODO' || value === 'IN_PROGRESS' || value === 'DONE') {
    return value;
  }
  return 'TODO';
}

/**
 * FR-AN-02 — Narrows a raw priority string to the frozen CA-09 enum.
 * Defensive default: `'MEDIUM'` on unexpected value (matches `tasks.mapper.ts` pattern).
 */
export function toPriority(value: string): Priority {
  if (
    value === 'LOW' ||
    value === 'MEDIUM' ||
    value === 'HIGH' ||
    value === 'CRITICAL'
  ) {
    return value;
  }
  return 'MEDIUM';
}

/* -------------------------------------------------------------------------- */
/* 0-fill helpers (Decision S — guarantee complete frozen enum keys)          */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-03 — Fills missing status keys with `0` for the frozen `TODO`/`IN_PROGRESS`/`DONE` enum.
 * Decision S: repository returns partial keys from `groupBy`.
 */
export function fillStatusDistribution(
  partial: Record<string, number>,
): StatusDistribution {
  return {
    TODO: partial.TODO ?? 0,
    IN_PROGRESS: partial.IN_PROGRESS ?? 0,
    DONE: partial.DONE ?? 0,
  };
}

/**
 * FR-AN-04 — Fills missing priority keys with `0` for the frozen `LOW`/`MEDIUM`/`HIGH`/`CRITICAL` enum.
 * Decision S: repository returns partial keys from `groupBy`.
 */
export function fillPriorityDistribution(
  partial: Record<string, number>,
): PriorityDistribution {
  return {
    LOW: partial.LOW ?? 0,
    MEDIUM: partial.MEDIUM ?? 0,
    HIGH: partial.HIGH ?? 0,
    CRITICAL: partial.CRITICAL ?? 0,
  };
}

/**
 * FR-AN-10 — Fills missing severity keys with `0` for the frozen `Low`/`Medium`/`High`/`Critical` enum.
 * Decision S: repository returns partial keys from `groupBy`.
 */
export function fillRiskSeverity(
  partial: Record<string, number>,
): Record<RiskSeverity, number> {
  return {
    Low: partial.Low ?? 0,
    Medium: partial.Medium ?? 0,
    High: partial.High ?? 0,
    Critical: partial.Critical ?? 0,
  };
}

/**
 * FR-AN-10 — Fills missing risk type keys with `0` for the frozen
 * `WORKLOAD`/`DELAY`/`DEPENDENCY`/`PRIORITY` enum.
 * Decision S: repository returns partial keys from `groupBy`.
 */
export function fillRiskType(
  partial: Record<string, number>,
): Record<RiskType, number> {
  return {
    WORKLOAD: partial.WORKLOAD ?? 0,
    DELAY: partial.DELAY ?? 0,
    DEPENDENCY: partial.DEPENDENCY ?? 0,
    PRIORITY: partial.PRIORITY ?? 0,
  };
}

/* -------------------------------------------------------------------------- */
/* Row -> DTO mappers                                                         */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-05 — Maps a `WorkloadRepoRow` plus pre-computed `ratio` and `severity`
 * to a public `WorkloadEntryDTO`.
 *
 * Decision O: `estimatedActiveHours` and `estimatedCompletedHours` carry full
 * per-assignee effort as aggregated by the repository.
 * Ratio and severity are pre-computed in `analytics.service.ts` via calculator.
 */
export function toWorkloadDTO(
  row: WorkloadRepoRow,
  ratio: number,
  severity: WorkloadSeverity,
): WorkloadEntryDTO {
  return {
    userId: row.userId,
    fullName: row.fullName,
    email: row.email,
    configuredCapacityHours: row.configuredCapacityHours,
    activeTaskCount: row.activeTaskCount,
    estimatedActiveHours: row.estimatedActiveHours,
    estimatedCompletedHours: row.estimatedCompletedHours,
    overdueCount: row.overdueCount,
    highPriorityActiveCount: row.highPriorityActiveCount,
    workloadRatio: ratio,
    severity,
  };
}

/**
 * FR-AN-02 — Maps an `OverdueTaskRow` plus pre-computed `daysOverdue` to `OverdueTaskDTO`.
 *
 * Decision T: `daysOverdue` is pre-computed in `analytics.service.ts` via calculator.
 * `status` and `priority` are narrowed via `toTaskStatus` / `toPriority` (Decision N2).
 * `dueDate` is serialized to ISO-8601 UTC string; `assigneeIds` extracted from `assignees`.
 */
export function toOverdueTaskDTO(
  row: OverdueTaskRow,
  daysOverdue: number,
): OverdueTaskDTO {
  return {
    id: row.id,
    title: row.title,
    status: toTaskStatus(row.status),
    priority: toPriority(row.priority),
    dueDate: row.dueDate.toISOString(),
    daysOverdue,
    assigneeIds: row.assignees.map((assignee) => assignee.userId),
  };
}

/**
 * FR-AN-08 — Maps a `TrendBucketRow` to `TrendBucketDTO`.
 * Serializes `periodStart` and `periodEnd` timestamps to ISO-8601 UTC strings.
 */
export function toTrendBucketDTO(row: TrendBucketRow): TrendBucketDTO {
  return {
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    createdCount: row.createdCount,
    completedCount: row.completedCount,
    cumulativeCompleted: row.cumulativeCompleted,
  };
}

/**
 * FR-AN-10 — Maps a `RiskTrendBucketRow` to `RiskTrendBucketDTO`.
 * Serializes `periodStart` and `periodEnd` timestamps to ISO-8601 UTC strings.
 */
export function toRiskTrendBucketDTO(row: RiskTrendBucketRow): RiskTrendBucketDTO {
  return {
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    WORKLOAD: row.WORKLOAD,
    DELAY: row.DELAY,
    DEPENDENCY: row.DEPENDENCY,
    PRIORITY: row.PRIORITY,
    total: row.total,
  };
}
