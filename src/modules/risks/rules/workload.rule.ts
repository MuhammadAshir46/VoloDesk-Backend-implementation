/**
 * @file src/modules/risks/rules/workload.rule.ts
 * @description Pure PIRAE workload overload rule engine (SRS 3.0 §8.1 / FR-PIRAE-02/03 / CA-14).
 *
 * workload_ratio = estimated_active_hours / configured_capacity_hours
 * Severity bands (CA-14): ≤0.70 Low, 0.70<ratio≤0.90 Medium, 0.90<ratio≤1.20 High, >1.20 Critical
 * Score: Math.min(100, Math.round(ratio * 70)) — matches Sprint 12 reference :814
 *
 * Critical severity permitted ONLY for this rule per SRS 3.0 §8.5.
 * Zero DB, zero Redis, zero side effects.
 */

import { meetsPersistenceThreshold, riskConfig, type RiskConfig } from '../risk.config.js';
import type { RiskCandidate, RiskSeverity, WorkloadRuleInput } from '../risk.types.js';

/**
 * Evaluates workload risk for a single user within a project scope.
 * Returns `null` when capacity is non-positive, active effort is non-positive,
 * or severity falls below `config.persistFromSeverity`.
 */
export function evaluateWorkloadRule(
  input: WorkloadRuleInput,
  config: RiskConfig = riskConfig,
): RiskCandidate | null {
  const { user, activeTasks } = input;

  if (!Number.isFinite(user.configuredCapacityHours) || user.configuredCapacityHours <= 0) {
    return null;
  }

  const totalEffortHours = activeTasks.reduce((sum, task) => {
    if (task.status === 'DONE') {
      return sum;
    }
    const effort = task.estimatedEffort ?? 0;
    return effort > 0 && Number.isFinite(effort) ? sum + effort : sum;
  }, 0);

  if (totalEffortHours <= 0) {
    return null;
  }

  const ratio = totalEffortHours / user.configuredCapacityHours;

  // CA-14 severity classification — boundaries use <=
  let severity: RiskSeverity;
  if (ratio <= config.workloadLowThreshold) {
    severity = 'Low';
  } else if (ratio <= config.workloadMedThreshold) {
    severity = 'Medium';
  } else if (ratio <= config.workloadHighThreshold) {
    severity = 'High';
  } else {
    severity = 'Critical';
  }

  if (!meetsPersistenceThreshold(severity, config.persistFromSeverity)) {
    return null;
  }

  // Sprint 12 :814 — Math.min(100, Math.round(ratio * 70))
  const riskScore = Math.min(100, Math.round(ratio * 70));

  const pct = Math.round(ratio * 100);
  const effortFormatted = totalEffortHours.toFixed(1);
  const capacityFormatted = user.configuredCapacityHours.toFixed(1);

  return {
    riskType: 'WORKLOAD',
    riskScore,
    severity,
    reason: `${user.fullName} is allocated ${effortFormatted}h against ${capacityFormatted}h weekly capacity (${pct}% utilization).`,
    recommendation: 'Review workload distribution and adjust assignments.',
    targetKey: `user:${user.id}`,
    affectedUserId: user.id,
  };
}
