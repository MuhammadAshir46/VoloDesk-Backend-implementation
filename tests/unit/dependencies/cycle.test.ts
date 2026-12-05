/**
 * @file tests/unit/dependencies/cycle.test.ts
 * @description Tests for `isReachable(tx, startId, targetId)` BFS cycle detection
 * against the real PostgreSQL `task_dependencies` table inside `$transaction`.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../../src/core/db/prisma.js";
import { isReachable } from "../../../src/modules/tasks/dependencies/cycle.js";
import {
  seedTempUser,
  deleteTempUser,
} from "../../helpers/auth-test-helpers.js";
import {
  seedTempTeam,
  seedTempProject,
  cleanupProjects,
  cleanupTeams,
} from "../../helpers/team-project-helpers.js";
import { seedTempTask, cleanupTasks } from "../../helpers/task-test-helpers.js";
import {
  seedTempDependency,
  cleanupDependencies,
} from "../../helpers/dependency-test-helpers.js";

describe("isReachable — BFS cycle detection helper", () => {
  let adminId: string;
  let projectId: string;

  beforeAll(async () => {
    const admin = await seedTempUser({ globalRole: "Administrator" });
    adminId = admin.id;
    const team = await seedTempTeam(adminId);
    const project = await seedTempProject(team.id, adminId);
    projectId = project.id;
  }, 30_000);

  afterAll(async () => {
    await cleanupDependencies();
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(adminId);
  }, 30_000);

  it("returns false for two tasks with no dependency edges", async () => {
    const a = await seedTempTask(projectId, adminId, { title: "A" });
    const b = await seedTempTask(projectId, adminId, { title: "B" });
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, a.id, b.id),
    );
    expect(result).toBe(false);
  }, 20_000);

  it("returns true for a direct edge (A blocks B, isReachable(A, B) === true)", async () => {
    const a = await seedTempTask(projectId, adminId, { title: "A2" });
    const b = await seedTempTask(projectId, adminId, { title: "B2" });
    await seedTempDependency(a.id, b.id);
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, a.id, b.id),
    );
    expect(result).toBe(true);
  }, 20_000);

  it("returns true for a transitive chain A → B → C → D (isReachable(A, D))", async () => {
    const a = await seedTempTask(projectId, adminId, { title: "A3" });
    const b = await seedTempTask(projectId, adminId, { title: "B3" });
    const c = await seedTempTask(projectId, adminId, { title: "C3" });
    const d = await seedTempTask(projectId, adminId, { title: "D3" });
    await seedTempDependency(a.id, b.id);
    await seedTempDependency(b.id, c.id);
    await seedTempDependency(c.id, d.id);
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, a.id, d.id),
    );
    expect(result).toBe(true);
  }, 20_000);

  it("returns false for wrong direction (A → B, isReachable(B, A) === false)", async () => {
    const a = await seedTempTask(projectId, adminId, { title: "A4" });
    const b = await seedTempTask(projectId, adminId, { title: "B4" });
    await seedTempDependency(a.id, b.id);
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, b.id, a.id),
    );
    expect(result).toBe(false);
  }, 20_000);

  it("returns true when startId === targetId (self-target short-circuit)", async () => {
    const a = await seedTempTask(projectId, adminId, { title: "A5" });
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, a.id, a.id),
    );
    expect(result).toBe(true);
  }, 20_000);

  it("returns false for disconnected graphs (A→B, C→D, isReachable(A, D) === false)", async () => {
    const a = await seedTempTask(projectId, adminId, { title: "A6" });
    const b = await seedTempTask(projectId, adminId, { title: "B6" });
    const c = await seedTempTask(projectId, adminId, { title: "C6" });
    const d = await seedTempTask(projectId, adminId, { title: "D6" });
    await seedTempDependency(a.id, b.id);
    await seedTempDependency(c.id, d.id);
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, a.id, d.id),
    );
    expect(result).toBe(false);
  }, 20_000);

  it("does not loop infinitely when the graph contains a cycle (visited set prevents infinite loop)", async () => {
    // NOTE: API cannot create cycles (service rejects), but this test verifies
    // the BFS algorithm handles pre-existing cycles safely.
    const a = await seedTempTask(projectId, adminId, { title: "A7" });
    const b = await seedTempTask(projectId, adminId, { title: "B7" });
    const c = await seedTempTask(projectId, adminId, { title: "C7" });
    // Manually create A→B→A cycle (bypasses service validation)
    await seedTempDependency(a.id, b.id);
    await seedTempDependency(b.id, a.id);
    const result = await prisma.$transaction((tx) =>
      isReachable(tx, a.id, c.id),
    );
    expect(result).toBe(false);
  }, 20_000);
});
