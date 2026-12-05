/**
 * @file tests/realtime/dependencies.rt.test.ts
 * @description Real-time Socket.IO integration tests for Phase 5 Task Dependencies
 * (Chunk 5F).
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
  cleanupProjects,
  cleanupTeams,
} from "../helpers/team-project-helpers.js";
import { seedTempTask, cleanupTasks } from "../helpers/task-test-helpers.js";
import {
  seedTempDependency,
  cleanupDependencies,
} from "../helpers/dependency-test-helpers.js";
import {
  connectTestSocket,
  waitForEvent,
} from "../helpers/socket-test-helpers.js";

describe("RT — Dependencies events (Phase 5 Chunk 5F)", () => {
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
    await cleanupDependencies();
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
      socket,
    };
  }

  // ==========================================================================
  // 1. task.updated on dependency added
  // ==========================================================================
  it("emits task.updated with changes.dependencies.action='added' on POST", async () => {
    const { adminToken, adminId, projectId, socket } =
      await setupRealtimeScope();

    try {
      const blocker = await seedTempTask(projectId, adminId, {
        title: "RT Blocker",
      });
      const blocked = await seedTempTask(projectId, adminId, {
        title: "RT Blocked",
      });

      const eventPromise = waitForEvent<TaskUpdatedEnvelope>(
        socket,
        REALTIME_EVENTS.TASK_UPDATED,
        (env) => env.data.taskId === blocked.id,
        3_000,
      );

      const res = await request(app)
        .post(`/api/v1/tasks/${blocked.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: blocker.id });

      expect(res.status).toBe(201);

      const envelope = await eventPromise;
      expect(envelope.event).toBe(REALTIME_EVENTS.TASK_UPDATED);
      expect(envelope.projectId).toBe(projectId);
      expect(envelope.actorId).toBe(adminId);

      const data = envelope.data as {
        taskId: string;
        changes: {
          dependencies: {
            action: string;
            blockingTaskId: string;
            blockedTaskId: string;
          };
        };
      };
      expect(data.taskId).toBe(blocked.id);
      expect(data.changes.dependencies).toEqual({
        action: "added",
        blockingTaskId: blocker.id,
        blockedTaskId: blocked.id,
      });
    } finally {
      socket.disconnect();
    }
  }, 15_000);

  // ==========================================================================
  // 2. task.updated on dependency removed
  // ==========================================================================
  it("emits task.updated with changes.dependencies.action='removed' on DELETE", async () => {
    const { adminToken, adminId, projectId, socket } =
      await setupRealtimeScope();

    try {
      const blocker = await seedTempTask(projectId, adminId, {
        title: "RT Blocker 2",
      });
      const blocked = await seedTempTask(projectId, adminId, {
        title: "RT Blocked 2",
      });
      const dep = await seedTempDependency(blocker.id, blocked.id);

      const eventPromise = waitForEvent<TaskUpdatedEnvelope>(
        socket,
        REALTIME_EVENTS.TASK_UPDATED,
        (env) => env.data.taskId === blocked.id,
        3_000,
      );

      const res = await request(app)
        .delete(`/api/v1/tasks/${blocked.id}/dependencies/${dep.id}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);

      const envelope = await eventPromise;
      expect(envelope.event).toBe(REALTIME_EVENTS.TASK_UPDATED);
      expect(envelope.projectId).toBe(projectId);
      expect(envelope.actorId).toBe(adminId);

      const data = envelope.data as {
        taskId: string;
        changes: {
          dependencies: {
            action: string;
            dependencyId: string;
            blockingTaskId: string;
            blockedTaskId: string;
          };
        };
      };
      expect(data.taskId).toBe(blocked.id);
      expect(data.changes.dependencies).toEqual({
        action: "removed",
        dependencyId: dep.id,
        blockingTaskId: blocker.id,
        blockedTaskId: blocked.id,
      });

      const dbRow = await prisma.taskDependency.findUnique({
        where: { id: dep.id },
      });
      expect(dbRow).toBeNull();
    } finally {
      socket.disconnect();
    }
  }, 15_000);

  // ==========================================================================
  // 3. Authorization — room isolation
  // ==========================================================================
  it("does not emit to a socket NOT subscribed to the project room", async () => {
    const { adminToken, adminId, socket } = await setupRealtimeScope();

    try {
      // Second project — socket is NOT subscribed to this project's room
      const teamB = await seedTempTeam(adminId);
      const projectB = await seedTempProject(teamB.id, adminId);

      const receivedEvents: string[] = [];
      socket.on(REALTIME_EVENTS.TASK_UPDATED, (env: { projectId?: string }) => {
        if (env.projectId === projectB.id) {
          receivedEvents.push(REALTIME_EVENTS.TASK_UPDATED);
        }
      });

      // Trigger a mutation in project B (dependency add)
      const blockerB = await seedTempTask(projectB.id, adminId, {
        title: "B Blocker",
      });
      const blockedB = await seedTempTask(projectB.id, adminId, {
        title: "B Blocked",
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${blockedB.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: blockerB.id });

      expect(res.status).toBe(201);

      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(receivedEvents).toEqual([]);
    } finally {
      socket.disconnect();
    }
  }, 15_000);

  // ==========================================================================
  // 4. Cycle regression
  // ==========================================================================
  it("dependencies barrel imports cleanly after app bootstrap", async () => {
    const mod = await import(
      "../../src/modules/tasks/dependencies/dependency.service.js"
    );
    expect(mod.dependencyService).toBeDefined();
    expect(mod.dependencyService.list).toBeDefined();
    expect(mod.dependencyService.add).toBeDefined();
    expect(mod.dependencyService.remove).toBeDefined();
  }, 15_000);
});
