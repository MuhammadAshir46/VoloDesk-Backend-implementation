/**
 * @file tests/unit/risks/priority.rule.test.ts
 * @description Pure unit tests for priority rule engine (TS-PIRAE-13..16, SRS 3.0 §8.4 / CA-21).
 */

import { describe, expect, it } from 'vitest';
import type { RiskConfig } from '../../../src/modules/risks/risk.config.js';
import type { PriorityRuleInput } from '../../../src/modules/risks/risk.types.js';
import { evaluatePriorityRule } from '../../../src/modules/risks/rules/priority.rule.js';

const DEFAULT_CONFIG: RiskConfig = {
  workloadLowThreshold: 0.7,
  workloadMedThreshold: 0.9,
  workloadHighThreshold: 1.2,
  persistFromSeverity: 'Medium',
};

const LOW_FLOOR_CONFIG: RiskConfig = { ...DEFAULT_CONFIG, persistFromSeverity: 'Low' };

const NOW = new Date('2026-12-25T12:00:00.000Z');

function buildInput(overrides: Partial<PriorityRuleInput> = {}): PriorityRuleInput {
  return {
    task: {
      id: 'task-1',
      title: 'Urgent Task',
      status: 'TODO',
      priority: 'HIGH',
      dueDate: new Date('2026-12-26T12:00:00.000Z'), // exactly 24h from now
    },
    now: NOW,
    ...overrides,
  };
}

describe('evaluatePriorityRule (SRS 3.0 CA-21)', () => {
  it('returns null on DONE task', () => {
    const result = evaluatePriorityRule(
      buildInput({ task: { ...buildInput().task, status: 'DONE' } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('returns null when dueDate === null', () => {
    const result = evaluatePriorityRule(
      buildInput({ task: { ...buildInput().task, dueDate: null } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('TS-PIRAE-13: HIGH + due ≤ 24h → 90, High', () => {
    const result = evaluatePriorityRule(buildInput(), DEFAULT_CONFIG);
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(90);
    expect(result!.severity).toBe('High');
    expect(result!.recommendation).toBe(
      'Review high-priority task and consider resource adjustment.',
    );
  });

  it('TS-PIRAE-13: CRITICAL + due ≤ 24h → 90, High', () => {
    const result = evaluatePriorityRule(
      buildInput({ task: { ...buildInput().task, priority: 'CRITICAL' } }),
      DEFAULT_CONFIG,
    );
    expect(result!.riskScore).toBe(90);
    expect(result!.severity).toBe('High');
  });

  it('TS-PIRAE-14: HIGH + due ≤ 72h → 70, Medium', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: { ...buildInput().task, dueDate: new Date('2026-12-27T12:00:00.000Z') }, // 48h
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(70);
    expect(result!.severity).toBe('Medium');
  });

  it('TS-PIRAE-14: CRITICAL + due ≤ 72h (exact 72h boundary) → 70, Medium', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: {
          ...buildInput().task,
          priority: 'CRITICAL',
          dueDate: new Date('2026-12-28T12:00:00.000Z'), // exactly 72h
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result!.riskScore).toBe(70);
    expect(result!.severity).toBe('Medium');
  });

  it('TS-PIRAE-15: MEDIUM + due ≤ 24h → 50, Medium', () => {
    const result = evaluatePriorityRule(
      buildInput({ task: { ...buildInput().task, priority: 'MEDIUM' } }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(50);
    expect(result!.severity).toBe('Medium');
  });

  it('TS-PIRAE-16: MEDIUM + due ≤ 72h → 20, Low → filtered at Medium floor', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: {
          ...buildInput().task,
          priority: 'MEDIUM',
          dueDate: new Date('2026-12-27T12:00:00.000Z'), // 48h
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('TS-PIRAE-16 (custom floor): MEDIUM + due ≤ 72h returns Low at Low floor', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: {
          ...buildInput().task,
          priority: 'MEDIUM',
          dueDate: new Date('2026-12-27T12:00:00.000Z'), // 48h
        },
      }),
      LOW_FLOOR_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(20);
    expect(result!.severity).toBe('Low');
  });

  it('LOW priority → null', () => {
    const result = evaluatePriorityRule(
      buildInput({ task: { ...buildInput().task, priority: 'LOW' } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('HIGH + due > 72h → null', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: { ...buildInput().task, dueDate: new Date('2027-01-10T12:00:00.000Z') },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('MEDIUM + due > 72h → null', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: {
          ...buildInput().task,
          priority: 'MEDIUM',
          dueDate: new Date('2027-01-10T12:00:00.000Z'),
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('overdue HIGH → still 90, High (not Critical)', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: { ...buildInput().task, dueDate: new Date('2026-12-20T12:00:00.000Z') },
      }),
      DEFAULT_CONFIG,
    );
    expect(result!.riskScore).toBe(90);
    expect(result!.severity).toBe('High');
    expect(result!.severity).not.toBe('Critical');
  });

  it('NEVER emits Critical severity (§8.5)', () => {
    const result = evaluatePriorityRule(
      buildInput({
        task: {
          ...buildInput().task,
          priority: 'CRITICAL',
          dueDate: new Date('2026-12-24T12:00:00.000Z'),
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(90);
    expect(result!.severity).toBe('High');
    expect(result!.severity).not.toBe('Critical');
  });

  it('targetKey format task:<uuid>, taskId set', () => {
    const result = evaluatePriorityRule(buildInput(), DEFAULT_CONFIG);
    expect(result).not.toBeNull();
    expect(result!.targetKey).toBe('task:task-1');
    expect(result!.taskId).toBe('task-1');
    expect(result!.affectedUserId).toBeUndefined();
  });
});
