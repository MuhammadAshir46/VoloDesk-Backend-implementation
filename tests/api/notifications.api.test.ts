/**
 * @file tests/api/notifications.api.test.ts
 * @description HTTP API integration tests for `/api/v1/notifications` against real Express, PostgreSQL, and Redis.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/core/db/prisma.js';
import { ERROR_CODES } from '../../src/core/errors/codes.js';
import type { NotificationDTO } from '../../src/modules/notifications/index.js';
import {
  seedTempUser,
  deleteTempUser,
  loginAs,
  bearer,
  type TempUser,
} from '../helpers/auth-test-helpers.js';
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

describe('Notifications API — integration (Phase 8 Package C)', () => {
  let app: Express;
  let userA: TempUser;
  let userAToken: string;
  let userB: TempUser;
  let userBToken: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    app = createApp();

    userA = await seedTempUser({ globalRole: 'Administrator' });
    userAToken = (await loginAs(app, userA.email, userA.password)).accessToken;

    userB = await seedTempUser({ globalRole: 'Viewer' });
    userBToken = (await loginAs(app, userB.email, userB.password)).accessToken;

    createdUserIds.push(userA.id, userB.id);
  }, 60_000);

  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    for (const userId of createdUserIds) {
      await deleteTempUser(userId);
    }
  }, 30_000);

  describe('GET /api/v1/notifications — list', () => {
    it('lists authenticated user notifications ordered createdAt DESC, id DESC', async () => {
      const idOld = randomUUID();
      const idMid = randomUUID();
      const idNew = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: idOld,
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: { step: 1 },
            createdAt: new Date('2026-12-01T10:00:00.000Z'),
          },
          {
            id: idMid,
            userId: userA.id,
            type: 'COMMENT_MENTION',
            payload: { step: 2 },
            createdAt: new Date('2026-12-01T11:00:00.000Z'),
          },
          {
            id: idNew,
            userId: userA.id,
            type: 'PROJECT_ARCHIVED',
            payload: { step: 3 },
            createdAt: new Date('2026-12-01T12:00:00.000Z'),
          },
        ],
      });

      const res = await request(app).get('/api/v1/notifications').set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const rows = res.body.data as NotificationDTO[];
      expect(rows.map((r) => r.id)).toEqual([idNew, idMid, idOld]);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 3,
        totalPages: 1,
      });
    });

    it('paginates with page=1, limit=2 returning 2 rows and accurate meta', async () => {
      const base = new Date('2026-12-02T00:00:00.000Z').getTime();
      await prisma.notification.createMany({
        data: [0, 1, 2, 3, 4].map((idx) => ({
          id: randomUUID(),
          userId: userA.id,
          type: 'TASK_STATUS_CHANGED',
          payload: { idx },
          createdAt: new Date(base + idx * 1000),
        })),
      });

      const res = await request(app)
        .get('/api/v1/notifications?page=1&limit=2')
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 5,
        totalPages: 3,
      });
    });

    it('filters by unreadOnly=true and excludes read notifications', async () => {
      const unreadId = randomUUID();
      await prisma.notification.createMany({
        data: [
          {
            id: unreadId,
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
          },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'TASK_UNASSIGNED',
            payload: {},
            readAt: new Date(),
          },
        ],
      });

      const res = await request(app)
        .get('/api/v1/notifications?unreadOnly=true')
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect((res.body.data as NotificationDTO[])[0]?.id).toBe(unreadId);
    });

    it('returns 401 when unauthenticated', async () => {
      const res = await request(app).get('/api/v1/notifications');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('returns 422 for invalid query parameters (limit=101, unknown type, invalid since)', async () => {
      const res1 = await request(app)
        .get('/api/v1/notifications?limit=101')
        .set(bearer(userAToken));
      expect(res1.status).toBe(422);
      expect(res1.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const res2 = await request(app)
        .get('/api/v1/notifications?type=TASK_COMMENT')
        .set(bearer(userAToken));
      expect(res2.status).toBe(422);
      expect(res2.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const res3 = await request(app)
        .get('/api/v1/notifications?since=not-iso')
        .set(bearer(userAToken));
      expect(res3.status).toBe(422);
      expect(res3.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    });

    it('enforces cross-user isolation between User A and User B', async () => {
      const a1 = randomUUID();
      const a2 = randomUUID();
      const b1 = randomUUID();
      const b2 = randomUUID();

      await prisma.notification.createMany({
        data: [
          { id: a1, userId: userA.id, type: 'TASK_ASSIGNED', payload: {} },
          { id: a2, userId: userA.id, type: 'COMMENT_MENTION', payload: {} },
          { id: b1, userId: userB.id, type: 'TASK_ASSIGNED', payload: {} },
          { id: b2, userId: userB.id, type: 'PROJECT_ARCHIVED', payload: {} },
        ],
      });

      const resA = await request(app).get('/api/v1/notifications').set(bearer(userAToken));
      const resB = await request(app).get('/api/v1/notifications').set(bearer(userBToken));

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);

      const idsA = (resA.body.data as NotificationDTO[]).map((r) => r.id);
      const idsB = (resB.body.data as NotificationDTO[]).map((r) => r.id);

      expect(idsA.sort()).toEqual([a1, a2].sort());
      expect(idsB.sort()).toEqual([b1, b2].sort());
      expect(idsA).not.toContain(b1);
      expect(idsB).not.toContain(a1);
    });
  });

  describe('GET /api/v1/notifications/unread-count', () => {
    it('returns accurate unreadCount for authenticated user', async () => {
      await prisma.notification.createMany({
        data: [
          { id: randomUUID(), userId: userA.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
          },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'PROJECT_ARCHIVED',
            payload: {},
            readAt: new Date(),
          },
          { id: randomUUID(), userId: userB.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
        ],
      });

      const res = await request(app)
        .get('/api/v1/notifications/unread-count')
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: { unreadCount: 2 },
      });
    });

    it('returns unreadCount: 0 when all notifications are read', async () => {
      await prisma.notification.create({
        data: {
          id: randomUUID(),
          userId: userA.id,
          type: 'TASK_ASSIGNED',
          payload: {},
          readAt: new Date(),
        },
      });

      const res = await request(app)
        .get('/api/v1/notifications/unread-count')
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ unreadCount: 0 });
    });

    it('returns 401 when unauthenticated', async () => {
      const res = await request(app).get('/api/v1/notifications/unread-count');
      expect(res.status).toBe(401);
    });
  });

  describe('PATCH /api/v1/notifications/:id/read', () => {
    it('marks notification as read and returns NotificationDTO', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: {
          id,
          userId: userA.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId: randomUUID() },
        },
      });

      const res = await request(app)
        .patch(`/api/v1/notifications/${id}/read`)
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const dto = res.body.data as NotificationDTO;
      expect(dto.id).toBe(id);
      expect(dto.userId).toBe(userA.id);
      expect(dto.readAt).not.toBeNull();
    });

    it('is idempotent and preserves original readAt timestamp on second call', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: { id, userId: userA.id, type: 'TASK_ASSIGNED', payload: {} },
      });

      const first = await request(app)
        .patch(`/api/v1/notifications/${id}/read`)
        .set(bearer(userAToken));
      expect(first.status).toBe(200);
      const originalReadAt = (first.body.data as NotificationDTO).readAt;

      await new Promise((resolve) => setTimeout(resolve, 15));

      const second = await request(app)
        .patch(`/api/v1/notifications/${id}/read`)
        .set(bearer(userAToken));
      expect(second.status).toBe(200);
      expect((second.body.data as NotificationDTO).readAt).toBe(originalReadAt);
    });

    it('returns 404 NOTIFICATION_NOT_FOUND on cross-user access', async () => {
      const bNotificationId = randomUUID();
      await prisma.notification.create({
        data: {
          id: bNotificationId,
          userId: userB.id,
          type: 'COMMENT_MENTION',
          payload: {},
        },
      });

      const res = await request(app)
        .patch(`/api/v1/notifications/${bNotificationId}/read`)
        .set(bearer(userAToken));

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.NOTIFICATION_NOT_FOUND);
    });

    it('returns 422 for invalid UUID param', async () => {
      const res = await request(app)
        .patch('/api/v1/notifications/not-a-uuid/read')
        .set(bearer(userAToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    });
  });

  describe('PATCH /api/v1/notifications/read-all', () => {
    it('marks all unread notifications as read and returns { updatedCount, readAt }', async () => {
      await prisma.notification.createMany({
        data: [
          { id: randomUUID(), userId: userA.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
          },
          { id: randomUUID(), userId: userB.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
        ],
      });

      const res = await request(app)
        .patch('/api/v1/notifications/read-all')
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.updatedCount).toBe(2);
      expect(typeof res.body.data.readAt).toBe('string');

      const userBUnread = await prisma.notification.count({
        where: { userId: userB.id, readAt: null },
      });
      expect(userBUnread).toBe(1);
    });

    it('returns updatedCount: 0 on second read-all call', async () => {
      await prisma.notification.create({
        data: { id: randomUUID(), userId: userA.id, type: 'TASK_ASSIGNED', payload: {} },
      });

      await request(app).patch('/api/v1/notifications/read-all').set(bearer(userAToken));
      const second = await request(app)
        .patch('/api/v1/notifications/read-all')
        .set(bearer(userAToken));

      expect(second.status).toBe(200);
      expect(second.body.data.updatedCount).toBe(0);
    });

    it('returns 401 when unauthenticated', async () => {
      const res = await request(app).patch('/api/v1/notifications/read-all');
      expect(res.status).toBe(401);
    });
  });

  describe('Route ordering regression & Response envelope', () => {
    it('PATCH /api/v1/notifications/read-all hits read-all handler (200) and NOT /:id/read (422)', async () => {
      const res = await request(app)
        .patch('/api/v1/notifications/read-all')
        .set(bearer(userAToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveProperty('updatedCount');
      expect(res.body.data).toHaveProperty('readAt');
    });

    it('returns standard { success: true, data, meta? } envelope without error field', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: { id, userId: userA.id, type: 'PROJECT_ARCHIVED', payload: {} },
      });

      const listRes = await request(app).get('/api/v1/notifications').set(bearer(userAToken));
      expect(listRes.body.success).toBe(true);
      expect(listRes.body).toHaveProperty('data');
      expect(listRes.body).toHaveProperty('meta');
      expect(listRes.body).not.toHaveProperty('error');

      const countRes = await request(app)
        .get('/api/v1/notifications/unread-count')
        .set(bearer(userAToken));
      expect(countRes.body.success).toBe(true);
      expect(countRes.body).toHaveProperty('data');
      expect(countRes.body).not.toHaveProperty('error');
    });
  });

  describe('Extended HTTP coverage (empty state, filters, pagination, cross-user admin)', () => {
    it('enforces anti-enumeration even for Administrator accessing another user notification', async () => {
      const targetId = randomUUID();
      await prisma.notification.create({
        data: {
          id: targetId,
          userId: userB.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId: randomUUID() },
        },
      });

      // userA has globalRole: 'Administrator'
      const res = await request(app)
        .patch(`/api/v1/notifications/${targetId}/read`)
        .set(bearer(userAToken));

      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ERROR_CODES.NOTIFICATION_NOT_FOUND);
    });

    it('returns empty list and unreadCount 0 when user has zero notifications', async () => {
      const [listRes, countRes] = await Promise.all([
        request(app).get('/api/v1/notifications').set(bearer(userAToken)),
        request(app).get('/api/v1/notifications/unread-count').set(bearer(userAToken)),
      ]);

      expect(listRes.status).toBe(200);
      expect(listRes.body).toEqual({
        success: true,
        data: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
      });
      expect(countRes.status).toBe(200);
      expect(countRes.body).toEqual({
        success: true,
        data: { unreadCount: 0 },
      });
    });

    it('returns 404 for unknown sub-route GET /notifications/invalid-uuid and 401 on unauthenticated PATCH /:id/read', async () => {
      const unknownRoute = await request(app)
        .get('/api/v1/notifications/invalid-uuid')
        .set(bearer(userAToken));
      expect(unknownRoute.status).toBe(404);

      const unauthPatch = await request(app).patch(`/api/v1/notifications/${randomUUID()}/read`);
      expect(unauthPatch.status).toBe(401);
      expect(unauthPatch.body.success).toBe(false);
    });

    it('filters by combined unreadOnly + type + since parameters accurately', async () => {
      const oldTs = new Date('2026-12-01T00:00:00.000Z');
      const recentTs = new Date('2026-12-04T00:00:00.000Z');
      const match1 = randomUUID();
      const match2 = randomUUID();
      const match3 = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: match1,
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
            createdAt: new Date(recentTs.getTime() + 1000),
          },
          {
            id: match2,
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
            createdAt: new Date(recentTs.getTime() + 2000),
          },
          {
            id: match3,
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
            createdAt: new Date(recentTs.getTime() + 3000),
          },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: new Date(),
            createdAt: new Date(recentTs.getTime() + 4000),
          },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
            createdAt: new Date(recentTs.getTime() + 5000),
          },
          {
            id: randomUUID(),
            userId: userA.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
            createdAt: oldTs,
          },
        ],
      });

      const comboRes = await request(app)
        .get('/api/v1/notifications?unreadOnly=true&type=TASK_ASSIGNED')
        .set(bearer(userAToken));
      expect(comboRes.status).toBe(200);
      expect(comboRes.body.meta.total).toBe(4);

      const sincePastRes = await request(app)
        .get(
          `/api/v1/notifications?since=${encodeURIComponent(recentTs.toISOString())}&unreadOnly=true&type=TASK_ASSIGNED&limit=2`,
        )
        .set(bearer(userAToken));
      expect(sincePastRes.status).toBe(200);
      expect(sincePastRes.body.data).toHaveLength(2);
      expect(sincePastRes.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });

      const futureSince = new Date(Date.now() + 86_400_000).toISOString();
      const emptyFutureRes = await request(app)
        .get(`/api/v1/notifications?since=${encodeURIComponent(futureSince)}`)
        .set(bearer(userAToken));
      expect(emptyFutureRes.status).toBe(200);
      expect(emptyFutureRes.body.data).toEqual([]);
      expect(emptyFutureRes.body.meta.total).toBe(0);
    });

    it('handles past-end pagination, limit=100 boundary, and structured 422 validation envelope', async () => {
      await prisma.notification.createMany({
        data: [0, 1, 2].map((i) => ({
          id: randomUUID(),
          userId: userA.id,
          type: 'PROJECT_ARCHIVED',
          payload: { i },
        })),
      });

      const pastEnd = await request(app)
        .get('/api/v1/notifications?page=999&limit=20')
        .set(bearer(userAToken));
      expect(pastEnd.status).toBe(200);
      expect(pastEnd.body.data).toEqual([]);
      expect(pastEnd.body.meta).toEqual({
        page: 999,
        limit: 20,
        total: 3,
        totalPages: 1,
      });

      const maxLimit = await request(app)
        .get('/api/v1/notifications?page=1&limit=100')
        .set(bearer(userAToken));
      expect(maxLimit.status).toBe(200);
      expect(maxLimit.body.data).toHaveLength(3);
      expect(maxLimit.body.meta.limit).toBe(100);

      const invalidEnvelope = await request(app)
        .get('/api/v1/notifications?page=0')
        .set(bearer(userAToken));
      expect(invalidEnvelope.status).toBe(422);
      expect(invalidEnvelope.body.success).toBe(false);
      expect(typeof invalidEnvelope.body.error?.code).toBe('string');
      expect(typeof invalidEnvelope.body.error?.message).toBe('string');
      expect(invalidEnvelope.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    });
  });
});

describe('Comment mention producer (NP-01, DEC-803)', () => {
  let app: Express;
  let author: TempUser;
  let authorToken: string;
  let memberB: TempUser;
  let memberC: TempUser;
  let memberD: TempUser;
  let outsider: TempUser;
  const blockUserIds: string[] = [];

  let teamId: string;
  let projectId: string;
  let taskId: string;
  let taskTitle: string;
  let collector: CommentEventCollector;

  beforeAll(async () => {
    app = createApp();
    collector = await createCommentEventCollector();

    author = await seedTempUser({
      globalRole: 'Project Manager',
    });
    await prisma.user.update({
      where: { id: author.id },
      data: { fullName: 'Comment Author' },
    });
    authorToken = (await loginAs(app, author.email, author.password)).accessToken;

    memberB = await seedTempUser({ globalRole: 'Team Member' });
    memberC = await seedTempUser({ globalRole: 'Team Member' });
    memberD = await seedTempUser({ globalRole: 'Team Member' });
    outsider = await seedTempUser({ globalRole: 'Team Member' });
    blockUserIds.push(author.id, memberB.id, memberC.id, memberD.id, outsider.id);

    const team = await seedTempTeam(author.id);
    teamId = team.id;
    await addTeamMember(teamId, memberB.id, 'Member', author.id);
    await addTeamMember(teamId, memberC.id, 'Member', author.id);
    await addTeamMember(teamId, memberD.id, 'Member', author.id);

    const project = await seedTempProject(teamId, author.id);
    projectId = project.id;
    await addProjectMember(projectId, memberB.id, 'Contributor');
    await addProjectMember(projectId, memberC.id, 'Contributor');
    await addProjectMember(projectId, memberD.id, 'Viewer');

    const task = await seedTempTask(projectId, author.id, {
      title: 'Implement Comment Mention Producer',
    });
    taskId = task.id;
    taskTitle = task.title;
  }, 60_000);

  beforeEach(async () => {
    collector.clear();
    await prisma.comment.deleteMany({ where: { taskId } });
    await prisma.notification.deleteMany({
      where: { userId: { in: blockUserIds } },
    });
  });

  afterAll(async () => {
    await collector.close();
    await prisma.comment.deleteMany({ where: { taskId } });
    await prisma.notification.deleteMany({
      where: { userId: { in: blockUserIds } },
    });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    for (const userId of blockUserIds) {
      await deleteTempUser(userId);
    }
  }, 30_000);

  it('creates 1 COMMENT_MENTION DB row and emits Event #10 notification.created on 1-mention comment', async () => {
    const body = 'Hey @MemberB please take a look at this task';
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(bearer(authorToken))
      .send({ body, mentions: [memberB.id] });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const commentId = res.body.data.id as string;

    const dbRows = await prisma.notification.findMany({
      where: { userId: memberB.id },
    });
    expect(dbRows).toHaveLength(1);
    const dbRow = dbRows[0]!;
    expect(dbRow.type).toBe('COMMENT_MENTION');
    expect(dbRow.payload).toEqual({
      projectId,
      taskId,
      taskTitle,
      commentId,
      actorId: author.id,
      actorName: 'Comment Author',
      snippet: body,
    });

    const eventEntry = await collector.waitFor(
      (entry) =>
        entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
        entry.targetRoom === userRoom(memberB.id),
    );
    expect(eventEntry.envelope.actorId).toBe(author.id);
    expect(eventEntry.envelope.projectId).toBe(projectId);
    expect(eventEntry.envelope.data).toEqual({
      notificationId: dbRow.id,
      type: 'COMMENT_MENTION',
      payload: dbRow.payload,
    });
  });

  it('creates 0 notifications and emits 0 notification.created events when mentions is empty', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(bearer(authorToken))
      .send({ body: 'Comment without mentions', mentions: [] });

    expect(res.status).toBe(201);
    await collector.waitFor((entry) => entry.envelope.event === REALTIME_EVENTS.COMMENT_CREATED);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const dbCount = await prisma.notification.count({
      where: { userId: { in: blockUserIds } },
    });
    expect(dbCount).toBe(0);

    const notificationEvents = collector
      .all()
      .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED);
    expect(notificationEvents).toHaveLength(0);
  });

  it('suppresses self-mention: creates 0 notifications and emits 0 notification.created events', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(bearer(authorToken))
      .send({ body: 'Self mention comment', mentions: [author.id] });

    expect(res.status).toBe(201);
    await collector.waitFor((entry) => entry.envelope.event === REALTIME_EVENTS.COMMENT_CREATED);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const dbCount = await prisma.notification.count({
      where: { userId: { in: blockUserIds } },
    });
    expect(dbCount).toBe(0);

    const notificationEvents = collector
      .all()
      .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED);
    expect(notificationEvents).toHaveLength(0);
  });

  it('creates 3 DB rows and emits 3 notification.created events to individual user rooms for 3 mentions', async () => {
    const longBody = 'x'.repeat(180);
    const expectedSnippet = `${'x'.repeat(157)}...`;

    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(bearer(authorToken))
      .send({ body: longBody, mentions: [memberB.id, memberC.id, memberD.id] });

    expect(res.status).toBe(201);
    const commentId = res.body.data.id as string;

    const recipients = [memberB.id, memberC.id, memberD.id];
    const events = await Promise.all(
      recipients.map((uid) =>
        collector.waitFor(
          (entry) =>
            entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED &&
            entry.targetRoom === userRoom(uid),
        ),
      ),
    );
    expect(events).toHaveLength(3);

    const dbRows = await prisma.notification.findMany({
      where: { userId: { in: recipients } },
    });
    expect(dbRows).toHaveLength(3);
    for (const row of dbRows) {
      expect(row.type).toBe('COMMENT_MENTION');
      const payload = row.payload as Record<string, unknown>;
      expect(payload.commentId).toBe(commentId);
      expect(payload.snippet).toBe(expectedSnippet);
    }
  });

  it('returns 422 MENTION_INVALID_USER (Stage 1) with 0 notifications and 0 events', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(bearer(authorToken))
      .send({ body: 'Unknown user mention', mentions: [randomUUID()] });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe(ERROR_CODES.MENTION_INVALID_USER);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const dbCount = await prisma.notification.count({
      where: { userId: { in: blockUserIds } },
    });
    expect(dbCount).toBe(0);

    const notificationEvents = collector
      .all()
      .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED);
    expect(notificationEvents).toHaveLength(0);
  });

  it('returns 422 MENTION_NOT_PROJECT_MEMBER (Stage 2) with 0 notifications and 0 events', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(bearer(authorToken))
      .send({ body: 'Non-member mention', mentions: [outsider.id] });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe(ERROR_CODES.MENTION_NOT_PROJECT_MEMBER);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const dbCount = await prisma.notification.count({
      where: { userId: { in: blockUserIds } },
    });
    expect(dbCount).toBe(0);

    const notificationEvents = collector
      .all()
      .filter((entry) => entry.envelope.event === REALTIME_EVENTS.NOTIFICATION_CREATED);
    expect(notificationEvents).toHaveLength(0);
  });
});
