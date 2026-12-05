/**
 * @file tests/api/dependencies.api.test.ts
 * @description HTTP API integration tests for task dependencies + DONE gate
 * (Phase 5 Chunks 5A–5D) against real PostgreSQL 16, Redis 7, and Express.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/core/db/prisma.js";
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
  seedTempDependency,
  cleanupDependencies,
} from "../helpers/dependency-test-helpers.js";

describe("Dependencies API — integration (Phase 5 Chunks 5A–5D)", () => {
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
  let sharedTeamId: string;

  beforeAll(async () => {
    app = createApp();

    const admin = await seedTempUser({ globalRole: "Administrator" });
    adminId = admin.id;
    adminToken = (await loginAs(app, admin.email, admin.password)).accessToken;

    const pm = await seedTempUser({ globalRole: "Project Manager" });
    pmId = pm.id;
    pmToken = (await loginAs(app, pm.email, pm.password)).accessToken;

    const tm = await seedTempUser({ globalRole: "Team Member" });
    tmId = tm.id;
    tmToken = (await loginAs(app, tm.email, tm.password)).accessToken;

    const viewer = await seedTempUser({ globalRole: "Viewer" });
    viewerId = viewer.id;
    viewerToken = (await loginAs(app, viewer.email, viewer.password)).accessToken;

    const outsider = await seedTempUser({ globalRole: "Team Member" });
    outsiderId = outsider.id;
    outsiderToken = (await loginAs(app, outsider.email, outsider.password))
      .accessToken;

    const team = await seedTempTeam(adminId);
    sharedTeamId = team.id;
  }, 60_000);

  afterAll(async () => {
    await cleanupDependencies();
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(adminId);
    await deleteTempUser(pmId);
    await deleteTempUser(tmId);
    await deleteTempUser(viewerId);
    await deleteTempUser(outsiderId);
  }, 30_000);

  async function setupProject(
    assignments: {
      pm?: "Manager" | "Contributor" | "Viewer";
      tm?: "Manager" | "Contributor" | "Viewer";
      viewer?: "Manager" | "Contributor" | "Viewer";
    } = {},
  ): Promise<{ projectId: string }> {
    const project = await seedTempProject(sharedTeamId, adminId);
    if (assignments.pm) await addProjectMember(project.id, pmId, assignments.pm);
    if (assignments.tm) await addProjectMember(project.id, tmId, assignments.tm);
    if (assignments.viewer) {
      await addProjectMember(project.id, viewerId, assignments.viewer);
    }
    return { projectId: project.id };
  }

  // ==========================================================================
  // 1. GET /api/v1/tasks/:taskId/dependencies
  // ==========================================================================
  describe("GET /tasks/:taskId/dependencies", () => {
    it("G1 — empty list for task with no dependencies", async () => {
      const { projectId } = await setupProject();
      const task = await seedTempTask(projectId, adminId, { title: "Lonely" });

      const res = await request(app)
        .get(`/api/v1/tasks/${task.id}/dependencies`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual({ blockedBy: [], blocks: [] });
    }, 20_000);

    it("G2 — blockedBy only (this task is blocked by another)", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { title: "Blocker" });
      const blocked = await seedTempTask(projectId, adminId, { title: "Blocked" });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .get(`/api/v1/tasks/${blocked.id}/dependencies`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.blockedBy).toHaveLength(1);
      expect(res.body.data.blockedBy[0].blockingTask.id).toBe(blocker.id);
      expect(res.body.data.blockedBy[0].blockedTask.id).toBe(blocked.id);
      expect(res.body.data.blocks).toHaveLength(0);
    }, 20_000);

    it("G3 — blocks only (this task blocks another)", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { title: "Blocker" });
      const blocked = await seedTempTask(projectId, adminId, { title: "Blocked" });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .get(`/api/v1/tasks/${blocker.id}/dependencies`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.blocks).toHaveLength(1);
      expect(res.body.data.blocks[0].blockingTask.id).toBe(blocker.id);
      expect(res.body.data.blocks[0].blockedTask.id).toBe(blocked.id);
      expect(res.body.data.blockedBy).toHaveLength(0);
    }, 20_000);

    it("G4 — both directions (task in the middle of a chain)", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId, { title: "A" });
      const b = await seedTempTask(projectId, adminId, { title: "B" });
      const c = await seedTempTask(projectId, adminId, { title: "C" });
      await seedTempDependency(a.id, b.id);
      await seedTempDependency(b.id, c.id);

      const res = await request(app)
        .get(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.blockedBy).toHaveLength(1);
      expect(res.body.data.blocks).toHaveLength(1);
    }, 20_000);

    it("G5 — non-member gets 403 AUTHZ_NOT_PROJECT_MEMBER", async () => {
      const { projectId } = await setupProject();
      const task = await seedTempTask(projectId, adminId, { title: "Private" });

      const res = await request(app)
        .get(`/api/v1/tasks/${task.id}/dependencies`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_NOT_PROJECT_MEMBER");
    }, 20_000);

    it("G6 — nonexistent task gets 404 TASK_NOT_FOUND", async () => {
      const res = await request(app)
        .get("/api/v1/tasks/00000000-0000-4000-8000-000000000000/dependencies")
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("TASK_NOT_FOUND");
    }, 20_000);
  });

  // ==========================================================================
  // 2. POST /api/v1/tasks/:taskId/dependencies
  // ==========================================================================
  describe("POST /tasks/:taskId/dependencies", () => {
    it("P1 — happy path: admin creates dependency → 201 + audit row", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { title: "Blocker" });
      const blocked = await seedTempTask(projectId, adminId, { title: "Blocked" });

      const res = await request(app)
        .post(`/api/v1/tasks/${blocked.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: blocker.id });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.blockingTaskId).toBe(blocker.id);
      expect(res.body.data.blockedTaskId).toBe(blocked.id);
      expect(res.body.data.type).toBe("BLOCKS");
      expect(res.body.data.blockingTask).toMatchObject({
        id: blocker.id,
        title: "Blocker",
        status: "TODO",
      });

      const audit = await prisma.auditLog.findFirst({
        where: {
          entityId: res.body.data.id as string,
          entityType: "TaskDependency",
          action: "CREATE",
        },
        orderBy: { timestamp: "desc" },
      });
      expect(audit).not.toBeNull();
      expect(audit?.correlationId).toBeTruthy();
      expect(audit?.newValues).toMatchObject({
        blockingTaskId: blocker.id,
        blockedTaskId: blocked.id,
        type: "BLOCKS",
      });
    }, 20_000);

    it("P2 — self-reference → 400 SELF_DEPENDENCY_FORBIDDEN", async () => {
      const { projectId } = await setupProject();
      const task = await seedTempTask(projectId, adminId, { title: "Self" });

      const res = await request(app)
        .post(`/api/v1/tasks/${task.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: task.id });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("SELF_DEPENDENCY_FORBIDDEN");
    }, 20_000);

    it("P3 — blocking task not found → 404 TASK_NOT_FOUND", async () => {
      const { projectId } = await setupProject();
      const blocked = await seedTempTask(projectId, adminId, { title: "Blocked" });

      const res = await request(app)
        .post(`/api/v1/tasks/${blocked.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: "00000000-0000-4000-8000-000000000000" });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("TASK_NOT_FOUND");
    }, 20_000);

    it("P4 — blocked task not found → 404 TASK_NOT_FOUND", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post("/api/v1/tasks/00000000-0000-4000-8000-000000000000/dependencies")
        .set(bearer(adminToken))
        .send({ blockingTaskId: blocker.id });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("TASK_NOT_FOUND");
    }, 20_000);

    it("P5 — cross-project → 400 DEPENDENCY_CROSS_PROJECT", async () => {
      const p1 = await setupProject();
      const p2 = await setupProject();
      const taskA = await seedTempTask(p1.projectId, adminId);
      const taskB = await seedTempTask(p2.projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${taskB.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: taskA.id });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("DEPENDENCY_CROSS_PROJECT");
    }, 20_000);

    it("P6 — duplicate → 409 DEPENDENCY_ALREADY_EXISTS", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      await seedTempDependency(a.id, b.id);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("DEPENDENCY_ALREADY_EXISTS");
    }, 20_000);

    it("P7 — cycle → 409 DEPENDENCY_CYCLE_DETECTED", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      const c = await seedTempTask(projectId, adminId);
      await seedTempDependency(a.id, b.id);
      await seedTempDependency(b.id, c.id);

      const res = await request(app)
        .post(`/api/v1/tasks/${a.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: c.id });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("DEPENDENCY_CYCLE_DETECTED");
    }, 20_000);

    it("P8 — invalid body (missing blockingTaskId) → 422 VALIDATION_ERROR", async () => {
      const { projectId } = await setupProject();
      const blocked = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${blocked.id}/dependencies`)
        .set(bearer(adminToken))
        .send({});

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);

    it("P9 — invalid body (non-UUID blockingTaskId) → 422 VALIDATION_ERROR", async () => {
      const { projectId } = await setupProject();
      const blocked = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${blocked.id}/dependencies`)
        .set(bearer(adminToken))
        .send({ blockingTaskId: "not-a-uuid" });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);

    it("P10 — PM + project Manager → 201 (E-008 compliant path)", async () => {
      const { projectId } = await setupProject({ pm: "Manager" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(pmToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(201);
    }, 20_000);

    it("P11 — PM + project Contributor → 403 AUTHZ_FORBIDDEN", async () => {
      const { projectId } = await setupProject({ pm: "Contributor" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(pmToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_FORBIDDEN");
    }, 20_000);

    it("P12 — TM + project Manager → 403 AUTHZ_FORBIDDEN (TM excluded)", async () => {
      const { projectId } = await setupProject({ tm: "Manager" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(tmToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_FORBIDDEN");
    }, 20_000);

    it("P13 — Viewer → 403 AUTHZ_FORBIDDEN", async () => {
      const { projectId } = await setupProject({ viewer: "Viewer" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(viewerToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_FORBIDDEN");
    }, 20_000);

    it("P14 — PM not a project member → 403 AUTHZ_NOT_PROJECT_MEMBER", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(pmToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_NOT_PROJECT_MEMBER");
    }, 20_000);

    it("P15 — missing Authorization header → 401 UNAUTHORIZED", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
    }, 20_000);
  });

  // ==========================================================================
  // 3. DELETE /api/v1/tasks/:taskId/dependencies/:dependencyId
  // ==========================================================================
  describe("DELETE /tasks/:taskId/dependencies/:dependencyId", () => {
    it("D1 — admin deletes → 200 + dependency gone + audit row", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      const dep = await seedTempDependency(a.id, b.id);

      const res = await request(app)
        .delete(`/api/v1/tasks/${b.id}/dependencies/${dep.id}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const gone = await prisma.taskDependency.findUnique({
        where: { id: dep.id },
      });
      expect(gone).toBeNull();

      const audit = await prisma.auditLog.findFirst({
        where: {
          entityId: dep.id,
          entityType: "TaskDependency",
          action: "DELETE",
        },
        orderBy: { timestamp: "desc" },
      });
      expect(audit).not.toBeNull();
      expect(audit?.correlationId).toBeTruthy();
      expect(audit?.oldValues).toMatchObject({
        blockingTaskId: a.id,
        blockedTaskId: b.id,
        type: "BLOCKS",
      });
    }, 20_000);

    it("D2 — non-existent dependency → 404 DEPENDENCY_NOT_FOUND", async () => {
      const { projectId } = await setupProject();
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .delete(
          `/api/v1/tasks/${b.id}/dependencies/00000000-0000-4000-8000-000000000000`,
        )
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("DEPENDENCY_NOT_FOUND");
    }, 20_000);

    it("D3 — URL task is not the blocked side → 404 DEPENDENCY_NOT_FOUND", async () => {
      const { projectId } = await setupProject();
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      const dep = await seedTempDependency(a.id, b.id);

      const res = await request(app)
        .delete(`/api/v1/tasks/${a.id}/dependencies/${dep.id}`)
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("DEPENDENCY_NOT_FOUND");
    }, 20_000);

    it("D4 — PM + Contributor → 403 AUTHZ_FORBIDDEN", async () => {
      const { projectId } = await setupProject({ pm: "Contributor" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      const dep = await seedTempDependency(a.id, b.id);

      const res = await request(app)
        .delete(`/api/v1/tasks/${b.id}/dependencies/${dep.id}`)
        .set(bearer(pmToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_FORBIDDEN");
    }, 20_000);

    it("D5 — PM + Manager → 200", async () => {
      const { projectId } = await setupProject({ pm: "Manager" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      const dep = await seedTempDependency(a.id, b.id);

      const res = await request(app)
        .delete(`/api/v1/tasks/${b.id}/dependencies/${dep.id}`)
        .set(bearer(pmToken));

      expect(res.status).toBe(200);
    }, 20_000);
  });

  // ==========================================================================
  // 4. DONE gate (FR-TASK-15) — 5C integration + E-010 regression
  // ==========================================================================
  describe("DONE gate (FR-TASK-15) — 5C integration + E-010 regression", () => {
    it("K1 — PATCH /status → DONE blocked by open dependency → 409 TASK_BLOCKED_BY_DEPENDENCIES with blockedBy details", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, {
        title: "Blocker",
        status: "IN_PROGRESS",
      });
      const blocked = await seedTempTask(projectId, adminId, {
        title: "Blocked",
        status: "IN_PROGRESS",
      });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}/status`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("TASK_BLOCKED_BY_DEPENDENCIES");
      expect(res.body.error.details).toBeDefined();
      expect(res.body.error.details.blockedBy).toHaveLength(1);
      expect(res.body.error.details.blockedBy[0].id).toBe(blocker.id);
      expect(res.body.error.details.blockedBy[0].title).toBe("Blocker");
      expect(res.body.error.details.blockedBy[0].status).toBe("IN_PROGRESS");
    }, 20_000);

    it("K2 — PATCH /status → DONE allowed when no blockers", async () => {
      const { projectId } = await setupProject();
      const task = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}/status`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe("DONE");
      expect(res.body.data.completedAt).not.toBeNull();
    }, 20_000);

    it("K3 — PATCH /status → DONE allowed when blocker is already DONE", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { status: "DONE" });
      const blocked = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}/status`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe("DONE");
    }, 20_000);

    it("K4 — generic PATCH /tasks/:id with status=DONE ALSO gated (E-010 regression)", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { status: "TODO" });
      const blocked = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("TASK_BLOCKED_BY_DEPENDENCIES");
      expect(res.body.error.details.blockedBy).toHaveLength(1);
      expect(res.body.error.details.blockedBy[0].id).toBe(blocker.id);
    }, 20_000);

    it("K5 — generic PATCH /tasks/:id with status=DONE succeeds when no blockers", async () => {
      const { projectId } = await setupProject();
      const task = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });

      const res = await request(app)
        .patch(`/api/v1/tasks/${task.id}`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe("DONE");
    }, 20_000);

    it("K6 — reopening a DONE task does NOT trigger the gate", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { status: "TODO" });
      const blocked = await seedTempTask(projectId, adminId, {
        status: "DONE",
        completedAt: new Date(),
      });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}/status`)
        .set(bearer(adminToken))
        .send({ status: "TODO" });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe("TODO");
      expect(res.body.data.completedAt).toBeNull();
    }, 20_000);

    it("K7 — multiple blockers: only OPEN blockers listed in details.blockedBy", async () => {
      const { projectId } = await setupProject();
      const openBlocker = await seedTempTask(projectId, adminId, {
        title: "Open",
        status: "TODO",
      });
      const doneBlocker = await seedTempTask(projectId, adminId, {
        title: "Done",
        status: "DONE",
      });
      const blocked = await seedTempTask(projectId, adminId, {
        title: "Blocked",
        status: "IN_PROGRESS",
      });
      await seedTempDependency(openBlocker.id, blocked.id);
      await seedTempDependency(doneBlocker.id, blocked.id);

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}/status`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("TASK_BLOCKED_BY_DEPENDENCIES");
      expect(res.body.error.details.blockedBy).toHaveLength(1);
      expect(res.body.error.details.blockedBy[0].id).toBe(openBlocker.id);
    }, 20_000);

    it("K8 — audit row written on successful DONE transition after gate passes", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, { status: "DONE" });
      const blocked = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });
      await seedTempDependency(blocker.id, blocked.id);

      const res = await request(app)
        .patch(`/api/v1/tasks/${blocked.id}/status`)
        .set(bearer(adminToken))
        .send({ status: "DONE" });

      expect(res.status).toBe(200);

      const audit = await prisma.auditLog.findFirst({
        where: {
          entityId: blocked.id,
          entityType: "Task",
          action: "UPDATE",
          newValues: { path: ["status"], equals: "DONE" },
        },
      });
      expect(audit).not.toBeNull();
      expect(audit?.correlationId).toBeTruthy();
    }, 20_000);
  });

  // ==========================================================================
  // 5. E-008 regressions — Team Member global role has NO dependency authority
  // ==========================================================================
  describe("E-008 regressions — Team Member global role has NO dependency authority", () => {
    it("E8.1 — TM with Manager project role cannot POST (403 AUTHZ_FORBIDDEN)", async () => {
      const { projectId } = await setupProject({ tm: "Manager" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);

      const res = await request(app)
        .post(`/api/v1/tasks/${b.id}/dependencies`)
        .set(bearer(tmToken))
        .send({ blockingTaskId: a.id });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_FORBIDDEN");
    }, 20_000);

    it("E8.2 — TM with Manager project role cannot DELETE (403 AUTHZ_FORBIDDEN)", async () => {
      const { projectId } = await setupProject({ tm: "Manager" });
      const a = await seedTempTask(projectId, adminId);
      const b = await seedTempTask(projectId, adminId);
      const dep = await seedTempDependency(a.id, b.id);

      const res = await request(app)
        .delete(`/api/v1/tasks/${b.id}/dependencies/${dep.id}`)
        .set(bearer(tmToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_FORBIDDEN");
    }, 20_000);
  });
});
