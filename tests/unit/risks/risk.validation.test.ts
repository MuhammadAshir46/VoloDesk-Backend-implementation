import { describe, expect, it } from 'vitest';
import {
  listRisksQuerySchema,
  projectIdParamSchema,
  riskIdParamSchema,
  riskSeveritySchema,
  riskStatusSchema,
  riskTypeSchema,
  trendsQuerySchema,
  userIdParamSchema,
} from '../../../src/modules/risks/risk.validation.js';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('risk.validation — baseline schemas', () => {
  it('accepts all ALL-CAPS risk types', () => {
    for (const type of ['WORKLOAD', 'DELAY', 'DEPENDENCY', 'PRIORITY']) {
      expect(riskTypeSchema.parse(type)).toBe(type);
    }
  });

  it('rejects Title Case risk types (Workload, Delay)', () => {
    expect(riskTypeSchema.safeParse('Workload').success).toBe(false);
    expect(riskTypeSchema.safeParse('Delay').success).toBe(false);
    expect(riskTypeSchema.safeParse('dependency').success).toBe(false);
  });

  it('accepts all Title Case severities and rejects uppercase', () => {
    for (const sev of ['Low', 'Medium', 'High', 'Critical']) {
      expect(riskSeveritySchema.parse(sev)).toBe(sev);
    }
    expect(riskSeveritySchema.safeParse('HIGH').success).toBe(false);
  });

  it('accepts Open and Resolved statuses and rejects other strings', () => {
    expect(riskStatusSchema.parse('Open')).toBe('Open');
    expect(riskStatusSchema.parse('Resolved')).toBe('Resolved');
    expect(riskStatusSchema.safeParse('OPEN').success).toBe(false);
    expect(riskStatusSchema.safeParse('Closed').success).toBe(false);
  });

  it('validates riskIdParamSchema UUID', () => {
    expect(riskIdParamSchema.parse({ riskId: VALID_UUID })).toEqual({ riskId: VALID_UUID });
    expect(riskIdParamSchema.safeParse({ riskId: 'not-a-uuid' }).success).toBe(false);
  });

  it('validates projectIdParamSchema UUID', () => {
    expect(projectIdParamSchema.parse({ projectId: VALID_UUID })).toEqual({ projectId: VALID_UUID });
    expect(projectIdParamSchema.safeParse({ projectId: '12345' }).success).toBe(false);
  });

  it('applies pagination defaults on empty listRisksQuerySchema input', () => {
    expect(listRisksQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it('coerces string page and limit values', () => {
    expect(listRisksQuerySchema.parse({ page: '3', limit: '50' })).toEqual({
      page: 3,
      limit: 50,
    });
  });

  it('rejects page < 1 and limit > 100 or < 1', () => {
    expect(listRisksQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listRisksQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(listRisksQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });

  it('rejects non-integer page and limit values', () => {
    expect(listRisksQuerySchema.safeParse({ page: 1.5 }).success).toBe(false);
    expect(listRisksQuerySchema.safeParse({ limit: 10.2 }).success).toBe(false);
  });

  it('accepts full valid filter combination', () => {
    const parsed = listRisksQuerySchema.parse({
      page: 2,
      limit: 25,
      projectId: VALID_UUID,
      riskType: 'WORKLOAD',
      severity: 'Critical',
      status: 'Open',
      taskId: VALID_UUID,
      affectedUserId: VALID_UUID,
    });
    expect(parsed.projectId).toBe(VALID_UUID);
    expect(parsed.riskType).toBe('WORKLOAD');
    expect(parsed.severity).toBe('Critical');
    expect(parsed.status).toBe('Open');
  });

  it('rejects invalid UUIDs in query filters', () => {
    expect(listRisksQuerySchema.safeParse({ projectId: 'bad' }).success).toBe(false);
    expect(listRisksQuerySchema.safeParse({ taskId: 'bad' }).success).toBe(false);
    expect(listRisksQuerySchema.safeParse({ affectedUserId: 'bad' }).success).toBe(false);
  });

  it('rejects invalid riskType in query filters', () => {
    expect(listRisksQuerySchema.safeParse({ riskType: 'Workload' }).success).toBe(false);
  });

  it('strips unknown keys including unsupported from/to filters', () => {
    const parsed = listRisksQuerySchema.parse({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
      extra: 'ignored',
    });
    expect(parsed).toEqual({ page: 1, limit: 20 });
  });

  it('preserves exact inferred enum values in query result', () => {
    const parsed = listRisksQuerySchema.parse({
      riskType: 'DEPENDENCY',
      severity: 'Medium',
      status: 'Resolved',
    });
    expect(parsed.riskType).toBe('DEPENDENCY');
    expect(parsed.severity).toBe('Medium');
    expect(parsed.status).toBe('Resolved');
  });
});

describe('risk.validation — Option B enhancement schemas', () => {
  it('defaults trendsQuerySchema.days to 30', () => {
    expect(trendsQuerySchema.parse({})).toEqual({ days: 30 });
  });

  it('coerces string days and accepts boundaries 7 and 90', () => {
    expect(trendsQuerySchema.parse({ days: '7' })).toEqual({ days: 7 });
    expect(trendsQuerySchema.parse({ days: '90' })).toEqual({ days: 90 });
  });

  it('rejects trendsQuerySchema.days below 7', () => {
    expect(trendsQuerySchema.safeParse({ days: 6 }).success).toBe(false);
  });

  it('rejects trendsQuerySchema.days above 90', () => {
    expect(trendsQuerySchema.safeParse({ days: 91 }).success).toBe(false);
  });

  it('rejects non-integer trendsQuerySchema.days', () => {
    expect(trendsQuerySchema.safeParse({ days: 14.5 }).success).toBe(false);
  });

  it('accepts valid UUID in userIdParamSchema', () => {
    expect(userIdParamSchema.parse({ userId: VALID_UUID })).toEqual({ userId: VALID_UUID });
  });

  it('rejects invalid UUID in userIdParamSchema', () => {
    expect(userIdParamSchema.safeParse({ userId: 'not-a-uuid' }).success).toBe(false);
  });
});
