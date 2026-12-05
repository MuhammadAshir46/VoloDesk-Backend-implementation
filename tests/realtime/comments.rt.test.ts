/**
 * @file tests/realtime/comments.rt.test.ts
 * @description Socket.IO wire-level integration tests for the Comments module
 * (Phase 7F). Real `socket.io-client` connections + ephemeral HTTP server +
 * real Socket.IO gateway + real PostgreSQL 16 + real Redis 7 Pub/Sub.
 *
 * Complements Phase 7E (which verified Redis `rt:events` publishing). Together
 * 7E + 7F verify end-to-end delivery from HTTP mutation -> PostgreSQL -> Redis
 * -> Socket.IO room fan-out.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { Socket as ClientSocket } from "socket.io-client";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/core/db/prisma.js";
import {
  initSocketGateway,
  type AppSocketServer,
} from "../../src/realtime/gateway.js";
import {
  REALTIME_EVENTS,
  projectRoom,
  type CommentCreatedEnvelope,
  type CommentDeletedEnvelope,
  type CommentUpdatedEnvelope,
  type SubscriptionAckResponse,
} from "../../shared/socket.contract.js";
import {
  bearer,
  deleteTempUser,
  loginAs,
  seedTempUser,
} from "../helpers/auth-test-helpers.js";
import {
  addProjectMember,
  cleanupProjects,
  cleanupTeams,
  seedTempProject,
  seedTempTeam,
} from "../helpers/team-project-helpers.js";
import { cleanupTasks, seedTempTask } from "../helpers/task-test-helpers.js";
import {
  buildTestJwt,
  connectTestSocket,
  waitForConnectError,
  waitForEvent,
} from "../helpers/socket-test-helpers.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("Comments realtime (Socket.IO wire — Phase 7F)", () => {
  let app: Express;
  let httpServer: http.Server;
  let io: AppSocketServer;
  let basePort: number;

  const createdUserIds: string[] = [];
  const createdTaskIds: string[] = [];
  const openSockets: ClientSocket[] = [];

  let adminId: string;
  let adminToken: string;
  let tm1Id: string;
  let tm1Token: string;
  let tm2Token: string;
  let outsiderId: string;
  let outsiderToken: string;

  let projectAId: string;
  let projectBId: string;
  let taskAId: string;
  let taskBId: string;

  beforeAll(async () => {
    app = createApp();
    httpServer = http.createServer(app);

    await new Promise<void>((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });

    const addr = httpServer.address() as AddressInfo | null;
    if (!addr || typeof addr === "string") {
      throw new Error("Ephemeral httpServer did not bind to a numeric port");
    }
    basePort = addr.port;
    io = await initSocketGateway(httpServer);

    const admin = await seedTempUser({ globalRole: "Administrator" });
    createdUserIds.push(admin.id);
    adminId = admin.id;
    adminToken = (await loginAs(app, admin.email, admin.password)).accessToken;

    const tm1 = await seedTempUser({ globalRole: "Team Member" });
    createdUserIds.push(tm1.id);
    tm1Id = tm1.id;
    tm1Token = (await loginAs(app, tm1.email, tm1.password)).accessToken;

    const tm2 = await seedTempUser({ globalRole: "Team Member" });
    createdUserIds.push(tm2.id);
    tm2Token = (await loginAs(app, tm2.email, tm2.password)).accessToken;

    const outsider = await seedTempUser({ globalRole: "Team Member" });
    createdUserIds.push(outsider.id);
    outsiderId = outsider.id;
    outsiderToken = (await loginAs(app, outsider.email, outsider.password))
      .accessToken;

    const teamA = await seedTempTeam(adminId);
    const projectA = await seedTempProject(teamA.id, adminId);
    projectAId = projectA.id;
    await addProjectMember(projectAId, tm1Id, "Contributor");
    await addProjectMember(projectAId, tm2.id, "Contributor");

    const teamB = await seedTempTeam(outsiderId);
    const projectB = await seedTempProject(teamB.id, outsiderId);
    projectBId = projectB.id;

    const taskA = await seedTempTask(projectAId, adminId, {
      title: "RT Comment Task A",
    });
    taskAId = taskA.id;
    createdTaskIds.push(taskAId);

    const taskB = await seedTempTask(projectBId, outsiderId, {
      title: "RT Comment Task B",
    });
    taskBId = taskB.id;
    createdTaskIds.push(taskBId);
  }, 60_000);

  afterEach(async () => {
    for (const s of openSockets) {
      if (s.connected) {
        s.disconnect();
      }
    }
    openSockets.length = 0;

    if (createdTaskIds.length > 0) {
      await prisma.comment.deleteMany({
        where: { taskId: { in: createdTaskIds } },
      });
    }
  });

  afterAll(async () => {
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();

    for (const userId of [...createdUserIds].reverse()) {
      await deleteTempUser(userId);
    }
    createdUserIds.length = 0;

    if (io) {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  }, 30_000);

  async function connectAndSubscribe(
    token: string,
    projectId: string,
  ): Promise<ClientSocket> {
    const socket = connectTestSocket(basePort, token);
    openSockets.push(socket);
    await waitForEvent(socket, "connect", undefined, 5_000);

    const ack = await new Promise<SubscriptionAckResponse>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timeout waiting for subscribe:project ack")),
          3_000,
        );
        socket.emit(
          "subscribe:project",
          { projectId },
          (res: SubscriptionAckResponse) => {
            clearTimeout(timer);
            resolve(res);
          },
        );
      },
    );

    expect(ack.ok).toBe(true);
    expect(ack.room).toBe(projectRoom(projectId));
    return socket;
  }

  async function unsubscribeFromProject(
    socket: ClientSocket,
    projectId: string,
  ): Promise<void> {
    const ack = await new Promise<SubscriptionAckResponse>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timeout waiting for unsubscribe:project ack")),
          3_000,
        );
        socket.emit(
          "unsubscribe:project",
          { projectId },
          (res: SubscriptionAckResponse) => {
            clearTimeout(timer);
            resolve(res);
          },
        );
      },
    );

    expect(ack.ok).toBe(true);
  }

  it("delivers comment.created to project room subscribers", async () => {
    const socket = await connectAndSubscribe(tm2Token, projectAId);

    const eventPromise = waitForEvent<CommentCreatedEnvelope>(
      socket,
      REALTIME_EVENTS.COMMENT_CREATED,
      (env) => env.data.taskId === taskAId,
      2_000,
    );

    const res = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "Wire test created" });

    expect(res.status).toBe(201);
    const createdId = res.body.data.id as string;

    const envelope = await eventPromise;
    expect(envelope.event).toBe(REALTIME_EVENTS.COMMENT_CREATED);
    expect(envelope.projectId).toBe(projectAId);
    expect(envelope.actorId).toBe(tm1Id);
    expect(envelope.data).toEqual({
      commentId: createdId,
      taskId: taskAId,
      body: "Wire test created",
    });
  }, 15_000);

  it("delivers comment.updated with updatedAt matching DB", async () => {
    const createRes = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "Before wire update" });
    expect(createRes.status).toBe(201);
    const commentId = createRes.body.data.id as string;

    const socket = await connectAndSubscribe(tm2Token, projectAId);

    const eventPromise = waitForEvent<CommentUpdatedEnvelope>(
      socket,
      REALTIME_EVENTS.COMMENT_UPDATED,
      (env) => env.data.commentId === commentId,
      2_000,
    );

    const patchRes = await request(app)
      .patch(`/api/v1/tasks/${taskAId}/comments/${commentId}`)
      .set(bearer(tm1Token))
      .send({ body: "After wire update" });

    expect(patchRes.status).toBe(200);
    const dbUpdatedAt = patchRes.body.data.updatedAt as string;
    expect(typeof dbUpdatedAt).toBe("string");

    const envelope = await eventPromise;
    expect(envelope.event).toBe(REALTIME_EVENTS.COMMENT_UPDATED);
    expect(envelope.projectId).toBe(projectAId);
    expect(envelope.actorId).toBe(tm1Id);
    expect(envelope.data).toEqual({
      commentId,
      taskId: taskAId,
      body: "After wire update",
      updatedAt: dbUpdatedAt,
    });
  }, 15_000);

  it("delivers comment.deleted to project room", async () => {
    const comment = await prisma.comment.create({
      data: {
        taskId: taskAId,
        authorId: tm1Id,
        body: "To be deleted over wire",
      },
    });

    const socket = await connectAndSubscribe(tm2Token, projectAId);

    const eventPromise = waitForEvent<CommentDeletedEnvelope>(
      socket,
      REALTIME_EVENTS.COMMENT_DELETED,
      (env) => env.data.commentId === comment.id,
      2_000,
    );

    const delRes = await request(app)
      .delete(`/api/v1/tasks/${taskAId}/comments/${comment.id}`)
      .set(bearer(tm1Token));

    expect(delRes.status).toBe(200);
    expect(delRes.body.data).toBeNull();

    const envelope = await eventPromise;
    expect(envelope.event).toBe(REALTIME_EVENTS.COMMENT_DELETED);
    expect(envelope.projectId).toBe(projectAId);
    expect(envelope.actorId).toBe(tm1Id);
    expect(envelope.data).toEqual({
      commentId: comment.id,
      taskId: taskAId,
    });

    const remaining = await prisma.comment.findUnique({
      where: { id: comment.id },
    });
    expect(remaining).toBeNull();
  }, 15_000);

  it("fans out comment.created to multiple project room members", async () => {
    const [socketAdmin, socketTm2] = await Promise.all([
      connectAndSubscribe(adminToken, projectAId),
      connectAndSubscribe(tm2Token, projectAId),
    ]);

    const adminPromise = waitForEvent<CommentCreatedEnvelope>(
      socketAdmin,
      REALTIME_EVENTS.COMMENT_CREATED,
      (env) => env.data.body === "Fan-out message",
      2_000,
    );
    const tm2Promise = waitForEvent<CommentCreatedEnvelope>(
      socketTm2,
      REALTIME_EVENTS.COMMENT_CREATED,
      (env) => env.data.body === "Fan-out message",
      2_000,
    );

    const res = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "Fan-out message" });
    expect(res.status).toBe(201);

    const [adminEnv, tm2Env] = await Promise.all([adminPromise, tm2Promise]);
    expect(adminEnv.eventId).toBe(tm2Env.eventId);
    expect(adminEnv.data).toEqual(tm2Env.data);
  }, 15_000);

  it("does not deliver comment events to sockets in different project rooms", async () => {
    const socketA = await connectAndSubscribe(tm1Token, projectAId);

    const leakedEvents: string[] = [];
    const tracked = [
      REALTIME_EVENTS.COMMENT_CREATED,
      REALTIME_EVENTS.COMMENT_UPDATED,
      REALTIME_EVENTS.COMMENT_DELETED,
    ] as const;

    for (const ev of tracked) {
      socketA.on(ev, (env: { projectId?: string }) => {
        if (env.projectId === projectBId) {
          leakedEvents.push(ev);
        }
      });
    }

    const createRes = await request(app)
      .post(`/api/v1/tasks/${taskBId}/comments`)
      .set(bearer(outsiderToken))
      .send({ body: "Project B isolated comment" });
    expect(createRes.status).toBe(201);

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(leakedEvents).toEqual([]);
  }, 15_000);

  it("unsubscribed socket does not receive comment events", async () => {
    const socket = await connectAndSubscribe(tm2Token, projectAId);
    await unsubscribeFromProject(socket, projectAId);

    const received: string[] = [];
    socket.on(REALTIME_EVENTS.COMMENT_CREATED, (env: { projectId?: string }) => {
      if (env.projectId === projectAId) {
        received.push(REALTIME_EVENTS.COMMENT_CREATED);
      }
    });

    const res = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "After unsubscribe" });
    expect(res.status).toBe(201);

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(received).toEqual([]);
  }, 15_000);

  it("delivers standard envelope { eventId, event, timestamp, actorId, projectId, data }", async () => {
    const socket = await connectAndSubscribe(tm2Token, projectAId);

    const eventPromise = waitForEvent<CommentCreatedEnvelope>(
      socket,
      REALTIME_EVENTS.COMMENT_CREATED,
      (env) => env.data.body === "Envelope shape check",
      2_000,
    );

    const res = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "Envelope shape check" });
    expect(res.status).toBe(201);

    const envelope = await eventPromise;
    expect(envelope.eventId).toMatch(UUID_REGEX);
    expect(envelope.event).toBe(REALTIME_EVENTS.COMMENT_CREATED);
    expect(Number.isNaN(Date.parse(envelope.timestamp))).toBe(false);
    expect(envelope.actorId).toBe(tm1Id);
    expect(envelope.projectId).toBe(projectAId);
    expect(envelope.data).toEqual({
      commentId: res.body.data.id,
      taskId: taskAId,
      body: "Envelope shape check",
    });
  }, 15_000);

  it("does not emit comment.created when mention validation fails", async () => {
    const socket = await connectAndSubscribe(tm2Token, projectAId);

    const emitted: string[] = [];
    socket.on(REALTIME_EVENTS.COMMENT_CREATED, () => {
      emitted.push(REALTIME_EVENTS.COMMENT_CREATED);
    });

    const stage1Fail = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "Missing user", mentions: [randomUUID()] });
    expect(stage1Fail.status).toBe(422);

    const stage2Fail = await request(app)
      .post(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token))
      .send({ body: "Non-member user", mentions: [outsiderId] });
    expect(stage2Fail.status).toBe(422);

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(emitted).toEqual([]);
  }, 15_000);

  it("GET /comments and GET /comments/:commentId emit no realtime events", async () => {
    const comment = await prisma.comment.create({
      data: { taskId: taskAId, authorId: tm1Id, body: "Read-only check" },
    });

    const socket = await connectAndSubscribe(tm2Token, projectAId);

    const emitted: string[] = [];
    for (const ev of [
      REALTIME_EVENTS.COMMENT_CREATED,
      REALTIME_EVENTS.COMMENT_UPDATED,
      REALTIME_EVENTS.COMMENT_DELETED,
    ] as const) {
      socket.on(ev, () => emitted.push(ev));
    }

    const listRes = await request(app)
      .get(`/api/v1/tasks/${taskAId}/comments`)
      .set(bearer(tm1Token));
    expect(listRes.status).toBe(200);

    const singleRes = await request(app)
      .get(`/api/v1/tasks/${taskAId}/comments/${comment.id}`)
      .set(bearer(tm1Token));
    expect(singleRes.status).toBe(200);

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(emitted).toEqual([]);
  }, 15_000);

  it("rejects unauthenticated socket handshake at auth gate", async () => {
    const socket = connectTestSocket(basePort, null);
    openSockets.push(socket);

    const err = await waitForConnectError(socket, 3_000);
    expect(err.message).toContain("AUTH_TOKEN_MISSING");
  }, 15_000);

  it("rejects socket handshake for inactive user", async () => {
    const deactivated = await seedTempUser({ globalRole: "Team Member" });
    createdUserIds.push(deactivated.id);
    await prisma.user.update({
      where: { id: deactivated.id },
      data: { isActive: false },
    });

    const token = buildTestJwt(deactivated.id, {
      globalRole: "Team Member",
    });
    const socket = connectTestSocket(basePort, token);
    openSockets.push(socket);

    const err = await waitForConnectError(socket, 3_000);
    expect(err.message).toContain("AUTH_ACCOUNT_INACTIVE");
  }, 15_000);
});
