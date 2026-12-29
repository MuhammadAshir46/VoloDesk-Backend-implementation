/**
 * @file tests/unit/audit/audit.repository.test.ts
 * @description Real-PostgreSQL tests for audit.repository.ts (Phase 11-B).
 *
 * Zero vi.mock of Prisma. Real DB queries against audit_logs.
 *
 * TEST ISOLATION: audit_logs rows CANNOT be deleted (append-only trigger blocks
 * DELETE). Test rows accumulate permanently across runs. Solution: unique
 * entityType prefix per run (TEST_ENTITY_TYPE) — assertions filter by this.
 *
 * CLEANUP: test users soft-deleted via deleteTempUser (hard-delete would fire
 * ON DELETE SET NULL → append-only trigger → exception). Test projects and
 * team hard-deleted (FK-less project_id per D1 amendment validates this).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import { deleteTempUser } from '../../helpers/auth-test-helpers.js';
import { auditRepository } from '../../../src/modules/audit/audit.repository.js';
import type { ListAuditQuery } from '../../../src/modules/audit/audit.validation.js';

const SUFFIX = randomUUID().slice(0, 8);
const TEST_ENTITY_TYPE = `AuditRepoTest-${SUFFIX}`;
const FIXED_TS_1 = new Date('2026-12-25T10:00:00.000Z');
const FIXED_TS_2 = new Date('2026-12-25T11:00:00.000Z');
const FIXED_TS_3 = new Date('2026-12-25T12:00:00.000Z');

/**
 * B5 FIX — Mandated helper to build ListAuditQuery with required page/limit.
 * Every test uses this — no inline `as ListAuditQuery` casts.
 */
function buildQuery(overrides: Partial<ListAuditQuery> = {}): ListAuditQuery {
  return {
    page: 1,
    limit: 20,
    ...overrides,
  };
}

describe('audit.repository (Real PostgreSQL)', () => {
  const createdUserIds: string[] = [];
  let actorAId = '';
  let actorBId = '';
  let teamId = ''; // B2 FIX — track for cleanup
  let projectAId = '';
  let projectBId = '';
  let deletedProjectId = '';

  let row1Id = ''; // actorA + projectA + CREATE + TS1
  let row2Id = ''; // actorB + projectA + UPDATE + TS2
  let row3Id = ''; // actorA + projectB + DELETE + TS3
  let row4Id = ''; // actorA + null project + CREATE + TS3
  let row5Id = ''; // actorA + deletedProjectId + CREATE + TS3
  let row6Id = ''; // actorId null + projectA + CREATE + TS3

  beforeAll(async () => {
    // 2 users — soft-deleted in afterAll
    const [actorA, actorB] = await Promise.all([
      prisma.user.create({
        data: {
          email: `audit-repo-a-${SUFFIX}@fyp.local`,
          passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'Actor A',
          globalRole: 'Project Manager',
          configuredCapacityHours: 40,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `audit-repo-b-${SUFFIX}@fyp.local`,
          passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'Actor B',
          globalRole: 'Project Manager',
          configuredCapacityHours: 40,
          isActive: true,
        },
      }),
    ]);
    actorAId = actorA.id;
    actorBId = actorB.id;
    createdUserIds.push(actorAId, actorBId);

    // Team + 2 projects — teamId tracked for B2 cleanup
    const team = await prisma.team.create({
      data: { name: `Audit Repo Team ${SUFFIX}` },
    });
    teamId = team.id; // B2 FIX — outer scope

    const [projectA, projectB] = await Promise.all([
      prisma.project.create({
        data: {
          teamId: team.id,
          title: `Audit Project A ${SUFFIX}`,
          status: 'Active',
          priority: 'HIGH',
        },
      }),
      prisma.project.create({
        data: {
          teamId: team.id,
          title: `Audit Project B ${SUFFIX}`,
          status: 'Active',
          priority: 'LOW',
        },
      }),
    ]);
    projectAId = projectA.id;
    projectBId = projectB.id;
    deletedProjectId = randomUUID(); // intentionally non-existent

    // 6 audit rows tagged with TEST_ENTITY_TYPE
    const [r1, r2, r3, r4, r5, r6] = await Promise.all([
      prisma.auditLog.create({
        data: {
          actorId: actorAId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: { field: 'val1' },
          newValues: { field: 'val1-new' },
          correlationId: randomUUID(),
          projectId: projectAId,
          timestamp: FIXED_TS_1,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: actorBId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'UPDATE',
          oldValues: { status: 'TODO' },
          newValues: { status: 'DONE' },
          correlationId: randomUUID(),
          projectId: projectAId,
          timestamp: FIXED_TS_2,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: actorAId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'DELETE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectBId,
          timestamp: FIXED_TS_3,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: actorAId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: null,
          timestamp: FIXED_TS_3,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: actorAId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: deletedProjectId,
          timestamp: FIXED_TS_3,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: null,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectAId,
          timestamp: FIXED_TS_3,
        },
      }),
    ]);
    row1Id = r1.id;
    row2Id = r2.id;
    row3Id = r3.id;
    row4Id = r4.id;
    row5Id = r5.id;
    row6Id = r6.id;
  }, 60_000);

  afterAll(async () => {
    // Projects: hard-delete (FK-less project_id — D1 validated)
    const projectIds = [projectAId, projectBId].filter(Boolean);
    if (projectIds.length > 0) {
      await prisma.project.deleteMany({
        where: { id: { in: projectIds } },
      });
    }
    // Team: hard-delete (B2 FIX — teamId tracked)
    if (teamId) {
      await prisma.team.delete({ where: { id: teamId } });
    }
    // Users: MUST soft-delete (audit_logs.actorId FK is ON DELETE SET NULL — hard-delete → append-only trigger)
    for (const id of createdUserIds) {
      await deleteTempUser(id);
    }
    // NOTE: audit_logs rows are NOT cleaned up (append-only). Rows tagged with
    // TEST_ENTITY_TYPE accumulate permanently across test runs. Assertions
    // scope by this entityType so historical rows never pollute results.
  }, 30_000);

  describe('auditRepository singleton export', () => {
    it('exports list and findById functions', () => {
      expect(typeof auditRepository.list).toBe('function');
      expect(typeof auditRepository.findById).toBe('function');
    });
  });

  describe('list — scope resolution (E-028)', () => {
    it('global scope returns all 6 rows', async () => {
      const { rows, total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      expect(total).toBe(6);
      expect(rows).toHaveLength(6);
    });

    it('project scope filters to projectA (rows 1, 2, 6)', async () => {
      const { rows, total } = await auditRepository.list(
        { kind: 'project', projectId: projectAId },
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      expect(total).toBe(3);
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(row1Id);
      expect(ids).toContain(row2Id);
      expect(ids).toContain(row6Id);
    });

    it('self scope filters to actorA (rows 1, 3, 4, 5)', async () => {
      const { rows, total } = await auditRepository.list(
        { kind: 'self', actorId: actorAId },
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      expect(total).toBe(4);
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(row1Id);
      expect(ids).toContain(row3Id);
      expect(ids).toContain(row4Id);
      expect(ids).toContain(row5Id);
    });

    it('SECURITY — project scope IGNORES filters.projectId (E-028 override guard)', async () => {
      // PM in projectA tries to query projectB via ?projectId= override
      const { rows, total } = await auditRepository.list(
        { kind: 'project', projectId: projectAId },
        buildQuery({ entityType: TEST_ENTITY_TYPE, projectId: projectBId }),
      );
      // Should still return projectA rows only — filters.projectId ignored
      expect(total).toBe(3);
      // row3Id (projectB) MUST NOT appear
      expect(rows.map((r) => r.id)).not.toContain(row3Id);
    });

    it('SECURITY — self scope IGNORES filters.projectId + filters.actorId', async () => {
      // PM with self scope tries to query actorB via ?actorId= + projectB via ?projectId=
      const { rows, total } = await auditRepository.list(
        { kind: 'self', actorId: actorAId },
        buildQuery({
          entityType: TEST_ENTITY_TYPE,
          actorId: actorBId,
          projectId: projectBId,
        }),
      );
      // Should still return actorA rows only — both filters ignored
      expect(total).toBe(4);
      expect(rows.map((r) => r.id)).not.toContain(row2Id); // actorB
      expect(rows.map((r) => r.id)).toContain(row3Id); // projectB
    });
  });

  describe('list — filter combinations', () => {
    it('actorId filter (global scope)', async () => {
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, actorId: actorBId }),
      );
      expect(total).toBe(1); // row2
    });

    it('action filter', async () => {
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, action: 'DELETE' }),
      );
      expect(total).toBe(1); // row3
    });

    it('entityId exact match', async () => {
      const row1 = await prisma.auditLog.findUnique({ where: { id: row1Id } });
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, entityId: row1!.entityId }),
      );
      expect(total).toBe(1);
    });

    it('correlationId exact match', async () => {
      const row1 = await prisma.auditLog.findUnique({ where: { id: row1Id } });
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({
          entityType: TEST_ENTITY_TYPE,
          correlationId: row1!.correlationId,
        }),
      );
      expect(total).toBe(1);
    });

    it('from/to inclusive bounds', async () => {
      // TS2 row2 (11:00) + TS3 rows (12:00) = 1 + 4 = 5
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({
          entityType: TEST_ENTITY_TYPE,
          from: FIXED_TS_2,
          to: FIXED_TS_3,
        }),
      );
      expect(total).toBe(5);
    });

    it('from only (no to)', async () => {
      // TS3 rows only = 4
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, from: FIXED_TS_3 }),
      );
      expect(total).toBe(4);
    });

    it('multiple filters AND', async () => {
      // actorA + CREATE = row1 + row4 + row5 = 3
      const { total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({
          entityType: TEST_ENTITY_TYPE,
          actorId: actorAId,
          action: 'CREATE',
        }),
      );
      expect(total).toBe(3);
    });
  });

  describe('list — pagination & sort', () => {
    it('page 1 with limit=2 — most recent first', async () => {
      const { rows, total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, page: 1, limit: 2 }),
      );
      expect(total).toBe(6);
      expect(rows).toHaveLength(2);
      expect(rows[0]!.timestamp.getTime()).toBe(FIXED_TS_3.getTime());
    });

    it('page 2 with limit=2 — next 2 rows', async () => {
      const { rows, total } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, page: 2, limit: 2 }),
      );
      expect(total).toBe(6);
      expect(rows).toHaveLength(2);
    });

    it('timestamp DESC + id DESC tie-breaker', async () => {
      const { rows } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, from: FIXED_TS_3, limit: 4 }),
      );
      const ts3Rows = rows.filter((r) => r.timestamp.getTime() === FIXED_TS_3.getTime());
      const ids = ts3Rows.map((r) => r.id);
      const expectedIds = [...ids].sort().reverse(); // id DESC
      expect(ids).toEqual(expectedIds);
    });
  });

  describe('list — project relation (manual batch join)', () => {
    it('projectTitle resolved when project exists', async () => {
      const { rows } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE, actorId: actorAId, action: 'CREATE' }),
      );
      const row1 = rows.find((r) => r.id === row1Id);
      expect(row1!.project).toEqual({ title: `Audit Project A ${SUFFIX}` });
    });

    it('projectTitle: null when projectId is null', async () => {
      const { rows } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      const row4 = rows.find((r) => r.id === row4Id);
      expect(row4!.projectId).toBeNull();
      expect(row4!.project).toBeNull();
    });

    it('projectTitle: null when projectId points to deleted project (FK-less)', async () => {
      const { rows } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      const row5 = rows.find((r) => r.id === row5Id);
      expect(row5!.projectId).toBe(deletedProjectId);
      expect(row5!.project).toBeNull();
    });
  });

  describe('list — actor relation', () => {
    it('actor: null when actorId is null', async () => {
      const { rows } = await auditRepository.list(
        { kind: 'global' },
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      const row6 = rows.find((r) => r.id === row6Id);
      expect(row6!.actorId).toBeNull();
      expect(row6!.actor).toBeNull();
    });
  });

  describe('findById', () => {
    it('finds row with full relations (actor + project)', async () => {
      const row = await auditRepository.findById(row1Id);
      expect(row).not.toBeNull();
      expect(row!.id).toBe(row1Id);
      expect(row!.actor).toEqual({
        id: actorAId,
        fullName: 'Actor A',
        email: `audit-repo-a-${SUFFIX}@fyp.local`,
        globalRole: 'Project Manager',
      });
      expect(row!.project).toEqual({ title: `Audit Project A ${SUFFIX}` });
    });

    it('returns null for non-existent ID', async () => {
      const row = await auditRepository.findById(randomUUID());
      expect(row).toBeNull();
    });

    it('project: null when projectId is null', async () => {
      const row = await auditRepository.findById(row4Id);
      expect(row!.projectId).toBeNull();
      expect(row!.project).toBeNull();
    });

    it('actor: null when actorId is null', async () => {
      const row = await auditRepository.findById(row6Id);
      expect(row!.actorId).toBeNull();
      expect(row!.actor).toBeNull();
    });
  });
});
