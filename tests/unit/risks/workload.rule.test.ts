/**
 * @file tests/unit/risks/workload.rule.test.ts
 * @description Pure unit tests for workload rule engine (TS-PIRAE-01..04, SRS 3.0 §8.1 / CA-14).
 */

import { describe, expect, it } from 'vitest';
import type { RiskConfig } from '../../../src/modules/risks/risk.config.js';
import type { WorkloadRuleInput } from '../../../src/modules/risks/risk.types.js';
import { evaluateWorkloadRule } from '../../../src/modules/risks/rules/workload.rule.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';

const DEFAULT_CONFIG: RiskConfig = {
  workloadLowThreshold: 0.7,
  workloadMedThreshold: 0.9,
  workloadHighThreshold: 1.2,
  persistFromSeverity: 'Medium',
};

const LOW_FLOOR_CONFIG: RiskConfig = {
  ...DEFAULT_CONFIG,
  persistFromSeverity: 'Low',
};

function buildInput(overrides: Partial<WorkloadRuleInput> = {}): WorkloadRuleInput {
  return {
    user: {
      id: USER_ID,
      fullName: 'Test User',
      configuredCapacityHours: 40,
    },
    activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 20 }],
    ...overrides,
  };
}

describe('evaluateWorkloadRule (SRS 3.0 CA-14)', () => {
  it('returns null when capacity <= 0', () => {
    expect(
      evaluateWorkloadRule(
        buildInput({ user: { id: 'u1', fullName: 'X', configuredCapacityHours: 0 } }),
        DEFAULT_CONFIG,
      ),
    ).toBeNull();
    expect(
      evaluateWorkloadRule(
        buildInput({ user: { id: 'u1', fullName: 'X', configuredCapacityHours: -5 } }),
        DEFAULT_CONFIG,
      ),
    ).toBeNull();
  });

  it('returns null when active effort <= 0 (empty or all DONE)', () => {
    expect(evaluateWorkloadRule(buildInput({ activeTasks: [] }), DEFAULT_CONFIG)).toBeNull();
    expect(
      evaluateWorkloadRule(
        buildInput({ activeTasks: [{ id: 't', status: 'DONE', estimatedEffort: 30 }] }),
        DEFAULT_CONFIG,
      ),
    ).toBeNull();
  });

  it('TS-PIRAE-01: ratio ≤ 0.70 → Low → filtered at default Medium persist', () => {
    // 28 / 40 = 0.70 (exact boundary)
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 28 }] }),
      DEFAULT_CONFIG,
    );
    expect(result).toBeNull();
  });

  it('TS-PIRAE-02: 0.70 < ratio ≤ 0.90 → Medium (returned with ratio * 70 score)', () => {
    // 28.4 / 40 = 0.71 → round(0.71 * 70) = 50
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 28.4 }] }),
      DEFAULT_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.severity).toBe('Medium');
    expect(result!.riskScore).toBe(50);
    expect(result!.riskType).toBe('WORKLOAD');
    expect(result!.targetKey).toBe(`user:${USER_ID}`);
    expect(result!.affectedUserId).toBe(USER_ID);
    expect(result!.taskId).toBeUndefined();
    expect(result!.recommendation).toBe('Review workload distribution and adjust assignments.');
  });

  it('TS-PIRAE-02 boundary: ratio = 0.90 → Medium', () => {
    // 36 / 40 = 0.90 → round(0.90 * 70) = 63
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 36 }] }),
      DEFAULT_CONFIG,
    );
    expect(result!.severity).toBe('Medium');
    expect(result!.riskScore).toBe(63);
  });

  it('TS-PIRAE-03: 0.90 < ratio ≤ 1.20 → High', () => {
    // 36.4 / 40 = 0.91 → round(0.91 * 70) = 64
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 36.4 }] }),
      DEFAULT_CONFIG,
    );
    expect(result!.severity).toBe('High');
    expect(result!.riskScore).toBe(64);
  });

  it('TS-PIRAE-03 boundary: ratio = 1.20 → High', () => {
    // 48 / 40 = 1.20 → round(1.20 * 70) = 84
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 48 }] }),
      DEFAULT_CONFIG,
    );
    expect(result!.severity).toBe('High');
    expect(result!.riskScore).toBe(84);
  });

  it('TS-PIRAE-04: ratio > 1.20 → Critical (only rule allowed to emit Critical per §8.5)', () => {
    // 48.4 / 40 = 1.21 → round(1.21 * 70) = 85
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 48.4 }] }),
      DEFAULT_CONFIG,
    );
    expect(result!.severity).toBe('Critical');
    expect(result!.riskScore).toBe(85);
  });

  it('score capped at 100 for very high ratio', () => {
    // 200 / 40 = 5.0 → 350 → capped 100
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 200 }] }),
      DEFAULT_CONFIG,
    );
    expect(result!.riskScore).toBe(100);
    expect(result!.severity).toBe('Critical');
  });

  it('reason mentions fullName and percentage', () => {
    const result = evaluateWorkloadRule(
      buildInput({
        user: { id: 'u1', fullName: 'Alice Smith', configuredCapacityHours: 40 },
        activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 36 }],
      }),
      DEFAULT_CONFIG,
    );
    expect(result!.reason).toContain('Alice Smith');
    expect(result!.reason).toMatch(/90%/);
  });

  it('custom persistFromSeverity=Low returns Low risks', () => {
    const result = evaluateWorkloadRule(
      buildInput({ activeTasks: [{ id: 't', status: 'TODO', estimatedEffort: 20 }] }),
      LOW_FLOOR_CONFIG,
    );
    expect(result).not.toBeNull();
    expect(result!.severity).toBe('Low');
    expect(result!.riskScore).toBe(35);
  });

  it('ignores DONE tasks alongside active tasks', () => {
    const result = evaluateWorkloadRule(
      buildInput({
        activeTasks: [
          { id: 't1', status: 'DONE', estimatedEffort: 60 },
          { id: 't2', status: 'IN_PROGRESS', estimatedEffort: 36 },
        ],
      }),
      DEFAULT_CONFIG,
    );
    expect(result!.severity).toBe('Medium');
    expect(result!.riskScore).toBe(63);
  });
});
