/**
 * @file tests/unit/audit/audit-writer.test.ts
 * @description Unit tests for centralized transactional AuditWriter and sanitizeAuditValue.
 */

import { describe, it, expect, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditWriter, auditWriter } from '../../../src/core/audit/audit-writer.js';
import { sanitizeAuditValue } from '../../../src/core/audit/sanitize.js';
import { recordTaskAudit } from '../../../src/modules/tasks/tasks.audit.js';

function createMockTx(createImpl?: (args: unknown) => Promise<unknown>) {
  const create = vi.fn(createImpl ?? (async () => ({ id: randomUUID() })));
  const tx = {
    auditLog: {
      create,
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, create };
}

describe('AuditWriter & sanitizeAuditValue', () => {
  it('calls tx.auditLog.create with expected payload and preserves correlationId', async () => {
    const { tx, create } = createMockTx();
    const writer = new AuditWriter();
    const actorId = randomUUID();
    const entityId = randomUUID();
    const correlationId = randomUUID();

    await writer.record(tx, {
      actorId,
      action: 'CREATE',
      entityType: 'Comment',
      entityId,
      correlationId,
      oldValues: {},
      newValues: { body: 'Hello world' },
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        actorId,
        action: 'CREATE',
        entityType: 'Comment',
        entityId,
        correlationId,
        oldValues: {},
        newValues: { body: 'Hello world' },
        projectId: null,
      },
    });
  });

  it('propagates errors thrown by tx.auditLog.create so caller transaction rolls back', async () => {
    const dbError = new Error('Simulated audit trigger failure');
    const { tx } = createMockTx(async () => {
      throw dbError;
    });

    await expect(
      auditWriter.record(tx, {
        actorId: randomUUID(),
        action: 'UPDATE',
        entityType: 'Task',
        entityId: randomUUID(),
        correlationId: randomUUID(),
        oldValues: { status: 'TODO' },
        newValues: { status: 'DONE' },
      }),
    ).rejects.toThrow('Simulated audit trigger failure');
  });

  it('sanitizes sensitive keys while preserving key names (passwordHash, secret, token)', async () => {
    const { tx, create } = createMockTx();
    const actorId = randomUUID();
    const entityId = randomUUID();
    const correlationId = randomUUID();

    await auditWriter.record(tx, {
      actorId,
      action: 'UPDATE',
      entityType: 'User',
      entityId,
      correlationId,
      oldValues: {
        email: 'user@example.com',
        passwordHash: '$2b$12$oldhash',
        nested: {
          secret: 'super-secret',
          refreshToken: 'rt-123',
        },
      },
      newValues: {
        passwordHash: '$2b$12$newhash',
        accessToken: 'jwt-abc',
        items: [{ token: 't-1', label: 'ok' }],
      },
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        actorId,
        action: 'UPDATE',
        entityType: 'User',
        entityId,
        correlationId,
        oldValues: {
          email: 'user@example.com',
          passwordHash: '[REDACTED]',
          nested: {
            secret: '[REDACTED]',
            refreshToken: '[REDACTED]',
          },
        },
        newValues: {
          passwordHash: '[REDACTED]',
          accessToken: '[REDACTED]',
          items: [{ token: '[REDACTED]', label: 'ok' }],
        },
        projectId: null,
      },
    });
  });

  it('allows null actorId for system actions', async () => {
    const { tx, create } = createMockTx();
    const entityId = randomUUID();
    const correlationId = randomUUID();

    await auditWriter.record(tx, {
      actorId: null,
      action: 'SYSTEM_ARCHIVE',
      entityType: 'Project',
      entityId,
      correlationId,
      oldValues: { status: 'Active' },
      newValues: { status: 'Archived' },
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        actorId: null,
        action: 'SYSTEM_ARCHIVE',
        entityType: 'Project',
        entityId,
        correlationId,
        oldValues: { status: 'Active' },
        newValues: { status: 'Archived' },
        projectId: null,
      },
    });
  });

  it('maps null and undefined oldValues/newValues to Prisma.DbNull', async () => {
    const { tx, create } = createMockTx();
    const actorId = randomUUID();
    const entityId = randomUUID();
    const correlationId = randomUUID();

    await auditWriter.record(tx, {
      actorId,
      action: 'DELETE',
      entityType: 'Task',
      entityId,
      correlationId,
      oldValues: null,
      newValues: undefined,
    });

    const callArg = create.mock.calls[0]?.[0] as {
      data: { oldValues: unknown; newValues: unknown };
    };
    expect(callArg.data.oldValues).toBe(Prisma.DbNull);
    expect(callArg.data.newValues).toBe(Prisma.DbNull);
    expect(callArg.data.oldValues).not.toBe('null');
    expect(callArg.data.newValues).not.toBe('null');
  });

  it('sanitizeAuditValue preserves primitives and nullish values directly', () => {
    expect(sanitizeAuditValue(null)).toBeNull();
    expect(sanitizeAuditValue(undefined)).toBeUndefined();
    expect(sanitizeAuditValue('plain')).toBe('plain');
    expect(sanitizeAuditValue(42)).toBe(42);
    expect(sanitizeAuditValue(true)).toBe(true);
  });

  it('recordTaskAudit delegates to auditWriter.record within the provided tx', async () => {
    const { tx, create } = createMockTx();
    const actorId = randomUUID();
    const entityId = randomUUID();
    const correlationId = randomUUID();

    await recordTaskAudit(tx, {
      actorId,
      action: 'UPDATE',
      entityType: 'Task',
      entityId,
      correlationId,
      oldValues: { status: 'TODO' },
      newValues: { status: 'IN_PROGRESS' },
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        actorId,
        action: 'UPDATE',
        entityType: 'Task',
        entityId,
        correlationId,
        oldValues: { status: 'TODO' },
        newValues: { status: 'IN_PROGRESS' },
        projectId: null,
      },
    });
  });

  it('forwards non-null projectId when supplied to tx.auditLog.create', async () => {
    const { tx, create } = createMockTx();
    const actorId = randomUUID();
    const entityId = randomUUID();
    const correlationId = randomUUID();
    const projectId = randomUUID();

    await auditWriter.record(tx, {
      actorId,
      action: 'CREATE',
      entityType: 'Task',
      entityId,
      correlationId,
      oldValues: {},
      newValues: {},
      projectId,
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      data: {
        actorId,
        action: 'CREATE',
        entityType: 'Task',
        entityId,
        correlationId,
        oldValues: {},
        newValues: {},
        projectId,
      },
    });
  });
});
