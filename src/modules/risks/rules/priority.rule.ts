/**
 * @file src/modules/risks/rules/priority.rule.ts
 * @description Pure PIRAE priority-attention risk rule engine (SRS 3.0 §8.4 / FR-PIRAE-06 / CA-21).
 *
 * Score bands (verbatim) — includes MEDIUM priority:
 *   90 — (HIGH or CRITICAL) AND due ≤ 24h AND status ≠ DONE
 *   70 — (HIGH or CRITICAL) AND due ≤ 72h
 *   50 — MEDIUM AND due ≤ 24h
 *   20 — MEDIUM AND due ≤ 72h
 *    0 — otherwise (return null)
 * Severity: ≤40 Low, 41–70 Medium, >70 High. NO Critical (§8.5).
 *
 * Zero DB, zero Redis, zero side effects.
 */

import { meetsPersistenceThreshold, riskConfig, type RiskConfig } from '../risk.config.js';
import type { PriorityRuleInput, RiskCandidate, RiskSeverity } from '../risk.types.js';

const MS_PER_HOUR = 60 * 60 * 1000;
const HOURS_24 = 24;
const HOURS_72 = 72;

/**
 * Evaluates priority-attention risk for a single task at reference instant `now`.
 * Returns `null` for DONE tasks, missing dueDate, LOW priority, due > 72h, or
 * severities below `config.persistFromSeverity`.
 */
export function evaluatePriorityRule(
  input: PriorityRuleInput,
  config: RiskConfig = riskConfig,
): RiskCandidate | null {
  const { task, now } = input;

  if (task.status === 'DONE') {
    return null;
  }
  if (!task.dueDate) {
    return null;
  }

  const hoursUntilDue = (task.dueDate.getTime() - now.getTime()) / MS_PER_HOUR;
  const priority = task.priority;

  let riskScore = 0;

  if (priority === 'HIGH' || priority === 'CRITICAL') {
    if (hoursUntilDue <= HOURS_24) {
      riskScore = 90;
    } else if (hoursUntilDue <= HOURS_72) {
      riskScore = 70;
    }
  } else if (priority === 'MEDIUM') {
    if (hoursUntilDue <= HOURS_24) {
      riskScore = 50;
    } else if (hoursUntilDue <= HOURS_72) {
      riskScore = 20;
    }
  }
  // LOW priority → riskScore stays 0 → null below

  if (riskScore === 0) {
    return null;
  }

  // Severity from score bands (SRS 3.0 §8.4)
  let severity: RiskSeverity;
  if (riskScore <= 40) {
    severity = 'Low';
  } else if (riskScore <= 70) {
    severity = 'Medium';
  } else {
    severity = 'High';
  }

  // NOTE: NO Critical severity ever — §8.5 restricts Critical to workload only.

  if (!meetsPersistenceThreshold(severity, config.persistFromSeverity)) {
    return null;
  }

  const band = hoursUntilDue <= HOURS_24 ? '24h' : '72h';

  return {
    riskType: 'PRIORITY',
    riskScore,
    severity,
    reason: `${priority}-priority task "${task.title}" is due within ${band}.`,
    recommendation: 'Review high-priority task and consider resource adjustment.',
    targetKey: `task:${task.id}`,
    taskId: task.id,
  };
}
