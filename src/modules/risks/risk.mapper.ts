/**
 * @file src/modules/risks/risk.mapper.ts
 * @description Pure synchronous transformation helpers for Phase 12 PIRAE module.
 *
 * Baseline only — enhancement mappers (toRiskTrendDTO, toCrossProjectWorkloadDTO)
 * are deferred to Chunk 12-C.
 *
 * Frozen decision 12A-D6: defensive narrowing helpers fall back to 'WORKLOAD',
 * 'Low', and 'Open' on unexpected values (unreachable via DB CHECK constraints).
 */

import { riskConfig, type RiskConfig } from './risk.config.js';
import type {
  CrossProjectWorkloadDTO,
  CrossProjectWorkloadRow,
  RiskAssessmentDTO,
  RiskAssessmentWithRelations,
  RiskSeverity,
  RiskStatus,
  RiskTrendBucket,
  RiskTrendDTO,
  RiskType,
} from './risk.types.js';

/**
 * Narrows a raw DB risk_type string to the frozen ALL-CAPS union.
 * Defensive fallback: 'WORKLOAD'.
 */
export function toRiskType(value: string): RiskType {
  if (value === 'WORKLOAD' || value === 'DELAY' || value === 'DEPENDENCY' || value === 'PRIORITY') {
    return value;
  }
  return 'WORKLOAD';
}

/**
 * Narrows a raw DB severity string to the frozen Title Case union.
 * Defensive fallback: 'Low'.
 */
export function toRiskSeverity(value: string): RiskSeverity {
  if (value === 'Low' || value === 'Medium' || value === 'High' || value === 'Critical') {
    return value;
  }
  return 'Low';
}

/**
 * Narrows a raw DB status string to the frozen Title Case union.
 * Defensive fallback: 'Open'.
 */
export function toRiskStatus(value: string): RiskStatus {
  if (value === 'Open' || value === 'Resolved') {
    return value;
  }
  return 'Open';
}

/**
 * Maps a `RiskAssessmentWithRelations` row to the public `RiskAssessmentDTO`.
 */
export function toRiskAssessmentDTO(row: RiskAssessmentWithRelations): RiskAssessmentDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    projectTitle: row.project?.title ?? null,
    riskType: toRiskType(row.riskType),
    riskScore: row.riskScore,
    severity: toRiskSeverity(row.severity),
    reason: row.reason,
    recommendation: row.recommendation,
    status: toRiskStatus(row.status),
    targetKey: row.targetKey,
    taskId: row.taskId,
    taskTitle: row.task?.title ?? null,
    affectedUserId: row.affectedUserId,
    affectedUserName: row.affectedUser?.fullName ?? null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    generatedAt: row.generatedAt.toISOString(),
  };
}

/**
 * Wraps daily UTC trend buckets into the public `RiskTrendDTO`.
 */
export function toRiskTrendDTO(
  projectId: string,
  days: number,
  buckets: RiskTrendBucket[],
): RiskTrendDTO {
  return { projectId, days, buckets };
}

/**
 * Maps raw cross-project workload aggregation data into `CrossProjectWorkloadDTO`.
 * Sorts projects by `ratio DESC, projectTitle ASC`.
 */
export function toCrossProjectWorkloadDTO(
  source: {
    user: { id: string; fullName: string; configuredCapacityHours: number };
    projects: Array<{
      projectId: string;
      projectTitle: string;
      activeTaskCount: number;
      assignedHours: number;
    }>;
  },
  config: RiskConfig = riskConfig,
): CrossProjectWorkloadDTO {
  const weeklyCapacityHours = source.user.configuredCapacityHours;
  const projects: CrossProjectWorkloadRow[] = source.projects.map((p) => ({
    projectId: p.projectId,
    projectTitle: p.projectTitle,
    activeTaskCount: p.activeTaskCount,
    assignedHours: p.assignedHours,
    ratio: weeklyCapacityHours > 0 ? p.assignedHours / weeklyCapacityHours : 0,
  }));

  const totalAssignedHours = projects.reduce((sum, p) => sum + p.assignedHours, 0);
  const globalRatio = weeklyCapacityHours > 0 ? totalAssignedHours / weeklyCapacityHours : 0;

  let severity: RiskSeverity | null;
  if (totalAssignedHours === 0 || weeklyCapacityHours <= 0) {
    severity = null;
  } else if (globalRatio <= config.workloadLowThreshold) {
    severity = 'Low';
  } else if (globalRatio <= config.workloadMedThreshold) {
    severity = 'Medium';
  } else if (globalRatio <= config.workloadHighThreshold) {
    severity = 'High';
  } else {
    severity = 'Critical';
  }

  projects.sort((a, b) => b.ratio - a.ratio || a.projectTitle.localeCompare(b.projectTitle));

  return {
    userId: source.user.id,
    fullName: source.user.fullName,
    weeklyCapacityHours,
    totalAssignedHours,
    globalRatio,
    severity,
    projects,
  };
}
