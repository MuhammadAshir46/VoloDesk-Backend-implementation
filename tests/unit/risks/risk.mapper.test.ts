import { describe, expect, it } from 'vitest';
import {
  toRiskAssessmentDTO,
  toRiskSeverity,
  toRiskStatus,
  toRiskType,
} from '../../../src/modules/risks/risk.mapper.js';
import type { RiskAssessmentWithRelations } from '../../../src/modules/risks/risk.types.js';

const GENERATED_AT = new Date('2026-12-25T10:00:00.000Z');
const RESOLVED_AT = new Date('2026-12-25T15:30:00.000Z');

function makeRow(
  overrides: Partial<RiskAssessmentWithRelations> = {},
): RiskAssessmentWithRelations {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    projectId: '66666666-6666-4666-8666-666666666666',
    riskType: 'DELAY',
    riskScore: 82,
    severity: 'High',
    reason: 'Projected overrun exceeds 20%.',
    recommendation: 'Re-scope or add capacity.',
    status: 'Open',
    targetKey: 'task:77777777-7777-4777-8777-777777777777',
    taskId: '77777777-7777-4777-8777-777777777777',
    affectedUserId: null,
    resolvedAt: null,
    generatedAt: GENERATED_AT,
    project: { id: '66666666-6666-4666-8666-666666666666', title: 'Alpha Project' },
    task: {
      id: '77777777-7777-4777-8777-777777777777',
      title: 'Build Auth',
      status: 'IN_PROGRESS',
      priority: 'HIGH',
    },
    affectedUser: null,
    ...overrides,
  };
}

describe('risk.mapper', () => {
  it('toRiskType accepts all frozen ALL-CAPS values', () => {
    expect(toRiskType('WORKLOAD')).toBe('WORKLOAD');
    expect(toRiskType('DELAY')).toBe('DELAY');
    expect(toRiskType('DEPENDENCY')).toBe('DEPENDENCY');
    expect(toRiskType('PRIORITY')).toBe('PRIORITY');
  });

  it('toRiskType falls back defensively to WORKLOAD on unexpected values', () => {
    expect(toRiskType('Delay')).toBe('WORKLOAD');
    expect(toRiskType('UNKNOWN')).toBe('WORKLOAD');
    expect(toRiskType('')).toBe('WORKLOAD');
  });

  it('toRiskSeverity accepts all frozen Title Case values', () => {
    expect(toRiskSeverity('Low')).toBe('Low');
    expect(toRiskSeverity('Medium')).toBe('Medium');
    expect(toRiskSeverity('High')).toBe('High');
    expect(toRiskSeverity('Critical')).toBe('Critical');
  });

  it('toRiskSeverity falls back defensively to Low on unexpected values', () => {
    expect(toRiskSeverity('HIGH')).toBe('Low');
    expect(toRiskSeverity('urgent')).toBe('Low');
  });

  it('toRiskStatus accepts Open and Resolved', () => {
    expect(toRiskStatus('Open')).toBe('Open');
    expect(toRiskStatus('Resolved')).toBe('Resolved');
  });

  it('toRiskStatus falls back defensively to Open on unexpected values', () => {
    expect(toRiskStatus('OPEN')).toBe('Open');
    expect(toRiskStatus('Closed')).toBe('Open');
  });

  it('toRiskAssessmentDTO maps a full row with ISO-8601 dates', () => {
    const dto = toRiskAssessmentDTO(makeRow());
    expect(dto).toEqual({
      id: '55555555-5555-4555-8555-555555555555',
      projectId: '66666666-6666-4666-8666-666666666666',
      projectTitle: 'Alpha Project',
      riskType: 'DELAY',
      riskScore: 82,
      severity: 'High',
      reason: 'Projected overrun exceeds 20%.',
      recommendation: 'Re-scope or add capacity.',
      status: 'Open',
      targetKey: 'task:77777777-7777-4777-8777-777777777777',
      taskId: '77777777-7777-4777-8777-777777777777',
      taskTitle: 'Build Auth',
      affectedUserId: null,
      affectedUserName: null,
      resolvedAt: null,
      generatedAt: GENERATED_AT.toISOString(),
    });
  });

  it('toRiskAssessmentDTO formats resolvedAt when present', () => {
    const dto = toRiskAssessmentDTO(makeRow({ status: 'Resolved', resolvedAt: RESOLVED_AT }));
    expect(dto.status).toBe('Resolved');
    expect(dto.resolvedAt).toBe(RESOLVED_AT.toISOString());
  });

  it('toRiskAssessmentDTO maps workload rows with affectedUser relation', () => {
    const dto = toRiskAssessmentDTO(
      makeRow({
        riskType: 'WORKLOAD',
        taskId: null,
        task: null,
        targetKey: 'user:88888888-8888-4888-8888-888888888888',
        affectedUserId: '88888888-8888-4888-8888-888888888888',
        affectedUser: {
          id: '88888888-8888-4888-8888-888888888888',
          fullName: 'Bob Dev',
          email: 'bob@example.com',
        },
      }),
    );
    expect(dto.riskType).toBe('WORKLOAD');
    expect(dto.taskTitle).toBeNull();
    expect(dto.affectedUserName).toBe('Bob Dev');
  });

  it('toRiskAssessmentDTO handles omitted optional relations safely', () => {
    const dto = toRiskAssessmentDTO(
      makeRow({
        project: undefined,
        task: undefined,
        affectedUser: undefined,
      }),
    );
    expect(dto.projectTitle).toBeNull();
    expect(dto.taskTitle).toBeNull();
    expect(dto.affectedUserName).toBeNull();
  });
});
