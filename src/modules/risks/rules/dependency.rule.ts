/**
 * @file src/modules/risks/rules/dependency.rule.ts
 * @description Pure PIRAE dependency blocking risk rule engine (SRS 3.0 §8.3 / FR-PIRAE-05 / CA-22).
 *
 * Score bands (verbatim):
 *   100 — blocking task overdue AND current task not DONE
 *    70 — blocking task due within 24 hours
 *    40 — blocking task at risk
 *     0 — otherwise (return null)
 * Worst blocker wins. Severity: ≤40 Low, 41–70 Medium, >70 High. NO Critical (§8.5).
 *
 * Thresholds on BLOCKING task's due date (not dependent task).
 * Zero DB, zero Redis, zero side effects.
 */

import { meetsPersistenceThreshold, riskConfig, type RiskConfig } from '../risk.config.js';
import type { DependencyRuleInput, RiskCandidate, RiskSeverity } from '../risk.types.js';

const MS_PER_HOUR = 60 * 60 * 1000;
const DUE_WITHIN_HOURS = 24;

/**
 * Evaluates dependency blocking risk for a single task at reference instant `now`.
 * Returns `null` when task is DONE, has no incomplete blockers, scores 0, or
 * falls below `config.persistFromSeverity`.
 */
export function evaluateDependencyRule(
  input: DependencyRuleInput,
  config: RiskConfig = riskConfig,
): RiskCandidate | null {
  const { task, openBlockers, now } = input;

  if (task.status === 'DONE') {
    return null;
  }

  const activeBlockers = openBlockers.filter((b) => b.status !== 'DONE');
  if (activeBlockers.length === 0) {
    return null;
  }

  const nowMs = now.getTime();

  const firstBlocker = activeBlockers[0];
  if (!firstBlocker) {
    return null;
  }

  // Score each blocker — worst wins
  let worstScore = 0;
  let worstBlocker = firstBlocker;
  let worstIsOverdue = false;

  for (const blocker of activeBlockers) {
    let score: number;
    let isOverdue = false;

    if (blocker.dueDate && blocker.dueDate.getTime() < nowMs) {
      score = 100;
      isOverdue = true;
    } else if (
      blocker.dueDate &&
      blocker.dueDate.getTime() - nowMs <= DUE_WITHIN_HOURS * MS_PER_HOUR
    ) {
      score = 70;
    } else {
      score = 40;
    }

    if (score > worstScore) {
      worstScore = score;
      worstBlocker = blocker;
      worstIsOverdue = isOverdue;
    }
  }

  // Score 0 → no risk
  if (worstScore === 0) {
    return null;
  }

  // Severity from score bands (SRS 3.0 §8.3)
  let severity: RiskSeverity;
  if (worstScore <= 40) {
    severity = 'Low';
  } else if (worstScore <= 70) {
    severity = 'Medium';
  } else {
    severity = 'High';
  }

  // NOTE: NO Critical severity ever — §8.5 restricts Critical to workload only.

  if (!meetsPersistenceThreshold(severity, config.persistFromSeverity)) {
    return null;
  }

  const reason = worstIsOverdue
    ? `Task "${task.title}" is blocked by overdue dependency "${worstBlocker.title}".`
    : `Task "${task.title}" is blocked by dependency "${worstBlocker.title}".`;

  return {
    riskType: 'DEPENDENCY',
    riskScore: worstScore,
    severity,
    reason,
    recommendation: 'Review dependency chain and remove blockers.',
    targetKey: `task:${task.id}`,
    taskId: task.id,
  };
}
