/**
 * @file tests/unit/audit/audit.validation.test.ts
 * @description Pure unit tests for Phase 11 Audit Zod validation schemas.
 *
 * Zero DB, zero Redis, zero mocks. Mirrors `analytics.validation.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  auditActionSchema,
  auditIdParamSchema,
  listAuditQuerySchema,
} from '../../../src/modules/audit/audit.validation.js';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';
const VALID_UUID_2 = '22222222-2222-4222-8222-222222222222';
const ISO_WITH_OFFSET = '2026-12-25T10:00:00+05:00';
const ISO_UTC = '2026-12-25T10:00:00.000Z';

describe('audit.validation', () => {
  describe('auditActionSchema', () => {
    it.each(['CREATE', 'UPDATE', 'DELETE'] as const)(
      'accepts valid action "%s"',
      (action) => {
        const result = auditActionSchema.safeParse(action);
        expect(result.success).toBe(true);
        if (result.success) expect(result.data).toBe(action);
      },
    );

    it('rejects unknown action value', () => {
      expect(auditActionSchema.safeParse('SYSTEM_ARCHIVE').success).toBe(false);
      expect(auditActionSchema.safeParse('create').success).toBe(false);
      expect(auditActionSchema.safeParse('').success).toBe(false);
      expect(auditActionSchema.safeParse(123).success).toBe(false);
    });
  });

  describe('auditIdParamSchema', () => {
    it('accepts valid UUID', () => {
      const result = auditIdParamSchema.safeParse({ auditId: VALID_UUID });
      expect(result.success).toBe(true);
    });

    it('rejects invalid UUID', () => {
      const result = auditIdParamSchema.safeParse({ auditId: 'not-a-uuid' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual(['auditId']);
      }
    });

    it('rejects missing auditId', () => {
      expect(auditIdParamSchema.safeParse({}).success).toBe(false);
    });

    it('rejects non-string auditId (number)', () => {
      expect(auditIdParamSchema.safeParse({ auditId: 123 }).success).toBe(false);
    });
  });

  describe('listAuditQuerySchema', () => {
    it('applies defaults page=1, limit=20 on empty input', () => {
      const result = listAuditQuerySchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(1);
        expect(result.data.limit).toBe(20);
      }
    });

    it('coerces string page and limit to numbers', () => {
      const result = listAuditQuerySchema.safeParse({ page: '5', limit: '50' });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(5);
        expect(result.data.limit).toBe(50);
      }
    });

    it('rejects page=0', () => {
      expect(listAuditQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    });

    it('rejects limit=101 (above max)', () => {
      expect(listAuditQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    });

    it('accepts limit=100 (boundary)', () => {
      expect(listAuditQuerySchema.safeParse({ limit: '100' }).success).toBe(true);
    });

    it('accepts all valid filters together', () => {
      const result = listAuditQuerySchema.safeParse({
        page: '2',
        limit: '50',
        actorId: VALID_UUID,
        action: 'UPDATE',
        entityType: 'Task',
        entityId: VALID_UUID_2,
        correlationId: VALID_UUID,
        projectId: VALID_UUID_2,
        from: ISO_UTC,
        to: ISO_UTC,
      });
      expect(result.success).toBe(true);
    });

    it('rejects invalid action filter', () => {
      const result = listAuditQuerySchema.safeParse({ action: 'INVALID' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual(['action']);
      }
    });

    it('rejects invalid actorId UUID', () => {
      const result = listAuditQuerySchema.safeParse({ actorId: 'not-a-uuid' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual(['actorId']);
      }
    });

    it('rejects invalid entityId UUID', () => {
      expect(listAuditQuerySchema.safeParse({ entityId: 'bad' }).success).toBe(false);
    });

    it('rejects invalid correlationId UUID', () => {
      expect(listAuditQuerySchema.safeParse({ correlationId: 'bad' }).success).toBe(false);
    });

    it('rejects invalid projectId UUID', () => {
      expect(listAuditQuerySchema.safeParse({ projectId: 'bad' }).success).toBe(false);
    });

    it('accepts entityType (1-100 chars)', () => {
      const result = listAuditQuerySchema.safeParse({ entityType: 'Task' });
      expect(result.success).toBe(true);
    });

    it('rejects empty entityType after trim', () => {
      const result = listAuditQuerySchema.safeParse({ entityType: '   ' });
      expect(result.success).toBe(false);
    });

    it('rejects entityType > 100 chars', () => {
      const result = listAuditQuerySchema.safeParse({ entityType: 'X'.repeat(101) });
      expect(result.success).toBe(false);
    });

    it('accepts from <= to (both provided)', () => {
      const result = listAuditQuerySchema.safeParse({
        from: '2026-12-24T00:00:00.000Z',
        to: '2026-12-25T00:00:00.000Z',
      });
      expect(result.success).toBe(true);
    });

    it('accepts from == to', () => {
      const result = listAuditQuerySchema.safeParse({
        from: ISO_UTC,
        to: ISO_UTC,
      });
      expect(result.success).toBe(true);
    });

    it('rejects from > to with exact message', () => {
      const result = listAuditQuerySchema.safeParse({
        from: '2026-12-25T12:00:00.000Z',
        to: '2026-12-24T00:00:00.000Z',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(
          '"from" must be before or equal to "to"',
        );
      }
    });

    it('accepts from only (no to)', () => {
      const result = listAuditQuerySchema.safeParse({ from: ISO_UTC });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.to).toBeUndefined();
    });

    it('accepts to only (no from)', () => {
      const result = listAuditQuerySchema.safeParse({ to: ISO_UTC });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.from).toBeUndefined();
    });

    it('accepts ISO-8601 datetime with non-UTC offset', () => {
      const result = listAuditQuerySchema.safeParse({ from: ISO_WITH_OFFSET });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.from).toBeInstanceOf(Date);
    });

    it('rejects non-ISO datetime for from', () => {
      const result = listAuditQuerySchema.safeParse({ from: '2026-12-25' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual(['from']);
      }
    });

    it('strips unknown query params', () => {
      const result = listAuditQuerySchema.safeParse({ foo: 'bar', page: '3' });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(3);
        expect((result.data as Record<string, unknown>).foo).toBeUndefined();
      }
    });
  });
});
