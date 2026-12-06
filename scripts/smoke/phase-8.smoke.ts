#!/usr/bin/env tsx
/**
 * @file scripts/smoke/phase-8.smoke.ts
 * @description Self-contained HTTP end-to-end smoke test for Phase 8 Notifications.
 *
 * Prerequisites:
 *   - Server running on http://localhost:3000 (`npm run dev`) or SMOKE_BASE_URL
 *   - Seeded users exist (`npm run prisma:seed`: admin@fyp.local, pm@fyp.local, dev1@fyp.local)
 *
 * Run: npm run smoke:phase-8
 */

const BASE_URL = (process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);
const API_BASE = `${BASE_URL}/api/v1`;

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

interface LoginData {
  accessToken: string;
  user: {
    id: string;
    email: string;
    globalRole: string;
  };
}

interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

interface UnreadCountData {
  unreadCount: number;
}

interface MarkAllReadData {
  updatedCount: number;
  readAt: string;
}

function assertCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; body: ApiResponse<T> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const body = (await res.json()) as ApiResponse<T>;
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function login(
  email: string,
  password: string,
): Promise<{ token: string; userId: string }> {
  const res = await requestJson<LoginData>('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assertCondition(
    res.status === 200 && res.body.success === true && Boolean(res.body.data?.accessToken),
    `Login failed for ${email}: HTTP ${res.status} ${JSON.stringify(res.body)}`,
  );
  return {
    token: res.body.data!.accessToken,
    userId: res.body.data!.user.id,
  };
}

async function runStep(
  stepNumber: number,
  label: string,
  fn: () => Promise<void>,
  onFail?: () => Promise<void>,
): Promise<void> {
  try {
    await fn();
    console.info(`✓ ${stepNumber}. ${label}`);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`✗ ${stepNumber}. ${label}`);
    console.error(`  Error: ${reason}`);
    if (onFail) {
      await onFail().catch(() => undefined);
    }
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const seedPassword = ['Admin', '@1234'].join('');
  const timestamp = Date.now();

  let adminToken = '';
  let adminId = '';
  let pmToken = '';
  let pmId = '';
  let tmToken = '';
  let tmId = '';

  let teamId = '';
  let projectId = '';
  let taskId = '';
  let smokeStartIso = '';
  let pmAssignNotifId = '';

  const bestEffortCleanup = async (): Promise<void> => {
    if (adminToken && teamId) {
      await requestJson(`/teams/${teamId}`, {
        method: 'DELETE',
        token: adminToken,
      }).catch(() => undefined);
    }
  };

  // 1. Admin login
  await runStep(
    1,
    'Admin login',
    async () => {
      const admin = await login('admin@fyp.local', seedPassword);
      adminToken = admin.token;
      adminId = admin.userId;
    },
    bestEffortCleanup,
  );

  // 2. Users + project + task created
  await runStep(
    2,
    'Users + project + task created',
    async () => {
      const [pm, tm] = await Promise.all([
        login('pm@fyp.local', seedPassword),
        login('dev1@fyp.local', seedPassword),
      ]);
      pmToken = pm.token;
      pmId = pm.userId;
      tmToken = tm.token;
      tmId = tm.userId;

      const teamRes = await requestJson<{ id: string }>('/teams', {
        method: 'POST',
        token: adminToken,
        body: {
          name: `smoke-8-team-${timestamp}`,
          description: 'Phase 8 Notifications smoke team',
        },
      });
      assertCondition(
        teamRes.status === 201 && Boolean(teamRes.body.data?.id),
        `Create team failed: HTTP ${teamRes.status}`,
      );
      teamId = teamRes.body.data!.id;

      for (const uid of [pmId, tmId]) {
        const addTm = await requestJson(`/teams/${teamId}/members`, {
          method: 'POST',
          token: adminToken,
          body: { userId: uid, role: 'Member' },
        });
        assertCondition(
          addTm.status === 201,
          `Add team member ${uid} failed: HTTP ${addTm.status}`,
        );
      }

      const projRes = await requestJson<{ id: string }>('/projects', {
        method: 'POST',
        token: adminToken,
        body: {
          teamId,
          title: `Phase 8 Smoke Project ${timestamp}`,
        },
      });
      assertCondition(
        projRes.status === 201 && Boolean(projRes.body.data?.id),
        `Create project failed: HTTP ${projRes.status}`,
      );
      projectId = projRes.body.data!.id;

      for (const member of [
        { userId: pmId, role: 'Manager' },
        { userId: tmId, role: 'Contributor' },
      ]) {
        const addProj = await requestJson(`/projects/${projectId}/members`, {
          method: 'POST',
          token: adminToken,
          body: member,
        });
        assertCondition(
          addProj.status === 200,
          `Add project member ${member.userId} failed: HTTP ${addProj.status}`,
        );
      }

      const taskRes = await requestJson<{ id: string }>(
        `/projects/${projectId}/tasks`,
        {
          method: 'POST',
          token: adminToken,
          body: { title: `Phase 8 Smoke Task ${timestamp}` },
        },
      );
      assertCondition(
        taskRes.status === 200 && Boolean(taskRes.body.data?.id),
        `Create task failed: HTTP ${taskRes.status}`,
      );
      taskId = taskRes.body.data!.id;

      // Clear any pre-existing unread rows (including setup PROJECT_MEMBER_ADDED)
      const clearPm = await requestJson<MarkAllReadData>('/notifications/read-all', {
        method: 'PATCH',
        token: pmToken,
      });
      assertCondition(clearPm.status === 200, 'Failed clearing PM unread notifications');

      const clearAdmin = await requestJson<MarkAllReadData>(
        '/notifications/read-all',
        { method: 'PATCH', token: adminToken },
      );
      assertCondition(clearAdmin.status === 200, 'Failed clearing Admin unread notifications');

      await new Promise((resolve) => setTimeout(resolve, 25));
      smokeStartIso = new Date().toISOString();
    },
    bestEffortCleanup,
  );

  // 3. Task assigned
  await runStep(
    3,
    'Task assigned',
    async () => {
      const res = await requestJson(`/tasks/${taskId}/assignees`, {
        method: 'POST',
        token: adminToken,
        body: { userId: pmId },
      });
      assertCondition(
        res.status === 200 && res.body.success === true,
        `Assign PM failed: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 4. List notifications (PM) — 1 row, TASK_ASSIGNED
  await runStep(
    4,
    'List notifications (PM) — 1 row, TASK_ASSIGNED',
    async () => {
      const res = await requestJson<NotificationItem[]>(
        `/notifications?since=${encodeURIComponent(smokeStartIso)}`,
        { token: pmToken },
      );
      assertCondition(
        res.status === 200 &&
          Array.isArray(res.body.data) &&
          res.body.data.length === 1 &&
          res.body.data[0]?.type === 'TASK_ASSIGNED',
        `Expected 1 TASK_ASSIGNED notification, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      pmAssignNotifId = res.body.data![0]!.id;
    },
    bestEffortCleanup,
  );

  // 5. Unread count (PM) — 1
  await runStep(
    5,
    'Unread count (PM) — 1',
    async () => {
      const res = await requestJson<UnreadCountData>('/notifications/unread-count', {
        token: pmToken,
      });
      assertCondition(
        res.status === 200 && res.body.data?.unreadCount === 1,
        `Expected unreadCount=1, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 6. Mark read
  await runStep(
    6,
    'Mark read',
    async () => {
      const res = await requestJson<NotificationItem>(
        `/notifications/${pmAssignNotifId}/read`,
        { method: 'PATCH', token: pmToken },
      );
      assertCondition(
        res.status === 200 && res.body.data?.readAt !== null,
        `Expected mark-read 200 with non-null readAt, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 7. Unread count after read — 0
  await runStep(
    7,
    'Unread count after read — 0',
    async () => {
      const res = await requestJson<UnreadCountData>('/notifications/unread-count', {
        token: pmToken,
      });
      assertCondition(
        res.status === 200 && res.body.data?.unreadCount === 0,
        `Expected unreadCount=0, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 8. Read-all idempotent — 0
  await runStep(
    8,
    'Read-all idempotent — 0',
    async () => {
      const res = await requestJson<MarkAllReadData>('/notifications/read-all', {
        method: 'PATCH',
        token: pmToken,
      });
      assertCondition(
        res.status === 200 && res.body.data?.updatedCount === 0,
        `Expected updatedCount=0, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 9. Cross-user 404
  await runStep(
    9,
    'Cross-user 404',
    async () => {
      // PM assigns Admin so Admin holds a fresh notification
      const assignAdminRes = await requestJson(`/tasks/${taskId}/assignees`, {
        method: 'POST',
        token: pmToken,
        body: { userId: adminId },
      });
      assertCondition(
        assignAdminRes.status === 200,
        `PM assign Admin failed: HTTP ${assignAdminRes.status}`,
      );

      const adminListRes = await requestJson<NotificationItem[]>(
        `/notifications?since=${encodeURIComponent(smokeStartIso)}`,
        { token: adminToken },
      );
      assertCondition(
        adminListRes.status === 200 &&
          Array.isArray(adminListRes.body.data) &&
          adminListRes.body.data.length >= 1,
        `Admin notifications list failed: HTTP ${adminListRes.status}`,
      );
      const adminNotifId = adminListRes.body.data![0]!.id;

      const crossRes = await requestJson(`/notifications/${adminNotifId}/read`, {
        method: 'PATCH',
        token: pmToken,
      });
      assertCondition(
        crossRes.status === 404 &&
          crossRes.body.error?.code === 'NOTIFICATION_NOT_FOUND',
        `Expected 404 NOTIFICATION_NOT_FOUND, got HTTP ${crossRes.status} ${JSON.stringify(crossRes.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 10. Unassign notification
  await runStep(
    10,
    'Unassign notification',
    async () => {
      const unassignRes = await requestJson(
        `/tasks/${taskId}/assignees/${pmId}`,
        { method: 'DELETE', token: adminToken },
      );
      assertCondition(
        unassignRes.status === 200,
        `Unassign PM failed: HTTP ${unassignRes.status}`,
      );

      const listRes = await requestJson<NotificationItem[]>(
        `/notifications?type=TASK_UNASSIGNED&since=${encodeURIComponent(smokeStartIso)}`,
        { token: pmToken },
      );
      assertCondition(
        listRes.status === 200 &&
          Array.isArray(listRes.body.data) &&
          listRes.body.data.length === 1 &&
          listRes.body.data[0]?.type === 'TASK_UNASSIGNED',
        `Expected 1 TASK_UNASSIGNED notification, got HTTP ${listRes.status} ${JSON.stringify(listRes.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 11. Comment mention notification
  await runStep(
    11,
    'Comment mention notification',
    async () => {
      const commentRes = await requestJson(`/tasks/${taskId}/comments`, {
        method: 'POST',
        token: tmToken,
        body: {
          body: 'Smoke verification ping @pm',
          mentions: [pmId],
        },
      });
      assertCondition(
        commentRes.status === 200,
        `Create comment failed: HTTP ${commentRes.status} ${JSON.stringify(commentRes.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 12. Filter by type
  await runStep(
    12,
    'Filter by type',
    async () => {
      const res = await requestJson<NotificationItem[]>(
        `/notifications?type=COMMENT_MENTION&since=${encodeURIComponent(smokeStartIso)}`,
        { token: pmToken },
      );
      assertCondition(
        res.status === 200 &&
          Array.isArray(res.body.data) &&
          res.body.data.length === 1 &&
          res.body.data[0]?.type === 'COMMENT_MENTION',
        `Expected 1 COMMENT_MENTION notification, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
    },
    bestEffortCleanup,
  );

  // 13. Cleanup (note: deleting team cascades project/tasks/comments; notifications have no project FK and remain in inbox until 180-day retention, so mark read-all cleanly)
  await runStep(
    13,
    'Cleanup',
    async () => {
      const delTeam = await requestJson(`/teams/${teamId}`, {
        method: 'DELETE',
        token: adminToken,
      });
      assertCondition(
        delTeam.status === 200,
        `Delete team cleanup failed: HTTP ${delTeam.status}`,
      );

      await Promise.all([
        requestJson('/notifications/read-all', { method: 'PATCH', token: pmToken }),
        requestJson('/notifications/read-all', { method: 'PATCH', token: adminToken }),
      ]);
    },
  );

  console.info('\nPHASE 8 SMOKE: 13/13 passed');
}

main().catch((err: unknown) => {
  console.error('✗ 0. Unexpected fatal error');
  console.error(err);
  process.exit(1);
});
