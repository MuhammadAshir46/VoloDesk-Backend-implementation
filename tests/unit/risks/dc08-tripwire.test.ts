import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/core/errors/AppError.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import { assertRiskOnlyWrite } from '../../../src/modules/risks/dc08-tripwire.js';

describe('assertRiskOnlyWrite (DC-08 tripwire)', () => {
  it('accepts 1-param call (operation defaults to WRITE)', () => {
    expect(() => assertRiskOnlyWrite('risk_assessments')).not.toThrow();
  });

  it('allows writes targeting risk_assessments with explicit operation', () => {
    expect(() => assertRiskOnlyWrite('risk_assessments', 'INSERT')).not.toThrow();
  });

  it('allows writes targeting Prisma delegate riskAssessment', () => {
    expect(() => assertRiskOnlyWrite('riskAssessment', 'upsert')).not.toThrow();
  });

  it('throws PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN for tasks table', () => {
    try {
      assertRiskOnlyWrite('tasks', 'UPDATE');
      expect.unreachable('Should have thrown AppError');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(500);
      expect((err as AppError).code).toBe(ERROR_CODES.PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN);
      expect((err as AppError).message).toContain('DC-08');
      expect((err as AppError).message).toContain('tasks');
    }
  });

  it('throws for projects table', () => {
    expect(() => assertRiskOnlyWrite('projects', 'UPDATE')).toThrowError(AppError);
  });

  it('throws for users and audit_logs tables', () => {
    expect(() => assertRiskOnlyWrite('users', 'DELETE')).toThrowError(AppError);
    expect(() => assertRiskOnlyWrite('audit_logs', 'INSERT')).toThrowError(AppError);
  });

  it('throws for empty string target', () => {
    expect(() => assertRiskOnlyWrite('', 'UPDATE')).toThrowError(AppError);
  });

  it('is case-sensitive and rejects RISK_ASSESSMENTS', () => {
    expect(() => assertRiskOnlyWrite('RISK_ASSESSMENTS', 'INSERT')).toThrowError(AppError);
  });

  it('rejects SQL injection-like target strings', () => {
    expect(() =>
      assertRiskOnlyWrite('risk_assessments; DROP TABLE tasks', 'INSERT'),
    ).toThrowError(AppError);
  });
});
