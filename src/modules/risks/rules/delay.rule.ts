/**
 * @file src/modules/risks/rules/delay.rule.ts
 * @description Pure PIRAE schedule delay risk rule engine (SRS 3.0 §8.2 / FR-PIRAE-04 / CA-15).
 *
 * delay_score = min(100, max(0,
 *    (1 - remaining_days / max(1, total_days)) * 50
 *  + (remaining_effort_hours / max(1, configured_capacity_hours)) * 50
 * ))
 * Severity: ≤40 Low, 41–70 Medium, >70 High. NO Critical (§8.5).
 * Override: >20% projected overrun forces High (per SRS 3.0 §8.2).
 *
 * Per user confirmation Q7: uses task dueDate (not project deadline).
 * Per Sprint 12 :832-834: overrunRatio uses deadline - now as denominator.
 * Zero DB, zero Redis, zero side effects.
 */

import { meetsPersistenceThreshold, riskConfig, type RiskConfig } from '../risk.config.js';
import type { DelayRuleInput, RiskCandidate, RiskSeverity } from '../risk.types.js';

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const WORK_DAYS_PER_WEEK = 5;

/**
 * Evaluates schedule delay risk for a single task at reference instant `now`.
 * Returns `null` for DONE tasks, missing dueDate, non-positive effort, or
 * severities below `config.persistFromSeverity`.
 */
export function evaluateDelayRule(
  input: DelayRuleInput,
  config: RiskConfig = riskConfig,
): RiskCandidate | null {
  const { task, assignees, now } = input;

  if (task.status === 'DONE' || !task.dueDate) {
    return null;
  }

  const remainingHours = task.estimatedEffort;
  if (!Number.isFinite(remainingHours) || remainingHours <= 0) {
    return null;
  }

  const startMs = task.startDate ? task.startDate.getTime() : task.createdAt.getTime();
  const deadlineMs = task.dueDate.getTime();
  const nowMs = now.getTime();

  // configured_capacity_hours = sum of assignee capacities (SRS 3.0 formula input)
  const capacityHours = assignees.reduce((sum, a) => {
    const cap = Number.isFinite(a.configuredCapacityHours) ? a.configuredCapacityHours : 0;
    return cap > 0 ? sum + cap : sum;
  }, 0);

  // SRS 3.0 formula uses max(1, configured_capacity_hours)
  const effectiveCapacity = Math.max(1, capacityHours);

  const totalDays = Math.max(1, (deadlineMs - startMs) / MS_PER_DAY);
  const remainingDays = (deadlineMs - nowMs) / MS_PER_DAY;

  // SRS 3.0 weighted formula (verbatim)
  const timeComponent = (1 - remainingDays / Math.max(1, totalDays)) * 50;
  const effortComponent = (remainingHours / effectiveCapacity) * 50;
  const rawScore = Math.min(100, Math.max(0, timeComponent + effortComponent));
  const riskScore = Math.round(rawScore);

  // Severity from score bands (SRS 3.0 §8.2)
  let severity: RiskSeverity;
  if (riskScore <= 40) {
    severity = 'Low';
  } else if (riskScore <= 70) {
    severity = 'Medium';
  } else {
    severity = 'High';
  }

  // >20% projected overrun override → force High (SRS 3.0 §8.2)
  // Per Sprint 12 :832-834: overrunRatio = (projected_end - deadline) / (deadline - now)
  const estimatedDaysNeeded = remainingHours / (effectiveCapacity / WORK_DAYS_PER_WEEK);
  const deadlineDelta = deadlineMs - nowMs;

  if (deadlineDelta <= 0) {
    // Task already overdue — force High
    severity = 'High';
  } else {
    const projectedEnd = nowMs + estimatedDaysNeeded * MS_PER_DAY;
    const overrunRatio = (projectedEnd - deadlineMs) / deadlineDelta;
    if (overrunRatio > 0.2) {
      severity = 'High';
    }
  }

  // NOTE: NO Critical severity ever — §8.5 restricts Critical to workload only.

  if (!meetsPersistenceThreshold(severity, config.persistFromSeverity)) {
    return null;
  }

  return {
    riskType: 'DELAY',
    riskScore,
    severity,
    reason: `Task "${task.title}" (score ${riskScore}) has ${remainingHours.toFixed(1)}h estimated effort with ${remainingDays.toFixed(1)} day(s) until deadline.`,
    recommendation: 'Review task progress and available resources.',
    targetKey: `task:${task.id}`,
    taskId: task.id,
  };
}
