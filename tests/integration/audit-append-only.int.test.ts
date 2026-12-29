/**
 * @file tests/integration/audit-append-only.int.test.ts
 * @description DB-layer verification of audit_logs append-only triggers + constraints.
 *
 * Tests PostgreSQL triggers audit_logs_no_update / audit_logs_no_delete +
 * audit_logs_action_check CHECK constraint. Zero HTTP.
 *
 * 7 tests from Sprint 12 §16.2 + 1 CHECK constraint test = 8.
 *
 * IMPORTANT: audit_logs rows CANNOT be deleted (append-only). Test rows
 * accumulate permanently — tagged via unique TEST_ENTITY_TYPE. Test users
 * MUST be soft-deleted via deleteTempUser (hard-delete triggers append-only).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/core/db/prisma.js';
import { deleteTempUser } from '../helpers/auth-test-helpers.js';

const SUFFIX = randomUUID().slice(0, 8);
const TEST_ENTITY_TYPE = `AuditAppendOnly-${SUFFIX}`;

describe('audit_logs append-only triggers + constraints (Real PostgreSQL)', () => {
  let testUserId = '';
  let testRowId = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `audit-append-only-${SUFFIX}@fyp.local`,
        passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
        fullName: 'Append Only Tester',
        globalRole: 'Team Member',
        configuredCapacityHours: 40,
        isActive: true,
      },
    });
    testUserId = user.id;
  }, 30_000);

  afterAll(async () => {
    if (testUserId) {
      await deleteTempUser(testUserId);
    }
    // NOTE: audit_logs rows NOT cleaned up (append-only).
  }, 30_000);

  // Sprint 12 §16.2 test 1: INSERT succeeds
  it('INSERT succeeds — audit_logs row creation works', async () => {
    const row = await prisma.auditLog.create({
      data: {
        actorId: testUserId,
        entityType: TEST_ENTITY_TYPE,
        entityId: randomUUID(),
        action: 'CREATE',
        oldValues: {},
        newValues: { test: true },
        correlationId: randomUUID(),
        projectId: null,
      },
    });
    expect(row.id).toBeTruthy();
    testRowId = row.id;
  });

  // Sprint 12 §16.2 test 2
  it('UPDATE via $executeRaw throws "append-only"', async () => {
    await expect(
      prisma.$executeRaw`
        UPDATE "audit_logs" SET action = 'DELETE' WHERE id = ${testRowId}::uuid
      `,
    ).rejects.toThrow(/append-only/i);
  });

  // Sprint 12 §16.2 test 3
  it('DELETE via $executeRaw throws "append-only"', async () => {
    await expect(
      prisma.$executeRaw`
        DELETE FROM "audit_logs" WHERE id = ${testRowId}::uuid
      `,
    ).rejects.toThrow(/append-only/i);
  });

  // Sprint 12 §16.2 test 4
  it('UPDATE via Prisma client throws "append-only"', async () => {
    await expect(
      prisma.auditLog.update({
        where: { id: testRowId },
        data: { action: 'DELETE' },
      }),
    ).rejects.toThrow(/append-only/i);
  });

  // Sprint 12 §16.2 test 5
  it('DELETE via Prisma client throws "append-only"', async () => {
    await expect(
      prisma.auditLog.delete({ where: { id: testRowId } }),
    ).rejects.toThrow(/append-only/i);
  });

  // Sprint 12 §16.2 test 6: trigger functions exist in DB
  it('trigger functions audit_logs_no_update + audit_logs_no_delete exist', async () => {
    const triggers = await prisma.$queryRaw<Array<{ tgname: string }>>`
      SELECT tgname FROM pg_trigger
      WHERE tgrelid = 'audit_logs'::regclass
        AND tgname IN ('audit_logs_no_update', 'audit_logs_no_delete')
    `;
    expect(triggers.map((t) => t.tgname).sort()).toEqual([
      'audit_logs_no_delete',
      'audit_logs_no_update',
    ]);
  });

  // Sprint 12 §16.2 test 7: project_id column exists, nullable UUID
  it('project_id column exists, uuid, nullable (Chunk 11-A migration applied)', async () => {
    const cols = await prisma.$queryRaw<
      Array<{ is_nullable: string; data_type: string }>
    >`
      SELECT is_nullable, data_type FROM information_schema.columns
      WHERE table_name = 'audit_logs' AND column_name = 'project_id'
    `;
    expect(cols).toHaveLength(1);
    expect(cols[0]?.is_nullable).toBe('YES');
    expect(cols[0]?.data_type).toBe('uuid');
  });

  // Recommended test 8: CHECK constraint rejects invalid action
  it('audit_logs_action_check CHECK constraint rejects invalid actions', async () => {
    await expect(
      prisma.auditLog.create({
        data: {
          actorId: testUserId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'INVALID_ACTION',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: null,
        },
      }),
    ).rejects.toThrow(/audit_logs_action_check|check constraint/i);
  });
});
