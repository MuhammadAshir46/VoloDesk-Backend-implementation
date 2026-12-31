/**
 * @file tests/unit/risks/delay.rule.test.ts
 * @description Pure unit tests for delay rule engine (TS-PIRAE-05..08, SRS 3.0 §8.2 / CA-15).
 */

import { describe, expect, it } from 'vitest';
import type { RiskConfig } from '../../../src/modules/risks/risk.config.js';
import type { DelayRuleInput } from '../../../src/modules/risks/risk.types.js';
import { evaluateDelayRule } from '../../../src/modules/risks/rules/delay.rule.js';

const DEFAULT_CONFIG: RiskConfig = {
  workloadLowThreshold: 0.7,
  workloadMedThreshold: 0.9,
  workloadHighThreshold: 1.2,
  persistFromSeverity: 'Medium',
};

const LOW_FLOOR_CONFIG: RiskConfig = { ...DEFAULT_CONFIG, persistFromSeverity: 'Low' };

const NOW = new Date('2026-12-25T12:00:00.000Z');

function buildInput(overrides: Partial<DelayRuleInput> = {}): DelayRuleInput {
  return {
    task: {
      id: 'task-1',
      title: 'Test Task',
      status: 'TODO',
      dueDate: new Date('2026-12-30T12:00:00.000Z'), // 5 days from now
      startDate: new Date('2026-12-20T12:00:00.000Z'), // 10 days total
      createdAt: new Date('2026-12-20T12:00:00.000Z'),
      estimatedEffort: 20,
    },
    assignees: [{ configuredCapacityHours: 40 }],
    now: NOW,
    ...overrides,
  };
}

describe('evaluateDelayRule (SRS 3.0 CA-15)', () => {
  it('returns null on DONE task', () => {
    const result = evaluateDelayRule(
      buildInput({ task: { ...buildInput().task, status: 'DONE' } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('returns null when dueDate === null', () => {
    const result = evaluateDelayRule(
      buildInput({ task: { ...buildInput().task, dueDate: null } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('returns null when estimatedEffort <= 0', () => {
    const result = evaluateDelayRule(
      buildInput({ task: { ...buildInput().task, estimatedEffort: 0 } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('returns null when on schedule (Low score, filtered at Medium floor)', () => {
    // 31 remaining / 36 total -> time = 6.94; 5/40 -> effort = 6.25; score = 13 (Low)
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          dueDate: new Date('2027-01-25T12:00:00.000Z'), // 31 days out
          estimatedEffort: 5,
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('TS-PIRAE-05: weighted formula produces Medium severity (41–70) with no override', () => {
    // time = (1 - 5/10) * 50 = 25; effort = (20/40) * 50 = 25; score = 50 (Medium)
    // estimatedDaysNeeded = 20 / 8 = 2.5 <= 5 days remaining -> no override
    const result = evaluateDelayRule(buildInput(), DEFAULT_CONFIG);
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(50);
    expect(result!.severity).toBe('Medium');
    expect(result!.recommendation).toBe('Review task progress and available resources.');
  });

  it('TS-PIRAE-05 (score > 70): weighted formula produces High severity directly', () => {
    // total = 10 days, remaining = 1 day -> time = 45; effort = (24/40)*50 = 30 -> score = 75
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          startDate: new Date('2026-12-16T12:00:00.000Z'),
          dueDate: new Date('2026-12-26T12:00:00.000Z'),
          estimatedEffort: 24,
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result!.riskScore).toBe(75);
    expect(result!.severity).toBe('High');
  });

  it('TS-PIRAE-06: >20% overrun override forces High regardless of Low score', () => {
    // total = 1 day, remaining = 1 day -> time = 0; effort = (20/40)*50 = 25 -> score = 25 (Low)
    // estimatedDaysNeeded = 20 / 8 = 2.5 days vs 1 day remaining -> overrunRatio = 1.5 > 0.2 -> High
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          dueDate: new Date('2026-12-26T12:00:00.000Z'),
          startDate: new Date('2026-12-25T12:00:00.000Z'),
          estimatedEffort: 20,
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(25);
    expect(result!.severity).toBe('High');
  });

  it('TS-PIRAE-06 boundary: exact 20% overrun does NOT force High', () => {
    // total = 5 days, remaining = 5 days -> time = 0; effort = (48/40)*50 = 60 -> score = 60 (Medium)
    // estimatedDaysNeeded = 48 / 8 = 6 days vs 5 days remaining -> overrunRatio = 0.20 (not > 0.20)
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          startDate: new Date('2026-12-25T12:00:00.000Z'),
          dueDate: new Date('2026-12-30T12:00:00.000Z'),
          estimatedEffort: 48,
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result!.riskScore).toBe(60);
    expect(result!.severity).toBe('Medium');
  });

  it('TS-PIRAE-07: overdue task forces High (never Critical)', () => {
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          dueDate: new Date('2026-12-24T12:00:00.000Z'), // 1 day overdue
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.severity).toBe('High');
    expect(result!.severity).not.toBe('Critical');
  });

  it('TS-PIRAE-08: NEVER emits Critical severity even when severely overdue (§8.5)', () => {
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          dueDate: new Date('2026-06-01T12:00:00.000Z'), // months overdue
        },
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(100);
    expect(result!.severity).toBe('High');
    expect(['Low', 'Medium', 'High']).toContain(result!.severity);
  });

  it('falls back to createdAt when startDate is null', () => {
    const withStart = evaluateDelayRule(buildInput(), DEFAULT_CONFIG);
    const withoutStart = evaluateDelayRule(
      buildInput({ task: { ...buildInput().task, startDate: null } }),
      DEFAULT_CONFIG,
    );
    expect(withoutStart!.riskScore).toBe(withStart!.riskScore);
    expect(withoutStart!.severity).toBe(withStart!.severity);
  });

  it('uses max(1, capacity) when assignees list is empty (never Critical)', () => {
    const result = evaluateDelayRule(buildInput({ assignees: [] }), DEFAULT_CONFIG);
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(100);
    expect(result!.severity).toBe('High');
  });

  it('targetKey format task:<uuid>, taskId set, affectedUserId undefined', () => {
    const result = evaluateDelayRule(buildInput(), DEFAULT_CONFIG);
    expect(result).not.toBeNull();
    expect(result!.targetKey).toBe('task:task-1');
    expect(result!.taskId).toBe('task-1');
    expect(result!.affectedUserId).toBeUndefined();
  });

  it('custom persistFromSeverity=Low returns Low severity with exact score', () => {
    const result = evaluateDelayRule(
      buildInput({
        task: {
          ...buildInput().task,
          dueDate: new Date('2027-01-25T12:00:00.000Z'), // 31 days out
          estimatedEffort: 5,
        },
      }),
      LOW_FLOOR_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(13);
    expect(result!.severity).toBe('Low');
  });
});
