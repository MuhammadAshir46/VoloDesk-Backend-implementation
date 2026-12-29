/**
 * @file tests/api/audit.api.test.ts
 * @description API-level tests for Phase 11 Audit module (Chunk 11-D).
 *
 * Real HTTP via Supertest against createApp() + real PostgreSQL + real Redis.
 * ZERO vi.mock.
 *
 * COVERAGE (34 tests across 6 suites):
 *  - Auth 401 (4): missing token (list + detail), malformed JWT, expired JWT
 *  - RBAC + middleware order 403 (6): Team Member / Viewer → 403; authorize before validate
 *  - E-028 LIST (6): Admin global, PM project scope, PM non-member (403), missing project (404),
 *    PM self scope, self-scope override ignored
 *  - E-028 DETAIL + INFO_LEAK (8): Admin any, missing row (404), PM member (200),
 *    PM cross-project (404), PM null-project other (404), PM null-project self (200),
 *    deleted-project row (Admin 200 + D4 redaction, PM 404)
 *  - Validation 422 (5): malformed auditId, page=0, limit=101, invalid action, from > to
 *  - Pagination, Filters & Retention (5): distinct pages, empty totalPages=0,
 *    combined AND filters, from/to inclusive range, 11-month-old row readable
 *
 * TEST ISOLATION: audit_logs rows persist (append-only trigger blocks DELETE).
 * Rows tagged with unique TEST_ENTITY_TYPE per run — assertions scope by this.
 *
 * CLEANUP: projects hard-delete (FK-less project_id), team hard-delete,
 * users soft-delete via deleteTempUser (hard-delete triggers append-only).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/core/db/prisma.js';
import {
  seedTempUser,
  deleteTempUser,
  loginAs,
  bearer,
  buildExpiredAccessToken,
  type TempUser,
  type LoginResult,
} from '../helpers/auth-test-helpers.js';

const SUFFIX = randomUUID().slice(0, 8);
const TEST_ENTITY_TYPE = `AuditApiTest-${SUFFIX}`;
const FIXED_TS_2 = new Date('2026-12-25T11:00:00.000Z');
const FIXED_TS_3 = new Date('2026-12-25T12:00:00.000Z');
const ELEVEN_MONTHS_AGO = new Date(Date.now() - 11 * 30 * 24 * 60 * 60 * 1000);
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('Audit API (Real HTTP + PostgreSQL)', () => {
  let app: Express;

  // Users + tokens
  let admin: TempUser;
  let adminLogin: LoginResult;
  let pmMember: TempUser;
  let pmMemberLogin: LoginResult;
  let pmNonMember: TempUser;
  let pmNonMemberLogin: LoginResult;
  let otherPm: TempUser;
  let tmContributor: TempUser;
  let tmContributorLogin: LoginResult;
  let viewer: TempUser;
  let viewerLogin: LoginResult;

  // Resources
  let teamId = '';
  let projectAId = '';
  let projectBId = '';
  let deletedProjectId = '';

  // Row IDs (mapping matches D4 fixture spec)
  let r1Id = ''; // pmMember + projectA + CREATE + 11mo ago
  let r2Id = ''; // pmMember + projectA + CREATE + TS2
  let r3Id = ''; // pmMember + projectA + UPDATE + TS3
  let r4Id = ''; // otherPm + projectB + DELETE + TS3
  let r5Id = ''; // pmMember + null + CREATE + TS3
  let r6Id = ''; // otherPm + null + CREATE + TS3
  let r7Id = ''; // admin + deletedProjectId + CREATE + TS3 + password key
  let r8Id = ''; // tmContributor + projectA + CREATE + TS3

  beforeAll(async () => {
    app = createApp();

    // 1. Seed 6 users
    admin = await seedTempUser({
      globalRole: 'Administrator',
      email: `audit-api-admin-${SUFFIX}@fyp.local`,
    });
    pmMember = await seedTempUser({
      globalRole: 'Project Manager',
      email: `audit-api-pmm-${SUFFIX}@fyp.local`,
    });
    pmNonMember = await seedTempUser({
      globalRole: 'Project Manager',
      email: `audit-api-pmnm-${SUFFIX}@fyp.local`,
    });
    otherPm = await seedTempUser({
      globalRole: 'Project Manager',
      email: `audit-api-opm-${SUFFIX}@fyp.local`,
    });
    tmContributor = await seedTempUser({
      globalRole: 'Team Member',
      email: `audit-api-tm-${SUFFIX}@fyp.local`,
    });
    viewer = await seedTempUser({
      globalRole: 'Viewer',
      email: `audit-api-vw-${SUFFIX}@fyp.local`,
    });

    // 2. Login active HTTP callers
    [
      adminLogin,
      pmMemberLogin,
      pmNonMemberLogin,
      tmContributorLogin,
      viewerLogin,
    ] = await Promise.all([
      loginAs(app, admin.email, admin.password),
      loginAs(app, pmMember.email, pmMember.password),
      loginAs(app, pmNonMember.email, pmNonMember.password),
      loginAs(app, tmContributor.email, tmContributor.password),
      loginAs(app, viewer.email, viewer.password),
    ]);

    // 3. Team + 2 projects with memberships
    const team = await prisma.team.create({
      data: { name: `Audit API Team ${SUFFIX}` },
    });
    teamId = team.id;

    const [projectA, projectB] = await Promise.all([
      prisma.project.create({
        data: {
          teamId,
          title: `Audit API Project A ${SUFFIX}`,
          status: 'Active',
          priority: 'HIGH',
          members: {
            create: [
              { userId: pmMember.id, role: 'Manager' },
              { userId: tmContributor.id, role: 'Contributor' },
            ],
          },
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `Audit API Project B ${SUFFIX}`,
          status: 'Active',
          priority: 'LOW',
          members: {
            create: [
              { userId: pmNonMember.id, role: 'Manager' },
              { userId: otherPm.id, role: 'Manager' },
            ],
          },
        },
      }),
    ]);
    projectAId = projectA.id;
    projectBId = projectB.id;
    deletedProjectId = randomUUID();

    // 4. Seed 8 audit rows
    const [r1, r2, r3, r4, r5, r6, r7, r8] = await Promise.all([
      prisma.auditLog.create({
        data: {
          actorId: pmMember.id,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: { title: 'old row' },
          correlationId: randomUUID(),
          projectId: projectAId,
          timestamp: ELEVEN_MONTHS_AGO,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: pmMember.id,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectAId,
          timestamp: FIXED_TS_2,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: pmMember.id,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'UPDATE',
          oldValues: {},
          newValues: {},
          correlationId: randomUUID(),
          projectId: projectAId,
          timestamp: FIXED_TS_3,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: otherPm.id,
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
          actorId: pmMember.id,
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
          actorId: otherPm.id,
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
          actorId: admin.id,
          entityType: TEST_ENTITY_TYPE,
          entityId: randomUUID(),
          action: 'CREATE',
          oldValues: {},
          newValues: { password: 'secret123', visible: 'ok' },
          correlationId: randomUUID(),
          projectId: deletedProjectId,
          timestamp: FIXED_TS_3,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: tmContributor.id,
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
    r1Id = r1.id;
    r2Id = r2.id;
    r3Id = r3.id;
    r4Id = r4.id;
    r5Id = r5.id;
    r6Id = r6.id;
    r7Id = r7.id;
    r8Id = r8.id;
  }, 120_000);

  afterAll(async () => {
    const projectIds = [projectAId, projectBId].filter(Boolean);
    if (projectIds.length > 0) {
      await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
    }
    if (teamId) {
      await prisma.team.delete({ where: { id: teamId } });
    }
    for (const u of [
      admin,
      pmMember,
      pmNonMember,
      otherPm,
      tmContributor,
      viewer,
    ]) {
      if (u) {
        await deleteTempUser(u.id);
      }
    }
  }, 60_000);

  // ============================================================
  // SUITE 1 — Authentication (401) — 4 tests
  // ============================================================
  describe('Authentication (401)', () => {
    it('list without token → 401 UNAUTHORIZED', async () => {
      const res = await request(app).get('/api/v1/audit');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('detail without token → 401 UNAUTHORIZED', async () => {
      const res = await request(app).get(`/api/v1/audit/${r1Id}`);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('list with malformed JWT → 401 TOKEN_INVALID', async () => {
      const res = await request(app)
        .get('/api/v1/audit')
        .set(bearer('not-a-valid-jwt'));
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });

    it('detail with expired JWT → 401 TOKEN_EXPIRED', async () => {
      const expiredToken = buildExpiredAccessToken({
        id: admin.id,
        email: admin.email,
        globalRole: admin.globalRole,
      });
      // Ensure 1ms expiry has elapsed before dispatching request
      await new Promise((resolve) => setTimeout(resolve, 10));
      const res = await request(app)
        .get(`/api/v1/audit/${r1Id}`)
        .set(bearer(expiredToken));
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });
  });

  // ============================================================
  // SUITE 2 — RBAC + Middleware Order (403) — 6 tests
  // ============================================================
  describe('RBAC & Middleware Order (403)', () => {
    it('TS-AUD-09: Team Member list → 403 AUTHZ_FORBIDDEN', async () => {
      const res = await request(app)
        .get('/api/v1/audit')
        .set(bearer(tmContributorLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('TS-AUD-09: Team Member detail → 403 AUTHZ_FORBIDDEN', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r1Id}`)
        .set(bearer(tmContributorLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('TS-AUD-10: Viewer list → 403 AUTHZ_FORBIDDEN', async () => {
      const res = await request(app)
        .get('/api/v1/audit')
        .set(bearer(viewerLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('TS-AUD-10: Viewer detail → 403 AUTHZ_FORBIDDEN', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r1Id}`)
        .set(bearer(viewerLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('middleware order: Team Member + malformed auditId → 403 AUTHZ_FORBIDDEN (NOT 422)', async () => {
      // Proves authorize runs BEFORE validate — if validate ran first, this would be 422
      const res = await request(app)
        .get('/api/v1/audit/not-a-uuid')
        .set(bearer(tmContributorLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('middleware order: Viewer + invalid query (page=0) → 403 AUTHZ_FORBIDDEN (NOT 422)', async () => {
      const res = await request(app)
        .get('/api/v1/audit?page=0&limit=999')
        .set(bearer(viewerLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });
  });

  // ============================================================
  // SUITE 3 — E-028 LIST (GET /api/v1/audit) — 6 tests
  // ============================================================
  describe('E-028 LIST (GET /api/v1/audit)', () => {
    it('TS-AUD-01 + TS-AUD-04: Admin global → 200, all 8 rows, DTO shape, meta, correlationId', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(8);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 8,
        totalPages: 1,
      });
      for (const row of res.body.data) {
        expect(row.correlationId).toBeTruthy();
        expect(row.correlationId.length).toBeGreaterThan(0);
        expect(row.timestamp).toMatch(ISO_UTC_REGEX);
        expect(row).toHaveProperty('id');
        expect(row).toHaveProperty('actorId');
        expect(row).toHaveProperty('action');
        expect(row).toHaveProperty('entityType');
        expect(row).toHaveProperty('entityId');
        expect(row).toHaveProperty('projectId');
        expect(row).toHaveProperty('projectTitle');
      }
    });

    it('TS-AUD-12: PM member + ?projectId=projectA → 200, 4 rows (scoped)', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}&projectId=${projectAId}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(4); // r1, r2, r3, r8
      const ids = res.body.data.map((r: { id: string }) => r.id);
      expect(ids).toContain(r1Id);
      expect(ids).toContain(r2Id);
      expect(ids).toContain(r3Id);
      expect(ids).toContain(r8Id);
    });

    it('TS-AUD-11: PM non-member + ?projectId=projectA → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?projectId=${projectAId}`)
        .set(bearer(pmNonMemberLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('PM + non-existent ?projectId → 404 PROJECT_NOT_FOUND', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?projectId=${randomUUID()}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
    });

    it('TS-AUD-13: PM without projectId → self scope (4 rows, every row.actorId === pmMember.id)', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(4); // r1, r2, r3, r5
      for (const row of res.body.data) {
        expect(row.actorId).toBe(pmMember.id);
      }
    });

    it('TS-AUD-13b: PM self scope ignores ?actorId= override (still own rows)', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}&actorId=${otherPm.id}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(4);
      for (const row of res.body.data) {
        expect(row.actorId).toBe(pmMember.id);
      }
    });
  });

  // ============================================================
  // SUITE 4 — E-028 DETAIL & INFO_LEAK — 8 tests
  // ============================================================
  describe('E-028 DETAIL & INFO_LEAK (GET /api/v1/audit/:auditId)', () => {
    it('TS-AUD-02: Admin fetches any row → 200 with full DTO + projectTitle', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r1Id}`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(r1Id);
      expect(res.body.data.projectId).toBe(projectAId);
      expect(res.body.data.projectTitle).toBe(`Audit API Project A ${SUFFIX}`);
      expect(res.body.data.timestamp).toMatch(ISO_UTC_REGEX);
    });

    it('TS-AUD-03: missing UUID → 404 AUDIT_NOT_FOUND', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${randomUUID()}`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUDIT_NOT_FOUND');
    });

    it('PM member fetches projectA row → 200', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r1Id}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(r1Id);
    });

    it('TS-AUD-14a: PM member fetches projectB row → 404 AUDIT_NOT_FOUND (INFO_LEAK)', async () => {
      // pmMember is NOT a member of projectB — must NOT leak row existence
      const res = await request(app)
        .get(`/api/v1/audit/${r4Id}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUDIT_NOT_FOUND');
    });

    it('TS-AUD-14b: PM member fetches null-project otherPm row → 404 AUDIT_NOT_FOUND', async () => {
      // row.projectId is null; row.actorId !== pmMember — must NOT leak
      const res = await request(app)
        .get(`/api/v1/audit/${r6Id}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUDIT_NOT_FOUND');
    });

    it('PM member fetches own null-project row → 200', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r5Id}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(r5Id);
      expect(res.body.data.projectId).toBeNull();
      expect(res.body.data.projectTitle).toBeNull();
    });

    it('Deleted-project row: Admin 200 (projectTitle: null + D4 password redacted)', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r7Id}`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data.projectId).toBe(deletedProjectId);
      expect(res.body.data.projectTitle).toBeNull();
      // D4 read-time sanitization
      expect(res.body.data.newValues.password).toBe('[REDACTED]');
      expect(res.body.data.newValues.visible).toBe('ok');
    });

    it('Deleted-project row: PM member fetches → 404 AUDIT_NOT_FOUND', async () => {
      // findMember(deletedProjectId, pmMemberId) → null → 404 INFO_LEAK
      const res = await request(app)
        .get(`/api/v1/audit/${r7Id}`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('AUDIT_NOT_FOUND');
    });
  });

  // ============================================================
  // SUITE 5 — Validation (422) — 5 tests
  // ============================================================
  describe('Validation (422)', () => {
    it('malformed auditId → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/v1/audit/not-a-uuid')
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('page=0 → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/v1/audit?page=0')
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('limit=101 → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/v1/audit?limit=101')
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('invalid action filter → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/v1/audit?action=INVALID_ACTION')
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('from > to → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/v1/audit?from=2026-12-26T00:00:00.000Z&to=2026-12-25T00:00:00.000Z')
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // ============================================================
  // SUITE 6 — Pagination, Filters, Retention — 5 tests
  // ============================================================
  describe('Pagination, Filters & Retention', () => {
    it('TS-AUD-06: page 1 vs page 2 (limit=3) returns distinct rows', async () => {
      const page1 = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}&page=1&limit=3`)
        .set(bearer(adminLogin.accessToken));
      const page2 = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}&page=2&limit=3`)
        .set(bearer(adminLogin.accessToken));
      expect(page1.status).toBe(200);
      expect(page2.status).toBe(200);
      expect(page1.body.meta.total).toBe(8);
      expect(page1.body.meta.totalPages).toBe(3);
      expect(page1.body.data).toHaveLength(3);
      expect(page2.body.data).toHaveLength(3);
      const page1Ids = new Set(page1.body.data.map((r: { id: string }) => r.id));
      for (const row of page2.body.data) {
        expect(page1Ids.has(row.id)).toBe(false);
      }
    });

    it('empty result → meta.totalPages === 0', async () => {
      const res = await request(app)
        .get(`/api/v1/audit?entityType=Nonexistent-${SUFFIX}`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
    });

    it('TS-AUD-05: combined filters (entityType + actorId + action) — AND semantics', async () => {
      // pmMember's CREATE rows: r1, r2, r5 = 3
      const res = await request(app)
        .get(`/api/v1/audit?entityType=${TEST_ENTITY_TYPE}&actorId=${pmMember.id}&action=CREATE`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(3);
    });

    it('TS-AUD-05: from/to inclusive date range', async () => {
      // Rows with timestamp === FIXED_TS_3: r3, r4, r5, r6, r7, r8 = 6
      const res = await request(app)
        .get(
          `/api/v1/audit?entityType=${TEST_ENTITY_TYPE}&from=${FIXED_TS_3.toISOString()}&to=${FIXED_TS_3.toISOString()}`,
        )
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(6);
    });

    it('TS-AUD-15: 11-month-old row readable by Admin', async () => {
      const res = await request(app)
        .get(`/api/v1/audit/${r1Id}`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(r1Id);
      const ts = new Date(res.body.data.timestamp);
      const monthsAgo = (Date.now() - ts.getTime()) / (30 * 24 * 60 * 60 * 1000);
      expect(monthsAgo).toBeGreaterThan(10);
      expect(monthsAgo).toBeLessThan(12);
    });
  });
});
