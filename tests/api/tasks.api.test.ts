/**
 * @file tests/api/tasks.api.test.ts
 * @description HTTP API integration tests for the Tasks module (Chunk 4E).
 *
 * Executes against the real Express app (via Supertest), real PostgreSQL 16,
 * real Redis 7, real bcrypt cost-12 auth, real JWT verification, and real
 * append-only audit triggers. Zero mocks, zero stubs, zero skipped tests.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/core/db/prisma.js';
import { ERROR_CODES } from '../../src/core/errors/codes.js';
import { seedTempUser, deleteTempUser, loginAs, bearer } from '../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  addTeamMember,
  cleanupTeams,
  seedTempProject,
  addProjectMember,
  cleanupProjects,
} from '../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../helpers/task-test-helpers.js';
import {
  createCommentEventCollector,
  type CommentEventCollector,
} from './helpers/comments-events.helper.js';
import { REALTIME_EVENTS, userRoom } from '../../shared/socket.contract.js';

interface SubtaskDTO {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

interface TaskDTO {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  dueDate: string | null;
  startDate: string | null;
  estimatedEffort: number;
  subtasks: SubtaskDTO[];
  assigneeIds: string[];
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TaskHistoryItemDTO {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  oldValues: unknown;
  newValues: unknown;
  timestamp: string;
  correlationId: string;
}

interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('Tasks API — integration (Chunk 4E)', () => {
  let app: Express;

  let adminId: string;
  let adminToken: string;
  let pmId: string;
  let pmToken: string;
  let tmId: string;
  let tmToken: string;
  let viewerId: string;
  let viewerToken: string;
  let outsiderId: string;
  let outsiderToken: string;

  // Shared isolated fixtures seeded in beforeAll
  let mainTeamId: string;
  let mainProjectId: string;
  let pmManagedProjectId: string;
  let tmManagerProjectId: string;
  let tmViewerProjectId: string;

  const apiCreatedTaskIds: string[] = [];

  beforeAll(async () => {
    app = createApp();

    const admin = await seedTempUser({ globalRole: 'Administrator' });
    adminId = admin.id;
    const adminLogin = await loginAs(app, admin.email, admin.password);
    adminToken = adminLogin.accessToken;

    const pm = await seedTempUser({ globalRole: 'Project Manager' });
    pmId = pm.id;
    const pmLogin = await loginAs(app, pm.email, pm.password);
    pmToken = pmLogin.accessToken;

    const tm = await seedTempUser({ globalRole: 'Team Member' });
    tmId = tm.id;
    const tmLogin = await loginAs(app, tm.email, tm.password);
    tmToken = tmLogin.accessToken;

    const viewer = await seedTempUser({ globalRole: 'Viewer' });
    viewerId = viewer.id;
    const viewerLogin = await loginAs(app, viewer.email, viewer.password);
    viewerToken = viewerLogin.accessToken;

    const outsider = await seedTempUser({ globalRole: 'Team Member' });
    outsiderId = outsider.id;
    const outsiderLogin = await loginAs(app, outsider.email, outsider.password);
    outsiderToken = outsiderLogin.accessToken;

    // mainTeam: admin is Admin-Assigned; PM, TM, Viewer are Members; outsider is NOT in team
    const mainTeam = await seedTempTeam(adminId);
    mainTeamId = mainTeam.id;
    await addTeamMember(mainTeamId, pmId, 'Member', adminId);
    await addTeamMember(mainTeamId, tmId, 'Member', adminId);
    await addTeamMember(mainTeamId, viewerId, 'Member', adminId);

    // mainProject: admin=Manager, pm=Contributor, tm=Contributor, viewer=Viewer; outsider=non-member
    const mainProject = await seedTempProject(mainTeamId, adminId);
    mainProjectId = mainProject.id;
    await addProjectMember(mainProjectId, pmId, 'Contributor');
    await addProjectMember(mainProjectId, tmId, 'Contributor');
    await addProjectMember(mainProjectId, viewerId, 'Viewer');

    // pmManagedProject: pm=Manager (for DELETE allowed case & admin bypass tests)
    const pmManaged = await seedTempProject(mainTeamId, pmId);
    pmManagedProjectId = pmManaged.id;

    // tmManagerProject: tm=Manager at project level (verifies DELETE still rejects global Team Member)
    const tmManager = await seedTempProject(mainTeamId, tmId);
    tmManagerProjectId = tmManager.id;

    // tmViewerProject: admin=Manager, tm=Viewer (verifies requireProjectContributor rejects Viewer project role)
    const tmViewer = await seedTempProject(mainTeamId, adminId);
    tmViewerProjectId = tmViewer.id;
    await addProjectMember(tmViewerProjectId, tmId, 'Viewer');
  }, 60_000);

  afterAll(async () => {
    for (const tid of [...apiCreatedTaskIds].reverse()) {
      try {
        await prisma.task.delete({ where: { id: tid } });
      } catch {
        // Already deleted — ok
      }
    }
    apiCreatedTaskIds.length = 0;

    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();

    await deleteTempUser(adminId);
    await deleteTempUser(pmId);
    await deleteTempUser(tmId);
    await deleteTempUser(viewerId);
    await deleteTempUser(outsiderId);
  }, 30_000);

  // ==========================================================================
  // 1. POST /api/v1/projects/:projectId/tasks — create
  // ==========================================================================
  describe('POST /api/v1/projects/:projectId/tasks — create', () => {
    it('Manager (Admin) creates task with full fields & assignees → 201; audit row', async () => {
      const title = `Full Task ${randomUUID().slice(0, 8)}`;
      const dueDate = '2027-07-01T17:00:00.000Z';
      const startDate = '2027-06-01T09:00:00.000Z';

      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({
          title,
          description: 'Implement auth hardening',
          status: 'IN_PROGRESS',
          priority: 'HIGH',
          dueDate,
          startDate,
          estimatedEffort: 12.5,
          assigneeIds: [tmId, pmId],
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const data = res.body.data as TaskDTO;
      apiCreatedTaskIds.push(data.id);

      expect(data.id).toMatch(UUID_REGEX);
      expect(data.projectId).toBe(mainProjectId);
      expect(data.title).toBe(title);
      expect(data.description).toBe('Implement auth hardening');
      expect(data.status).toBe('IN_PROGRESS');
      expect(data.priority).toBe('HIGH');
      expect(data.dueDate).toBe(dueDate);
      expect(data.startDate).toBe(startDate);
      expect(data.estimatedEffort).toBe(12.5);
      expect(data.subtasks).toEqual([]);
      expect(data.assigneeIds.sort()).toEqual([pmId, tmId].sort());
      expect(data.completedAt).toBeNull();
      expect(typeof data.createdAt).toBe('string');
      expect(typeof data.updatedAt).toBe('string');

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: data.id, entityType: 'Task', action: 'CREATE' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(adminId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
    }, 20_000);

    it('Contributor (Team Member) creates task with minimal payload → 201 with Zod defaults', async () => {
      const title = `Minimal TM Task ${randomUUID().slice(0, 8)}`;
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(tmToken))
        .send({ title });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const data = res.body.data as TaskDTO;
      apiCreatedTaskIds.push(data.id);

      expect(data.title).toBe(title);
      expect(data.description).toBeNull();
      expect(data.status).toBe('TODO');
      expect(data.priority).toBe('MEDIUM');
      expect(data.estimatedEffort).toBe(0);
      expect(data.subtasks).toEqual([]);
      expect(data.assigneeIds).toEqual([]);
      expect(data.completedAt).toBeNull();
    }, 20_000);

    it('PM (Contributor on mainProject) creates task → 201', async () => {
      const title = `PM Task ${randomUUID().slice(0, 8)}`;
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(pmToken))
        .send({ title, priority: 'CRITICAL' });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const data = res.body.data as TaskDTO;
      apiCreatedTaskIds.push(data.id);
      expect(data.priority).toBe('CRITICAL');
    }, 20_000);

    it("creating task with status 'DONE' populates completedAt timestamp → 201", async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(tmToken))
        .send({
          title: `Done On Create ${randomUUID().slice(0, 8)}`,
          status: 'DONE',
        });

      expect(res.status).toBe(201);
      const data = res.body.data as TaskDTO;
      apiCreatedTaskIds.push(data.id);

      expect(data.status).toBe('DONE');
      expect(typeof data.completedAt).toBe('string');
      expect(data.completedAt).not.toBeNull();
    }, 20_000);

    it('global Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(viewerToken))
        .send({ title: 'Viewer Blocked Task' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('Team Member holding Viewer project role → 403 AUTHZ_FORBIDDEN (requireProjectContributor)', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${tmViewerProjectId}/tasks`)
        .set(bearer(tmToken))
        .send({ title: 'Project Viewer Blocked' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('non-member (outsider) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(outsiderToken))
        .send({ title: 'Outsider Blocked' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('unauthenticated request → 401 UNAUTHORIZED', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .send({ title: 'No Auth Task' });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    }, 20_000);

    it('invalid body (missing title, estimatedEffort > 1000, unknown field) → 422 VALIDATION_ERROR', async () => {
      const missingTitle = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(tmToken))
        .send({ description: 'No title' });
      expect(missingTitle.status).toBe(422);
      expect(missingTitle.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const badEffort = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(tmToken))
        .send({ title: 'Too Big', estimatedEffort: 1001 });
      expect(badEffort.status).toBe(422);
      expect(badEffort.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const unknownField = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(tmToken))
        .send({ title: 'Strict Check', extraField: true });
      expect(unknownField.status).toBe(422);
      expect(unknownField.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('nonexistent projectId → 404 PROJECT_NOT_FOUND', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${randomUUID()}/tasks`)
        .set(bearer(adminToken))
        .send({ title: 'Orphan Project Task' });

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.PROJECT_NOT_FOUND);
    }, 20_000);

    it('archived project → 409 PROJECT_ARCHIVED', async () => {
      const archived = await seedTempProject(mainTeamId, adminId);
      await prisma.project.update({
        where: { id: archived.id },
        data: { status: 'Archived' },
      });

      const res = await request(app)
        .post(`/api/v1/projects/${archived.id}/tasks`)
        .set(bearer(adminToken))
        .send({ title: 'Cannot Create In Archived' });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    }, 20_000);

    it('assigneeIds containing non-project-member → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({
          title: 'Invalid Assignee Task',
          assigneeIds: [outsiderId],
        });

      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);
  });

  // ==========================================================================
  // 2. GET /api/v1/projects/:projectId/tasks — list
  // ==========================================================================
  describe('GET /api/v1/projects/:projectId/tasks — list', () => {
    it('project member (Team Member) lists tasks with pagination meta → 200', async () => {
      const project = await seedTempProject(mainTeamId, adminId);
      await addProjectMember(project.id, tmId, 'Contributor');
      const t1 = await seedTempTask(project.id, adminId);
      const t2 = await seedTempTask(project.id, adminId);

      const res = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const rows = res.body.data as TaskDTO[];
      const meta = res.body.meta as PaginationMeta;
      expect(rows.map((r) => r.id).sort()).toEqual([t1.id, t2.id].sort());
      expect(meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    }, 20_000);

    it('project Viewer can list project tasks → 200', async () => {
      const project = await seedTempProject(mainTeamId, adminId);
      await addProjectMember(project.id, viewerId, 'Viewer');
      const task = await seedTempTask(project.id, adminId);

      const res = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks`)
        .set(bearer(viewerToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect((res.body.data as TaskDTO[]).map((t) => t.id)).toContain(task.id);
    }, 20_000);

    it('Administrator bypasses membership on unjoined project → 200', async () => {
      const task = await seedTempTask(pmManagedProjectId, pmId);

      const res = await request(app)
        .get(`/api/v1/projects/${pmManagedProjectId}/tasks`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect((res.body.data as TaskDTO[]).map((t) => t.id)).toContain(task.id);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('filter by status returns matching tasks only → 200', async () => {
      const project = await seedTempProject(mainTeamId, adminId);
      const todo = await seedTempTask(project.id, adminId, { status: 'TODO' });
      const prog = await seedTempTask(project.id, adminId, {
        status: 'IN_PROGRESS',
      });

      const res = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks?status=IN_PROGRESS`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const rows = res.body.data as TaskDTO[];
      expect(rows.map((t) => t.id)).toEqual([prog.id]);
      expect(rows.map((t) => t.id)).not.toContain(todo.id);
    }, 20_000);

    it('filter by priority returns matching tasks only → 200', async () => {
      const project = await seedTempProject(mainTeamId, adminId);
      const low = await seedTempTask(project.id, adminId, { priority: 'LOW' });
      const crit = await seedTempTask(project.id, adminId, {
        priority: 'CRITICAL',
      });

      const res = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks?priority=CRITICAL`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const rows = res.body.data as TaskDTO[];
      expect(rows.map((t) => t.id)).toEqual([crit.id]);
      expect(rows.map((t) => t.id)).not.toContain(low.id);
    }, 20_000);

    it('filter by assigneeId returns tasks assigned to that user only → 200', async () => {
      const project = await seedTempProject(mainTeamId, adminId);
      await addProjectMember(project.id, tmId, 'Contributor');
      const assigned = await seedTempTask(project.id, adminId, {
        assigneeIds: [tmId],
      });
      const unassigned = await seedTempTask(project.id, adminId);

      const res = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks?assigneeId=${tmId}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const rows = res.body.data as TaskDTO[];
      expect(rows.map((t) => t.id)).toEqual([assigned.id]);
      expect(rows.map((t) => t.id)).not.toContain(unassigned.id);
    }, 20_000);

    it('pagination (?page=1&limit=2) slices results; invalid query (?page=0) → 422', async () => {
      const project = await seedTempProject(mainTeamId, adminId);
      await seedTempTask(project.id, adminId);
      await seedTempTask(project.id, adminId);
      await seedTempTask(project.id, adminId);

      const okRes = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks?page=1&limit=2`)
        .set(bearer(adminToken));

      expect(okRes.status).toBe(200);
      expect((okRes.body.data as TaskDTO[]).length).toBe(2);
      expect(okRes.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });

      const badRes = await request(app)
        .get(`/api/v1/projects/${project.id}/tasks?page=0`)
        .set(bearer(adminToken));
      expect(badRes.status).toBe(422);
      expect(badRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);
  });

  // ==========================================================================
  // 3. GET /api/v1/tasks/:taskId — get one
  // ==========================================================================
  describe('GET /api/v1/tasks/:taskId — get one', () => {
    it('project member retrieves task → 200 with complete 14-field TaskDTO', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        description: 'Detailed spec',
        priority: 'HIGH',
        estimatedEffort: 8,
        assigneeIds: [tmId],
      });

      const res = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data as TaskDTO;
      expect(data.id).toBe(task.id);
      expect(data.projectId).toBe(mainProjectId);
      expect(data.title).toBe(task.title);
      expect(data.description).toBe('Detailed spec');
      expect(data.status).toBe('TODO');
      expect(data.priority).toBe('HIGH');
      expect(data.dueDate).toBeNull();
      expect(data.startDate).toBeNull();
      expect(data.estimatedEffort).toBe(8);
      expect(data.subtasks).toEqual([]);
      expect(data.assigneeIds).toEqual([tmId]);
      expect(data.completedAt).toBeNull();
      expect(typeof data.createdAt).toBe('string');
      expect(typeof data.updatedAt).toBe('string');
    }, 20_000);

    it('project Viewer retrieves task → 200', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(viewerToken));

      expect(res.status).toBe(200);
      expect((res.body.data as TaskDTO).id).toBe(task.id);
    }, 20_000);

    it('Administrator bypasses membership on unjoined project task → 200', async () => {
      const task = await seedTempTask(pmManagedProjectId, pmId);

      const res = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect((res.body.data as TaskDTO).id).toBe(task.id);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('invalid UUID → 422 VALIDATION_ERROR', async () => {
      const res = await request(app).get('/api/v1/tasks/not-a-uuid').set(bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app).get(`/api/v1/tasks/${randomUUID()}`).set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 4. PATCH /api/v1/tasks/:taskId — update
  // ==========================================================================
  describe('PATCH /api/v1/tasks/:taskId — update', () => {
    it('Contributor updates title, priority, dates, and effort → 200; audit diff', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        title: 'Original Title',
        priority: 'LOW',
        estimatedEffort: 4,
      });

      const dueDate = '2027-08-15T12:00:00.000Z';
      const startDate = '2027-08-01T09:00:00.000Z';

      const res = await request(app).patch(`/api/v1/tasks/${task.id}`).set(bearer(tmToken)).send({
        title: 'Updated Title',
        description: 'Refined scope',
        priority: 'CRITICAL',
        dueDate,
        startDate,
        estimatedEffort: 16,
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data as TaskDTO;
      expect(data.title).toBe('Updated Title');
      expect(data.description).toBe('Refined scope');
      expect(data.priority).toBe('CRITICAL');
      expect(data.dueDate).toBe(dueDate);
      expect(data.startDate).toBe(startDate);
      expect(data.estimatedEffort).toBe(16);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
        orderBy: { timestamp: 'desc' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(tmId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);

      const oldVals = audit?.oldValues as Record<string, unknown>;
      const newVals = audit?.newValues as Record<string, unknown>;
      expect(oldVals.title).toBe('Original Title');
      expect(oldVals.priority).toBe('LOW');
      expect(newVals.title).toBe('Updated Title');
      expect(newVals.priority).toBe('CRITICAL');
    }, 20_000);

    it('Administrator updates task on unjoined project (bypass) → 200', async () => {
      const task = await seedTempTask(pmManagedProjectId, pmId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(adminToken))
        .send({ title: 'Admin Override Title' });

      expect(res.status).toBe(200);
      expect((res.body.data as TaskDTO).title).toBe('Admin Override Title');
    }, 20_000);

    it("updating status to 'DONE' via PATCH sets completedAt → 200", async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'IN_PROGRESS',
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(tmToken))
        .send({ status: 'DONE' });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.status).toBe('DONE');
      expect(typeof data.completedAt).toBe('string');
      expect(data.completedAt).not.toBeNull();
    }, 20_000);

    it("reopening a 'DONE' task via PATCH clears completedAt to null → 200", async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'DONE',
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(tmToken))
        .send({ status: 'TODO' });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.status).toBe('TODO');
      expect(data.completedAt).toBeNull();
    }, 20_000);

    it('no-op update (identical values) → 200; writes NO new audit row', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        title: 'Same Title',
        priority: 'MEDIUM',
      });

      const beforeCount = await prisma.auditLog.count({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(tmToken))
        .send({ title: 'Same Title', priority: 'MEDIUM' });

      expect(res.status).toBe(200);
      expect((res.body.data as TaskDTO).title).toBe('Same Title');

      const afterCount = await prisma.auditLog.count({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });
      expect(afterCount).toBe(beforeCount);
    }, 20_000);

    it('global Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(viewerToken))
        .send({ title: 'Viewer Blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('Team Member with Viewer project role → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(tmViewerProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(tmToken))
        .send({ title: 'Project Viewer Blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(outsiderToken))
        .send({ title: 'Outsider Blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('empty body {} → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(tmToken))
        .send({});

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app)
        .patch(`/api/v1/tasks/${randomUUID()}`)
        .set(bearer(adminToken))
        .send({ title: 'Missing Task' });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 5. DELETE /api/v1/tasks/:taskId — hard delete (A1)
  // ==========================================================================
  describe('DELETE /api/v1/tasks/:taskId — hard delete', () => {
    it('Admin hard-deletes task → 200; DB row & assignees removed; DELETE audit row written', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        assigneeIds: [tmId],
      });

      const res = await request(app).delete(`/api/v1/tasks/${task.id}`).set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeNull();

      const deletedTask = await prisma.task.findUnique({
        where: { id: task.id },
      });
      expect(deletedTask).toBeNull();

      const remainingAssignees = await prisma.taskAssignee.count({
        where: { taskId: task.id },
      });
      expect(remainingAssignees).toBe(0);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: task.id, entityType: 'Task', action: 'DELETE' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(adminId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
    }, 20_000);

    it('PM who holds Manager project role hard-deletes task → 200', async () => {
      const task = await seedTempTask(pmManagedProjectId, pmId);

      const res = await request(app).delete(`/api/v1/tasks/${task.id}`).set(bearer(pmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeNull();

      const row = await prisma.task.findUnique({ where: { id: task.id } });
      expect(row).toBeNull();
    }, 20_000);

    it('PM who is only Contributor on project → 403 AUTHZ_FORBIDDEN (requireProjectManager)', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app).delete(`/api/v1/tasks/${task.id}`).set(bearer(pmToken));

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('Team Member (even with Manager project role) → 403 AUTHZ_FORBIDDEN (SRS §4.2 refines, never expands)', async () => {
      const task = await seedTempTask(tmManagerProjectId, tmId);

      const res = await request(app).delete(`/api/v1/tasks/${task.id}`).set(bearer(tmToken));

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('non-member PM → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const task = await seedTempTask(tmManagerProjectId, tmId);

      const res = await request(app).delete(`/api/v1/tasks/${task.id}`).set(bearer(pmToken));

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app)
        .delete(`/api/v1/tasks/${randomUUID()}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 6. PATCH /api/v1/tasks/:taskId/status — status transition (D1)
  // ==========================================================================
  describe('PATCH /api/v1/tasks/:taskId/status — status transition', () => {
    it('Contributor transitions TODO → IN_PROGRESS → 200; completedAt remains null; audit row', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'TODO',
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(tmToken))
        .send({ status: 'IN_PROGRESS' });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.status).toBe('IN_PROGRESS');
      expect(data.completedAt).toBeNull();

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
        orderBy: { timestamp: 'desc' },
      });
      expect(audit).not.toBeNull();
      expect((audit?.oldValues as Record<string, unknown>).status).toBe('TODO');
      expect((audit?.newValues as Record<string, unknown>).status).toBe('IN_PROGRESS');
    }, 20_000);

    it('Contributor transitions IN_PROGRESS → DONE → 200 (D1 Sprint 6 no gate); completedAt populated', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'IN_PROGRESS',
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(tmToken))
        .send({ status: 'DONE' });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.status).toBe('DONE');
      expect(typeof data.completedAt).toBe('string');
      expect(data.completedAt).not.toBeNull();
    }, 20_000);

    it('Contributor reopens DONE → TODO → 200; completedAt cleared to null', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'DONE',
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(tmToken))
        .send({ status: 'TODO' });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.status).toBe('TODO');
      expect(data.completedAt).toBeNull();
    }, 20_000);

    it('no-op transition (TODO → TODO) → 200; NO new audit row', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'TODO',
      });

      const beforeCount = await prisma.auditLog.count({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(tmToken))
        .send({ status: 'TODO' });

      expect(res.status).toBe(200);
      expect((res.body.data as TaskDTO).status).toBe('TODO');

      const afterCount = await prisma.auditLog.count({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });
      expect(afterCount).toBe(beforeCount);
    }, 20_000);

    it('Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(viewerToken))
        .send({ status: 'IN_PROGRESS' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it("invalid status 'Blocked' → 422 VALIDATION_ERROR", async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(tmToken))
        .send({ status: 'Blocked' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);
  });

  // ==========================================================================
  // 7. POST /api/v1/tasks/:taskId/assignees — assign
  // ==========================================================================
  describe('POST /api/v1/tasks/:taskId/assignees — assign', () => {
    it('Contributor assigns project member → 200; assigneeIds updated; TaskAssignee CREATE audit row', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/assignees`)
        .set(bearer(tmToken))
        .send({ userId: pmId });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect((res.body.data as TaskDTO).assigneeIds).toContain(pmId);

      const audit = await prisma.auditLog.findFirst({
        where: {
          entityId: task.id,
          entityType: 'TaskAssignee',
          action: 'CREATE',
        },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(tmId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
    }, 20_000);

    it('duplicate assignment → 409 TASK_ALREADY_ASSIGNED', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        assigneeIds: [tmId],
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/assignees`)
        .set(bearer(tmToken))
        .send({ userId: tmId });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_ALREADY_ASSIGNED);
    }, 20_000);

    it('assigning non-project-member (outsider) → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/assignees`)
        .set(bearer(tmToken))
        .send({ userId: outsiderId });

      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('assigning inactive user → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);
      const inactiveUser = await seedTempUser({ globalRole: 'Team Member' });

      try {
        await addProjectMember(mainProjectId, inactiveUser.id, 'Contributor');
        await prisma.user.update({
          where: { id: inactiveUser.id },
          data: { isActive: false },
        });

        const res = await request(app)
          .post(`/api/v1/tasks/${task.id}/assignees`)
          .set(bearer(adminToken))
          .send({ userId: inactiveUser.id });

        expect(res.status).toBe(422);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      } finally {
        await deleteTempUser(inactiveUser.id);
      }
    }, 20_000);

    it('Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/assignees`)
        .set(bearer(viewerToken))
        .send({ userId: tmId });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('invalid userId UUID → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/assignees`)
        .set(bearer(tmToken))
        .send({ userId: 'not-a-uuid' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${randomUUID()}/assignees`)
        .set(bearer(adminToken))
        .send({ userId: tmId });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 8. DELETE /api/v1/tasks/:taskId/assignees/:userId — unassign
  // ==========================================================================
  describe('DELETE /api/v1/tasks/:taskId/assignees/:userId — unassign', () => {
    it('Contributor unassigns user → 200; assigneeIds updated; TaskAssignee DELETE audit row', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        assigneeIds: [tmId, pmId],
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${task.id}/assignees/${pmId}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect((res.body.data as TaskDTO).assigneeIds).toEqual([tmId]);

      const audit = await prisma.auditLog.findFirst({
        where: {
          entityId: task.id,
          entityType: 'TaskAssignee',
          action: 'DELETE',
        },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(tmId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
    }, 20_000);

    it('unassigning user who is not assigned → 404 TASK_NOT_ASSIGNED', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .delete(`/api/v1/tasks/${task.id}/assignees/${tmId}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_ASSIGNED);
    }, 20_000);

    it('Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        assigneeIds: [tmId],
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${task.id}/assignees/${tmId}`)
        .set(bearer(viewerToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('invalid userId UUID param → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .delete(`/api/v1/tasks/${task.id}/assignees/not-a-uuid`)
        .set(bearer(tmToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);
  });

  // ==========================================================================
  // 9. POST /api/v1/tasks/:taskId/subtasks — add subtask
  // ==========================================================================
  describe('POST /api/v1/tasks/:taskId/subtasks — add subtask', () => {
    it('Contributor adds subtask → 200; generates UUID id & createdAt, done defaults false; audit row', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ title: 'Write integration assertions' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data as TaskDTO;
      expect(data.subtasks.length).toBe(1);
      expect(data.subtasks[0]?.id).toMatch(UUID_REGEX);
      expect(data.subtasks[0]?.title).toBe('Write integration assertions');
      expect(data.subtasks[0]?.done).toBe(false);
      expect(typeof data.subtasks[0]?.createdAt).toBe('string');

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.correlationId).toMatch(UUID_REGEX);
    }, 20_000);

    it('appending a second subtask preserves the first → 200', async () => {
      const firstId = randomUUID();
      const task = await seedTempTask(mainProjectId, adminId, {
        subtasks: [
          {
            id: firstId,
            title: 'First step',
            done: true,
            createdAt: new Date().toISOString(),
          },
        ],
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ title: 'Second step', done: false });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.subtasks.length).toBe(2);
      expect(data.subtasks[0]?.id).toBe(firstId);
      expect(data.subtasks[1]?.title).toBe('Second step');
    }, 20_000);

    it('Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(viewerToken))
        .send({ title: 'Viewer Blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('blank title → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ title: '   ' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);
  });

  // ==========================================================================
  // 10. PATCH /api/v1/tasks/:taskId/subtasks — update subtask (D2)
  // ==========================================================================
  describe('PATCH /api/v1/tasks/:taskId/subtasks — update subtask', () => {
    it('Contributor toggles done and renames target subtask without disturbing siblings → 200', async () => {
      const sub1 = {
        id: randomUUID(),
        title: 'Subtask 1',
        done: false,
        createdAt: new Date().toISOString(),
      };
      const sub2 = {
        id: randomUUID(),
        title: 'Subtask 2',
        done: false,
        createdAt: new Date().toISOString(),
      };
      const task = await seedTempTask(mainProjectId, adminId, {
        subtasks: [sub1, sub2],
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ subtaskId: sub1.id, title: 'Subtask 1 Done', done: true });

      expect(res.status).toBe(200);
      const data = res.body.data as TaskDTO;
      expect(data.subtasks.length).toBe(2);
      expect(data.subtasks[0]?.title).toBe('Subtask 1 Done');
      expect(data.subtasks[0]?.done).toBe(true);
      expect(data.subtasks[1]?.title).toBe('Subtask 2');
      expect(data.subtasks[1]?.done).toBe(false);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });
      expect(audit).not.toBeNull();
    }, 20_000);

    it('no-op subtask update (unchanged title & done) → 200; NO new audit row', async () => {
      const sub = {
        id: randomUUID(),
        title: 'Unchanged',
        done: true,
        createdAt: new Date().toISOString(),
      };
      const task = await seedTempTask(mainProjectId, adminId, {
        subtasks: [sub],
      });

      const beforeCount = await prisma.auditLog.count({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ subtaskId: sub.id, title: 'Unchanged', done: true });

      expect(res.status).toBe(200);

      const afterCount = await prisma.auditLog.count({
        where: { entityId: task.id, entityType: 'Task', action: 'UPDATE' },
      });
      expect(afterCount).toBe(beforeCount);
    }, 20_000);

    it('nonexistent subtaskId → 404 TASK_SUBTASK_INVALID', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ subtaskId: randomUUID(), done: true });

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_SUBTASK_INVALID);
    }, 20_000);

    it('missing both title and done → 422 VALIDATION_ERROR', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(tmToken))
        .send({ subtaskId: randomUUID() });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/subtasks`)
        .set(bearer(viewerToken))
        .send({ subtaskId: randomUUID(), done: true });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);
  });

  // ==========================================================================
  // 11. GET /api/v1/tasks/:taskId/history — audit history
  // ==========================================================================
  describe('GET /api/v1/tasks/:taskId/history — audit history', () => {
    it('project Viewer retrieves Task & TaskAssignee audit history newest-first → 200', async () => {
      const createRes = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({ title: `History Task ${randomUUID().slice(0, 8)}` });
      expect(createRes.status).toBe(201);
      const taskId = (createRes.body.data as TaskDTO).id;
      apiCreatedTaskIds.push(taskId);

      const patchRes = await request(app)
        .patch(`/api/v1/tasks/${taskId}`)
        .set(bearer(tmToken))
        .send({ priority: 'HIGH' });
      expect(patchRes.status).toBe(200);

      const assignRes = await request(app)
        .post(`/api/v1/tasks/${taskId}/assignees`)
        .set(bearer(tmToken))
        .send({ userId: tmId });
      expect(assignRes.status).toBe(200);

      const histRes = await request(app)
        .get(`/api/v1/tasks/${taskId}/history`)
        .set(bearer(viewerToken));

      expect(histRes.status).toBe(200);
      expect(histRes.body.success).toBe(true);

      const rows = histRes.body.data as TaskHistoryItemDTO[];
      const meta = histRes.body.meta as PaginationMeta;
      expect(rows.length).toBe(3);
      expect(meta).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });

      // Newest-first ordering: TaskAssignee CREATE → Task UPDATE → Task CREATE
      expect(rows[0]?.entityType).toBe('TaskAssignee');
      expect(rows[0]?.action).toBe('CREATE');
      expect(rows[1]?.entityType).toBe('Task');
      expect(rows[1]?.action).toBe('UPDATE');
      expect(rows[2]?.entityType).toBe('Task');
      expect(rows[2]?.action).toBe('CREATE');

      for (const entry of rows) {
        expect(entry.id).toMatch(UUID_REGEX);
        expect(entry.correlationId).toMatch(UUID_REGEX);
        expect(typeof entry.timestamp).toBe('string');
      }
    }, 20_000);

    it('supports pagination (?page=1&limit=2) → 200', async () => {
      const createRes = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({ title: `Paginated Hist ${randomUUID().slice(0, 8)}` });
      const taskId = (createRes.body.data as TaskDTO).id;
      apiCreatedTaskIds.push(taskId);

      await request(app)
        .patch(`/api/v1/tasks/${taskId}`)
        .set(bearer(tmToken))
        .send({ priority: 'LOW' });

      await request(app)
        .patch(`/api/v1/tasks/${taskId}/status`)
        .set(bearer(tmToken))
        .send({ status: 'IN_PROGRESS' });

      const res = await request(app)
        .get(`/api/v1/tasks/${taskId}/history?page=1&limit=2`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect((res.body.data as TaskHistoryItemDTO[]).length).toBe(2);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const task = await seedTempTask(mainProjectId, adminId);

      const res = await request(app)
        .get(`/api/v1/tasks/${task.id}/history`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app)
        .get(`/api/v1/tasks/${randomUUID()}/history`)
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 12. Cycle regression — module safety
  // ==========================================================================
  describe('Cycle regression — module safety', () => {
    it('tasks barrel imports cleanly after full app bootstrap', async () => {
      const mod = await import('../../src/modules/tasks/index.js');
      expect(mod.tasksRouter).toBeDefined();
      expect(mod.tasksController).toBeDefined();
      expect(mod.tasksService).toBeDefined();
      expect(mod.tasksRepository).toBeDefined();
      expect(mod.resolveTaskProject).toBeDefined();
    }, 20_000);
  });

  // ==========================================================================
  // 13. Phase 8 producers — task notifications (NP-05, NP-06, NP-07, NP-08a/b)
  // ==========================================================================
  describe('Phase 8 producers — task notifications', () => {
    let collector: CommentEventCollector;
    let adminFullName: string;

    beforeAll(async () => {
      collector = await createCommentEventCollector();
      const adminRow = await prisma.user.findUnique({
        where: { id: adminId },
        select: { fullName: true },
      });
      adminFullName = adminRow?.fullName ?? 'Test User';
    }, 20_000);

    beforeEach(async () => {
      // Bumped 100ms → 300ms in Package G.5 (same reason as comments).
      await new Promise((resolve) => setTimeout(resolve, 300));
      collector.clear();
      await prisma.notification.deleteMany({
        where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
      });
    });

    afterEach(async () => {
      // Structural fix (Package G.5d) — same as projects.api.test.ts.
      await new Promise((resolve) => setTimeout(resolve, 300));
      collector.clear();
    });

    afterAll(async () => {
      await collector.close();
      await prisma.notification.deleteMany({
        where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
      });
    });

    it('NP-05: create with 2 assigneeIds → 2 TASK_ASSIGNED DB rows + 2 notification.created events', async () => {
      const title = `NP05 Task ${randomUUID().slice(0, 8)}`;
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({ title, assigneeIds: [pmId, tmId] });

      expect(res.status).toBe(201);
      const task = res.body.data as TaskDTO;
      apiCreatedTaskIds.push(task.id);

      const expectedPayload = {
        projectId: mainProjectId,
        taskId: task.id,
        taskTitle: title,
        actorId: adminId,
        actorName: adminFullName,
      };

      const rows = await prisma.notification.findMany({
        where: { userId: { in: [pmId, tmId] } },
      });
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.type).toBe('TASK_ASSIGNED');
        expect(row.payload).toEqual(expectedPayload);
        expect(Object.keys(row.payload as Record<string, unknown>).sort()).toEqual([
          'actorId',
          'actorName',
          'projectId',
          'taskId',
          'taskTitle',
        ]);
      }

      const actorCount = await prisma.notification.count({
        where: { userId: adminId },
      });
      expect(actorCount).toBe(0);

      const events = await Promise.all(
        [pmId, tmId].map((uid) =>
          collector.waitFor(
            (entry) =>
              entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
              entry.targetRoom === userRoom(uid),
          ),
        ),
      );
      expect(events).toHaveLength(2);
      for (const evt of events) {
        expect(evt.envelope.actorId).toBe(adminId);
        expect(evt.envelope.projectId).toBe(mainProjectId);
        expect((evt.envelope.data as { type: string }).type).toBe('TASK_ASSIGNED');
      }
    }, 20_000);

    it('NP-05: create with 0 assigneeIds → 0 notifications', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({ title: `No Assignee ${randomUUID().slice(0, 8)}`, assigneeIds: [] });

      expect(res.status).toBe(201);
      apiCreatedTaskIds.push((res.body.data as TaskDTO).id);

      await collector.waitFor((entry) => entry.envelope.event === REALTIME_EVENTS.TASK_CREATED);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const dbCount = await prisma.notification.count({
        where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
      });
      expect(dbCount).toBe(0);

      const createdTaskId = (res.body.data as TaskDTO).id;
      apiCreatedTaskIds.push(createdTaskId);

      const notifEvents = collector
        .all()
        .filter(
          (entry) =>
            entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
            (entry.envelope.data as { payload?: { taskId?: string } }).payload?.taskId ===
              createdTaskId,
        );
      expect(notifEvents).toHaveLength(0);
    }, 20_000);

    it('NP-05: create with actor as sole assignee → 0 notifications (self-suppression)', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${mainProjectId}/tasks`)
        .set(bearer(adminToken))
        .send({ title: `Self Assign ${randomUUID().slice(0, 8)}`, assigneeIds: [adminId] });

      expect(res.status).toBe(201);
      const createdTaskId = (res.body.data as TaskDTO).id;
      apiCreatedTaskIds.push(createdTaskId);

      await collector.waitFor((entry) => entry.envelope.event === REALTIME_EVENTS.TASK_CREATED);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const dbCount = await prisma.notification.count({
        where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
      });
      expect(dbCount).toBe(0);

      // Filter by the created task's ID — bulletproof against cross-test event leaks.
      // Any notification for THIS task would have payload.taskId === createdTaskId.
      const notifEvents = collector
        .all()
        .filter(
          (entry) =>
            entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
            (entry.envelope.data as { payload?: { taskId?: string } }).payload?.taskId ===
              createdTaskId,
        );
      expect(notifEvents).toHaveLength(0);
    }, 20_000);

    it('NP-06: assign user → 1 TASK_ASSIGNED DB row + notification.created event', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        title: 'Assign Producer Task',
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/assignees`)
        .set(bearer(adminToken))
        .send({ userId: tmId });

      expect(res.status).toBe(200);

      const rows = await prisma.notification.findMany({ where: { userId: tmId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.type).toBe('TASK_ASSIGNED');
      expect(rows[0]?.payload).toEqual({
        projectId: mainProjectId,
        taskId: task.id,
        taskTitle: task.title,
        actorId: adminId,
        actorName: adminFullName,
      });

      const event = await collector.waitFor(
        (entry) =>
          entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
          entry.targetRoom === userRoom(tmId),
      );
      expect(event.envelope.data).toEqual({
        notificationId: rows[0]?.id,
        type: 'TASK_ASSIGNED',
        payload: rows[0]?.payload,
      });
    }, 20_000);

    it('NP-07: unassign user → 1 TASK_UNASSIGNED DB row + notification.created event', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        title: 'Unassign Producer Task',
        assigneeIds: [tmId],
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${task.id}/assignees/${tmId}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);

      const rows = await prisma.notification.findMany({ where: { userId: tmId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.type).toBe('TASK_UNASSIGNED');
      expect(rows[0]?.payload).toEqual({
        projectId: mainProjectId,
        taskId: task.id,
        taskTitle: task.title,
        actorId: adminId,
        actorName: adminFullName,
      });

      const event = await collector.waitFor(
        (entry) =>
          entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
          entry.targetRoom === userRoom(tmId),
      );
      expect(event.envelope.data).toEqual({
        notificationId: rows[0]?.id,
        type: 'TASK_UNASSIGNED',
        payload: rows[0]?.payload,
      });
    }, 20_000);

    it('NP-08b: updateStatus TODO→IN_PROGRESS → TASK_STATUS_CHANGED to all assignees except actor', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        title: 'Status Transition Task',
        status: 'TODO',
        assigneeIds: [adminId, pmId, tmId],
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(adminToken))
        .send({ status: 'IN_PROGRESS' });

      expect(res.status).toBe(200);

      const expectedPayload = {
        projectId: mainProjectId,
        taskId: task.id,
        taskTitle: task.title,
        oldStatus: 'TODO',
        newStatus: 'IN_PROGRESS',
        actorId: adminId,
        actorName: adminFullName,
      };

      const rows = await prisma.notification.findMany({
        where: { userId: { in: [pmId, tmId] } },
      });
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.type).toBe('TASK_STATUS_CHANGED');
        expect(row.payload).toEqual(expectedPayload);
        expect(Object.keys(row.payload as Record<string, unknown>).sort()).toEqual([
          'actorId',
          'actorName',
          'newStatus',
          'oldStatus',
          'projectId',
          'taskId',
          'taskTitle',
        ]);
      }

      const actorCount = await prisma.notification.count({
        where: { userId: adminId },
      });
      expect(actorCount).toBe(0);

      const events = await Promise.all(
        [pmId, tmId].map((uid) =>
          collector.waitFor(
            (entry) =>
              entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
              entry.targetRoom === userRoom(uid),
          ),
        ),
      );
      expect(events).toHaveLength(2);
    }, 20_000);

    it('NP-08a: update with status change → TASK_STATUS_CHANGED; update without status change → 0 notifications', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        title: 'Patch Status Task',
        status: 'TODO',
        assigneeIds: [adminId, pmId, tmId],
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(adminToken))
        .send({ status: 'IN_PROGRESS' });

      expect(res.status).toBe(200);

      const rows = await prisma.notification.findMany({
        where: { userId: { in: [pmId, tmId] } },
      });
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.type).toBe('TASK_STATUS_CHANGED');
        expect(row.payload).toEqual({
          projectId: mainProjectId,
          taskId: task.id,
          taskTitle: task.title,
          oldStatus: 'TODO',
          newStatus: 'IN_PROGRESS',
          actorId: adminId,
          actorName: adminFullName,
        });
      }
      expect(await prisma.notification.count({ where: { userId: adminId } })).toBe(0);

      await Promise.all(
        [pmId, tmId].map((uid) =>
          collector.waitFor(
            (entry) =>
              entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
              entry.targetRoom === userRoom(uid),
          ),
        ),
      );

      // Non-status update must NOT emit TASK_STATUS_CHANGED
      await new Promise((resolve) => setTimeout(resolve, 100));
      collector.clear();
      await prisma.notification.deleteMany({
        where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
      });

      const titleOnlyRes = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(adminToken))
        .send({ title: 'Patch Title Only' });
      expect(titleOnlyRes.status).toBe(200);

      await collector.waitFor((entry) => entry.envelope.event === REALTIME_EVENTS.TASK_UPDATED);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(
        await prisma.notification.count({
          where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
        }),
      ).toBe(0);
      expect(
        collector
          .all()
          .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED),
      ).toHaveLength(0);
    }, 20_000);

    it('NP-08b: updateStatus no-op (same status) → 0 notifications', async () => {
      const task = await seedTempTask(mainProjectId, adminId, {
        status: 'TODO',
        assigneeIds: [tmId],
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(adminToken))
        .send({ status: 'TODO' });

      expect(res.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(
        await prisma.notification.count({
          where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
        }),
      ).toBe(0);
      expect(
        collector
          .all()
          .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED),
      ).toHaveLength(0);
    }, 20_000);

    it('NP-08b: updateStatus to DONE when blocked (409) → 0 notifications', async () => {
      const blocker = await seedTempTask(mainProjectId, adminId, {
        status: 'TODO',
      });
      const blocked = await seedTempTask(mainProjectId, adminId, {
        status: 'IN_PROGRESS',
        assigneeIds: [tmId],
      });
      await prisma.taskDependency.create({
        data: {
          blockingTaskId: blocker.id,
          blockedTaskId: blocked.id,
          type: 'BLOCKS',
        },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}/status`)
        .set(bearer(adminToken))
        .send({ status: 'DONE' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_BLOCKED_BY_DEPENDENCIES);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(
        await prisma.notification.count({
          where: { userId: { in: [adminId, pmId, tmId, viewerId] } },
        }),
      ).toBe(0);
      expect(
        collector
          .all()
          .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED),
      ).toHaveLength(0);
    }, 20_000);
  });
});
