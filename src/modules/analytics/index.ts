/**
 * @file src/modules/analytics/index.ts
 * @description Public barrel for Phase 10 Advanced Analytics module.
 *
 * Cross-module imports must go through this file (Master Prompt rule #12).
 * Read-only module — no mutations, no realtime events, no audit writes.
 */

// Router — for mounting in src/routes/v1.ts
export { analyticsRouter } from './analytics.routes.js';

// Service — for potential cross-module use (read-only analytics)
export { analyticsService } from './analytics.service.js';

// Controller — for tests / diagnostics
export { analyticsController } from './analytics.controller.js';

// Repository — for potential cross-module read paths
export { analyticsRepository } from './analytics.repository.js';

// Types — public DTOs and enums (from Chunk A)
export type {
  ProjectAnalyticsDTO,
  WorkloadEntryDTO,
  OverdueTaskDTO,
  TrendsDTO,
  DependenciesAnalyticsDTO,
  RiskTrendsDTO,
  WorkloadSeverity,
  RiskSeverity,
  RiskType,
  StatusDistribution,
  PriorityDistribution,
  CycleTimeSummary,
  DependencyBlockingSummary,
  RiskSummary,
  TrendBucketDTO,
  BlockedTaskDTO,
  RiskTrendBucketDTO,
} from './analytics.types.js';

// Repo row types (from Chunk B) — for Chunk D integration tests
export type {
  WorkloadRepoRow,
  OverdueTaskRow,
  BlockedTaskDetailRow,
  TrendBucketRow,
  RiskTrendBucketRow,
} from './analytics.repository.js';

// Validation schemas + types (from Chunk A)
export {
  projectIdParamSchema,
  overdueQuerySchema,
  weeksQuerySchema,
} from './analytics.validation.js';
export type {
  ProjectIdParam,
  OverdueQuery,
  WeeksQuery,
} from './analytics.validation.js';

// Calculator pure functions (from Chunk A) — safe for cross-module reuse
export {
  round2,
  completionPercentage,
  workloadSeverity,
  daysOverdue,
  cycleTimeHours,
  blockerAgeHours,
  workloadRatio,
  average,
  median,
  cycleTimeStats,
} from './analytics.calculator.js';
