/**
 * @file tests/unit/risks/dependency.rule.test.ts
 * @description Pure unit tests for dependency rule engine (TS-PIRAE-09..12, SRS 3.0 §8.3 / CA-22).
 */

import { describe, expect, it } from 'vitest';
import type { RiskConfig } from '../../../src/modules/risks/risk.config.js';
import type { DependencyRuleInput } from '../../../src/modules/risks/risk.types.js';
import { evaluateDependencyRule } from '../../../src/modules/risks/rules/dependency.rule.js';

const DEFAULT_CONFIG: RiskConfig = {
  workloadLowThreshold: 0.7,
  workloadMedThreshold: 0.9,
  workloadHighThreshold: 1.2,
  persistFromSeverity: 'Medium',
};

const LOW_FLOOR_CONFIG: RiskConfig = { ...DEFAULT_CONFIG, persistFromSeverity: 'Low' };

const NOW = new Date('2026-12-25T12:00:00.000Z');

function buildInput(overrides: Partial<DependencyRuleInput> = {}): DependencyRuleInput {
  return {
    task: { id: 'task-1', title: 'Dependent Task', status: 'TODO' },
    openBlockers: [
      {
        id: 'b1',
        title: 'Blocker Task',
        status: 'TODO',
        dueDate: new Date('2026-12-25T18:00:00.000Z'), // 6h from now → 70
      },
    ],
    now: NOW,
    ...overrides,
  };
}

describe('evaluateDependencyRule (SRS 3.0 CA-22)', () => {
  it('returns null when task is DONE', () => {
    const result = evaluateDependencyRule(
      buildInput({ task: { id: 't', title: 'T', status: 'DONE' } }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('returns null when no open blockers', () => {
    const result = evaluateDependencyRule(buildInput({ openBlockers: [] }), DEFAULT_CONFIG);
    expect(result).toBeNull();
  });

  it('returns null when all blockers are DONE', () => {
    const result = evaluateDependencyRule(
      buildInput({ openBlockers: [{ id: 'b1', title: 'B', status: 'DONE', dueDate: null }] }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('TS-PIRAE-09: overdue blocker → score 100, High', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [
          {
            id: 'b1',
            title: 'Overdue Blocker',
            status: 'TODO',
            dueDate: new Date('2026-12-20T12:00:00.000Z'),
          },
        ],
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(100);
    expect(result!.severity).toBe('High');
    expect(result!.recommendation).toBe('Review dependency chain and remove blockers.');
  });

  it('TS-PIRAE-10: blocker due within 24h (exact 24h boundary) → score 70, Medium', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [
          {
            id: 'b1',
            title: 'Near Blocker',
            status: 'TODO',
            dueDate: new Date('2026-12-26T12:00:00.000Z'), // exactly 24h
          },
        ],
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(70);
    expect(result!.severity).toBe('Medium');
  });

  it('blocker due beyond 24h (e.g. 25h) → score 40, Low (NOT 70)', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [
          {
            id: 'b1',
            title: 'Later Blocker',
            status: 'TODO',
            dueDate: new Date('2026-12-26T13:00:00.000Z'), // 25h from now
          },
        ],
      }),
      LOW_FLOOR_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(40);
    expect(result!.severity).toBe('Low');
  });

  it('TS-PIRAE-11: at-risk blocker (no due date) → score 40, Low → filtered at Medium floor', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [{ id: 'b1', title: 'At Risk Blocker', status: 'TODO', dueDate: null }],
      }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('TS-PIRAE-11 (custom floor): at-risk blocker with persistFromSeverity=Low returns Low', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [{ id: 'b1', title: 'At Risk Blocker', status: 'TODO', dueDate: null }],
      }),
      LOW_FLOOR_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(40);
    expect(result!.severity).toBe('Low');
  });

  it('TS-PIRAE-12: multiple blockers — worst (highest score) wins', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [
          { id: 'b1', title: 'At Risk', status: 'TODO', dueDate: null }, // 40
          {
            id: 'b2',
            title: 'Near Due',
            status: 'TODO',
            dueDate: new Date('2026-12-25T20:00:00.000Z'), // 70
          },
          {
            id: 'b3',
            title: 'Overdue',
            status: 'TODO',
            dueDate: new Date('2026-12-20T12:00:00.000Z'), // 100
          },
        ],
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(100);
    expect(result!.severity).toBe('High');
    expect(result!.reason).toContain('Overdue');
  });

  it('NEVER emits Critical severity even with multiple overdue blockers (§8.5)', () => {
    const result = evaluateDependencyRule(
      buildInput({
        openBlockers: [
          { id: 'b1', title: 'B1', status: 'TODO', dueDate: new Date('2026-12-25T11:00:00.000Z') },
          { id: 'b2', title: 'B2', status: 'TODO', dueDate: new Date('2026-12-25T11:30:00.000Z') },
        ],
      }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.riskScore).toBe(100);
    expect(result!.severity).toBe('High');
    expect(['Low', 'Medium', 'High']).toContain(result!.severity);
  });

  it('targetKey format task:<uuid>, taskId set', () => {
    const result = evaluateDependencyRule(buildInput(), DEFAULT_CONFIG);
    expect(result).not.toBeNull();
    expect(result!.targetKey).toBe('task:task-1');
    expect(result!.taskId).toBe('task-1');
    expect(result!.affectedUserId).toBeUndefined();
  });
});
