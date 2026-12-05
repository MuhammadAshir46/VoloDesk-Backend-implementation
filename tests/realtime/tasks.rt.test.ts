/**
 * @file tests/realtime/tasks.rt.test.ts
 * @description Real-time Socket.IO integration tests for Phase 4 Tasks events (Chunk 4F).
 *
 * Executes against a real Express app, ephemeral HTTP server, real Socket.IO
 * gateway + client handshake (JWT auth), real PostgreSQL, and real Redis Pub/Sub.
 * Zero mocks, zero stubs, zero skipped tests.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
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
  type SubscriptionAckResponse,
  type TaskAssignedEnvelope,
  type TaskCreatedEnvelope,
  type TaskDeletedEnvelope,
  type TaskStatusChangedEnvelope,
  type TaskUpdatedEnvelope,
} from "../../shared/socket.contract.js";
import {
  seedTempUser,
  deleteTempUser,
  loginAs,
  bearer,
} from "../helpers/auth-test-helpers.js";
import {
  seedTempTeam,
  seedTempProject,
  addProjectMember,
  cleanupProjects,
  cleanupTeams,
} from "../helpers/team-project-helpers.js";
import { seedTempTask, cleanupTasks } from "../helpers/task-test-helpers.js";
import {
  connectTestSocket,
  waitForEvent,
} from "../helpers/socket-test-helpers.js";

describe("RT — Tasks events (Phase 4 Chunk 4F)", () => {
  let app: Express;
  let httpServer: http.Server;
  let io: AppSocketServer;
  let basePort: number;

  const createdUserIds: string[] = [];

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
  }, 30_000);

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

  async function connectSocket(token: string): Promise<ClientSocket> {
    const socket = connectTestSocket(basePort, token);
    await waitForEvent(socket, "connect", undefined, 5_000);
    return socket;
  }

  async function subscribeToProject(
    socket: ClientSocket,
    projectId: string,
  ): Promise<void> {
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
  }

  async function setupRealtimeScope(): Promise<{
    adminToken: string;
    adminId: string;
    projectId: string;
    teamId: string;
    socket: ClientSocket;
  }> {
    const admin = await seedTempUser({ globalRole: "Administrator" });
    createdUserIds.push(admin.id);
    const loginResult = await loginAs(app, admin.email, admin.password);
    const team = await seedTempTeam(admin.id);
    const project = await seedTempProject(team.id, admin.id);

    const socket = await connectSocket(loginResult.accessToken);
    await subscribeToProject(socket, project.id);

    return {
      adminToken: loginResult.accessToken,
      adminId: admin.id,
      projectId: project.id,
      teamId: team.id,
      socket,
    };
  }

  // ==========================================================================
  // 1. task.created
  // ==========================================================================
  describe("task.created", () => {
    it("emits task.created to project room when task is created via POST", async () => {
      const { adminToken, adminId, projectId, socket } =
        await setupRealtimeScope();

      try {
        const eventPromise = waitForEvent<TaskCreatedEnvelope>(
          socket,
          REALTIME_EVENTS.TASK_CREATED,
          (env) => env.data.title === "RT Task 1",
          3_000,
        );

        const res = await request(app)
          .post(`/api/v1/projects/${projectId}/tasks`)
          .set(bearer(adminToken))
          .send({ title: "RT Task 1" });

        expect(res.status).toBe(201);
        const createdId = res.body.data.id as string;

        const envelope = await eventPromise;
        expect(envelope.event).toBe(REALTIME_EVENTS.TASK_CREATED);
        expect(envelope.projectId).toBe(projectId);
        expect(envelope.actorId).toBe(adminId);
        expect(envelope.data).toEqual({
          taskId: createdId,
          title: "RT Task 1",
          status: "TODO",
          priority: "MEDIUM",
        });
      } finally {
        socket.disconnect();
      }
    }, 15_000);
  });

  // ==========================================================================
  // 2. task.updated
  // ==========================================================================
  describe("task.updated", () => {
    it("emits task.updated to project room when task metadata changes via PATCH", async () => {
      const { adminToken, adminId, projectId, socket } =
        await setupRealtimeScope();

      try {
        const task = await seedTempTask(projectId, adminId, {
          title: "Before Update",
          priority: "LOW",
        });

        const eventPromise = waitForEvent<TaskUpdatedEnvelope>(
          socket,
          REALTIME_EVENTS.TASK_UPDATED,
          (env) => env.data.taskId === task.id,
          3_000,
        );

        const res = await request(app)
          .patch(`/api/v1/tasks/${task.id}`)
          .set(bearer(adminToken))
          .send({ title: "Updated", priority: "HIGH" });

        expect(res.status).toBe(200);

        const envelope = await eventPromise;
        expect(envelope.event).toBe(REALTIME_EVENTS.TASK_UPDATED);
        expect(envelope.projectId).toBe(projectId);
        expect(envelope.actorId).toBe(adminId);
        expect(envelope.data).toEqual({
          taskId: task.id,
          changes: {
            title: "Updated",
            priority: "HIGH",
          },
        });
      } finally {
        socket.disconnect();
      }
    }, 15_000);
  });

  // ==========================================================================
  // 3. task.status_changed
  // ==========================================================================
  describe("task.status_changed", () => {
    it("emits task.status_changed when status transitions via PATCH /status", async () => {
      const { adminToken, adminId, projectId, socket } =
        await setupRealtimeScope();

      try {
        const task = await seedTempTask(projectId, adminId, {
          status: "TODO",
        });

        const eventPromise = waitForEvent<TaskStatusChangedEnvelope>(
          socket,
          REALTIME_EVENTS.TASK_STATUS_CHANGED,
          (env) => env.data.taskId === task.id,
          3_000,
        );

        const res = await request(app)
          .patch(`/api/v1/tasks/${task.id}/status`)
          .set(bearer(adminToken))
          .send({ status: "IN_PROGRESS" });

        expect(res.status).toBe(200);

        const envelope = await eventPromise;
        expect(envelope.event).toBe(REALTIME_EVENTS.TASK_STATUS_CHANGED);
        expect(envelope.projectId).toBe(projectId);
        expect(envelope.actorId).toBe(adminId);
        expect(envelope.data).toEqual({
          taskId: task.id,
          oldStatus: "TODO",
          newStatus: "IN_PROGRESS",
        });
      } finally {
        socket.disconnect();
      }
    }, 15_000);
  });

  // ==========================================================================
  // 4. task.assigned (2 tests: assign + unassign)
  // ==========================================================================
  describe("task.assigned", () => {
    it("emits task.assigned to project AND user rooms on assign", async () => {
      const { adminToken, adminId, projectId, socket: adminSocket } =
        await setupRealtimeScope();

      const pm = await seedTempUser({ globalRole: "Project Manager" });
      createdUserIds.push(pm.id);
      const pmLogin = await loginAs(app, pm.email, pm.password);
      await addProjectMember(projectId, pm.id, "Contributor");

      // PM connects without subscribing to projectId — verifies personal user:{pmId} room broadcast
      const pmSocket = await connectSocket(pmLogin.accessToken);

      try {
        const task = await seedTempTask(projectId, adminId);

        const adminEventPromise = waitForEvent<TaskAssignedEnvelope>(
          adminSocket,
          REALTIME_EVENTS.TASK_ASSIGNED,
          (env) =>
            env.data.taskId === task.id &&
            env.data.assigned.action === "assigned",
          3_000,
        );

        const pmEventPromise = waitForEvent<TaskAssignedEnvelope>(
          pmSocket,
          REALTIME_EVENTS.TASK_ASSIGNED,
          (env) =>
            env.data.taskId === task.id &&
            env.data.assigned.action === "assigned",
          3_000,
        );

        const res = await request(app)
          .post(`/api/v1/tasks/${task.id}/assignees`)
          .set(bearer(adminToken))
          .send({ userId: pm.id });

        expect(res.status).toBe(200);

        const [adminEnvelope, pmEnvelope] = await Promise.all([
          adminEventPromise,
          pmEventPromise,
        ]);

        const expectedData = {
          taskId: task.id,
          assigned: {
            userId: pm.id,
            action: "assigned" as const,
          },
        };

        expect(adminEnvelope.event).toBe(REALTIME_EVENTS.TASK_ASSIGNED);
        expect(adminEnvelope.projectId).toBe(projectId);
        expect(adminEnvelope.actorId).toBe(adminId);
        expect(adminEnvelope.data).toEqual(expectedData);

        expect(pmEnvelope.event).toBe(REALTIME_EVENTS.TASK_ASSIGNED);
        expect(pmEnvelope.projectId).toBe(projectId);
        expect(pmEnvelope.actorId).toBe(adminId);
        expect(pmEnvelope.data).toEqual(expectedData);
      } finally {
        pmSocket.disconnect();
        adminSocket.disconnect();
      }
    }, 15_000);

    it("emits task.assigned with action 'unassigned' on unassign", async () => {
      const { adminToken, adminId, projectId, socket: adminSocket } =
        await setupRealtimeScope();

      const pm = await seedTempUser({ globalRole: "Project Manager" });
      createdUserIds.push(pm.id);
      const pmLogin = await loginAs(app, pm.email, pm.password);
      await addProjectMember(projectId, pm.id, "Contributor");

      const pmSocket = await connectSocket(pmLogin.accessToken);

      try {
        const task = await seedTempTask(projectId, adminId, {
          assigneeIds: [pm.id],
        });

        const pmEventPromise = waitForEvent<TaskAssignedEnvelope>(
          pmSocket,
          REALTIME_EVENTS.TASK_ASSIGNED,
          (env) =>
            env.data.taskId === task.id &&
            env.data.assigned.action === "unassigned",
          3_000,
        );

        const res = await request(app)
          .delete(`/api/v1/tasks/${task.id}/assignees/${pm.id}`)
          .set(bearer(adminToken));

        expect(res.status).toBe(200);

        const envelope = await pmEventPromise;
        expect(envelope.event).toBe(REALTIME_EVENTS.TASK_ASSIGNED);
        expect(envelope.projectId).toBe(projectId);
        expect(envelope.actorId).toBe(adminId);
        expect(envelope.data).toEqual({
          taskId: task.id,
          assigned: {
            userId: pm.id,
            action: "unassigned",
          },
        });
      } finally {
        pmSocket.disconnect();
        adminSocket.disconnect();
      }
    }, 15_000);
  });

  // ==========================================================================
  // 5. task.deleted
  // ==========================================================================
  describe("task.deleted", () => {
    it("emits task.deleted to project room when task is deleted via DELETE", async () => {
      const { adminToken, adminId, projectId, socket } =
        await setupRealtimeScope();

      try {
        const task = await seedTempTask(projectId, adminId);

        const eventPromise = waitForEvent<TaskDeletedEnvelope>(
          socket,
          REALTIME_EVENTS.TASK_DELETED,
          (env) => env.data.taskId === task.id,
          3_000,
        );

        const res = await request(app)
          .delete(`/api/v1/tasks/${task.id}`)
          .set(bearer(adminToken));

        expect(res.status).toBe(200);

        const envelope = await eventPromise;
        expect(envelope.event).toBe(REALTIME_EVENTS.TASK_DELETED);
        expect(envelope.projectId).toBe(projectId);
        expect(envelope.actorId).toBe(adminId);
        expect(envelope.data).toEqual({ taskId: task.id });

        const dbRow = await prisma.task.findUnique({ where: { id: task.id } });
        expect(dbRow).toBeNull();
      } finally {
        socket.disconnect();
      }
    }, 15_000);
  });

  // ==========================================================================
  // 6. Authorization — room isolation
  // ==========================================================================
  describe("Authorization", () => {
    it("does not emit any event to a socket NOT subscribed to the project room", async () => {
      const { adminToken, adminId, socket } = await setupRealtimeScope();

      try {
        const teamB = await seedTempTeam(adminId);
        const projectB = await seedTempProject(teamB.id, adminId);

        const receivedEvents: string[] = [];
        const trackedEvents = [
          REALTIME_EVENTS.TASK_CREATED,
          REALTIME_EVENTS.TASK_UPDATED,
          REALTIME_EVENTS.TASK_STATUS_CHANGED,
          REALTIME_EVENTS.TASK_ASSIGNED,
          REALTIME_EVENTS.TASK_DELETED,
        ] as const;

        for (const eventName of trackedEvents) {
          socket.on(eventName, (env: { projectId?: string }) => {
            if (env.projectId === projectB.id) {
              receivedEvents.push(eventName);
            }
          });
        }

        const createRes = await request(app)
          .post(`/api/v1/projects/${projectB.id}/tasks`)
          .set(bearer(adminToken))
          .send({ title: "Project B Isolated Task" });

        expect(createRes.status).toBe(201);

        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(receivedEvents).toEqual([]);
      } finally {
        socket.disconnect();
      }
    }, 15_000);
  });

  // ==========================================================================
  // 7. Cycle regression
  // ==========================================================================
  describe("Cycle regression", () => {
    it("tasks barrel imports cleanly after app bootstrap", async () => {
      const mod = await import("../../src/modules/tasks/index.js");
      expect(mod.tasksService).toBeDefined();
      expect(mod.tasksRouter).toBeDefined();
      expect(mod.tasksController).toBeDefined();
      expect(mod.tasksRepository).toBeDefined();
      expect(mod.resolveTaskProject).toBeDefined();
    }, 15_000);
  });
});
