/**
 * @file tests/unit/audit/audit.service.test.ts
 * @description Real-PostgreSQL tests for audit.service.ts (Phase 11-C).
 *
 * Zero vi.mock — matches codebase convention (grep found 0 vi.mock calls in tests/).
 * Real DB queries against audit_logs, projects, project_members, users.
 *
 * TEST ISOLATION: audit_logs rows CANNOT be deleted (append-only trigger).
 * Rows accumulate permanently across runs. Solution: unique entityType prefix
 * per run (TEST_ENTITY_TYPE) — assertions filter by this.
 *
 * CLEANUP:
 *  - test users → soft-delete via deleteTempUser (hard-delete triggers append-only)
 *  - test projects → hard-delete (FK-less project_id — D1 amendment)
 *  - test team → track + hard-delete
 *  - audit_logs rows → NOT cleaned (append-only)
 *
 * COVERAGE (18 tests):
 *  - LIST: Admin global (2), PM project+member (1), PM project+non-member (403),
 *    PM project+missing (404), PM self (1), pagination totalPages (1),
 *    empty results totalPages=0 (1) — 8 tests
 *  - DETAIL: Admin any (1), PM project+member (1), PM project+non-member (404),
 *    PM self+null-project (1), PM self+null-project+other-actor (404),
 *    missing row (404) — 6 tests
 *  - Defensive: Team Member direct call → 403 (2), Viewer direct call → 403 (2) — 4 tests
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import { deleteTempUser } from '../../helpers/auth-test-helpers.js';
import { auditService } from '../../../src/modules/audit/audit.service.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import { NotFoundError, ForbiddenError } from '../../../src/core/errors/AppError.js';
import type { ListAuditQuery } from '../../../src/modules/audit/audit.validation.js';
import type { ServiceContext } from '../../../src/modules/audit/audit.service.js';

const SUFFIX = randomUUID().slice(0, 8);
const TEST_ENTITY_TYPE = `AuditServiceTest-${SUFFIX}`;
const FIXED_TS_1 = new Date('2026-12-25T10:00:00.000Z');
const FIXED_TS_2 = new Date('2026-12-25T11:00:00.000Z');
const FIXED_TS_3 = new Date('2026-12-25T12:00:00.000Z');

function buildQuery(overrides: Partial<ListAuditQuery> = {}): ListAuditQuery {
  return { page: 1, limit: 20, ...overrides };
}

function adminCtx(userId: string): ServiceContext {
  return { actorId: userId, actorGlobalRole: 'Administrator' };
}

function pmCtx(userId: string): ServiceContext {
  return { actorId: userId, actorGlobalRole: 'Project Manager' };
}

async function expectError(
  promise: Promise<unknown>,
  ErrorClass: typeof NotFoundError | typeof ForbiddenError,
  code: string,
  statusCode: number,
): Promise<void> {
  await expect(promise).rejects.toSatisfy((err: unknown) => {
    expect(err).toBeInstanceOf(ErrorClass);
    expect(err).toMatchObject({ code, statusCode });
    return true;
  });
}

describe('audit.service (Real PostgreSQL)', () => {
  const createdUserIds: string[] = [];
  let adminId = '';
  let pmMemberId = '';
  let pmNonMemberId = '';
  let otherPmId = '';
  let teamMemberId = '';
  let viewerId = '';
  let teamId = '';
  let projectMemberId = '';
  let projectOtherId = '';

  let row1Id = ''; // pmMember + projectMember + CREATE + TS1
  let row2Id = ''; // otherPm + projectMember + UPDATE + TS2
  let row3Id = ''; // pmMember + projectOther + DELETE + TS3
  let row4Id = ''; // pmMember + null project + CREATE + TS3
  let row5Id = ''; // otherPm + null project + CREATE + TS3
  let row6Id = ''; // admin + projectMember + CREATE + TS3

  beforeAll(async () => {
    const [admin, pmMember, pmNonMember, otherPm, teamMember, viewer] =
      await Promise.all([
        prisma.user.create({
          data: {
            email: `audit-svc-admin-${SUFFIX}@fyp.local`,
            passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
            fullName: 'Admin',
            globalRole: 'Administrator',
            configuredCapacityHours: 40,
            isActive: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `audit-svc-pmm-${SUFFIX}@fyp.local`,
            passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
            fullName: 'PM Member',
            globalRole: 'Project Manager',
            configuredCapacityHours: 40,
            isActive: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `audit-svc-pmnm-${SUFFIX}@fyp.local`,
            passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
            fullName: 'PM Non-Member',
            globalRole: 'Project Manager',
            configuredCapacityHours: 40,
            isActive: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `audit-svc-opm-${SUFFIX}@fyp.local`,
            passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
            fullName: 'Other PM',
            globalRole: 'Project Manager',
            configuredCapacityHours: 40,
            isActive: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `audit-svc-tm-${SUFFIX}@fyp.local`,
            passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
            fullName: 'Team Member',
            globalRole: 'Team Member',
            configuredCapacityHours: 40,
            isActive: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `audit-svc-vw-${SUFFIX}@fyp.local`,
            passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
            fullName: 'Viewer',
            globalRole: 'Viewer',
            configuredCapacityHours: 40,
            isActive: true,
          },
        }),
      ]);
    adminId = admin.id;
    pmMemberId = pmMember.id;
    pmNonMemberId = pmNonMember.id;
    otherPmId = otherPm.id;
    teamMemberId = teamMember.id;
    viewerId = viewer.id;
    createdUserIds.push(
      adminId,
      pmMemberId,
      pmNonMemberId,
      otherPmId,
      teamMemberId,
      viewerId,
    );

    const team = await prisma.team.create({
      data: { name: `Audit Service Team ${SUFFIX}` },
    });
    teamId = team.id;

    const [projMember, projOther] = await Promise.all([
      prisma.project.create({
        data: {
          teamId: team.id,
          title: `Audit Service Project Member ${SUFFIX}`,
          status: 'Active',
          priority: 'HIGH',
          members: { create: [{ userId: pmMemberId, role: 'Manager' }] },
        },
      }),
      prisma.project.create({
        data: {
          teamId: team.id,
          title: `Audit Service Project Other ${SUFFIX}`,
          status: 'Active',
          priority: 'LOW',
          members: { create: [{ userId: otherPmId, role: 'Manager' }] },
        },
      }),
    ]);
    projectMemberId = projMember.id;
    projectOtherId = projOther.id;

    const [r1, r2, r3, r4, r5, r6] = await Promise.all([
      prisma.auditLog.create({
        data: {
          actorId: pmMemberId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectMemberId,
          timestamp: FIXED_TS_1,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: otherPmId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'UPDATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectMemberId,
          timestamp: FIXED_TS_2,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: pmMemberId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'DELETE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectOtherId,
          timestamp: FIXED_TS_3,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: pmMemberId,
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
          actorId: otherPmId,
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
          actorId: adminId,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectMemberId,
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
    const projectIds = [projectMemberId, projectOtherId].filter(Boolean);
    if (projectIds.length > 0) {
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    }
    if (teamId) {
      await prisma.team.delete({ where: { id: teamId } });
    }
    for (const id of createdUserIds) {
      await deleteTempUser(id);
    }
  }, 30_000);

  describe('list — E-028 scope resolution', () => {
    it('Administrator → global scope (all 6 rows)', async () => {
      const { rows, meta } = await auditService.list(
        adminCtx(adminId),
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      expect(meta.total).toBe(6);
      expect(rows).toHaveLength(6);
    });

    it('Administrator with projectId filter narrows (repo passes through)', async () => {
      const { meta } = await auditService.list(
        adminCtx(adminId),
        buildQuery({ entityType: TEST_ENTITY_TYPE, projectId: projectMemberId }),
      );
      expect(meta.total).toBe(3); // rows 1, 2, 6
    });

    it('PM + projectId + member → project scope (rows in that project)', async () => {
      const { rows, meta } = await auditService.list(
        pmCtx(pmMemberId),
        buildQuery({ entityType: TEST_ENTITY_TYPE, projectId: projectMemberId }),
      );
      expect(meta.total).toBe(3); // rows 1, 2, 6
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(row1Id);
      expect(ids).toContain(row2Id);
      expect(ids).toContain(row6Id);
      expect(ids).not.toContain(row3Id);
    });

    it('PM + projectId + non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      await expectError(
        auditService.list(
          pmCtx(pmNonMemberId),
          buildQuery({ entityType: TEST_ENTITY_TYPE, projectId: projectMemberId }),
        ),
        ForbiddenError,
        ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
        403,
      );
    });

    it('PM + non-existent projectId → 404 PROJECT_NOT_FOUND', async () => {
      await expectError(
        auditService.list(
          pmCtx(pmMemberId),
          buildQuery({ entityType: TEST_ENTITY_TYPE, projectId: randomUUID() }),
        ),
        NotFoundError,
        ERROR_CODES.PROJECT_NOT_FOUND,
        404,
      );
    });

    it('PM without projectId → self scope (only own actions)', async () => {
      const { rows, meta } = await auditService.list(
        pmCtx(pmMemberId),
        buildQuery({ entityType: TEST_ENTITY_TYPE }),
      );
      expect(meta.total).toBe(3); // rows 1, 3, 4
      rows.forEach((r) => expect(r.actorId).toBe(pmMemberId));
    });

    it('pagination meta.totalPages computed correctly', async () => {
      const { meta } = await auditService.list(
        adminCtx(adminId),
        buildQuery({ entityType: TEST_ENTITY_TYPE, page: 1, limit: 2 }),
      );
      expect(meta.total).toBe(6);
      expect(meta.totalPages).toBe(3);
    });

    it('empty results → totalPages === 0', async () => {
      const { rows, meta } = await auditService.list(
        adminCtx(adminId),
        buildQuery({ entityType: `Nonexistent-${SUFFIX}` }),
      );
      expect(rows).toHaveLength(0);
      expect(meta.total).toBe(0);
      expect(meta.totalPages).toBe(0);
    });
  });

  describe('getById — E-028 DETAIL scope', () => {
    it('Administrator → any row returns DTO', async () => {
      const dto = await auditService.getById(adminCtx(adminId), row3Id);
      expect(dto.id).toBe(row3Id);
    });

    it('PM + row.projectId + member → DTO', async () => {
      const dto = await auditService.getById(pmCtx(pmMemberId), row1Id);
      expect(dto.id).toBe(row1Id);
    });

    it('PM + row.projectId + non-member → 404 AUDIT_NOT_FOUND (INFO_LEAK)', async () => {
      await expectError(
        auditService.getById(pmCtx(pmNonMemberId), row1Id),
        NotFoundError,
        ERROR_CODES.AUDIT_NOT_FOUND,
        404,
      );
    });

    it('PM + row.projectId === null + self actor → DTO', async () => {
      const dto = await auditService.getById(pmCtx(pmMemberId), row4Id);
      expect(dto.id).toBe(row4Id);
    });

    it('PM + row.projectId === null + other actor → 404 AUDIT_NOT_FOUND', async () => {
      await expectError(
        auditService.getById(pmCtx(pmMemberId), row5Id),
        NotFoundError,
        ERROR_CODES.AUDIT_NOT_FOUND,
        404,
      );
    });

    it('missing row → 404 AUDIT_NOT_FOUND', async () => {
      await expectError(
        auditService.getById(adminCtx(adminId), randomUUID()),
        NotFoundError,
        ERROR_CODES.AUDIT_NOT_FOUND,
        404,
      );
    });
  });

  describe('defensive role checks (direct service call)', () => {
    it('Team Member → 403 AUTHZ_FORBIDDEN on list', async () => {
      await expectError(
        auditService.list(
          { actorId: teamMemberId, actorGlobalRole: 'Team Member' },
          buildQuery({ entityType: TEST_ENTITY_TYPE }),
        ),
        ForbiddenError,
        ERROR_CODES.AUTHZ_FORBIDDEN,
        403,
      );
    });

    it('Viewer → 403 AUTHZ_FORBIDDEN on list', async () => {
      await expectError(
        auditService.list(
          { actorId: viewerId, actorGlobalRole: 'Viewer' },
          buildQuery({ entityType: TEST_ENTITY_TYPE }),
        ),
        ForbiddenError,
        ERROR_CODES.AUTHZ_FORBIDDEN,
        403,
      );
    });

    it('Team Member → 403 AUTHZ_FORBIDDEN on getById', async () => {
      await expectError(
        auditService.getById(
          { actorId: teamMemberId, actorGlobalRole: 'Team Member' },
          row1Id,
        ),
        ForbiddenError,
        ERROR_CODES.AUTHZ_FORBIDDEN,
        403,
      );
    });

    it('Viewer → 403 AUTHZ_FORBIDDEN on getById', async () => {
      await expectError(
        auditService.getById(
          { actorId: viewerId, actorGlobalRole: 'Viewer' },
          row1Id,
        ),
        ForbiddenError,
        ERROR_CODES.AUTHZ_FORBIDDEN,
        403,
      );
    });
  });
});
