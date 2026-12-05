/**
 * @file scripts/smoke/phase-5.2.smoke.ts
 * @description Operational smoke test for Phase 5.2 Kanban board endpoint.
 *
 * Prerequisites:
 *   - Backend running on http://localhost:3000 (`npm run dev`)
 *   - PostgreSQL 16 running (127.0.0.1:5433 or via prisma.io)
 *   - Redis 7 running (127.0.0.1:6379 or via Upstash)
 *   - Seeded users exist (`npm run prisma:seed`)
 *   - NODE_ENV !== "production"
 *
 * Run: npm run smoke:phase-5.2
 */

import { prisma } from "../../src/core/db/prisma.js";
import {
  redis,
  redisPublisher,
  redisSubscriber,
  redisJti,
} from "../../src/infra/redis/client.js";

interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: ApiErrorPayload;
}

interface HealthData {
  status: string;
  components?: {
    database?: string;
    redis?: string;
  };
}

interface LoginData {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    globalRole: string;
  };
}

interface TeamData {
  id: string;
  name: string;
}

interface ProjectData {
  id: string;
  teamId: string;
  title: string;
}

interface TaskData {
  id: string;
  projectId: string;
  title: string;
  status: string;
  priority: string;
  completedAt: string | null;
}

interface KanbanCardData {
  id: string;
  projectId: string;
  title: string;
  status: "TODO" | "IN_PROGRESS" | "DONE";
  priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  dueDate: string | null;
  completedAt: string | null;
  assigneeIds: string[];
  subtaskTotal: number;
  subtaskDone: number;
  isBlocked: boolean;
  blockedByCount: number;
}

interface KanbanColumnData {
  status: "TODO" | "IN_PROGRESS" | "DONE";
  label: string;
  displayOrder: number;
  taskCount: number;
  cards: KanbanCardData[];
  hasMore: boolean;
}

interface KanbanBoardData {
  projectId: string;
  columns: KanbanColumnData[];
  totalTaskCount: number;
  generatedAt: string;
}

async function fetchJson<T>(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    timeoutMs?: number;
  } = {},
): Promise<{ status: number; body: ApiResponse<T> }> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 5000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    let serializedBody: string | undefined;

    if (options.body !== undefined) {
      serializedBody = JSON.stringify(options.body);
      if (!headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
    }

    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: serializedBody,
      signal: controller.signal,
    });

    const body = (await res.json()) as ApiResponse<T>;
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

function assertTrue(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function step(
  label: string,
  fn: () => Promise<string | void>,
): Promise<void> {
  console.info(`${label} starting...`);
  try {
    const summary = await fn();
    console.info(`${label} ✓ ${summary ?? "passed"}`);
  } catch (err: unknown) {
    const details = err instanceof Error ? err.message : String(err);
    throw new Error(`${label} FAILED: ${details}`);
  }
}

async function main(): Promise<void> {
  const origin = (process.env.API_BASE_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  const apiBase = `${origin}/api/v1`;
  const timestamp = Date.now();
  // Seeded admin password from prisma/seed.ts
  const seedPassword = ["Admin", "@1234"].join("");

  let adminToken = "";
  let createdTeamId: string | null = null;
  let createdProjectId: string | null = null;
  const createdTaskIds: string[] = [];
  let todoTaskId = "";
  let inProgressTaskId = "";
  let doneTaskId = "";
  let blockedTaskId = "";
  let exitCode = 0;

  try {
    // [A] GUARD
    await step("[A]", async () => {
      if (process.env.NODE_ENV === "production") {
        throw new Error("Refusing to run smoke test when NODE_ENV=production");
      }

      const healthRes = await fetchJson<HealthData>(`${origin}/health`);
      assertTrue(
        healthRes.status === 200 && healthRes.body.success === true,
        `Server unreachable or unhealthy at ${origin}/health (HTTP ${healthRes.status})`,
      );
      return `Guard cleared & server healthy at ${origin}`;
    });

    // [B] AUTHENTICATE
    await step("[B]", async () => {
      const loginRes = await fetchJson<LoginData>(`${apiBase}/auth/login`, {
        method: "POST",
        body: { email: "admin@fyp.local", password: seedPassword },
      });
      assertTrue(
        loginRes.status === 200 &&
          loginRes.body.success === true &&
          Boolean(loginRes.body.data?.accessToken),
        `Admin login failed (HTTP ${loginRes.status}): ${JSON.stringify(loginRes.body)}`,
      );
      adminToken = loginRes.body.data!.accessToken;
      return "Authenticated as admin";
    });

    // [C] CREATE TEAM + PROJECT
    await step("[C]", async () => {
      const teamRes = await fetchJson<TeamData>(`${apiBase}/teams`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          name: `smoke-5.2-${timestamp}`,
          description: "Phase 5.2 Kanban smoke team",
        },
      });
      assertTrue(
        teamRes.status === 201 &&
          teamRes.body.success === true &&
          Boolean(teamRes.body.data?.id),
        `Create team HTTP ${teamRes.status}: ${JSON.stringify(teamRes.body)}`,
      );
      createdTeamId = teamRes.body.data!.id;

      const projectRes = await fetchJson<ProjectData>(`${apiBase}/projects`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          teamId: createdTeamId,
          title: `Kanban Smoke ${timestamp}`,
        },
      });
      assertTrue(
        projectRes.status === 201 &&
          projectRes.body.success === true &&
          Boolean(projectRes.body.data?.id),
        `Create project HTTP ${projectRes.status}: ${JSON.stringify(projectRes.body)}`,
      );
      createdProjectId = projectRes.body.data!.id;
      return `Created team ${createdTeamId} + project ${createdProjectId}`;
    });

    // [D] VERIFY EMPTY BOARD
    await step("[D]", async () => {
      const res = await fetchJson<KanbanBoardData>(
        `${apiBase}/projects/${createdProjectId}/kanban`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        res.status === 200 && res.body.success === true && Boolean(res.body.data),
        `Expected 200 board, got HTTP ${res.status}: ${JSON.stringify(res.body)}`,
      );
      const board = res.body.data!;
      assertTrue(
        board.columns.length === 3,
        `Expected 3 columns, got ${board.columns.length}`,
      );
      assertTrue(
        board.columns.every((c) => c.taskCount === 0 && c.cards.length === 0),
        `Expected all empty columns, got ${JSON.stringify(board.columns)}`,
      );
      assertTrue(
        board.totalTaskCount === 0,
        `Expected totalTaskCount=0, got ${board.totalTaskCount}`,
      );
      return "Empty board OK (3 columns, 0 tasks)";
    });

    // [E] CREATE TASKS ACROSS ALL COLUMNS
    await step("[E]", async () => {
      const dueIn7Days = new Date(
        Date.now() + 7 * 24 * 60 * 60 * 1000,
      ).toISOString();

      const todoRes = await fetchJson<TaskData>(
        `${apiBase}/projects/${createdProjectId}/tasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { title: "Smoke TODO", status: "TODO", dueDate: dueIn7Days },
        },
      );
      assertTrue(
        todoRes.status === 201 && Boolean(todoRes.body.data?.id),
        `Create Smoke TODO failed: HTTP ${todoRes.status}`,
      );
      todoTaskId = todoRes.body.data!.id;
      createdTaskIds.push(todoTaskId);

      const progRes = await fetchJson<TaskData>(
        `${apiBase}/projects/${createdProjectId}/tasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { title: "Smoke IN_PROGRESS", status: "IN_PROGRESS" },
        },
      );
      assertTrue(
        progRes.status === 201 && Boolean(progRes.body.data?.id),
        `Create Smoke IN_PROGRESS failed: HTTP ${progRes.status}`,
      );
      inProgressTaskId = progRes.body.data!.id;
      createdTaskIds.push(inProgressTaskId);

      const doneRes = await fetchJson<TaskData>(
        `${apiBase}/projects/${createdProjectId}/tasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { title: "Smoke DONE", status: "DONE" },
        },
      );
      assertTrue(
        doneRes.status === 201 && Boolean(doneRes.body.data?.id),
        `Create Smoke DONE failed: HTTP ${doneRes.status}`,
      );
      doneTaskId = doneRes.body.data!.id;
      createdTaskIds.push(doneTaskId);

      const blockedRes = await fetchJson<TaskData>(
        `${apiBase}/projects/${createdProjectId}/tasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { title: "Smoke Blocked", status: "TODO" },
        },
      );
      assertTrue(
        blockedRes.status === 201 && Boolean(blockedRes.body.data?.id),
        `Create Smoke Blocked failed: HTTP ${blockedRes.status}`,
      );
      blockedTaskId = blockedRes.body.data!.id;
      createdTaskIds.push(blockedTaskId);

      // createTaskRequestSchema is .strict() without subtasks; attach via POST /tasks/:id/subtasks
      const sub1 = await fetchJson<TaskData>(
        `${apiBase}/tasks/${blockedTaskId}/subtasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { title: "Smoke Subtask Done", done: true },
        },
      );
      assertTrue(
        sub1.status === 200,
        `Add subtask 1 failed: HTTP ${sub1.status}`,
      );

      const sub2 = await fetchJson<TaskData>(
        `${apiBase}/tasks/${blockedTaskId}/subtasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { title: "Smoke Subtask Open", done: false },
        },
      );
      assertTrue(
        sub2.status === 200,
        `Add subtask 2 failed: HTTP ${sub2.status}`,
      );

      return "Created 4 tasks (including 2 subtasks on Smoke Blocked)";
    });

    // [F] VERIFY BOARD CONTENT
    await step("[F]", async () => {
      const res = await fetchJson<KanbanBoardData>(
        `${apiBase}/projects/${createdProjectId}/kanban`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        res.status === 200 && Boolean(res.body.data),
        `Board fetch failed: HTTP ${res.status}`,
      );
      const board = res.body.data!;
      assertTrue(
        board.columns.length === 3,
        `Expected 3 columns, got ${board.columns.length}`,
      );
      assertTrue(
        board.totalTaskCount === 4,
        `Expected totalTaskCount=4, got ${board.totalTaskCount}`,
      );

      const todoCol = board.columns.find((c) => c.status === "TODO");
      const doneCol = board.columns.find((c) => c.status === "DONE");
      const blockedCard = todoCol?.cards.find((c) => c.id === blockedTaskId);
      assertTrue(
        Boolean(blockedCard) &&
          blockedCard!.subtaskTotal === 2 &&
          blockedCard!.subtaskDone === 1,
        `Expected Blocked subtaskTotal/subtaskDone = 2/1, got ${JSON.stringify(blockedCard)}`,
      );
      assertTrue(
        Boolean(doneCol?.cards.some((c) => c.id === doneTaskId && c.title === "Smoke DONE")),
        'Expected "Smoke DONE" in DONE column',
      );
      return "Board content verified (4 tasks, subtasks 2/1, DONE column populated)";
    });

    // [G] DEPENDENCY + FR-KAN-03 GATE
    await step("[G]", async () => {
      const depRes = await fetchJson(
        `${apiBase}/tasks/${blockedTaskId}/dependencies`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { blockingTaskId: inProgressTaskId },
        },
      );
      assertTrue(
        depRes.status === 201 && depRes.body.success === true,
        `Add dependency failed: HTTP ${depRes.status}`,
      );

      const boardBlockedRes = await fetchJson<KanbanBoardData>(
        `${apiBase}/projects/${createdProjectId}/kanban`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        boardBlockedRes.status === 200 && Boolean(boardBlockedRes.body.data),
        `Board fetch (blocked) failed: HTTP ${boardBlockedRes.status}`,
      );
      const blockedCardBefore = boardBlockedRes.body.data!.columns
        .find((c) => c.status === "TODO")
        ?.cards.find((c) => c.id === blockedTaskId);
      assertTrue(
        blockedCardBefore?.isBlocked === true &&
          blockedCardBefore?.blockedByCount === 1,
        `Expected isBlocked=true & blockedByCount=1, got ${JSON.stringify(blockedCardBefore)}`,
      );

      const completeBlockerRes = await fetchJson<TaskData>(
        `${apiBase}/tasks/${inProgressTaskId}/status`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { status: "DONE" },
        },
      );
      assertTrue(
        completeBlockerRes.status === 200 &&
          completeBlockerRes.body.data?.status === "DONE",
        `Complete blocker failed: HTTP ${completeBlockerRes.status}`,
      );

      const boardUnblockedRes = await fetchJson<KanbanBoardData>(
        `${apiBase}/projects/${createdProjectId}/kanban`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        boardUnblockedRes.status === 200 && Boolean(boardUnblockedRes.body.data),
        `Board fetch (unblocked) failed: HTTP ${boardUnblockedRes.status}`,
      );
      const boardAfter = boardUnblockedRes.body.data!;
      const blockedCardAfter = boardAfter.columns
        .find((c) => c.status === "TODO")
        ?.cards.find((c) => c.id === blockedTaskId);
      assertTrue(
        blockedCardAfter?.isBlocked === false &&
          blockedCardAfter?.blockedByCount === 0,
        `Expected isBlocked=false & blockedByCount=0, got ${JSON.stringify(blockedCardAfter)}`,
      );
      assertTrue(
        Boolean(
          boardAfter.columns
            .find((c) => c.status === "DONE")
            ?.cards.some((c) => c.id === inProgressTaskId),
        ),
        "Expected completed blocker task to move to DONE column",
      );
      return "FR-KAN-03 verified — blocker completes → dependent unblocked";
    });

    // [H] includeDone FILTER
    await step("[H]", async () => {
      const res = await fetchJson<KanbanBoardData>(
        `${apiBase}/projects/${createdProjectId}/kanban?includeDone=false`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        res.status === 200 && Boolean(res.body.data),
        `includeDone=false failed: HTTP ${res.status}`,
      );
      const columns = res.body.data!.columns;
      assertTrue(
        columns.length === 2 && columns.every((c) => c.status !== "DONE"),
        `Expected 2 non-DONE columns, got ${JSON.stringify(columns.map((c) => c.status))}`,
      );
      return "includeDone=false filters DONE column";
    });

    // [I] perColumnLimit + hasMore
    await step("[I]", async () => {
      const res = await fetchJson<KanbanBoardData>(
        `${apiBase}/projects/${createdProjectId}/kanban?perColumnLimit=1`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        res.status === 200 && Boolean(res.body.data),
        `perColumnLimit=1 failed: HTTP ${res.status}`,
      );
      const columns = res.body.data!.columns;
      const multiTaskCols = columns.filter((c) => c.taskCount > 1);
      assertTrue(
        multiTaskCols.length >= 2,
        `Expected TODO and DONE columns to each have >1 tasks, got ${JSON.stringify(columns.map((c) => ({ status: c.status, taskCount: c.taskCount })))}`,
      );
      for (const col of multiTaskCols) {
        assertTrue(
          col.cards.length === 1 && col.hasMore === true,
          `Expected cards.length=1 and hasMore=true for ${col.status}, got cards=${col.cards.length}, hasMore=${col.hasMore}`,
        );
      }
      return "perColumnLimit=1 truncates with hasMore=true";
    });

    // [J] NEGATIVE GUARDRAILS
    await step("[J]", async () => {
      const limitRes = await fetchJson(
        `${apiBase}/projects/${createdProjectId}/kanban?perColumnLimit=101`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        limitRes.status === 422 &&
          limitRes.body.error?.code === "VALIDATION_ERROR",
        `Expected 422 VALIDATION_ERROR, got HTTP ${limitRes.status}: ${JSON.stringify(limitRes.body)}`,
      );

      const missingRes = await fetchJson(
        `${apiBase}/projects/00000000-0000-4000-8000-000000000000/kanban`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      assertTrue(
        missingRes.status === 404 &&
          missingRes.body.error?.code === "PROJECT_NOT_FOUND",
        `Expected 404 PROJECT_NOT_FOUND, got HTTP ${missingRes.status}: ${JSON.stringify(missingRes.body)}`,
      );

      const noAuthRes = await fetchJson(
        `${apiBase}/projects/${createdProjectId}/kanban`,
      );
      assertTrue(
        noAuthRes.status === 401 &&
          noAuthRes.body.error?.code === "UNAUTHORIZED",
        `Expected 401 UNAUTHORIZED, got HTTP ${noAuthRes.status}: ${JSON.stringify(noAuthRes.body)}`,
      );
      return "Negative guardrails OK (422/404/401)";
    });
  } catch (err: unknown) {
    exitCode = 1;
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
  } finally {
    // [K] CLEANUP + EXIT (always runs even if an earlier step throws)
    console.info("[K] starting cleanup...");
    try {
      if (adminToken) {
        for (const taskId of createdTaskIds) {
          await fetchJson(`${apiBase}/tasks/${taskId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${adminToken}` },
          }).catch(() => undefined);
        }

        // Projects route DELETE /:projectId archives the project; DELETE /teams/:teamId hard-deletes & cascades
        if (createdProjectId) {
          await fetchJson(`${apiBase}/projects/${createdProjectId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${adminToken}` },
          }).catch(() => undefined);
        }

        if (createdTeamId) {
          await fetchJson(`${apiBase}/teams/${createdTeamId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${adminToken}` },
          }).catch(() => undefined);
        }
      }
    } finally {
      await Promise.allSettled([
        redis.status === "ready"
          ? redis.quit()
          : Promise.resolve(redis.disconnect()),
        redisPublisher.status === "ready"
          ? redisPublisher.quit()
          : Promise.resolve(redisPublisher.disconnect()),
        redisSubscriber.status === "ready"
          ? redisSubscriber.quit()
          : Promise.resolve(redisSubscriber.disconnect()),
        redisJti.status === "ready"
          ? redisJti.quit()
          : Promise.resolve(redisJti.disconnect()),
      ]);
      await prisma.$disconnect();
    }

    if (exitCode === 0) {
      console.info("[K] ✓ Cleanup complete. Phase 5.2 smoke PASSED.");
    } else {
      console.error("[K] Cleanup finished after failure. Phase 5.2 smoke FAILED.");
    }
  }

  process.exit(exitCode);
}

main().catch((err: unknown) => {
  const details = err instanceof Error ? err.message : String(err);
  console.error(`[FATAL] FAILED: ${details}`);
  process.exit(1);
});
