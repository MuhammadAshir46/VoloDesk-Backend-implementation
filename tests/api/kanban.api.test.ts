/**
 * @file tests/api/kanban.api.test.ts
 * @description HTTP API integration tests for the Tier-1 Kanban board endpoint
 * (Phase 5.2 Chunks 5.2A–5.2B) against real PostgreSQL 16, Redis 7, and Express.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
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

describe("Kanban Board API — integration (Phase 5.2)", () => {
  let app: Express;
  let adminId: string;
  let adminToken: string;
  let pmId: string;
  let pmToken: string;
  let tmId: string;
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
  // 1. Happy Path — Structure
  // ==========================================================================
  describe("Happy path — board structure", () => {
    it("returns 200 envelope with 3 canonical columns, labels, displayOrder, and ISO generatedAt", async () => {
      const { projectId } = await setupProject({ pm: "Manager" });
      await seedTempTask(projectId, adminId, { title: "T1", status: "TODO" });
      await seedTempTask(projectId, adminId, {
        title: "T2",
        status: "IN_PROGRESS",
      });
      await seedTempTask(projectId, adminId, { title: "T3", status: "DONE" });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(pmToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.projectId).toBe(projectId);
      expect(res.body.data.totalTaskCount).toBe(3);
      expect(Number.isNaN(new Date(res.body.data.generatedAt).getTime())).toBe(
        false,
      );

      const columns = res.body.data.columns as Array<{
        status: string;
        label: string;
        displayOrder: number;
        taskCount: number;
        cards: unknown[];
        hasMore: boolean;
      }>;
      expect(columns).toHaveLength(3);
      expect(columns.map((c) => c.status)).toEqual([
        "TODO",
        "IN_PROGRESS",
        "DONE",
      ]);
      expect(columns.map((c) => c.label)).toEqual([
        "To Do",
        "In Progress",
        "Done",
      ]);
      expect(columns.map((c) => c.displayOrder)).toEqual([0, 1, 2]);
      expect(columns.map((c) => c.taskCount)).toEqual([1, 1, 1]);
    }, 20_000);

    it("empty project returns 3 empty columns with taskCount=0, hasMore=false, totalTaskCount=0", async () => {
      const { projectId } = await setupProject();

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.totalTaskCount).toBe(0);
      for (const col of res.body.data.columns as Array<{
        taskCount: number;
        hasMore: boolean;
        cards: unknown[];
      }>) {
        expect(col.taskCount).toBe(0);
        expect(col.hasMore).toBe(false);
        expect(col.cards).toEqual([]);
      }
    }, 20_000);
  });

  // ==========================================================================
  // 2. includeDone query parameter
  // ==========================================================================
  describe("includeDone filter", () => {
    it("includeDone=false omits the DONE column and excludes DONE tasks from totalTaskCount", async () => {
      const { projectId } = await setupProject();
      await seedTempTask(projectId, adminId, { title: "Open", status: "TODO" });
      await seedTempTask(projectId, adminId, {
        title: "Active",
        status: "IN_PROGRESS",
      });
      await seedTempTask(projectId, adminId, {
        title: "Finished",
        status: "DONE",
      });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?includeDone=false`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.totalTaskCount).toBe(2);
      const statuses = (res.body.data.columns as Array<{ status: string }>).map(
        (c) => c.status,
      );
      expect(statuses).toEqual(["TODO", "IN_PROGRESS"]);
      const allCards = (
        res.body.data.columns as Array<{ cards: Array<{ title: string }> }>
      ).flatMap((c) => c.cards);
      expect(allCards.some((c) => c.title === "Finished")).toBe(false);
    }, 20_000);

    it("includeDone=true explicitly includes all 3 columns", async () => {
      const { projectId } = await setupProject();
      await seedTempTask(projectId, adminId, { title: "Done 1", status: "DONE" });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?includeDone=true`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.columns).toHaveLength(3);
      expect(res.body.data.totalTaskCount).toBe(1);
    }, 20_000);
  });

  // ==========================================================================
  // 3. Card Shape & Subtask Counts
  // ==========================================================================
  describe("Card DTO shape and subtasks JSONB", () => {
    it("returns exact KanbanCardDTO fields with no deletedAt, createdById, or parentId", async () => {
      const { projectId } = await setupProject({ tm: "Contributor" });
      const dueDate = new Date("2026-12-20T10:00:00.000Z");
      const task = await seedTempTask(projectId, adminId, {
        title: "Contract Card",
        status: "IN_PROGRESS",
        priority: "CRITICAL",
        dueDate,
        assigneeIds: [tmId],
      });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const inProgressCol = res.body.data.columns[1];
      expect(inProgressCol.cards).toHaveLength(1);
      const card = inProgressCol.cards[0] as Record<string, unknown>;

      expect(card).toEqual({
        id: task.id,
        projectId,
        title: "Contract Card",
        status: "IN_PROGRESS",
        priority: "CRITICAL",
        dueDate: dueDate.toISOString(),
        completedAt: null,
        assigneeIds: [tmId],
        subtaskTotal: 0,
        subtaskDone: 0,
        isBlocked: false,
        blockedByCount: 0,
      });
      expect("deletedAt" in card).toBe(false);
      expect("createdById" in card).toBe(false);
      expect("parentId" in card).toBe(false);
    }, 20_000);

    it("computes subtaskTotal=0, subtaskDone=0 for task with empty subtasks JSONB", async () => {
      const { projectId } = await setupProject();
      await seedTempTask(projectId, adminId, { title: "No Subtasks", subtasks: [] });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.columns[0].cards[0]).toMatchObject({
        subtaskTotal: 0,
        subtaskDone: 0,
      });
    }, 20_000);

    it("computes subtaskTotal=3 and subtaskDone=2 for task with 3 JSONB subtasks (2 done)", async () => {
      const { projectId } = await setupProject();
      await seedTempTask(projectId, adminId, {
        title: "With Subtasks",
        subtasks: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            title: "Sub 1",
            done: true,
            createdAt: "2026-11-10T00:00:00.000Z",
          },
          {
            id: "10000000-0000-4000-8000-000000000002",
            title: "Sub 2",
            done: false,
            createdAt: "2026-11-10T00:00:00.000Z",
          },
          {
            id: "10000000-0000-4000-8000-000000000003",
            title: "Sub 3",
            done: true,
            createdAt: "2026-11-10T00:00:00.000Z",
          },
        ],
      });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.columns[0].cards[0]).toMatchObject({
        subtaskTotal: 3,
        subtaskDone: 2,
      });
    }, 20_000);
  });

  // ==========================================================================
  // 4. perColumnLimit & hasMore
  // ==========================================================================
  describe("perColumnLimit and hasMore", () => {
    it("perColumnLimit=2 with 5 TODO tasks returns 2 cards, taskCount=5, hasMore=true", async () => {
      const { projectId } = await setupProject();
      for (let i = 0; i < 5; i++) {
        await seedTempTask(projectId, adminId, { title: `Task ${i}` });
      }

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?perColumnLimit=2`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const todo = res.body.data.columns[0];
      expect(todo.cards).toHaveLength(2);
      expect(todo.taskCount).toBe(5);
      expect(todo.hasMore).toBe(true);
      expect(res.body.data.totalTaskCount).toBe(5);
    }, 20_000);

    it("perColumnLimit=5 with 5 TODO tasks returns 5 cards, taskCount=5, hasMore=false", async () => {
      const { projectId } = await setupProject();
      for (let i = 0; i < 5; i++) {
        await seedTempTask(projectId, adminId, { title: `Task ${i}` });
      }

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?perColumnLimit=5`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const todo = res.body.data.columns[0];
      expect(todo.cards).toHaveLength(5);
      expect(todo.taskCount).toBe(5);
      expect(todo.hasMore).toBe(false);
    }, 20_000);

    it("perColumnLimit=10 with 5 TODO tasks returns 5 cards, taskCount=5, hasMore=false", async () => {
      const { projectId } = await setupProject();
      for (let i = 0; i < 5; i++) {
        await seedTempTask(projectId, adminId, { title: `Task ${i}` });
      }

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?perColumnLimit=10`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const todo = res.body.data.columns[0];
      expect(todo.cards).toHaveLength(5);
      expect(todo.taskCount).toBe(5);
      expect(todo.hasMore).toBe(false);
    }, 20_000);

    it("perColumnLimit=1 with 1 TODO task returns 1 card, taskCount=1, hasMore=false", async () => {
      const { projectId } = await setupProject();
      await seedTempTask(projectId, adminId, { title: "Solo" });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?perColumnLimit=1`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const todo = res.body.data.columns[0];
      expect(todo.cards).toHaveLength(1);
      expect(todo.taskCount).toBe(1);
      expect(todo.hasMore).toBe(false);
    }, 20_000);
  });

  // ==========================================================================
  // 5. Column Ordering (dueDate ASC NULLS LAST, createdAt DESC)
  // ==========================================================================
  describe("Column ordering", () => {
    it("orders tasks with different dueDates ascending by dueDate", async () => {
      const { projectId } = await setupProject();
      const tLate = await seedTempTask(projectId, adminId, {
        title: "Late",
        dueDate: new Date("2026-12-30T00:00:00.000Z"),
      });
      const tEarly = await seedTempTask(projectId, adminId, {
        title: "Early",
        dueDate: new Date("2026-12-05T00:00:00.000Z"),
      });
      const tMid = await seedTempTask(projectId, adminId, {
        title: "Mid",
        dueDate: new Date("2026-12-15T00:00:00.000Z"),
      });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const ids = (res.body.data.columns[0].cards as Array<{ id: string }>).map(
        (c) => c.id,
      );
      expect(ids).toEqual([tEarly.id, tMid.id, tLate.id]);
    }, 20_000);

    it("places tasks with null dueDate AFTER tasks with a dueDate (PostgreSQL ASC NULLS LAST)", async () => {
      const { projectId } = await setupProject();
      const tNoDue = await seedTempTask(projectId, adminId, {
        title: "No Due",
        dueDate: null,
      });
      const tHasDue = await seedTempTask(projectId, adminId, {
        title: "Has Due",
        dueDate: new Date("2026-12-10T00:00:00.000Z"),
      });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const ids = (res.body.data.columns[0].cards as Array<{ id: string }>).map(
        (c) => c.id,
      );
      expect(ids).toEqual([tHasDue.id, tNoDue.id]);
    }, 20_000);

    it("breaks identical dueDate ties by createdAt DESC (newest first)", async () => {
      const { projectId } = await setupProject();
      const sameDue = new Date("2026-12-18T00:00:00.000Z");
      const tOlder = await seedTempTask(projectId, adminId, {
        title: "Older",
        dueDate: sameDue,
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      const tNewer = await seedTempTask(projectId, adminId, {
        title: "Newer",
        dueDate: sameDue,
      });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const ids = (res.body.data.columns[0].cards as Array<{ id: string }>).map(
        (c) => c.id,
      );
      expect(ids).toEqual([tNewer.id, tOlder.id]);
    }, 20_000);
  });

  // ==========================================================================
  // 6. Blocker Badges & FR-KAN-03 End-to-End Reflection
  // ==========================================================================
  describe("isBlocked / blockedByCount & FR-KAN-03", () => {
    it("marks task with no dependencies as isBlocked=false, blockedByCount=0", async () => {
      const { projectId } = await setupProject();
      await seedTempTask(projectId, adminId, { title: "Independent" });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.columns[0].cards[0]).toMatchObject({
        isBlocked: false,
        blockedByCount: 0,
      });
    }, 20_000);

    it("marks task with 1 open blocker as isBlocked=true, blockedByCount=1", async () => {
      const { projectId } = await setupProject();
      const blocker = await seedTempTask(projectId, adminId, {
        title: "Blocker",
        status: "TODO",
      });
      const dependent = await seedTempTask(projectId, adminId, {
        title: "Dependent",
        status: "IN_PROGRESS",
      });
      await seedTempDependency(blocker.id, dependent.id);

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.columns[1].cards[0]).toMatchObject({
        id: dependent.id,
        isBlocked: true,
        blockedByCount: 1,
      });
    }, 20_000);

    it("marks task with 2 open blockers as isBlocked=true, blockedByCount=2", async () => {
      const { projectId } = await setupProject();
      const b1 = await seedTempTask(projectId, adminId, { status: "TODO" });
      const b2 = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });
      const target = await seedTempTask(projectId, adminId, { status: "TODO" });
      await seedTempDependency(b1.id, target.id);
      await seedTempDependency(b2.id, target.id);

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const todoCards = res.body.data.columns[0].cards as Array<{
        id: string;
        isBlocked: boolean;
        blockedByCount: number;
      }>;
      const card = todoCards.find((c) => c.id === target.id);
      expect(card).toMatchObject({ isBlocked: true, blockedByCount: 2 });
    }, 20_000);

    it("counts only open blockers (ignores DONE blocker when counting blockedByCount)", async () => {
      const { projectId } = await setupProject();
      const doneBlocker = await seedTempTask(projectId, adminId, {
        status: "DONE",
      });
      const openBlocker = await seedTempTask(projectId, adminId, {
        status: "IN_PROGRESS",
      });
      const target = await seedTempTask(projectId, adminId, { status: "TODO" });
      await seedTempDependency(doneBlocker.id, target.id);
      await seedTempDependency(openBlocker.id, target.id);

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const todoCards = res.body.data.columns[0].cards as Array<{
        id: string;
        isBlocked: boolean;
        blockedByCount: number;
      }>;
      const card = todoCards.find((c) => c.id === target.id);
      expect(card).toMatchObject({ isBlocked: true, blockedByCount: 1 });
    }, 20_000);

    it("FR-KAN-03 end-to-end: completing blocker A transitions B.isBlocked=false and moves A to DONE column", async () => {
      const { projectId } = await setupProject({ pm: "Manager" });
      const taskA = await seedTempTask(projectId, adminId, {
        title: "Prereq A",
        status: "IN_PROGRESS",
      });
      const taskB = await seedTempTask(projectId, adminId, {
        title: "Dependent B",
        status: "TODO",
      });
      await seedTempDependency(taskA.id, taskB.id);

      const before = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(pmToken));
      expect(before.status).toBe(200);
      expect(before.body.data.columns[0].cards[0]).toMatchObject({
        id: taskB.id,
        isBlocked: true,
        blockedByCount: 1,
      });

      const patchRes = await request(app)
        .patch(`/api/v1/tasks/${taskA.id}/status`)
        .set(bearer(pmToken))
        .send({ status: "DONE" });
      expect(patchRes.status).toBe(200);

      const after = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(pmToken));
      expect(after.status).toBe(200);
      expect(after.body.data.columns[0].cards[0]).toMatchObject({
        id: taskB.id,
        isBlocked: false,
        blockedByCount: 0,
      });
      const doneCards = after.body.data.columns[2].cards as Array<{
        id: string;
        status: string;
      }>;
      expect(doneCards.some((c) => c.id === taskA.id && c.status === "DONE")).toBe(
        true,
      );
    }, 20_000);
  });

  // ==========================================================================
  // 7. Cross-Project Isolation, Auth & Validation
  // ==========================================================================
  describe("Isolation, Auth, RBAC, and Validation", () => {
    it("isolates tasks across projects (Project B tasks never appear on Project A board)", async () => {
      const pA = await setupProject();
      const pB = await setupProject();
      const taskA = await seedTempTask(pA.projectId, adminId, { title: "In A" });
      const taskB = await seedTempTask(pB.projectId, adminId, { title: "In B" });

      const res = await request(app)
        .get(`/api/v1/projects/${pA.projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      const ids = (res.body.data.columns[0].cards as Array<{ id: string }>).map(
        (c) => c.id,
      );
      expect(ids).toEqual([taskA.id]);
      expect(ids).not.toContain(taskB.id);
    }, 20_000);

    it("returns 401 UNAUTHORIZED without Authorization header", async () => {
      const { projectId } = await setupProject();

      const res = await request(app).get(`/api/v1/projects/${projectId}/kanban`);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHORIZED");
    }, 20_000);

    it("returns 403 AUTHZ_NOT_PROJECT_MEMBER for authenticated non-member", async () => {
      const { projectId } = await setupProject();

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(outsiderToken));

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("AUTHZ_NOT_PROJECT_MEMBER");
    }, 20_000);

    it("returns 200 for Viewer project member (read-only access permitted)", async () => {
      const { projectId } = await setupProject({ viewer: "Viewer" });
      await seedTempTask(projectId, adminId, { title: "Visible to Viewer" });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(viewerToken));

      expect(res.status).toBe(200);
      expect(res.body.data.totalTaskCount).toBe(1);
    }, 20_000);

    it("returns 200 for Administrator even without explicit project membership (admin bypass)", async () => {
      const { projectId } = await setupProject({ pm: "Manager" });
      await seedTempTask(projectId, pmId, { title: "Admin Bypass View" });

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.data.totalTaskCount).toBe(1);
    }, 20_000);

    it("returns 404 PROJECT_NOT_FOUND for Administrator on nonexistent project UUID", async () => {
      const res = await request(app)
        .get(
          "/api/v1/projects/00000000-0000-4000-8000-000000000000/kanban",
        )
        .set(bearer(adminToken));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("PROJECT_NOT_FOUND");
    }, 20_000);

    it("returns 422 VALIDATION_ERROR for invalid projectId UUID format", async () => {
      const res = await request(app)
        .get("/api/v1/projects/not-a-uuid/kanban")
        .set(bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);

    it("returns 422 VALIDATION_ERROR for perColumnLimit=0", async () => {
      const { projectId } = await setupProject();

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?perColumnLimit=0`)
        .set(bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);

    it("returns 422 VALIDATION_ERROR for perColumnLimit=101", async () => {
      const { projectId } = await setupProject();

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?perColumnLimit=101`)
        .set(bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);

    it('returns 422 VALIDATION_ERROR for includeDone="maybe"', async () => {
      const { projectId } = await setupProject();

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?includeDone=maybe`)
        .set(bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);

    it("returns 422 VALIDATION_ERROR for extra query parameter ?foo=bar (strict mode)", async () => {
      const { projectId } = await setupProject();

      const res = await request(app)
        .get(`/api/v1/projects/${projectId}/kanban?foo=bar`)
        .set(bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }, 20_000);
  });
});
