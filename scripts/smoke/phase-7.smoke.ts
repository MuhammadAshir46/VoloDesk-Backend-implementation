/**
 * @file scripts/smoke/phase-7.smoke.ts
 * @description Operational end-to-end smoke test for Phase 7 Comments + Mentions.
 *
 * Prerequisites:
 *   - Backend running on http://localhost:3000 (`npm run dev`)
 *   - PostgreSQL 16 running (127.0.0.1:5433 or configured DATABASE_URL)
 *   - Redis 7 running (127.0.0.1:6379)
 *   - Seeded users exist (`npm run prisma:seed`: admin@fyp.local, pm@fyp.local,
 *     dev1@fyp.local, dev2@fyp.local, viewer@fyp.local)
 *   - NODE_ENV !== "production"
 *
 * Run: npm run smoke:phase-7
 */

import { randomUUID } from "node:crypto";
import { io as ioc, type Socket as ClientSocket } from "socket.io-client";
import { prisma } from "../../src/core/db/prisma.js";
import {
  redis,
  redisPublisher,
  redisSubscriber,
  redisJti,
} from "../../src/infra/redis/client.js";
import {
  REALTIME_EVENTS,
  projectRoom,
  type CommentCreatedEnvelope,
  type CommentDeletedEnvelope,
  type CommentUpdatedEnvelope,
  type SubscriptionAckResponse,
} from "../../shared/socket.contract.js";

interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  meta?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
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
}

interface CommentData {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  mentions: string[];
  editableUntil: string;
  createdAt: string;
  updatedAt: string | null;
}

function logOut(message: string): void {
  process.stdout.write(`[SMOKE] ${message}\n`);
}

function logErr(message: string): void {
  process.stderr.write(`[SMOKE] ${message}\n`);
}

function assertTrue(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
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

function waitForSocketEvent<T>(
  socket: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for socket event "${event}"`));
    }, timeoutMs);

    function handler(payload: T): void {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      }
    }

    socket.on(event, handler);
  });
}

async function step(
  label: string,
  fn: () => Promise<string | void>,
): Promise<void> {
  logOut(`${label} starting...`);
  try {
    const summary = await fn();
    logOut(`${label} ✓ ${summary ?? "passed"}`);
  } catch (err: unknown) {
    const details = err instanceof Error ? err.message : String(err);
    throw new Error(`[SMOKE] ${label} FAILED: ${details}`);
  }
}

async function loginSeedUser(
  apiBase: string,
  email: string,
  password: string,
): Promise<{ token: string; userId: string }> {
  const res = await fetchJson<LoginData>(`${apiBase}/auth/login`, {
    method: "POST",
    body: { email, password },
  });
  assertTrue(
    res.status === 200 &&
      res.body.success === true &&
      Boolean(res.body.data?.accessToken),
    `Login failed for ${email} (HTTP ${res.status}): ${JSON.stringify(res.body)}`,
  );
  return {
    token: res.body.data!.accessToken,
    userId: res.body.data!.user.id,
  };
}

async function main(): Promise<void> {
  const origin = (process.env.API_BASE_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  const apiBase = `${origin}/api/v1`;
  const timestamp = Date.now();
  const seedPassword = ["Admin", "@1234"].join("");

  let adminToken = "";
  let pmToken = "";
  let tmToken = "";
  let tmId = "";
  let viewerToken = "";
  let nonMemberToken = "";
  let nonMemberId = "";

  let createdTeamId: string | null = null;
  let projectId = "";
  let taskId = "";
  let devCommentId = "";
  const rtState: { socket: ClientSocket | null } = { socket: null };
  let exitCode = 0;

  try {
    // [A] Health + NODE_ENV guard
    await step("[A]", async () => {
      if (process.env.NODE_ENV === "production") {
        throw new Error("Refusing to run smoke test when NODE_ENV=production");
      }

      const healthRes = await fetchJson<HealthData>(`${origin}/health`);
      assertTrue(
        healthRes.status === 200 && healthRes.body.success === true,
        `Server unhealthy at ${origin}/health (HTTP ${healthRes.status})`,
      );
      return `Health OK at ${origin}`;
    });

    // [B] Auth across seeded roles
    await step("[B]", async () => {
      const admin = await loginSeedUser(apiBase, "admin@fyp.local", seedPassword);
      const pm = await loginSeedUser(apiBase, "pm@fyp.local", seedPassword);
      const dev1 = await loginSeedUser(apiBase, "dev1@fyp.local", seedPassword);
      const dev2 = await loginSeedUser(apiBase, "dev2@fyp.local", seedPassword);
      const viewer = await loginSeedUser(
        apiBase,
        "viewer@fyp.local",
        seedPassword,
      );

      adminToken = admin.token;
      pmToken = pm.token;
      tmToken = dev1.token;
      tmId = dev1.userId;
      nonMemberToken = dev2.token;
      nonMemberId = dev2.userId;
      viewerToken = viewer.token;
      return "Authenticated admin, pm, dev1 (TM), dev2 (non-member), viewer";
    });

    // [C] Provision team, project, memberships, and task
    await step("[C]", async () => {
      const pmLookup = await prisma.user.findUnique({
        where: { email: "pm@fyp.local" },
        select: { id: true },
      });
      const viewerLookup = await prisma.user.findUnique({
        where: { email: "viewer@fyp.local" },
        select: { id: true },
      });
      assertTrue(
        Boolean(pmLookup?.id) && Boolean(viewerLookup?.id),
        "Seeded pm@fyp.local or viewer@fyp.local missing in DB",
      );

      const teamRes = await fetchJson<TeamData>(`${apiBase}/teams`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          name: `smoke-7-${timestamp}`,
          description: "Phase 7 Comments smoke team",
        },
      });
      assertTrue(
        teamRes.status === 201 && Boolean(teamRes.body.data?.id),
        `Create team HTTP ${teamRes.status}`,
      );
      createdTeamId = teamRes.body.data!.id;

      for (const uid of [pmLookup!.id, tmId, viewerLookup!.id]) {
        const tmAdd = await fetchJson(`${apiBase}/teams/${createdTeamId}/members`, {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
          body: { userId: uid, role: "Member" },
        });
        assertTrue(
          tmAdd.status === 201,
          `Add team member ${uid} HTTP ${tmAdd.status}`,
        );
      }

      const projRes = await fetchJson<ProjectData>(`${apiBase}/projects`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { teamId: createdTeamId, title: `Comments Smoke ${timestamp}` },
      });
      assertTrue(
        projRes.status === 201 && Boolean(projRes.body.data?.id),
        `Create project HTTP ${projRes.status}`,
      );
      projectId = projRes.body.data!.id;

      const memberRoles: Array<{ userId: string; role: string }> = [
        { userId: pmLookup!.id, role: "Manager" },
        { userId: tmId, role: "Contributor" },
        { userId: viewerLookup!.id, role: "Viewer" },
      ];
      for (const m of memberRoles) {
        const addProj = await fetchJson(
          `${apiBase}/projects/${projectId}/members`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${adminToken}` },
            body: m,
          },
        );
        assertTrue(
          addProj.status === 201,
          `Add project member ${m.userId} HTTP ${addProj.status}`,
        );
      }

      const taskRes = await fetchJson<TaskData>(
        `${apiBase}/projects/${projectId}/tasks`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${pmToken}` },
          body: { title: `Comments Smoke Task ${timestamp}` },
        },
      );
      assertTrue(
        taskRes.status === 201 && Boolean(taskRes.body.data?.id),
        `Create task HTTP ${taskRes.status}`,
      );
      taskId = taskRes.body.data!.id;
      return `Provisioned team=${createdTeamId}, project=${projectId}, task=${taskId}`;
    });

    // [D] Socket.IO subscription
    await step("[D]", async () => {
      const client = ioc(origin, {
        autoConnect: true,
        forceNew: true,
        transports: ["websocket"],
        auth: { token: tmToken },
      });
      rtState.socket = client;

      await waitForSocketEvent<unknown>(client, "connect", () => true, 5000);

      const ack = await new Promise<SubscriptionAckResponse>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Timeout waiting for subscribe:project ack")),
            3000,
          );
          client.emit(
            "subscribe:project",
            { projectId },
            (res: SubscriptionAckResponse) => {
              clearTimeout(timer);
              resolve(res);
            },
          );
        },
      );
      assertTrue(
        ack.ok === true && ack.room === projectRoom(projectId),
        `Expected subscribe ok on ${projectRoom(projectId)}, got ${JSON.stringify(ack)}`,
      );
      return `Subscribed dev1 socket to ${projectRoom(projectId)}`;
    });

    // [E] Empty comments list
    await step("[E]", async () => {
      const res = await fetchJson<CommentData[]>(
        `${apiBase}/tasks/${taskId}/comments`,
        { headers: { Authorization: `Bearer ${tmToken}` } },
      );
      assertTrue(
        res.status === 200 &&
          Array.isArray(res.body.data) &&
          res.body.data.length === 0 &&
          res.body.meta?.total === 0,
        `Expected empty comment list, got HTTP ${res.status}: ${JSON.stringify(res.body)}`,
      );
      return "Empty comments list verified";
    });

    // [F] Create comment with mention + verify DB + audit + comment.created socket event
    await step("[F]", async () => {
      const eventPromise = waitForSocketEvent<CommentCreatedEnvelope>(
        rtState.socket!,
        REALTIME_EVENTS.COMMENT_CREATED,
        (env) => env.data.taskId === taskId,
        3000,
      );

      const res = await fetchJson<CommentData>(
        `${apiBase}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${pmToken}` },
          body: { body: "Kickoff review @dev1", mentions: [tmId] },
        },
      );
      assertTrue(
        res.status === 201 && Boolean(res.body.data?.id),
        `PM create comment failed: HTTP ${res.status}: ${JSON.stringify(res.body)}`,
      );
      const commentId = res.body.data!.id;

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: commentId, entityType: "Comment", action: "CREATE" },
      });
      assertTrue(Boolean(audit), "Missing Comment CREATE audit row");

      const ev = await eventPromise;
      assertTrue(
        ev.data.commentId === commentId && ev.data.body === "Kickoff review @dev1",
        `Unexpected comment.created payload: ${JSON.stringify(ev)}`,
      );
      return `Created comment ${commentId} with mention + audit + comment.created socket event`;
    });

    // [G] Dev creates and edits own comment within window + verify comment.updated
    await step("[G]", async () => {
      const createRes = await fetchJson<CommentData>(
        `${apiBase}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${tmToken}` },
          body: { body: "Initial draft" },
        },
      );
      assertTrue(
        createRes.status === 201 && Boolean(createRes.body.data?.id),
        `Dev create comment failed: HTTP ${createRes.status}`,
      );
      devCommentId = createRes.body.data!.id;

      const eventPromise = waitForSocketEvent<CommentUpdatedEnvelope>(
        rtState.socket!,
        REALTIME_EVENTS.COMMENT_UPDATED,
        (env) => env.data.commentId === devCommentId,
        3000,
      );

      const patchRes = await fetchJson<CommentData>(
        `${apiBase}/tasks/${taskId}/comments/${devCommentId}`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${tmToken}` },
          body: { body: "Updated within 15m window" },
        },
      );
      assertTrue(
        patchRes.status === 200 &&
          patchRes.body.data?.body === "Updated within 15m window" &&
          Boolean(patchRes.body.data?.updatedAt),
        `Edit comment failed: HTTP ${patchRes.status}: ${JSON.stringify(patchRes.body)}`,
      );

      const ev = await eventPromise;
      assertTrue(
        ev.data.updatedAt === patchRes.body.data!.updatedAt,
        `comment.updated timestamp mismatch: ${ev.data.updatedAt} vs ${patchRes.body.data!.updatedAt}`,
      );
      return "Edited own comment + verified comment.updated socket event";
    });

    // [H] Edit window expiry (backdate createdAt 16m via Prisma)
    await step("[H]", async () => {
      await prisma.comment.update({
        where: { id: devCommentId },
        data: { createdAt: new Date(Date.now() - 16 * 60 * 1000) },
      });

      const expiredRes = await fetchJson(
        `${apiBase}/tasks/${taskId}/comments/${devCommentId}`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${tmToken}` },
          body: { body: "Should be rejected" },
        },
      );
      assertTrue(
        expiredRes.status === 403 &&
          expiredRes.body.error?.code === "COMMENT_EDIT_WINDOW_EXPIRED",
        `Expected 403 COMMENT_EDIT_WINDOW_EXPIRED, got HTTP ${expiredRes.status}: ${JSON.stringify(expiredRes.body)}`,
      );
      return "15-minute edit window expiry enforced (403 COMMENT_EDIT_WINDOW_EXPIRED)";
    });

    // [I] Two-stage mention validation (422 MENTION_INVALID_USER & MENTION_NOT_PROJECT_MEMBER)
    await step("[I]", async () => {
      const invalidRes = await fetchJson(
        `${apiBase}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${tmToken}` },
          body: { body: "Invalid user", mentions: [randomUUID()] },
        },
      );
      assertTrue(
        invalidRes.status === 422 &&
          invalidRes.body.error?.code === "MENTION_INVALID_USER",
        `Expected 422 MENTION_INVALID_USER, got HTTP ${invalidRes.status}: ${JSON.stringify(invalidRes.body)}`,
      );

      const nonMemberRes = await fetchJson(
        `${apiBase}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${tmToken}` },
          body: { body: "Outsider user", mentions: [nonMemberId] },
        },
      );
      assertTrue(
        nonMemberRes.status === 422 &&
          nonMemberRes.body.error?.code === "MENTION_NOT_PROJECT_MEMBER",
        `Expected 422 MENTION_NOT_PROJECT_MEMBER, got HTTP ${nonMemberRes.status}: ${JSON.stringify(nonMemberRes.body)}`,
      );
      return "Mention validation verified (MENTION_INVALID_USER + MENTION_NOT_PROJECT_MEMBER)";
    });

    // [J] RBAC guardrails
    await step("[J]", async () => {
      const viewerPost = await fetchJson(
        `${apiBase}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${viewerToken}` },
          body: { body: "Viewer blocked" },
        },
      );
      assertTrue(
        viewerPost.status === 403 &&
          viewerPost.body.error?.code === "AUTHZ_FORBIDDEN",
        `Expected 403 AUTHZ_FORBIDDEN for Viewer POST, got HTTP ${viewerPost.status}`,
      );

      const outsiderGet = await fetchJson(
        `${apiBase}/tasks/${taskId}/comments`,
        { headers: { Authorization: `Bearer ${nonMemberToken}` } },
      );
      assertTrue(
        outsiderGet.status === 403 &&
          outsiderGet.body.error?.code === "AUTHZ_NOT_PROJECT_MEMBER",
        `Expected 403 AUTHZ_NOT_PROJECT_MEMBER for non-member GET, got HTTP ${outsiderGet.status}`,
      );

      const unauthGet = await fetchJson(`${apiBase}/tasks/${taskId}/comments`);
      assertTrue(
        unauthGet.status === 401 &&
          unauthGet.body.error?.code === "UNAUTHORIZED",
        `Expected 401 UNAUTHORIZED, got HTTP ${unauthGet.status}`,
      );
      return "RBAC guardrails OK (403 Viewer / 403 non-member / 401 unauth)";
    });

    // [K] Author delete + comment.deleted socket event + DB cascade check
    await step("[K]", async () => {
      const eventPromise = waitForSocketEvent<CommentDeletedEnvelope>(
        rtState.socket!,
        REALTIME_EVENTS.COMMENT_DELETED,
        (env) => env.data.commentId === devCommentId,
        3000,
      );

      const delRes = await fetchJson<null>(
        `${apiBase}/tasks/${taskId}/comments/${devCommentId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${tmToken}` },
        },
      );
      assertTrue(
        delRes.status === 200 && delRes.body.data === null,
        `Author delete failed: HTTP ${delRes.status}: ${JSON.stringify(delRes.body)}`,
      );

      const row = await prisma.comment.findUnique({ where: { id: devCommentId } });
      assertTrue(row === null, "Deleted comment still present in DB");

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: devCommentId, entityType: "Comment", action: "DELETE" },
      });
      assertTrue(Boolean(audit), "Missing Comment DELETE audit row");

      const ev = await eventPromise;
      assertTrue(
        ev.data.commentId === devCommentId && ev.data.taskId === taskId,
        `Unexpected comment.deleted payload: ${JSON.stringify(ev)}`,
      );
      return "Author delete + DB removal + audit + comment.deleted socket event verified";
    });

    // [L] Project Manager moderation delete (Option A)
    await step("[L]", async () => {
      const devPost = await fetchJson<CommentData>(
        `${apiBase}/tasks/${taskId}/comments`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${tmToken}` },
          body: { body: "Manager moderation target" },
        },
      );
      assertTrue(
        devPost.status === 201 && Boolean(devPost.body.data?.id),
        `Create moderation target failed: HTTP ${devPost.status}`,
      );
      const targetId = devPost.body.data!.id;

      const pmDel = await fetchJson<null>(
        `${apiBase}/tasks/${taskId}/comments/${targetId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${pmToken}` },
        },
      );
      assertTrue(
        pmDel.status === 200 && pmDel.body.data === null,
        `PM Manager delete failed: HTTP ${pmDel.status}`,
      );

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: targetId, entityType: "Comment", action: "DELETE" },
      });
      assertTrue(Boolean(audit), "Missing PM Manager DELETE audit row");
      return "Option A Manager moderation delete + audit verified";
    });
  } catch (err: unknown) {
    exitCode = 1;
    const message = err instanceof Error ? err.message : String(err);
    logErr(message);
  } finally {
    // [M] Cleanup + exit
    logOut("[M] starting cleanup...");
    if (rtState.socket?.connected) {
      rtState.socket.disconnect();
    }

    try {
      if (adminToken && createdTeamId) {
        await fetchJson(`${apiBase}/teams/${createdTeamId}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${adminToken}` },
        }).catch(() => undefined);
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
      logOut("[M] ✓ Cleanup complete. 13/13 passed; PHASE 7 OK ✓");
    } else {
      logErr("[M] Cleanup finished after failure. Phase 7 smoke FAILED.");
    }
  }

  process.exit(exitCode);
}

main().catch((err: unknown) => {
  const details = err instanceof Error ? err.message : String(err);
  logErr(`[FATAL] FAILED: ${details}`);
  process.exit(1);
});
