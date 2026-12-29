/**
 * @file tests/unit/audit/audit.mapper.test.ts
 * @description Pure unit tests for Phase 11 Audit mapper (`toAuditLogDTO`).
 *
 * Zero DB, zero Redis, zero mocks. Mirrors `analytics.mapper.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { toAuditLogDTO } from '../../../src/modules/audit/audit.mapper.js';
import type { AuditLogWithRelations } from '../../../src/modules/audit/audit.types.js';

function buildRow(overrides: Partial<AuditLogWithRelations> = {}): AuditLogWithRelations {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    actorId: '22222222-2222-4222-8222-222222222222',
    action: 'CREATE',
    entityType: 'Task',
    entityId: '33333333-3333-4333-8333-333333333333',
    oldValues: null,
    newValues: { title: 'Test Task', status: 'TODO' },
    correlationId: '44444444-4444-4444-8444-444444444444',
    projectId: '55555555-5555-4555-8555-555555555555',
    timestamp: new Date('2026-12-25T10:00:00.000Z'),
    actor: {
      id: '22222222-2222-4222-8222-222222222222',
      fullName: 'Test User',
      email: 'test@fyp.local',
      globalRole: 'Team Member',
    },
    project: { title: 'Test Project' },
    ...overrides,
  };
}

describe('audit.mapper', () => {
  describe('toAuditLogDTO', () => {
    it('maps full row with actor + project + JSONB to DTO correctly', () => {
      const row = buildRow();
      const dto = toAuditLogDTO(row);
      expect(dto).toEqual({
        id: '11111111-1111-4111-8111-111111111111',
        actorId: '22222222-2222-4222-8222-222222222222',
        actor: {
          id: '22222222-2222-4222-8222-222222222222',
          fullName: 'Test User',
          email: 'test@fyp.local',
          globalRole: 'Team Member',
        },
        action: 'CREATE',
        entityType: 'Task',
        entityId: '33333333-3333-4333-8333-333333333333',
        oldValues: null,
        newValues: { title: 'Test Task', status: 'TODO' },
        correlationId: '44444444-4444-4444-8444-444444444444',
        projectId: '55555555-5555-4555-8555-555555555555',
        projectTitle: 'Test Project',
        timestamp: '2026-12-25T10:00:00.000Z',
      });
    });

    it('handles null actor (actorId null)', () => {
      const row = buildRow({ actorId: null, actor: null });
      const dto = toAuditLogDTO(row);
      expect(dto.actorId).toBeNull();
      expect(dto.actor).toBeNull();
    });

    it('handles null project (projectId null)', () => {
      const row = buildRow({ projectId: null, project: null });
      const dto = toAuditLogDTO(row);
      expect(dto.projectId).toBeNull();
      expect(dto.projectTitle).toBeNull();
    });

    it('handles project present with title', () => {
      const row = buildRow({ project: { title: 'My Project' } });
      expect(toAuditLogDTO(row).projectTitle).toBe('My Project');
    });

    it('handles null oldValues', () => {
      const row = buildRow({ oldValues: null });
      expect(toAuditLogDTO(row).oldValues).toBeNull();
    });

    it('handles null newValues', () => {
      const row = buildRow({ newValues: null });
      expect(toAuditLogDTO(row).newValues).toBeNull();
    });

    it('sanitizes oldValues containing sensitive keys (passwordHash)', () => {
      const row = buildRow({
        oldValues: { email: 'x@y.z', passwordHash: '$2a$12$secret', other: 'keep' },
      });
      const dto = toAuditLogDTO(row);
      expect(dto.oldValues).toEqual({
        email: 'x@y.z',
        passwordHash: '[REDACTED]',
        other: 'keep',
      });
    });

    it('sanitizes newValues containing sensitive keys (refreshToken)', () => {
      const row = buildRow({
        newValues: { token: 'abc', refreshToken: 'xyz', fullName: 'Test' },
      });
      const dto = toAuditLogDTO(row);
      expect(dto.newValues).toEqual({
        token: '[REDACTED]',
        refreshToken: '[REDACTED]',
        fullName: 'Test',
      });
    });

    it('sanitizes nested sensitive keys (recursive)', () => {
      const row = buildRow({
        newValues: {
          outer: {
            password: 'secret',
            visible: 'ok',
          },
        },
      });
      const dto = toAuditLogDTO(row);
      expect((dto.newValues as Record<string, unknown>).outer).toEqual({
        password: '[REDACTED]',
        visible: 'ok',
      });
    });

    it('converts timestamp Date to ISO string', () => {
      const row = buildRow({ timestamp: new Date('2026-12-25T15:30:45.123Z') });
      expect(toAuditLogDTO(row).timestamp).toBe('2026-12-25T15:30:45.123Z');
    });

    it.each(['CREATE', 'UPDATE', 'DELETE'] as const)(
      'narrows action "%s" correctly',
      (action) => {
        const row = buildRow({ action });
        expect(toAuditLogDTO(row).action).toBe(action);
      },
    );

    it('defensive fallback for invalid action value', () => {
      const row = buildRow({ action: 'SYSTEM_ARCHIVE' });
      expect(toAuditLogDTO(row).action).toBe('CREATE');
    });

    it('handles non-object oldValues (array) → null', () => {
      const row = buildRow({ oldValues: [1, 2, 3] });
      expect(toAuditLogDTO(row).oldValues).toBeNull();
    });

    it('handles non-object oldValues (primitive string) → null', () => {
      const row = buildRow({ oldValues: 'raw string' });
      expect(toAuditLogDTO(row).oldValues).toBeNull();
    });
  });
});
