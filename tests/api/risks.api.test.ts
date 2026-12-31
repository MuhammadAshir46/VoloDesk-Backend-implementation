/**
 * @file tests/api/risks.api.test.ts
 * @description API-level integration tests for Phase 12 PIRAE Risks module (Chunk 12-C).
 *
 * Real HTTP via Supertest against createApp() + real PostgreSQL + real Redis.
 * Spies ONLY on `publisherModule.publishRealtime` (NEVER spies on `prisma.*`
 * delegates because Prisma's JS Proxy backing target exposes `undefined` descriptors).
 *
 * COVERAGE (42 tests across 7 suites):
 *  - Auth 401 (3): missing token, malformed JWT, expired JWT
 *  - RBAC + authorize-before-validate 403 (5): TM/Viewer GET /risks, TM malformed :riskId,
 *    Viewer invalid query, PM GET /users/:userId/workload-global (12C-D4)
 *  - GET /risks (11): TS-PIRAE-21 Admin global, TS-PIRAE-27 riskType, TS-PIRAE-28 severity,
 *    TS-PIRAE-29 status, TS-PIRAE-30 taskId/affectedUserId, TS-PIRAE-32 PM non-member 403,
 *    PM member projectId 200, PM no projectId scope, PM missing projectId 404,
 *    empty result totalPages=0, invalid query 422
 *  - GET /risks/projects/:projectId (4): TS-PIRAE-22 Admin snapshot (Open first),
 *    PM member 200, PM non-member 403, missing project 404
 *  - GET /risks/:riskId (4): TS-PIRAE-23 Admin detail, TS-PIRAE-26 unknown UUID 404,
 *    TS-PIRAE-31 PM cross-project 404 (INFO_LEAK), PM member 200
 *  - PATCH /risks/:riskId/resolve (8): TS-PIRAE-24 Admin resolves + audit row + socket emit,
 *    TS-PIRAE-25 already resolved 409, PM member resolves 200, PM non-member open 404,
 *    PM non-member already-resolved 404 (membership before status), TM 403, missing UUID 404,
 *    invalid UUID 422
 *  - Option B Trends & Cross-Project Workload (7): trends default/bounds/PM/403/404,
 *    workload-global Admin happy (DONE & Archived excluded, ratio DESC), zero tasks,
 *    missing/inactive user 404 USER_NOT_FOUND, malformed userId 422
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
  type MockInstance,
} from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/core/db/prisma.js';
import * as publisherModule from '../../src/infra/redis/publisher.js';
import { PIRAE_SYSTEM_ACTOR_ID } from '../../src/modules/risks/index.js';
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
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

describe('Risks API (Real HTTP + PostgreSQL + Redis)', () => {
  let app: Express;
  let publishSpy: MockInstance<typeof publisherModule.publishRealtime>;

  // Users + tokens
  let admin: TempUser;
  let adminLogin: LoginResult;
  let pmMember: TempUser;
  let pmMemberLogin: LoginResult;
  let pmNonMember: TempUser;
  let pmNonMemberLogin: LoginResult;
  let tmUser: TempUser;
  let tmLogin: LoginResult;
  let viewer: TempUser;
  let viewerLogin: LoginResult;
  let workerUser: TempUser;
  let idleUser: TempUser;
  let inactiveUser: TempUser;

  // Resources
  let teamId = '';
  let projectAId = '';
  let projectBId = '';
  let archivedProjectId = '';
  let taskAId = '';
  let taskADoneId = '';
  let taskBId = '';
  let taskArchivedId = '';

  // Risk assessment IDs
  let riskAWorkloadOpenId = ''; // projectA, WORKLOAD, Critical, Open, affectedUser=workerUser
  let riskADelayResolvedId = ''; // projectA, DELAY, High, Resolved, task=taskAId
  let riskAPriorityOpenId = ''; // projectA, PRIORITY, Medium, Open, task=taskAId (for PM resolve)
  let riskBOpenId = ''; // projectB, DEPENDENCY, High, Open, task=taskBId (cross-project + Admin resolve)
  let riskBResolvedId = ''; // projectB, DELAY, Low, Resolved, task=taskBId (membership-before-status)

  beforeAll(async () => {
    app = createApp();
    publishSpy = vi
      .spyOn(publisherModule, 'publishRealtime')
      .mockResolvedValue(true);

    // 1. Seed users
    admin = await seedTempUser({
      globalRole: 'Administrator',
      email: `risks-api-admin-${SUFFIX}@fyp.local`,
    });
    pmMember = await seedTempUser({
      globalRole: 'Project Manager',
      email: `risks-api-pmm-${SUFFIX}@fyp.local`,
    });
    pmNonMember = await seedTempUser({
      globalRole: 'Project Manager',
      email: `risks-api-pmnm-${SUFFIX}@fyp.local`,
    });
    tmUser = await seedTempUser({
      globalRole: 'Team Member',
      email: `risks-api-tm-${SUFFIX}@fyp.local`,
    });
    viewer = await seedTempUser({
      globalRole: 'Viewer',
      email: `risks-api-vw-${SUFFIX}@fyp.local`,
    });
    workerUser = await seedTempUser({
      globalRole: 'Team Member',
      email: `risks-api-worker-${SUFFIX}@fyp.local`,
    });
    idleUser = await seedTempUser({
      globalRole: 'Team Member',
      email: `risks-api-idle-${SUFFIX}@fyp.local`,
    });
    inactiveUser = await seedTempUser({
      globalRole: 'Team Member',
      email: `risks-api-inactive-${SUFFIX}@fyp.local`,
    });

    await prisma.user.update({
      where: { id: workerUser.id },
      data: { fullName: `Worker ${SUFFIX}`, configuredCapacityHours: 40 },
    });
    await prisma.user.update({
      where: { id: inactiveUser.id },
      data: { isActive: false },
    });

    // 2. Login active HTTP callers
    [adminLogin, pmMemberLogin, pmNonMemberLogin, tmLogin, viewerLogin] =
      await Promise.all([
        loginAs(app, admin.email, admin.password),
        loginAs(app, pmMember.email, pmMember.password),
        loginAs(app, pmNonMember.email, pmNonMember.password),
        loginAs(app, tmUser.email, tmUser.password),
        loginAs(app, viewer.email, viewer.password),
      ]);

    // 3. Seed team + projects
    const team = await prisma.team.create({
      data: { name: `RisksApiTeam-${SUFFIX}` },
    });
    teamId = team.id;

    const projectA = await prisma.project.create({
      data: {
        teamId,
        title: `Alpha Project ${SUFFIX}`,
        status: 'Active',
        members: {
          create: [
            { userId: pmMember.id, role: 'Manager' },
            { userId: workerUser.id, role: 'Contributor' },
          ],
        },
      },
    });
    projectAId = projectA.id;

    const projectB = await prisma.project.create({
      data: {
        teamId,
        title: `Beta Project ${SUFFIX}`,
        status: 'Active',
        members: {
          create: [{ userId: workerUser.id, role: 'Contributor' }],
        },
      },
    });
    projectBId = projectB.id;

    const archivedProject = await prisma.project.create({
      data: {
        teamId,
        title: `Archived Project ${SUFFIX}`,
        status: 'Archived',
        members: {
          create: [{ userId: workerUser.id, role: 'Contributor' }],
        },
      },
    });
    archivedProjectId = archivedProject.id;

    // 4. Seed tasks for workload-global + risk relations
    const taskA = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: `Alpha Active Task ${SUFFIX}`,
        status: 'TODO',
        priority: 'HIGH',
        estimatedEffort: 30,
        assignees: { create: [{ userId: workerUser.id }] },
      },
    });
    taskAId = taskA.id;

    const taskADone = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: `Alpha Done Task ${SUFFIX}`,
        status: 'DONE',
        priority: 'MEDIUM',
        estimatedEffort: 20,
        assignees: { create: [{ userId: workerUser.id }] },
      },
    });
    taskADoneId = taskADone.id;

    const taskB = await prisma.task.create({
      data: {
        projectId: projectBId,
        title: `Beta Active Task ${SUFFIX}`,
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        estimatedEffort: 20,
        assignees: { create: [{ userId: workerUser.id }] },
      },
    });
    taskBId = taskB.id;

    const taskArchived = await prisma.task.create({
      data: {
        projectId: archivedProjectId,
        title: `Archived Active Task ${SUFFIX}`,
        status: 'TODO',
        priority: 'CRITICAL',
        estimatedEffort: 40,
        assignees: { create: [{ userId: workerUser.id }] },
      },
    });
    taskArchivedId = taskArchived.id;

    // 5. Seed risk assessments
    const now = new Date();
    const resolvedAt = new Date(now.getTime() - 60_000);

    const r1 = await prisma.riskAssessment.create({
      data: {
        projectId: projectAId,
        riskType: 'WORKLOAD',
        riskScore: 88,
        severity: 'Critical',
        reason: 'Worker exceeds 120% capacity',
        recommendation: 'Rebalance assigned tasks',
        status: 'Open',
        targetKey: `user:${workerUser.id}`,
        affectedUserId: workerUser.id,
        generatedAt: now,
      },
    });
    riskAWorkloadOpenId = r1.id;

    const r2 = await prisma.riskAssessment.create({
      data: {
        projectId: projectAId,
        riskType: 'DELAY',
        riskScore: 72,
        severity: 'High',
        reason: 'Schedule overrun projected',
        recommendation: 'Adjust deadline or scope',
        status: 'Resolved',
        targetKey: `task:${taskAId}`,
        taskId: taskAId,
        resolvedAt,
        generatedAt: now,
      },
    });
    riskADelayResolvedId = r2.id;

    const r3 = await prisma.riskAssessment.create({
      data: {
        projectId: projectAId,
        riskType: 'PRIORITY',
        riskScore: 55,
        severity: 'Medium',
        reason: 'High-priority task approaching due date',
        recommendation: 'Expedite completion',
        status: 'Open',
        targetKey: `task:${taskADoneId}`,
        taskId: taskADoneId,
        generatedAt: now,
      },
    });
    riskAPriorityOpenId = r3.id;

    const r4 = await prisma.riskAssessment.create({
      data: {
        projectId: projectBId,
        riskType: 'DEPENDENCY',
        riskScore: 68,
        severity: 'High',
        reason: 'Blocked by overdue prerequisite',
        recommendation: 'Unblock predecessor task',
        status: 'Open',
        targetKey: `task:${taskBId}`,
        taskId: taskBId,
        generatedAt: now,
      },
    });
    riskBOpenId = r4.id;

    const r5 = await prisma.riskAssessment.create({
      data: {
        projectId: projectBId,
        riskType: 'DELAY',
        riskScore: 35,
        severity: 'Low',
        reason: 'Minor variance detected',
        recommendation: 'Monitor weekly progress',
        status: 'Resolved',
        targetKey: `task:${taskArchivedId}`,
        resolvedAt,
        generatedAt: now,
      },
    });
    riskBResolvedId = r5.id;
  });

  beforeEach(() => {
    publishSpy.mockClear();
  });

  afterAll(async () => {
    publishSpy.mockRestore();

    if (teamId) {
      await prisma.team.delete({ where: { id: teamId } }).catch(() => undefined);
    }

    const users = [
      admin,
      pmMember,
      pmNonMember,
      tmUser,
      viewer,
      workerUser,
      idleUser,
      inactiveUser,
    ].filter(Boolean);
    await Promise.all(users.map((u) => deleteTempUser(u.id)));
  });

  // --------------------------------------------------------------------------
  // Auth 401
  // --------------------------------------------------------------------------
  describe('Authentication (401)', () => {
    it('rejects unauthenticated GET /api/v1/risks with 401', async () => {
      const res = await request(app).get('/api/v1/risks');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('rejects malformed JWT with 401', async () => {
      const res = await request(app)
        .get('/api/v1/risks')
        .set('Authorization', 'Bearer not.a.jwt');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('rejects expired JWT with 401', async () => {
      const expired = buildExpiredAccessToken(admin);
      await new Promise((resolve) => setTimeout(resolve, 15));
      const res = await request(app)
        .get('/api/v1/risks')
        .set('Authorization', `Bearer ${expired}`);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });
  });

  // --------------------------------------------------------------------------
  // RBAC & authorize-before-validate (403)
  // --------------------------------------------------------------------------
  describe('RBAC & authorize-before-validate (403)', () => {
    it('forbids Team Member on GET /api/v1/risks', async () => {
      const res = await request(app)
        .get('/api/v1/risks')
        .set(bearer(tmLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('forbids Viewer on GET /api/v1/risks', async () => {
      const res = await request(app)
        .get('/api/v1/risks')
        .set(bearer(viewerLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('returns 403 (not 422) when Team Member sends malformed :riskId', async () => {
      const res = await request(app)
        .get('/api/v1/risks/not-a-uuid')
        .set(bearer(tmLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('returns 403 (not 422) when Viewer sends invalid query params', async () => {
      const res = await request(app)
        .get('/api/v1/risks?page=0')
        .set(bearer(viewerLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('forbids Project Manager on GET /api/v1/risks/users/:userId/workload-global (12C-D4)', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/users/${workerUser.id}/workload-global`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });
  });

  // --------------------------------------------------------------------------
  // GET /api/v1/risks
  // --------------------------------------------------------------------------
  describe('GET /api/v1/risks (LIST + E-028 scope + filters)', () => {
    it('TS-PIRAE-21: Admin lists risks globally with pagination meta & DTO shape', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&page=1&limit=2`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });

      const sample = res.body.data[0];
      expect(sample.generatedAt).toMatch(ISO_UTC_REGEX);
      expect(sample).toHaveProperty('projectTitle');
      expect(sample).toHaveProperty('riskType');
      expect(sample).toHaveProperty('severity');
      expect(sample).toHaveProperty('status');
    });

    it('TS-PIRAE-27: filters by riskType=WORKLOAD', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&riskType=WORKLOAD`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(riskAWorkloadOpenId);
    });

    it('TS-PIRAE-28: filters by severity=Critical', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&severity=Critical`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(riskAWorkloadOpenId);
    });

    it('TS-PIRAE-29: filters by status=Open', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&status=Open`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(2);
      for (const item of res.body.data) {
        expect(item.status).toBe('Open');
      }
    });

    it('TS-PIRAE-30: filters by taskId and affectedUserId', async () => {
      const byTask = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&taskId=${taskAId}`)
        .set(bearer(adminLogin.accessToken));
      expect(byTask.status).toBe(200);
      expect(byTask.body.data).toHaveLength(1);
      expect(byTask.body.data[0].id).toBe(riskADelayResolvedId);

      const byUser = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&affectedUserId=${workerUser.id}`)
        .set(bearer(adminLogin.accessToken));
      expect(byUser.status).toBe(200);
      expect(byUser.body.data).toHaveLength(1);
      expect(byUser.body.data[0].id).toBe(riskAWorkloadOpenId);
    });

    it('TS-PIRAE-32: forbids PM requesting non-member ?projectId=', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectBId}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('allows PM requesting member ?projectId=', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(3);
    });

    it('scopes PM without ?projectId= strictly to member projects', async () => {
      const res = await request(app)
        .get('/api/v1/risks?limit=100')
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(200);
      const ids = res.body.data.map((r: { id: string }) => r.id);
      expect(ids).toContain(riskAWorkloadOpenId);
      expect(ids).not.toContain(riskBOpenId);
      expect(ids).not.toContain(riskBResolvedId);
    });

    it('returns empty list for PM with zero project memberships', async () => {
      const res = await request(app)
        .get('/api/v1/risks')
        .set(bearer(pmNonMemberLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
    });

    it('returns 404 PROJECT_NOT_FOUND when PM requests nonexistent ?projectId=', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${randomUUID()}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
    });

    it('returns empty data array and totalPages=0 when no risks match', async () => {
      const res = await request(app)
        .get(`/api/v1/risks?projectId=${projectAId}&taskId=${randomUUID()}`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
    });

    it('returns 422 VALIDATION_ERROR on invalid query params', async () => {
      const badPage = await request(app)
        .get('/api/v1/risks?page=0')
        .set(bearer(adminLogin.accessToken));
      expect(badPage.status).toBe(422);

      const badLimit = await request(app)
        .get('/api/v1/risks?limit=101')
        .set(bearer(adminLogin.accessToken));
      expect(badLimit.status).toBe(422);

      const badType = await request(app)
        .get('/api/v1/risks?riskType=UNKNOWN')
        .set(bearer(adminLogin.accessToken));
      expect(badType.status).toBe(422);
    });
  });

  // --------------------------------------------------------------------------
  // GET /api/v1/risks/projects/:projectId
  // --------------------------------------------------------------------------
  describe('GET /api/v1/risks/projects/:projectId', () => {
    it('TS-PIRAE-22: Admin retrieves latest snapshot ordered Open first', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.data[0].status).toBe('Open');
      expect(res.body.data[res.body.data.length - 1].status).toBe('Resolved');
    });

    it('allows member PM to fetch project snapshot', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
    });

    it('forbids non-member PM with 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/projects/${projectBId}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('returns 404 PROJECT_NOT_FOUND for nonexistent project', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/projects/${randomUUID()}`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
    });
  });

  // --------------------------------------------------------------------------
  // GET /api/v1/risks/:riskId
  // --------------------------------------------------------------------------
  describe('GET /api/v1/risks/:riskId', () => {
    it('TS-PIRAE-23: Admin retrieves cross-project risk detail', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/${riskBOpenId}`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(riskBOpenId);
      expect(res.body.data.projectId).toBe(projectBId);
      expect(res.body.data.taskTitle).toContain('Beta Active Task');
    });

    it('TS-PIRAE-26: returns 404 RISK_NOT_FOUND for unknown UUID', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/${randomUUID()}`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RISK_NOT_FOUND');
    });

    it('TS-PIRAE-31: returns 404 RISK_NOT_FOUND (INFO_LEAK) for PM cross-project risk', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/${riskBOpenId}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RISK_NOT_FOUND');
    });

    it('allows member PM to fetch risk detail in member project', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/${riskAWorkloadOpenId}`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(riskAWorkloadOpenId);
      expect(res.body.data.affectedUserName).toBe(`Worker ${SUFFIX}`);
    });
  });

  // --------------------------------------------------------------------------
  // PATCH /api/v1/risks/:riskId/resolve
  // --------------------------------------------------------------------------
  describe('PATCH /api/v1/risks/:riskId/resolve', () => {
    it('returns 404 RISK_NOT_FOUND for non-member PM on open cross-project risk (12C-D3)', async () => {
      const res = await request(app)
        .patch(`/api/v1/risks/${riskBOpenId}/resolve`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RISK_NOT_FOUND');
      expect(publishSpy).not.toHaveBeenCalled();
    });

    it('returns 404 (not 409) for non-member PM on already-resolved cross-project risk', async () => {
      const res = await request(app)
        .patch(`/api/v1/risks/${riskBResolvedId}/resolve`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RISK_NOT_FOUND');
    });

    it('forbids Team Member from resolving a risk', async () => {
      const res = await request(app)
        .patch(`/api/v1/risks/${riskBOpenId}/resolve`)
        .set(bearer(tmLogin.accessToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('TS-PIRAE-24: Admin resolves open risk, writes audit row, emits strict 3-key risk.updated', async () => {
      const correlationId = randomUUID();
      const res = await request(app)
        .patch(`/api/v1/risks/${riskBOpenId}/resolve`)
        .set(bearer(adminLogin.accessToken))
        .set('x-correlation-id', correlationId);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(riskBOpenId);
      expect(res.body.data.status).toBe('Resolved');
      expect(res.body.data.resolvedAt).toMatch(ISO_UTC_REGEX);

      // Verify audit log persisted inside transaction
      const auditRow = await prisma.auditLog.findFirst({
        where: {
          entityType: 'RiskAssessment',
          entityId: riskBOpenId,
          action: 'UPDATE',
        },
        orderBy: { timestamp: 'desc' },
      });
      expect(auditRow).not.toBeNull();
      expect(auditRow?.actorId).toBe(admin.id);
      expect(auditRow?.projectId).toBe(projectBId);
      expect(auditRow?.newValues).toMatchObject({ status: 'Resolved' });

      // Verify strict 3-key realtime event emitted post-commit
      expect(publishSpy).toHaveBeenCalledTimes(1);
      const [eventName, roomProjectId, actorId, payload, rooms] =
        publishSpy.mock.calls[0]!;
      expect(eventName).toBe('risk.updated');
      expect(roomProjectId).toBe(projectBId);
      expect(actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
      expect(rooms).toEqual([`project:${projectBId}`]);
      expect(Object.keys(payload as object).sort()).toEqual([
        'resolvedAt',
        'riskId',
        'status',
      ]);
      expect(payload).toEqual({
        riskId: riskBOpenId,
        status: 'Resolved',
        resolvedAt: res.body.data.resolvedAt,
      });
    });

    it('TS-PIRAE-25: returns 409 RISK_ALREADY_RESOLVED when resolving twice', async () => {
      const res = await request(app)
        .patch(`/api/v1/risks/${riskBOpenId}/resolve`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('RISK_ALREADY_RESOLVED');
      expect(publishSpy).not.toHaveBeenCalled();
    });

    it('allows member PM to resolve an open risk in member project', async () => {
      const res = await request(app)
        .patch(`/api/v1/risks/${riskAPriorityOpenId}/resolve`)
        .set(bearer(pmMemberLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('Resolved');
      expect(publishSpy).toHaveBeenCalledTimes(1);
    });

    it('returns 404 RISK_NOT_FOUND for unknown UUID', async () => {
      const res = await request(app)
        .patch(`/api/v1/risks/${randomUUID()}/resolve`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RISK_NOT_FOUND');
    });

    it('returns 422 VALIDATION_ERROR for malformed :riskId', async () => {
      const res = await request(app)
        .patch('/api/v1/risks/bad-uuid/resolve')
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(422);
    });
  });

  // --------------------------------------------------------------------------
  // Option B: Trends & Cross-Project Workload
  // --------------------------------------------------------------------------
  describe('Option B Enhancements — Trends & Cross-Project Workload', () => {
    it('GET /projects/:projectId/trends returns default 30+1 UTC daily buckets with all 8 fields', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}/trends`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data.projectId).toBe(projectAId);
      expect(res.body.data.days).toBe(30);
      expect(res.body.data.buckets).toHaveLength(31);

      const last = res.body.data.buckets[res.body.data.buckets.length - 1];
      expect(last.date).toMatch(DATE_ONLY_REGEX);
      expect(Object.keys(last).sort()).toEqual([
        'avgScore',
        'criticalCount',
        'date',
        'highCount',
        'lowCount',
        'mediumCount',
        'openCount',
        'resolvedCount',
      ]);
      expect(last.openCount + last.resolvedCount).toBe(3);
      expect(last.criticalCount).toBe(1);
    });

    it('GET /projects/:projectId/trends enforces days bounds (7, 90 ok; 6, 91 → 422)', async () => {
      const ok7 = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}/trends?days=7`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(ok7.status).toBe(200);
      expect(ok7.body.data.buckets).toHaveLength(8);

      const ok90 = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}/trends?days=90`)
        .set(bearer(adminLogin.accessToken));
      expect(ok90.status).toBe(200);
      expect(ok90.body.data.buckets).toHaveLength(91);

      const low = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}/trends?days=6`)
        .set(bearer(adminLogin.accessToken));
      expect(low.status).toBe(422);

      const high = await request(app)
        .get(`/api/v1/risks/projects/${projectAId}/trends?days=91`)
        .set(bearer(adminLogin.accessToken));
      expect(high.status).toBe(422);
    });

    it('GET /projects/:projectId/trends forbids non-member PM and 404s missing project', async () => {
      const forbidden = await request(app)
        .get(`/api/v1/risks/projects/${projectBId}/trends`)
        .set(bearer(pmMemberLogin.accessToken));
      expect(forbidden.status).toBe(403);
      expect(forbidden.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');

      const missing = await request(app)
        .get(`/api/v1/risks/projects/${randomUUID()}/trends`)
        .set(bearer(adminLogin.accessToken));
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('PROJECT_NOT_FOUND');
    });

    it('GET /users/:userId/workload-global aggregates active non-archived projects sorted ratio DESC', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/users/${workerUser.id}/workload-global`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        userId: workerUser.id,
        fullName: `Worker ${SUFFIX}`,
        weeklyCapacityHours: 40,
        totalAssignedHours: 50,
        globalRatio: 1.25,
        severity: 'Critical',
        projects: [
          {
            projectId: projectAId,
            projectTitle: `Alpha Project ${SUFFIX}`,
            activeTaskCount: 1,
            assignedHours: 30,
            ratio: 0.75,
          },
          {
            projectId: projectBId,
            projectTitle: `Beta Project ${SUFFIX}`,
            activeTaskCount: 1,
            assignedHours: 20,
            ratio: 0.5,
          },
        ],
      });
    });

    it('GET /users/:userId/workload-global returns severity=null for active user with zero tasks', async () => {
      const res = await request(app)
        .get(`/api/v1/risks/users/${idleUser.id}/workload-global`)
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(200);
      expect(res.body.data.totalAssignedHours).toBe(0);
      expect(res.body.data.globalRatio).toBe(0);
      expect(res.body.data.severity).toBeNull();
      expect(res.body.data.projects).toEqual([]);
    });

    it('GET /users/:userId/workload-global returns 404 USER_NOT_FOUND for missing or inactive user', async () => {
      const missing = await request(app)
        .get(`/api/v1/risks/users/${randomUUID()}/workload-global`)
        .set(bearer(adminLogin.accessToken));
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('USER_NOT_FOUND');
      expect(missing.body.error.message).toBe('User not found or inactive');

      const inactive = await request(app)
        .get(`/api/v1/risks/users/${inactiveUser.id}/workload-global`)
        .set(bearer(adminLogin.accessToken));
      expect(inactive.status).toBe(404);
      expect(inactive.body.error.code).toBe('USER_NOT_FOUND');
      expect(inactive.body.error.message).toBe('User not found or inactive');
    });

    it('GET /users/:userId/workload-global returns 422 for malformed :userId', async () => {
      const res = await request(app)
        .get('/api/v1/risks/users/not-a-uuid/workload-global')
        .set(bearer(adminLogin.accessToken));

      expect(res.status).toBe(422);
    });
  });
});
