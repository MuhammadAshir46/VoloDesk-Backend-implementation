/**
 * @file tests/realtime/notifications.rt.test.ts
 * @description End-to-end Socket.IO delivery tests for Event #10 `notification.created`
 * (Phase 8 Package H). Real Socket.IO client + ephemeral HTTP server + real Express +
 * real PostgreSQL + real Redis Pub/Sub.
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { io as ioClient, type Socket } from 'socket.io-client';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/core/db/prisma.js';
import {
  initSocketGateway,
  type AppSocketServer,
} from '../../src/realtime/gateway.js';
import {
  REALTIME_EVENTS,
  projectRoom,
  type CommentCreatedEnvelope,
  type NotificationCreatedEnvelope,
  type SubscriptionAckResponse,
} from '../../shared/socket.contract.js';
import {
  bearer,
  deleteTempUser,
  loginAs,
  seedTempUser,
  type TempUser,
} from '../helpers/auth-test-helpers.js';
import {
  addProjectMember,
  addTeamMember,
  cleanupProjects,
  cleanupTeams,
  seedTempProject,
  seedTempTeam,
} from '../helpers/team-project-helpers.js';
import {
  cleanupTasks,
  seedTempTask,
} from '../helpers/task-test-helpers.js';

describe('Notifications Realtime — Socket.IO Event #10 (Phase 8 Package H)', () => {
  let app: Express;
  let server: http.Server;
  let ioServer: AppSocketServer;
  let port: number;
  let sockets: Socket[] = [];

  let userA: TempUser;
  let userB: TempUser;
  let userC: TempUser;
  let tokenA: string;
  let tokenB: string;
  let tokenC: string;
  const createdUserIds: string[] = [];

  let projectId: string;
  const createdTaskIds: string[] = [];

  beforeAll(async () => {
    app = createApp();
    server = http.createServer(app);
    ioServer = await initSocketGateway(server);

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo | null;
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind ephemeral HTTP server'));
          return;
        }
        port = addr.port;
        resolve();
      });
    });

    userA = await seedTempUser({ globalRole: 'Administrator' });
    userB = await seedTempUser({ globalRole: 'Team Member' });
    userC = await seedTempUser({ globalRole: 'Team Member' });
    createdUserIds.push(userA.id, userB.id, userC.id);

    tokenA = (await loginAs(app, userA.email, userA.password)).accessToken;
    tokenB = (await loginAs(app, userB.email, userB.password)).accessToken;
    tokenC = (await loginAs(app, userC.email, userC.password)).accessToken;

    const team = await seedTempTeam(userA.id);
    await addTeamMember(team.id, userB.id, 'Member', userA.id);
    await addTeamMember(team.id, userC.id, 'Member', userA.id);

    const project = await seedTempProject(team.id, userA.id, {
      title: 'RT Notifications Test Project',
    });
    projectId = project.id;
    await addProjectMember(projectId, userB.id, 'Contributor');
    await addProjectMember(projectId, userC.id, 'Contributor');
  }, 60_000);

  afterEach(async () => {
    for (const s of sockets) {
      if (s.connected) {
        s.disconnect();
      }
    }
    sockets = [];

    // Brief drain so late Redis Pub/Sub frames do not bleed across tests
    await new Promise((resolve) => setTimeout(resolve, 40));

    if (createdTaskIds.length > 0) {
      await prisma.comment.deleteMany({
        where: { taskId: { in: createdTaskIds } },
      });
      await prisma.taskAssignee.deleteMany({
        where: { taskId: { in: createdTaskIds } },
      });
    }
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
  });

  afterAll(async () => {
    for (const s of sockets) {
      if (s.connected) {
        s.disconnect();
      }
    }
    sockets = [];

    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();

    for (const userId of [...createdUserIds].reverse()) {
      await deleteTempUser(userId);
    }

    if (ioServer) {
      await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30_000);

  function connectUser(token: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = ioClient(`http://127.0.0.1:${port}`, {
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });

      const timer = setTimeout(() => {
        socket.off('connect', onConnect);
        socket.off('connect_error', onError);
        socket.disconnect();
        reject(new Error('connect timeout'));
      }, 3000);

      function onConnect(): void {
        clearTimeout(timer);
        socket.off('connect_error', onError);
        sockets.push(socket);
        resolve(socket);
      }

      function onError(err: Error): void {
        clearTimeout(timer);
        socket.off('connect', onConnect);
        socket.disconnect();
        reject(err);
      }

      socket.once('connect', onConnect);
      socket.once('connect_error', onError);
    });
  }

  function waitForEvent<T = unknown>(
    socket: Socket,
    eventName: string,
    predicate?: (payload: T) => boolean,
    timeoutMs = 2000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(eventName, handler);
        reject(new Error(`${eventName} timeout`));
      }, timeoutMs);

      function handler(data: T): void {
        if (!predicate || predicate(data)) {
          clearTimeout(timer);
          socket.off(eventName, handler);
          resolve(data);
        }
      }

      socket.on(eventName, handler);
    });
  }

  function expectNoEvent(
    socket: Socket,
    eventName: string,
    waitMs = 1000,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let fired = false;
      const handler = (): void => {
        fired = true;
      };
      socket.once(eventName, handler);
      setTimeout(() => {
        socket.off(eventName, handler);
        if (fired) {
          reject(new Error(`Unexpected ${eventName}`));
        } else {
          resolve();
        }
      }, waitMs);
    });
  }

  it('delivers Event #10 notification.created on task assign (NP-06) with self-suppression', async () => {
    const task = await seedTempTask(projectId, userA.id, {
      title: `Assign RT Task ${randomUUID().slice(0, 6)}`,
    });
    createdTaskIds.push(task.id);

    const [socketA, socketB] = await Promise.all([
      connectUser(tokenA),
      connectUser(tokenB),
    ]);

    const recipientPromise = waitForEvent<NotificationCreatedEnvelope>(
      socketB,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      (env) =>
        env.data.type === 'TASK_ASSIGNED' &&
        (env.data.payload as { taskId?: string }).taskId === task.id,
      2000,
    );
    const noSelfPromise = expectNoEvent(
      socketA,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      1000,
    );

    const assignRes = await request(app)
      .post(`/api/v1/tasks/${task.id}/assignees`)
      .set(bearer(tokenA))
      .send({ userId: userB.id });

    expect(assignRes.status).toBe(200);

    const [envelope] = await Promise.all([recipientPromise, noSelfPromise]);
    expect(envelope.event).toBe(REALTIME_EVENTS.NOTIFICATION_CREATED);
    expect(envelope.actorId).toBe(userA.id);
    expect(envelope.projectId).toBe(projectId);
    expect(envelope.data.type).toBe('TASK_ASSIGNED');
    expect(envelope.data.payload).toMatchObject({
      projectId,
      taskId: task.id,
      actorId: userA.id,
    });

    const dbRow = await prisma.notification.findUnique({
      where: { id: envelope.data.notificationId },
    });
    expect(dbRow).not.toBeNull();
    expect(dbRow?.userId).toBe(userB.id);
    expect(dbRow?.type).toBe('TASK_ASSIGNED');
  }, 15_000);

  it('delivers COMMENT_MENTION notification.created alongside comment.created (NP-01)', async () => {
    const task = await seedTempTask(projectId, userA.id, {
      title: `Comment RT Task ${randomUUID().slice(0, 6)}`,
    });
    createdTaskIds.push(task.id);

    const [socketA, socketB] = await Promise.all([
      connectUser(tokenA),
      connectUser(tokenB),
    ]);

    const subAck = await new Promise<SubscriptionAckResponse>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('subscribe timeout')), 2000);
      socketA.emit('subscribe:project', { projectId }, (res: SubscriptionAckResponse) => {
        clearTimeout(timer);
        resolve(res);
      });
    });
    expect(subAck.ok).toBe(true);
    expect(subAck.room).toBe(projectRoom(projectId));

    const longBody = `Please review this thread: ${'a'.repeat(180)}`;
    const notifPromise = waitForEvent<NotificationCreatedEnvelope>(
      socketB,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      (env) => env.data.type === 'COMMENT_MENTION',
      2000,
    );
    const commentPromise = waitForEvent<CommentCreatedEnvelope>(
      socketA,
      REALTIME_EVENTS.COMMENT_CREATED,
      (env) => env.data.taskId === task.id,
      2000,
    );

    const commentRes = await request(app)
      .post(`/api/v1/tasks/${task.id}/comments`)
      .set(bearer(tokenA))
      .send({ body: longBody, mentions: [userB.id] });

    expect(commentRes.status).toBe(201);
    const commentId = commentRes.body.data.id as string;

    const [notifEnv, commentEnv] = await Promise.all([notifPromise, commentPromise]);
    expect(commentEnv.event).toBe(REALTIME_EVENTS.COMMENT_CREATED);
    expect(commentEnv.data.commentId).toBe(commentId);

    expect(notifEnv.event).toBe(REALTIME_EVENTS.NOTIFICATION_CREATED);
    expect(notifEnv.data.type).toBe('COMMENT_MENTION');
    const payload = notifEnv.data.payload as {
      commentId?: string;
      snippet?: string;
      taskId?: string;
    };
    expect(payload.commentId).toBe(commentId);
    expect(payload.taskId).toBe(task.id);
    expect(typeof payload.snippet).toBe('string');
    expect((payload.snippet ?? '').length).toBeLessThanOrEqual(160);
  }, 15_000);

  it('enforces cross-user room isolation so non-recipient C receives nothing on task create (NP-05)', async () => {
    const [socketB, socketC] = await Promise.all([
      connectUser(tokenB),
      connectUser(tokenC),
    ]);

    const bPromise = waitForEvent<NotificationCreatedEnvelope>(
      socketB,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      (env) => env.data.type === 'TASK_ASSIGNED',
      2000,
    );
    const cNoEventPromise = expectNoEvent(
      socketC,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      2000,
    );

    const createRes = await request(app)
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(bearer(tokenA))
      .send({
        title: `Isolated Create ${randomUUID().slice(0, 6)}`,
        assigneeIds: [userB.id],
      });

    expect(createRes.status).toBe(201);
    const createdTaskId = createRes.body.data.id as string;
    createdTaskIds.push(createdTaskId);

    const [bEnv] = await Promise.all([bPromise, cNoEventPromise]);
    expect(bEnv.data.type).toBe('TASK_ASSIGNED');
    expect((bEnv.data.payload as { taskId?: string }).taskId).toBe(createdTaskId);
  }, 15_000);

  it('supports reconnect catch-up via REST without Socket.IO replay duplicates (FR-NOTIF-04)', async () => {
    const task = await seedTempTask(projectId, userA.id, {
      title: `Offline Catchup Task ${randomUUID().slice(0, 6)}`,
    });
    createdTaskIds.push(task.id);

    const sinceIso = new Date().toISOString();
    const socketB1 = await connectUser(tokenB);

    const firstEventPromise = waitForEvent<NotificationCreatedEnvelope>(
      socketB1,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      (env) => env.data.type === 'TASK_ASSIGNED',
      2000,
    );

    const assignRes = await request(app)
      .post(`/api/v1/tasks/${task.id}/assignees`)
      .set(bearer(tokenA))
      .send({ userId: userB.id });
    expect(assignRes.status).toBe(200);

    const firstEnv = await firstEventPromise;
    const onlineNotifId = firstEnv.data.notificationId;

    // Disconnect B so B misses the next notification in real-time
    socketB1.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 40));

    const commentRes = await request(app)
      .post(`/api/v1/tasks/${task.id}/comments`)
      .set(bearer(tokenA))
      .send({ body: 'Offline ping @userB', mentions: [userB.id] });
    expect(commentRes.status).toBe(201);

    // Reconnect Socket.IO client — should NOT replay prior events
    const socketB2 = await connectUser(tokenB);
    await expectNoEvent(socketB2, REALTIME_EVENTS.NOTIFICATION_CREATED, 500);

    // Catch up via REST unread list
    const restRes = await request(app)
      .get(
        `/api/v1/notifications?unreadOnly=true&since=${encodeURIComponent(sinceIso)}`,
      )
      .set(bearer(tokenB));

    expect(restRes.status).toBe(200);
    const rows = restRes.body.data as Array<{ id: string; type: string }>;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.some((r) => r.id === onlineNotifId && r.type === 'TASK_ASSIGNED')).toBe(true);
    expect(rows.some((r) => r.type === 'COMMENT_MENTION')).toBe(true);
  }, 15_000);

  it('fans out a single notificationId across multiple concurrent sockets for the same user', async () => {
    const task = await seedTempTask(projectId, userA.id, {
      title: `Multi-tab RT Task ${randomUUID().slice(0, 6)}`,
    });
    createdTaskIds.push(task.id);

    const [tab1, tab2] = await Promise.all([
      connectUser(tokenB),
      connectUser(tokenB),
    ]);

    const p1 = waitForEvent<NotificationCreatedEnvelope>(
      tab1,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      (env) =>
        env.data.type === 'TASK_ASSIGNED' &&
        (env.data.payload as { taskId?: string }).taskId === task.id,
      2000,
    );
    const p2 = waitForEvent<NotificationCreatedEnvelope>(
      tab2,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      (env) =>
        env.data.type === 'TASK_ASSIGNED' &&
        (env.data.payload as { taskId?: string }).taskId === task.id,
      2000,
    );

    const assignRes = await request(app)
      .post(`/api/v1/tasks/${task.id}/assignees`)
      .set(bearer(tokenA))
      .send({ userId: userB.id });
    expect(assignRes.status).toBe(200);

    const [env1, env2] = await Promise.all([p1, p2]);
    expect(env1.data.notificationId).toBe(env2.data.notificationId);
    expect(env1.eventId).toBe(env2.eventId);

    const dbCount = await prisma.notification.count({
      where: { id: env1.data.notificationId },
    });
    expect(dbCount).toBe(1);
  }, 15_000);

  it('emits zero phantom notification.created events when request fails validation (422)', async () => {
    const socketB = await connectUser(tokenB);

    const noPhantomPromise = expectNoEvent(
      socketB,
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      1000,
    );

    const badRes = await request(app)
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(bearer(tokenA))
      .send({
        title: '',
        assigneeIds: [userB.id],
      });

    expect(badRes.status).toBe(422);
    await noPhantomPromise;

    const count = await prisma.notification.count({
      where: { userId: userB.id },
    });
    expect(count).toBe(0);
  }, 15_000);
});
