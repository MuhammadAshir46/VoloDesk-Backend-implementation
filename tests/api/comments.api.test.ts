/**
 * @file tests/api/comments.api.test.ts
 * @description HTTP API integration tests for Comments & Mentions (Phase 7E).
 *
 * Executes against the real Express app (`createApp()` via Supertest), real
 * PostgreSQL 16, real Redis 7 (`rt:events` Pub/Sub), real bcrypt cost-12 auth,
 * real JWT verification, and real append-only audit triggers.
 *
 * Scope: HTTP CRUD, RBAC matrix, 15-minute edit window (BR-COL-02), author-only
 * edit, Option A delete (SRS Appendix A + E-012), two-stage mention validation,
 * audit logging, Redis `rt:events` emission, and cross-project isolation.
 * Socket.IO client wire delivery is deferred to Chunk 7F.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/core/db/prisma.js';
import { ERROR_CODES } from '../../src/core/errors/codes.js';
import { COMMENT_EDIT_WINDOW_MS, type CommentDTO } from '../../src/modules/comments/index.js';
import { REALTIME_EVENTS, projectRoom } from '../../shared/socket.contract.js';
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

interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function expectRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Expected plain object record, received ${typeof value}`);
  }
  return value as Record<string, unknown>;
}

describe('Comments & Mentions API — integration (Phase 7E)', () => {
  let app: Express;
  let collector: CommentEventCollector | undefined;

  let adminId: string;
  let adminToken: string;
  let pmId: string;
  let pmToken: string;
  let tmId: string;
  let tmToken: string;
  let tm2Id: string;
  let tm2Token: string;
  let viewerId: string;
  let viewerToken: string;
  let outsiderId: string;
  let outsiderToken: string;
  let inactiveMemberId: string;

  let sharedTeamId: string;
  let mainProjectId: string;
  let pmManagedProjectId: string;
  let tmViewerProjectId: string;
  let otherProjectId: string;

  let mainTaskId: string;
  let secondaryTaskId: string;
  let pmManagedTaskId: string;
  let tmViewerTaskId: string;
  let otherProjectTaskId: string;

  beforeAll(async () => {
    app = createApp();
    collector = await createCommentEventCollector();

    const admin = await seedTempUser({ globalRole: 'Administrator' });
    adminId = admin.id;
    adminToken = (await loginAs(app, admin.email, admin.password)).accessToken;

    const pm = await seedTempUser({ globalRole: 'Project Manager' });
    pmId = pm.id;
    pmToken = (await loginAs(app, pm.email, pm.password)).accessToken;

    const tm = await seedTempUser({ globalRole: 'Team Member' });
    tmId = tm.id;
    tmToken = (await loginAs(app, tm.email, tm.password)).accessToken;

    const tm2 = await seedTempUser({ globalRole: 'Team Member' });
    tm2Id = tm2.id;
    tm2Token = (await loginAs(app, tm2.email, tm2.password)).accessToken;

    const viewer = await seedTempUser({ globalRole: 'Viewer' });
    viewerId = viewer.id;
    viewerToken = (await loginAs(app, viewer.email, viewer.password)).accessToken;

    const outsider = await seedTempUser({ globalRole: 'Team Member' });
    outsiderId = outsider.id;
    outsiderToken = (await loginAs(app, outsider.email, outsider.password)).accessToken;

    const inactiveMember = await seedTempUser({ globalRole: 'Team Member' });
    inactiveMemberId = inactiveMember.id;

    // Shared team: admin, pm, tm, tm2, viewer, inactiveMember; outsider excluded
    const team = await seedTempTeam(adminId);
    sharedTeamId = team.id;
    await addTeamMember(sharedTeamId, pmId, 'Member', adminId);
    await addTeamMember(sharedTeamId, tmId, 'Member', adminId);
    await addTeamMember(sharedTeamId, tm2Id, 'Member', adminId);
    await addTeamMember(sharedTeamId, viewerId, 'Member', adminId);
    await addTeamMember(sharedTeamId, inactiveMemberId, 'Member', adminId);

    // mainProject: admin=Manager, pm=Contributor, tm=Contributor, tm2=Contributor,
    // viewer=Viewer, inactiveMember=Contributor (then deactivated)
    const mainProject = await seedTempProject(sharedTeamId, adminId);
    mainProjectId = mainProject.id;
    await addProjectMember(mainProjectId, pmId, 'Contributor');
    await addProjectMember(mainProjectId, tmId, 'Contributor');
    await addProjectMember(mainProjectId, tm2Id, 'Contributor');
    await addProjectMember(mainProjectId, viewerId, 'Viewer');
    await addProjectMember(mainProjectId, inactiveMemberId, 'Contributor');
    await prisma.user.update({
      where: { id: inactiveMemberId },
      data: { isActive: false },
    });

    // pmManagedProject: pm=Manager, tm=Contributor, tm2=Contributor; admin NOT joined
    const pmManaged = await seedTempProject(sharedTeamId, pmId);
    pmManagedProjectId = pmManaged.id;
    await addProjectMember(pmManagedProjectId, tmId, 'Contributor');
    await addProjectMember(pmManagedProjectId, tm2Id, 'Contributor');

    // tmViewerProject: admin=Manager, tm=Viewer
    const tmViewer = await seedTempProject(sharedTeamId, adminId);
    tmViewerProjectId = tmViewer.id;
    await addProjectMember(tmViewerProjectId, tmId, 'Viewer');

    // otherProject: outsider=Manager (mainProject members do NOT belong here)
    const otherTeam = await seedTempTeam(outsiderId);
    const otherProject = await seedTempProject(otherTeam.id, outsiderId);
    otherProjectId = otherProject.id;

    mainTaskId = (await seedTempTask(mainProjectId, adminId, { title: 'Main Task' })).id;
    secondaryTaskId = (await seedTempTask(mainProjectId, adminId, { title: 'Secondary Task' })).id;
    pmManagedTaskId = (await seedTempTask(pmManagedProjectId, pmId, { title: 'PM Task' })).id;
    tmViewerTaskId = (await seedTempTask(tmViewerProjectId, adminId, { title: 'TM Viewer Task' }))
      .id;
    otherProjectTaskId = (
      await seedTempTask(otherProjectId, outsiderId, { title: 'Other Project Task' })
    ).id;
  }, 60_000);

  beforeEach(async () => {
    // Bumped 100ms → 300ms in Package G.5: Package G added ~10 more emitting
    // tests (comment-hook unit tests + API tests), increasing cross-test event
    // congestion. 300ms gives 3x margin over observed Pub/Sub delivery.
    await new Promise((resolve) => setTimeout(resolve, 300));
    collector?.clear();
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    collector?.clear();
    await prisma.comment.deleteMany({
      where: {
        taskId: {
          in: [mainTaskId, secondaryTaskId, pmManagedTaskId, tmViewerTaskId, otherProjectTaskId],
        },
      },
    });
  });

  afterAll(async () => {
    if (collector) {
      await collector.close();
    }
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();

    await deleteTempUser(inactiveMemberId);
    await deleteTempUser(outsiderId);
    await deleteTempUser(viewerId);
    await deleteTempUser(tm2Id);
    await deleteTempUser(tmId);
    await deleteTempUser(pmId);
    await deleteTempUser(adminId);
  }, 30_000);

  // ==========================================================================
  // 1. POST /api/v1/tasks/:taskId/comments — create
  // ==========================================================================
  describe('POST /api/v1/tasks/:taskId/comments — create', () => {
    it('Contributor creates comment (trims body) → 201 + DTO + audit row + comment.created event', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: '  Ready for code review!  ' });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const data = res.body.data as CommentDTO;
      expect(data.id).toMatch(UUID_REGEX);
      expect(data.taskId).toBe(mainTaskId);
      expect(data.authorId).toBe(tmId);
      expect(data.author.id).toBe(tmId);
      expect(data.body).toBe('Ready for code review!');
      expect(data.mentions).toEqual([]);
      expect(data.updatedAt).toBeNull();

      const createdMs = new Date(data.createdAt).getTime();
      const editableUntilMs = new Date(data.editableUntil).getTime();
      expect(editableUntilMs - createdMs).toBe(COMMENT_EDIT_WINDOW_MS);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: data.id, entityType: 'Comment', action: 'CREATE' },
        orderBy: { timestamp: 'desc' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(tmId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
      expect(audit?.newValues).toMatchObject({
        body: 'Ready for code review!',
        mentions: [],
        taskId: mainTaskId,
      });

      const eventEntry = await collector!.waitFor(
        (entry) =>
          entry.envelope.event === REALTIME_EVENTS.COMMENT_CREATED &&
          expectRecord(entry.envelope.data).commentId === data.id,
      );
      expect(eventEntry.targetRoom).toBe(projectRoom(mainProjectId));
      expect(eventEntry.envelope.projectId).toBe(mainProjectId);
      expect(eventEntry.envelope.actorId).toBe(tmId);
      expect(expectRecord(eventEntry.envelope.data)).toEqual({
        commentId: data.id,
        taskId: mainTaskId,
        body: 'Ready for code review!',
      });
    }, 20_000);

    it('Contributor creates comment with duplicate valid project-member mentions → deduplicated & persisted', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({
          body: 'Ping @pm and @tm2',
          mentions: [pmId, tm2Id, pmId],
        });

      expect(res.status).toBe(201);
      const data = res.body.data as CommentDTO;
      expect([...data.mentions].sort()).toEqual([pmId, tm2Id].sort());

      const dbMentions = await prisma.commentMention.findMany({
        where: { commentId: data.id },
      });
      expect(dbMentions.map((m) => m.userId).sort()).toEqual([pmId, tm2Id].sort());
    }, 20_000);

    it('Project Manager (Contributor) creates comment → 201', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(pmToken))
        .send({ body: 'PM note on scope' });

      expect(res.status).toBe(201);
      expect((res.body.data as CommentDTO).authorId).toBe(pmId);
    }, 20_000);

    it('Administrator bypasses membership on unjoined project → 201', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${pmManagedTaskId}/comments`)
        .set(bearer(adminToken))
        .send({ body: 'Admin governance comment' });

      expect(res.status).toBe(201);
      expect((res.body.data as CommentDTO).authorId).toBe(adminId);
    }, 20_000);

    it('Stage 1 mention validation: nonexistent user UUID → 422 MENTION_INVALID_USER (no DB write / no event)', async () => {
      const missingUserId = randomUUID();
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({
          body: 'Mention ghost user',
          mentions: [missingUserId],
        });

      expect(res.status).toBe(422);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.MENTION_INVALID_USER);
      expect(res.body.error.details).toEqual({
        invalidUserIds: [missingUserId],
      });

      const count = await prisma.comment.count({ where: { taskId: mainTaskId } });
      expect(count).toBe(0);
      expect(collector!.all()).toHaveLength(0);
    }, 20_000);

    it('Stage 1 mention validation: inactive project member → 422 MENTION_INVALID_USER', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({
          body: 'Mention deactivated member',
          mentions: [inactiveMemberId],
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.MENTION_INVALID_USER);
      expect(res.body.error.details).toEqual({
        invalidUserIds: [inactiveMemberId],
      });
    }, 20_000);

    it('Stage 2 mention validation: active non-project-member → 422 MENTION_NOT_PROJECT_MEMBER', async () => {
      // Fresh task — isolates events from prior tests using mainTaskId
      const isolationTask = await seedTempTask(mainProjectId, adminId, {
        title: `Stage2 isolation ${randomUUID().slice(0, 8)}`,
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${isolationTask.id}/comments`)
        .set(bearer(tmToken))
        .send({
          body: 'Mention outsider',
          mentions: [outsiderId],
        });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.MENTION_NOT_PROJECT_MEMBER);
      expect(res.body.error.details).toEqual({
        nonMemberUserIds: [outsiderId],
      });

      // Filter by isolationTask.id — only events for THIS task matter
      const thisTaskEvents = collector!.all().filter((entry) => {
        const data = entry.envelope.data as { taskId?: string };
        return data?.taskId === isolationTask.id;
      });
      expect(thisTaskEvents).toHaveLength(0);
    }, 20_000);

    afterEach(async () => {
      await prisma.comment.deleteMany({
        where: {
          taskId: {
            in: [
              mainTaskId,
              secondaryTaskId,
              pmManagedTaskId,
              tmViewerTaskId,
              otherProjectTaskId,
              // isolationTask.id needs to be cleaned too — but it's created per-test
            ],
          },
        },
      });
    });

    it('Validation failures (empty/whitespace, >5000 chars, extra field, >50 mentions, invalid taskId) → 422 VALIDATION_ERROR', async () => {
      const emptyRes = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: '   ' });
      expect(emptyRes.status).toBe(422);
      expect(emptyRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const tooLongRes = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: 'a'.repeat(5001) });
      expect(tooLongRes.status).toBe(422);
      expect(tooLongRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const extraFieldRes = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: 'Valid body', unexpected: true });
      expect(extraFieldRes.status).toBe(422);
      expect(extraFieldRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const tooManyMentions = Array.from({ length: 51 }, () => randomUUID());
      const mentionsRes = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: 'Valid body', mentions: tooManyMentions });
      expect(mentionsRes.status).toBe(422);
      expect(mentionsRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const badParamRes = await request(app)
        .post('/api/v1/tasks/not-a-uuid/comments')
        .set(bearer(tmToken))
        .send({ body: 'Valid body' });
      expect(badParamRes.status).toBe(422);
      expect(badParamRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${randomUUID()}/comments`)
        .set(bearer(adminToken))
        .send({ body: 'Orphan comment' });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);

    it('unauthenticated request → 401 UNAUTHORIZED', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .send({ body: 'Anon comment' });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    }, 20_000);

    it('global Viewer (even if project member) → 403 AUTHZ_FORBIDDEN', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(viewerToken))
        .send({ body: 'Viewer blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('Team Member with project Viewer role → 403 AUTHZ_FORBIDDEN (requireProjectContributor)', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${tmViewerTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: 'Project viewer blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('non-member (outsider) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(outsiderToken))
        .send({ body: 'Outsider blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);
  });

  // ==========================================================================
  // 2. GET /api/v1/tasks/:taskId/comments — list
  // ==========================================================================
  describe('GET /api/v1/tasks/:taskId/comments — list', () => {
    it('project member lists paginated comments (default createdAt desc) → 200; emits NO realtime events', async () => {
      const t1 = new Date('2026-11-01T10:00:00.000Z');
      const t2 = new Date('2026-11-01T10:01:00.000Z');
      const first = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'First', createdAt: t1 },
      });
      const second = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: pmId, body: 'Second', createdAt: t2 },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const rows = res.body.data as CommentDTO[];
      const meta = res.body.meta as PaginationMeta;
      expect(rows.map((r) => r.id)).toEqual([second.id, first.id]);
      expect(meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
      expect(collector!.all()).toHaveLength(0);
    }, 20_000);

    it('global Viewer who IS a project member can list comments → 200 (SRS Appendix A)', async () => {
      await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Visible to viewer' },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(viewerToken));

      expect(res.status).toBe(200);
      expect((res.body.data as CommentDTO[]).length).toBe(1);
    }, 20_000);

    it('Administrator bypasses membership on unjoined project → 200', async () => {
      await prisma.comment.create({
        data: { taskId: pmManagedTaskId, authorId: pmId, body: 'PM comment' },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${pmManagedTaskId}/comments`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect((res.body.data as CommentDTO[]).length).toBe(1);
    }, 20_000);

    it('supports ?page=2&limit=2&sort=createdAt&order=asc slicing', async () => {
      const base = Date.UTC(2026, 10, 1, 12, 0, 0);
      const c1 = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'C1',
          createdAt: new Date(base + 1000),
        },
      });
      const c2 = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'C2',
          createdAt: new Date(base + 2000),
        },
      });
      const c3 = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'C3',
          createdAt: new Date(base + 3000),
        },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments?page=2&limit=2&sort=createdAt&order=asc`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      const rows = res.body.data as CommentDTO[];
      expect(rows.map((r) => r.id)).toEqual([c3.id]);
      expect(rows.map((r) => r.id)).not.toContain(c1.id);
      expect(rows.map((r) => r.id)).not.toContain(c2.id);
      expect(res.body.meta).toEqual({
        page: 2,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
    }, 20_000);

    it('invalid query params (?page=0, ?limit=101, ?sort=body) → 422 VALIDATION_ERROR', async () => {
      const badPage = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments?page=0`)
        .set(bearer(tmToken));
      expect(badPage.status).toBe(422);
      expect(badPage.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const badLimit = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments?limit=101`)
        .set(bearer(tmToken));
      expect(badLimit.status).toBe(422);
      expect(badLimit.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const badSort = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments?sort=body`)
        .set(bearer(tmToken));
      expect(badSort.status).toBe(422);
      expect(badSort.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('nonexistent taskId → 404 TASK_NOT_FOUND', async () => {
      const res = await request(app)
        .get(`/api/v1/tasks/${randomUUID()}/comments`)
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.TASK_NOT_FOUND);
    }, 20_000);

    it('unauthenticated request → 401 UNAUTHORIZED', async () => {
      const res = await request(app).get(`/api/v1/tasks/${mainTaskId}/comments`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    }, 20_000);
  });

  // ==========================================================================
  // 3. GET /api/v1/tasks/:taskId/comments/:commentId — get single
  // ==========================================================================
  describe('GET /api/v1/tasks/:taskId/comments/:commentId — get single', () => {
    it('project member & global Viewer member retrieve single comment → 200; NO realtime event', async () => {
      const comment = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'Single comment details',
          mentions: { create: [{ userId: pmId }] },
        },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(viewerToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const data = res.body.data as CommentDTO;
      expect(data.id).toBe(comment.id);
      expect(data.taskId).toBe(mainTaskId);
      expect(data.authorId).toBe(tmId);
      expect(data.body).toBe('Single comment details');
      expect(data.mentions).toEqual([pmId]);
      expect(data.updatedAt).toBeNull();
      expect(collector!.all()).toHaveLength(0);
    }, 20_000);

    it('comment belongs to another task in same project → 404 COMMENT_NOT_FOUND', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'On main task' },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${secondaryTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);
    }, 20_000);

    it('nonexistent commentId → 404 COMMENT_NOT_FOUND', async () => {
      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments/${randomUUID()}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);
    }, 20_000);

    it('invalid commentId UUID → 422 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments/not-a-uuid`)
        .set(bearer(tmToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Private comment' },
      });

      const res = await request(app)
        .get(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);
  });

  // ==========================================================================
  // 4. PATCH /api/v1/tasks/:taskId/comments/:commentId — edit (BR-COL-02)
  // ==========================================================================
  describe('PATCH /api/v1/tasks/:taskId/comments/:commentId — edit', () => {
    it('author edits within 15m (trims body) → 200 + updatedAt set + audit diff + comment.updated event matching DB updatedAt', async () => {
      const createRes = await request(app)
        .post(`/api/v1/tasks/${mainTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: 'Initial comment' });
      expect(createRes.status).toBe(201);
      const created = createRes.body.data as CommentDTO;
      collector!.clear();

      const patchRes = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${created.id}`)
        .set(bearer(tmToken))
        .send({ body: '  Edited comment body  ' });

      expect(patchRes.status).toBe(200);
      expect(patchRes.body.success).toBe(true);

      const updated = patchRes.body.data as CommentDTO;
      expect(updated.body).toBe('Edited comment body');
      expect(updated.updatedAt).not.toBeNull();
      expect(updated.editableUntil).toBe(created.editableUntil);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: created.id, entityType: 'Comment', action: 'UPDATE' },
        orderBy: { timestamp: 'desc' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(tmId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
      expect(audit?.oldValues).toMatchObject({ body: 'Initial comment' });
      expect(audit?.newValues).toMatchObject({ body: 'Edited comment body' });

      const eventEntry = await collector!.waitFor(
        (entry) =>
          entry.envelope.event === REALTIME_EVENTS.COMMENT_UPDATED &&
          expectRecord(entry.envelope.data).commentId === created.id,
      );
      expect(eventEntry.targetRoom).toBe(projectRoom(mainProjectId));
      expect(expectRecord(eventEntry.envelope.data)).toEqual({
        commentId: created.id,
        taskId: mainTaskId,
        body: 'Edited comment body',
        updatedAt: updated.updatedAt,
      });
    }, 20_000);

    it('15m window boundary pass: backdated 14 minutes ago → author edit still succeeds (200)', async () => {
      const comment = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'Created 14m ago',
          createdAt: new Date(Date.now() - 14 * 60 * 1000),
        },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken))
        .send({ body: 'Edited at 14m' });

      expect(res.status).toBe(200);
      expect((res.body.data as CommentDTO).body).toBe('Edited at 14m');
    }, 20_000);

    it('15m window expired: backdated 16 minutes ago → 403 COMMENT_EDIT_WINDOW_EXPIRED; DB unchanged & no event', async () => {
      const comment = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'Locked after 15m',
          createdAt: new Date(Date.now() - 16 * 60 * 1000),
        },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken))
        .send({ body: 'Too late' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_EDIT_WINDOW_EXPIRED);

      const persisted = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(persisted?.body).toBe('Locked after 15m');
      expect(collector!.all()).toHaveLength(0);
    }, 20_000);

    it('non-author Team Member → 403 COMMENT_NOT_AUTHOR', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Author only' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tm2Token))
        .send({ body: 'Tamper' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_AUTHOR);
    }, 20_000);

    it('non-author Project Manager → 403 COMMENT_NOT_AUTHOR (no manager edit override)', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: pmManagedTaskId, authorId: tmId, body: 'TM comment' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${pmManagedTaskId}/comments/${comment.id}`)
        .set(bearer(pmToken))
        .send({ body: 'Manager override blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_AUTHOR);
    }, 20_000);

    it('non-author Administrator → 403 COMMENT_NOT_AUTHOR (FR-COMM-03 strictly author-only)', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'TM comment' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(adminToken))
        .send({ body: 'Admin override blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_AUTHOR);
    }, 20_000);

    it('global Viewer → 403 AUTHZ_FORBIDDEN', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'TM comment' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(viewerToken))
        .send({ body: 'Viewer blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'TM comment' },
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(outsiderToken))
        .send({ body: 'Outsider blocked' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('invalid body (whitespace, empty, unknown field) → 422 VALIDATION_ERROR', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Valid' },
      });

      const wsRes = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken))
        .send({ body: '   ' });
      expect(wsRes.status).toBe(422);
      expect(wsRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const emptyRes = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken))
        .send({});
      expect(emptyRes.status).toBe(422);
      expect(emptyRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const extraRes = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken))
        .send({ body: 'Updated', mentions: [pmId] });
      expect(extraRes.status).toBe(422);
      expect(extraRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    }, 20_000);

    it('taskId mismatch or nonexistent commentId → 404 COMMENT_NOT_FOUND', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Task 1' },
      });

      const wrongTask = await request(app)
        .patch(`/api/v1/tasks/${secondaryTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken))
        .send({ body: 'Wrong task' });
      expect(wrongTask.status).toBe(404);
      expect(wrongTask.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);

      const missing = await request(app)
        .patch(`/api/v1/tasks/${mainTaskId}/comments/${randomUUID()}`)
        .set(bearer(tmToken))
        .send({ body: 'Missing' });
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 5. DELETE /api/v1/tasks/:taskId/comments/:commentId — hard delete (Option A)
  // ==========================================================================
  describe('DELETE /api/v1/tasks/:taskId/comments/:commentId — delete (Option A)', () => {
    it('author deletes own comment → 200 { data: null } + DB & mentions cascaded + audit DELETE + comment.deleted event', async () => {
      const comment = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'Delete me',
          mentions: { create: [{ userId: pmId }] },
        },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeNull();

      const deleted = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(deleted).toBeNull();

      const mentionCount = await prisma.commentMention.count({
        where: { commentId: comment.id },
      });
      expect(mentionCount).toBe(0);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: comment.id, entityType: 'Comment', action: 'DELETE' },
        orderBy: { timestamp: 'desc' },
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorId).toBe(tmId);
      expect(audit?.correlationId).toMatch(UUID_REGEX);
      expect(audit?.oldValues).toMatchObject({
        body: 'Delete me',
        authorId: tmId,
        taskId: mainTaskId,
      });

      const eventEntry = await collector!.waitFor(
        (entry) =>
          entry.envelope.event === REALTIME_EVENTS.COMMENT_DELETED &&
          expectRecord(entry.envelope.data).commentId === comment.id,
      );
      expect(eventEntry.targetRoom).toBe(projectRoom(mainProjectId));
      expect(expectRecord(eventEntry.envelope.data)).toEqual({
        commentId: comment.id,
        taskId: mainTaskId,
      });
    }, 20_000);

    it('author deletes own comment even after 15-minute edit window expired → 200', async () => {
      const comment = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'Old comment',
          createdAt: new Date(Date.now() - 60 * 60 * 1000),
        },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toBeNull();
    }, 20_000);

    it("project Manager deletes another user's comment → 200 (Option A)", async () => {
      const comment = await prisma.comment.create({
        data: { taskId: pmManagedTaskId, authorId: tmId, body: 'Moderation target' },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${pmManagedTaskId}/comments/${comment.id}`)
        .set(bearer(pmToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toBeNull();

      const eventEntry = await collector!.waitFor(
        (entry) =>
          entry.envelope.event === REALTIME_EVENTS.COMMENT_DELETED &&
          expectRecord(entry.envelope.data).commentId === comment.id,
      );
      expect(eventEntry.envelope.actorId).toBe(pmId);
    }, 20_000);

    it("global Administrator (even non-member) deletes another user's comment → 200 (Option A)", async () => {
      const comment = await prisma.comment.create({
        data: { taskId: pmManagedTaskId, authorId: tmId, body: 'Admin moderation' },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${pmManagedTaskId}/comments/${comment.id}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toBeNull();

      const remaining = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(remaining).toBeNull();
    }, 20_000);

    it('non-author Team Member (Contributor) → 403 COMMENT_NOT_AUTHOR; DB intact & no event', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Protected' },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(tm2Token));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_AUTHOR);

      const stillExists = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(stillExists).not.toBeNull();
      expect(collector!.all()).toHaveLength(0);
    }, 20_000);

    it('non-author Project Manager with Contributor project role → 403 COMMENT_NOT_AUTHOR', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'PM is Contributor here' },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(pmToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_AUTHOR);
    }, 20_000);

    it('global Viewer and project-role Viewer author → 403 AUTHZ_FORBIDDEN (route gates)', async () => {
      const mainComment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: viewerId, body: 'Global viewer comment' },
      });
      const globalViewerRes = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${mainComment.id}`)
        .set(bearer(viewerToken));
      expect(globalViewerRes.status).toBe(403);
      expect(globalViewerRes.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);

      const downgradedAuthorComment = await prisma.comment.create({
        data: {
          taskId: tmViewerTaskId,
          authorId: tmId,
          body: 'Downgraded project viewer author',
        },
      });
      const projectViewerRes = await request(app)
        .delete(`/api/v1/tasks/${tmViewerTaskId}/comments/${downgradedAuthorComment.id}`)
        .set(bearer(tmToken));
      expect(projectViewerRes.status).toBe(403);
      expect(projectViewerRes.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
    }, 20_000);

    it('non-member → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Member only' },
      });

      const res = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${comment.id}`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('taskId mismatch or nonexistent commentId → 404 COMMENT_NOT_FOUND', async () => {
      const comment = await prisma.comment.create({
        data: { taskId: mainTaskId, authorId: tmId, body: 'Scoped to mainTask' },
      });

      const wrongTask = await request(app)
        .delete(`/api/v1/tasks/${secondaryTaskId}/comments/${comment.id}`)
        .set(bearer(tmToken));
      expect(wrongTask.status).toBe(404);
      expect(wrongTask.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);

      const missing = await request(app)
        .delete(`/api/v1/tasks/${mainTaskId}/comments/${randomUUID()}`)
        .set(bearer(tmToken));
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);
    }, 20_000);
  });

  // ==========================================================================
  // 6. Cross-project isolation
  // ==========================================================================
  describe('Cross-project isolation', () => {
    it('member of Project A cannot list, get, create, edit, or delete comments in Project B → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const foreignComment = await prisma.comment.create({
        data: {
          taskId: otherProjectTaskId,
          authorId: outsiderId,
          body: 'Project B secret',
        },
      });

      const listRes = await request(app)
        .get(`/api/v1/tasks/${otherProjectTaskId}/comments`)
        .set(bearer(tmToken));
      expect(listRes.status).toBe(403);
      expect(listRes.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);

      const getRes = await request(app)
        .get(`/api/v1/tasks/${otherProjectTaskId}/comments/${foreignComment.id}`)
        .set(bearer(tmToken));
      expect(getRes.status).toBe(403);
      expect(getRes.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);

      const postRes = await request(app)
        .post(`/api/v1/tasks/${otherProjectTaskId}/comments`)
        .set(bearer(tmToken))
        .send({ body: 'Cross-project write' });
      expect(postRes.status).toBe(403);
      expect(postRes.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);

      const patchRes = await request(app)
        .patch(`/api/v1/tasks/${otherProjectTaskId}/comments/${foreignComment.id}`)
        .set(bearer(tmToken))
        .send({ body: 'Cross-project edit' });
      expect(patchRes.status).toBe(403);
      expect(patchRes.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);

      const deleteRes = await request(app)
        .delete(`/api/v1/tasks/${otherProjectTaskId}/comments/${foreignComment.id}`)
        .set(bearer(tmToken));
      expect(deleteRes.status).toBe(403);
      expect(deleteRes.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
    }, 20_000);

    it('Administrator accessing Project A comment via Project B taskId → 404 COMMENT_NOT_FOUND', async () => {
      const commentInA = await prisma.comment.create({
        data: {
          taskId: mainTaskId,
          authorId: tmId,
          body: 'Belongs to Project A',
        },
      });

      const getRes = await request(app)
        .get(`/api/v1/tasks/${otherProjectTaskId}/comments/${commentInA.id}`)
        .set(bearer(adminToken));
      expect(getRes.status).toBe(404);
      expect(getRes.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);

      const deleteRes = await request(app)
        .delete(`/api/v1/tasks/${otherProjectTaskId}/comments/${commentInA.id}`)
        .set(bearer(adminToken));
      expect(deleteRes.status).toBe(404);
      expect(deleteRes.body.error.code).toBe(ERROR_CODES.COMMENT_NOT_FOUND);
    }, 20_000);
  });
});
