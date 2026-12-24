/**
 * @file src/modules/analytics/analytics.types.ts
 * @description Read-only TypeScript DTOs and domain type aliases for Phase 10 Advanced Analytics.
 *
 * Traces to SRS v3.0 §4.11 (FR-AN-01..10), Sprint 11 Analytics DTOs, and
 * Phase 10 frozen decisions D, E, G, O, P, Q, S, T.
 *
 * R-03: `TaskStatus` and `Priority` are imported from the Tasks module barrel
 * (`../tasks/index.js`) — Prisma schema stores these as `String` with CHECK constraints,
 * so `@prisma/client` does not export enum types for them.
 */

import type { TaskStatus, Priority } from '../tasks/index.js';

/* -------------------------------------------------------------------------- */
/* Local string-literal unions (no TypeScript enums)                          */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-05 / FR-PIRAE-03 / CA-14 — Four-level workload severity classification.
 */
export type WorkloadSeverity = 'Low' | 'Medium' | 'High' | 'Critical';

/**
 * FR-AN-10 / FR-PIRAE-07 — Four-level risk assessment severity.
 */
export type RiskSeverity = 'Low' | 'Medium' | 'High' | 'Critical';

/**
 * FR-AN-10 / FR-PIRAE-02..06 — Four frozen PIRAE risk rule categories.
 */
export type RiskType = 'WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY';

/* -------------------------------------------------------------------------- */
/* Supporting sub-interfaces (FR-AN-03, FR-AN-04, FR-AN-07, FR-AN-09, FR-AN-10) */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-03 — Task counts grouped by frozen CA-01 Kanban status.
 */
export interface StatusDistribution {
  /** Number of tasks currently in `TODO` status. */
  TODO: number;
  /** Number of tasks currently in `IN_PROGRESS` status. */
  IN_PROGRESS: number;
  /** Number of tasks currently in `DONE` status. */
  DONE: number;
}

/**
 * FR-AN-04 — Task counts grouped by frozen CA-09 priority.
 */
export interface PriorityDistribution {
  /** Number of tasks with `LOW` priority. */
  LOW: number;
  /** Number of tasks with `MEDIUM` priority. */
  MEDIUM: number;
  /** Number of tasks with `HIGH` priority. */
  HIGH: number;
  /** Number of tasks with `CRITICAL` priority. */
  CRITICAL: number;
}

/**
 * FR-AN-07 — Project cycle time summary statistics derived from `tasks.first_completed_at`.
 *
 * Decision D / Y: cycle time = `firstCompletedAt - (startDate ?? createdAt)` (clamped >= 0).
 * Decision L: when `sampleSize === 0`, both `averageHours` and `medianHours` are `null`.
 */
export interface CycleTimeSummary {
  /** Number of tasks with a non-null `first_completed_at` timestamp. */
  sampleSize: number;
  /** Mean cycle time in hours (rounded to 2 decimals), or `null` when `sampleSize === 0`. */
  averageHours: number | null;
  /** Median cycle time in hours (rounded to 2 decimals), or `null` when `sampleSize === 0`. */
  medianHours: number | null;
}

/**
 * FR-AN-09 — Summary metrics for open dependency-blocking relationships.
 *
 * Decision S: Chunk B applies defensive filter `blocking.status != 'DONE' AND blocked.status != 'DONE'`.
 * Decision L: `averageOpenEdgeAgeHours` is `null` when `openBlockerEdgeCount === 0`.
 */
export interface DependencyBlockingSummary {
  /** Number of non-DONE tasks that have at least one open (non-DONE) blocker. */
  blockedTaskCount: number;
  /** Total number of open blocking edges where both blocking and blocked tasks are non-DONE. */
  openBlockerEdgeCount: number;
  /** Average age in hours (`AVG(now - edge.createdAt)`, 2 decimals), or `null` if 0 open edges. */
  averageOpenEdgeAgeHours: number | null;
}

/**
 * FR-AN-10 — Current risk assessment counts by lifecycle status, severity, and type.
 */
export interface RiskSummary {
  /** Total number of `Open` risk assessments for the project. */
  totalOpen: number;
  /** Total number of `Resolved` risk assessments for the project. */
  totalResolved: number;
  /** Count of `Open` risk assessments grouped by `RiskSeverity`. */
  openBySeverity: Record<RiskSeverity, number>;
  /** Count of `Open` risk assessments grouped by `RiskType`. */
  openByType: Record<RiskType, number>;
}

/* -------------------------------------------------------------------------- */
/* Top-level DTO 1: FR-AN-01..04, 06, 07, 09, 10 — Project summary            */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-01..04, 06, 07, 09, 10 — Aggregate analytics overview for a single project.
 */
export interface ProjectAnalyticsDTO {
  /** Target project UUID. */
  projectId: string;
  /** Decision G — ISO-8601 UTC timestamp when this analytics snapshot was computed. */
  generatedAt: string;
  /** FR-AN-01 — Completion percentage (`0` when `totalTasks === 0`, rounded to 2 decimals). */
  completionPercentage: number;
  /** FR-AN-01 / FR-AN-06 — Total number of tasks stored for the project. */
  totalTasks: number;
  /** FR-AN-01 / Decision Q — Current count of tasks with `status === 'DONE'`. */
  completedTasks: number;
  /** FR-AN-02 — Count of non-DONE tasks whose `dueDate` is strictly earlier than `now`. */
  overdueTasks: number;
  /** FR-AN-03 — Distribution of tasks across `TODO`, `IN_PROGRESS`, and `DONE`. */
  statusDistribution: StatusDistribution;
  /** FR-AN-04 — Distribution of tasks across `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL`. */
  priorityDistribution: PriorityDistribution;
  /** FR-AN-07 — Cycle time summary derived from immutable `first_completed_at`. */
  cycleTime: CycleTimeSummary;
  /** FR-AN-09 — Summary of open dependency blocking edges (detail at `/dependencies`). */
  dependencyBlocking: DependencyBlockingSummary;
  /** FR-AN-10 — Current PIRAE risk summary (trend detail at `/risks`). */
  riskSummary: RiskSummary;
}

/* -------------------------------------------------------------------------- */
/* Top-level DTO 2: FR-AN-05 — Workload per member                            */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-05 — Per-member workload metrics for active assignees in a project.
 */
export interface WorkloadEntryDTO {
  /** Assignee user UUID. */
  userId: string;
  /** Assignee display name. */
  fullName: string;
  /** Assignee email address. */
  email: string;
  /** Single-week configured capacity hours (`users.configured_capacity_hours`). */
  configuredCapacityHours: number;
  /** Decision S — Count of assigned tasks with `status != 'DONE'` (`TODO` + `IN_PROGRESS`). */
  activeTaskCount: number;
  /**
   * FR-AN-05 / Decision O — Sum of `estimated_effort` across active tasks (`TODO` + `IN_PROGRESS`).
   * Multi-assignee rule: each assignee receives the FULL `estimatedEffort` (no split).
   * Enforced in Chunk B SQL aggregation.
   */
  estimatedActiveHours: number;
  /** Decision S — Sum of `estimated_effort` across all-time `DONE` tasks (no date-range filter). */
  estimatedCompletedHours: number;
  /** FR-AN-02 / FR-AN-05 — Count of active tasks assigned to this user past their due date. */
  overdueCount: number;
  /** Decision S — Count of active tasks assigned to this user with priority `HIGH` or `CRITICAL`. */
  highPriorityActiveCount: number;
  /** Decision C — `estimatedActiveHours / configuredCapacityHours` (single-week capacity, 2 decimals). */
  workloadRatio: number;
  /** FR-PIRAE-03 / CA-14 / Decision R — Four-level workload severity classification. */
  severity: WorkloadSeverity;
}

/* -------------------------------------------------------------------------- */
/* Top-level DTO 3: FR-AN-02 detail — Overdue task list                       */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-02 — Paginated overdue task detail row.
 */
export interface OverdueTaskDTO {
  /** Task UUID. */
  id: string;
  /** Task title. */
  title: string;
  /** Current CA-01 task status (`TODO` or `IN_PROGRESS`). */
  status: TaskStatus;
  /** Current CA-09 task priority. */
  priority: Priority;
  /** Task due date serialized as ISO-8601 UTC string. */
  dueDate: string;
  /**
   * Decision T — Whole completed days past due (`Math.floor`).
   * Returns `0` for tasks overdue by less than 24 hours or not yet past due.
   */
  daysOverdue: number;
  /** Assigned user UUIDs. */
  assigneeIds: string[];
}

/* -------------------------------------------------------------------------- */
/* Top-level DTO 4: FR-AN-08 — Weekly completion trends                       */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-08 — Single weekly bucket in the completion trend series.
 *
 * Decision B: week boundaries aligned via PostgreSQL `date_trunc('week', now(), 'UTC')`.
 */
export interface TrendBucketDTO {
  /** ISO-8601 UTC start timestamp of the week bucket (inclusive). */
  periodStart: string;
  /** ISO-8601 UTC end timestamp of the week bucket (exclusive). */
  periodEnd: string;
  /** Number of tasks whose `created_at` falls in `[periodStart, periodEnd)`. */
  createdCount: number;
  /**
   * FR-AN-08 / Decision D & Y — Number of tasks whose immutable `first_completed_at`
   * falls in `[periodStart, periodEnd)` (Chunk B SQL).
   */
  completedCount: number;
  /**
   * FR-AN-08 / Decision S — All-time count of completed tasks up to `periodEnd`
   * using strict `lt` boundary on `first_completed_at` (Chunk B SQL).
   */
  cumulativeCompleted: number;
}

/**
 * FR-AN-08 — Weekly task creation and completion trend response.
 */
export interface TrendsDTO {
  /** Target project UUID. */
  projectId: string;
  /** Number of weeks requested (`1..52`, default `8` per Decision J). */
  weeks: number;
  /** Chronological array of weekly trend buckets. */
  buckets: TrendBucketDTO[];
}

/* -------------------------------------------------------------------------- */
/* Top-level DTO 5: FR-AN-09 detail — Dependency blocking                     */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-09 — A non-DONE task paired with all of its currently open blockers.
 */
export interface BlockedTaskDTO {
  /** Blocked task UUID. */
  taskId: string;
  /** Blocked task title. */
  taskTitle: string;
  /** Blocked task current status. */
  taskStatus: TaskStatus;
  /** Open blocking tasks (`status != 'DONE'`) with edge age in hours. */
  openBlockers: Array<{
    /** Blocking task UUID. */
    taskId: string;
    /** Blocking task title. */
    title: string;
    /** Blocking task current status. */
    status: TaskStatus;
    /** Hours elapsed since the blocking dependency edge was created (clamped >= 0, 2 decimals). */
    ageHours: number;
  }>;
}

/**
 * FR-AN-09 — Detailed dependency-blocking analytics for a project.
 */
export interface DependenciesAnalyticsDTO {
  /** Target project UUID. */
  projectId: string;
  /** Number of non-DONE tasks with at least one open blocker (Decision S defensive filter). */
  blockedTaskCount: number;
  /** Total open blocking edges where both blocking and blocked tasks are non-DONE. */
  openBlockerEdgeCount: number;
  /** Decision L & S — Average age in hours of open edges, or `null` if 0 open edges. */
  averageOpenEdgeAgeHours: number | null;
  /**
   * Blocked tasks with their open blockers, sorted by `openBlockers.length`
   * descending (most-blocked task first). Ties broken by `taskId` ASC for
   * deterministic ordering. Implemented per Decision 2B (Phase 10.5-A).
   * See analytics-formulas.md Section C (FR-AN-09).
   */
  blockedTasks: BlockedTaskDTO[];
}

/* -------------------------------------------------------------------------- */
/* Top-level DTO 6: FR-AN-10 detail — Risk trends                             */
/* -------------------------------------------------------------------------- */

/**
 * FR-AN-10 — Single weekly bucket counting generated PIRAE risk assessments by type.
 */
export interface RiskTrendBucketDTO {
  /** ISO-8601 UTC start timestamp of the week bucket (inclusive). */
  periodStart: string;
  /** ISO-8601 UTC end timestamp of the week bucket (exclusive). */
  periodEnd: string;
  /** Number of `WORKLOAD` risk assessments generated in this bucket. */
  WORKLOAD: number;
  /** Number of `DELAY` risk assessments generated in this bucket. */
  DELAY: number;
  /** Number of `DEPENDENCY` risk assessments generated in this bucket. */
  DEPENDENCY: number;
  /** Number of `PRIORITY` risk assessments generated in this bucket. */
  PRIORITY: number;
  /** Total risk assessments generated across all 4 types in this bucket. */
  total: number;
}

/**
 * FR-AN-10 — Weekly project risk trends plus current open risk breakdowns.
 */
export interface RiskTrendsDTO {
  /** Target project UUID. */
  projectId: string;
  /** Number of weeks requested (`1..52`, default `8` per Decision J). */
  weeks: number;
  /** Chronological weekly risk buckets (zero-filled when no assessments exist in a bucket). */
  buckets: RiskTrendBucketDTO[];
  /** Current count of `Open` risk assessments grouped by severity. */
  currentOpenBySeverity: Record<RiskSeverity, number>;
  /** Current count of `Open` risk assessments grouped by risk type. */
  currentOpenByType: Record<RiskType, number>;
  /**
   * Decision E — `true` iff any `risk_assessments` row exists for the project;
   * `false` indicates pre-PIRAE state with zero-filled buckets.
   */
  dataAvailable: boolean;
}
