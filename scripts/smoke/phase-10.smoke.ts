#!/usr/bin/env tsx
/**
 * @file scripts/smoke/phase-10.smoke.ts
 * @description Self-contained HTTP end-to-end smoke test for Phase 10 Advanced Analytics.
 *
 * Mirrors scripts/smoke/phase-8.smoke.ts pattern exactly (standalone, HTTP-only,
 * zero imports from src/ or pg/prisma, fail-fast, DELETE /teams/:teamId cleanup).
 *
 * Prerequisites:
 *   - Server running on http://localhost:3000 (`npm run dev`) or SMOKE_BASE_URL
 *   - Seeded users exist (`npm run prisma:seed`: admin@fyp.local, pm@fyp.local,
 *     dev1@fyp.local, viewer@fyp.local)
 *
 * Run: npm run smoke:phase-10
 */

const BASE_URL = (process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);
const API_BASE = `${BASE_URL}/api/v1`;
const MISSING_PROJECT_ID = '00000000-0000-4000-8000-000000000000';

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

interface ProjectSummaryData {
  projectId: string;
  generatedAt: string;
  completionPercentage: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  statusDistribution: { TODO: number; IN_PROGRESS: number; DONE: number };
  priorityDistribution: { LOW: number; MEDIUM: number; HIGH: number; CRITICAL: number };
  cycleTime: { sampleSize: number; averageHours: number | null; medianHours: number | null };
  dependencyBlocking: {
    blockedTaskCount: number;
    openBlockerEdgeCount: number;
    averageOpenEdgeAgeHours: number | null;
  };
  riskSummary: { totalOpen: number; totalResolved: number };
}

interface TrendsData {
  projectId: string;
  weeks: number;
  buckets: Array<{
    periodStart: string;
    periodEnd: string;
    createdCount: number;
    completedCount: number;
    cumulativeCompleted: number;
  }>;
}

interface DependenciesData {
  projectId: string;
  blockedTaskCount: number;
  openBlockerEdgeCount: number;
  averageOpenEdgeAgeHours: number | null;
  blockedTasks: Array<{ taskId: string; openBlockers: unknown[] }>;
}

interface RiskTrendsData {
  projectId: string;
  weeks: number;
  buckets: unknown[];
  dataAvailable: boolean;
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
  const totalSteps = 14;
  let passed = 0;

  let adminToken = '';
  let pmId = '';
  let dev1Id = '';
  let viewerToken = '';
  let viewerId = '';

  let teamId = '';
  let projectId = '';

  const bestEffortCleanup = async (): Promise<void> => {
    if (adminToken && teamId) {
      await requestJson(`/teams/${teamId}`, {
        method: 'DELETE',
        token: adminToken,
      }).catch(() => undefined);
    }
  };

  // Provision isolated fixtures before assertions (risks intentionally empty -> pre-PIRAE)
  try {
    const [admin, pm, dev1, viewer] = await Promise.all([
      login('admin@fyp.local', seedPassword),
      login('pm@fyp.local', seedPassword),
      login('dev1@fyp.local', seedPassword),
      login('viewer@fyp.local', seedPassword),
    ]);
    adminToken = admin.token;
    pmId = pm.userId;
    dev1Id = dev1.userId;
    viewerToken = viewer.token;
    viewerId = viewer.userId;

    const teamRes = await requestJson<{ id: string }>('/teams', {
      method: 'POST',
      token: adminToken,
      body: {
        name: `smoke-10-team-${timestamp}`,
        description: 'Phase 10 Analytics smoke team',
      },
    });
    assertCondition(
      teamRes.status === 201 && Boolean(teamRes.body.data?.id),
      `Create team failed: HTTP ${teamRes.status} ${JSON.stringify(teamRes.body)}`,
    );
    teamId = teamRes.body.data!.id;

    for (const uid of [pmId, dev1Id, viewerId]) {
      const addTeamMember = await requestJson(`/teams/${teamId}/members`, {
        method: 'POST',
        token: adminToken,
        body: { userId: uid, role: 'Member' },
      });
      assertCondition(
        addTeamMember.status === 201,
        `Add team member ${uid} failed: HTTP ${addTeamMember.status}`,
      );
    }

    const projRes = await requestJson<{ id: string }>('/projects', {
      method: 'POST',
      token: adminToken,
      body: {
        teamId,
        title: `Phase 10 Smoke Project ${timestamp}`,
      },
    });
    assertCondition(
      projRes.status === 201 && Boolean(projRes.body.data?.id),
      `Create project failed: HTTP ${projRes.status} ${JSON.stringify(projRes.body)}`,
    );
    projectId = projRes.body.data!.id;

    // Note: creator (admin) is auto-enrolled as Manager on POST /projects
    for (const member of [
      { userId: pmId, role: 'Manager' },
      { userId: dev1Id, role: 'Contributor' },
      { userId: viewerId, role: 'Viewer' },
    ]) {
      const addProjMember = await requestJson(`/projects/${projectId}/members`, {
        method: 'POST',
        token: adminToken,
        body: member,
      });
      assertCondition(
        addProjMember.status === 201,
        `Add project member ${member.userId} failed: HTTP ${addProjMember.status}`,
      );
    }

    const pastDueIso = new Date(Date.now() - 48 * 3_600_000).toISOString();
    const futureDueIso = new Date(Date.now() + 72 * 3_600_000).toISOString();

    const taskPayloads = [
      {
        title: `Smoke 10 Done ${timestamp}`,
        status: 'DONE',
        priority: 'HIGH',
        estimatedEffort: 8,
        assigneeIds: [dev1Id],
      },
      {
        title: `Smoke 10 Blocking InProgress ${timestamp}`,
        status: 'IN_PROGRESS',
        priority: 'CRITICAL',
        dueDate: futureDueIso,
        estimatedEffort: 12,
        assigneeIds: [pmId, dev1Id],
      },
      {
        title: `Smoke 10 Blocked Overdue ${timestamp}`,
        status: 'TODO',
        priority: 'MEDIUM',
        dueDate: pastDueIso,
        estimatedEffort: 6,
        assigneeIds: [dev1Id],
      },
      {
        title: `Smoke 10 Todo Low ${timestamp}`,
        status: 'TODO',
        priority: 'LOW',
        estimatedEffort: 4,
      },
    ];

    const createdTaskIds: string[] = [];
    for (const payload of taskPayloads) {
      const taskRes = await requestJson<{ id: string }>(
        `/projects/${projectId}/tasks`,
        {
          method: 'POST',
          token: adminToken,
          body: payload,
        },
      );
      assertCondition(
        taskRes.status === 201 && Boolean(taskRes.body.data?.id),
        `Create task "${payload.title}" failed: HTTP ${taskRes.status} ${JSON.stringify(taskRes.body)}`,
      );
      createdTaskIds.push(taskRes.body.data!.id);
    }

    // Add dependency: task[1] (IN_PROGRESS) blocks task[2] (TODO overdue)
    // Schema is strict: only { blockingTaskId } is accepted (no `type` field).
    const blockingTaskId = createdTaskIds[1]!;
    const blockedTaskId = createdTaskIds[2]!;
    const depRes = await requestJson(`/tasks/${blockedTaskId}/dependencies`, {
      method: 'POST',
      token: adminToken,
      body: { blockingTaskId },
    });
    assertCondition(
      depRes.status === 201,
      `Create dependency failed: HTTP ${depRes.status} ${JSON.stringify(depRes.body)}`,
    );
  } catch (err: unknown) {
    console.error('✗ 0. Smoke fixture setup failed');
    console.error(err instanceof Error ? err.message : String(err));
    await bestEffortCleanup();
    process.exit(1);
  }

  // 1. Main summary (admin)
  await runStep(
    1,
    'Main summary (admin) → 200, DTO fields present, totalTasks > 0',
    async () => {
      const res = await requestJson<ProjectSummaryData>(
        `/analytics/projects/${projectId}`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          res.body.data?.projectId === projectId &&
          typeof res.body.data.generatedAt === 'string' &&
          typeof res.body.data.completionPercentage === 'number' &&
          res.body.data.totalTasks === 4 &&
          res.body.data.completedTasks === 1 &&
          res.body.data.overdueTasks === 1 &&
          res.body.data.statusDistribution !== undefined &&
          res.body.data.priorityDistribution !== undefined &&
          res.body.data.cycleTime !== undefined &&
          res.body.data.dependencyBlocking !== undefined &&
          res.body.data.riskSummary !== undefined,
        `Unexpected summary response: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 2. Workload (admin)
  await runStep(
    2,
    'Workload (admin) → 200, array',
    async () => {
      const res = await requestJson<unknown[]>(
        `/analytics/projects/${projectId}/workload`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          Array.isArray(res.body.data) &&
          res.body.data.length >= 1,
        `Unexpected workload response: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 3. Workload (viewer) → 403 AUTHZ_FORBIDDEN (Decision F)
  await runStep(
    3,
    'Workload (viewer) → 403 AUTHZ_FORBIDDEN',
    async () => {
      const res = await requestJson(`/analytics/projects/${projectId}/workload`, {
        token: viewerToken,
      });
      assertCondition(
        res.status === 403 &&
          res.body.success === false &&
          res.body.error?.code === 'AUTHZ_FORBIDDEN',
        `Expected 403 AUTHZ_FORBIDDEN for viewer on /workload, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 4. Overdue (admin) → 200, paginated meta shape
  await runStep(
    4,
    'Overdue (admin) → 200, meta shape { page, limit, total, totalPages }',
    async () => {
      const res = await requestJson<unknown[]>(
        `/analytics/projects/${projectId}/overdue`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          Array.isArray(res.body.data) &&
          res.body.data.length === 1 &&
          res.body.meta?.page === 1 &&
          res.body.meta?.limit === 20 &&
          res.body.meta?.total === 1 &&
          res.body.meta?.totalPages === 1,
        `Unexpected overdue response: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 5. Trends weeks=4 (admin) → 200, 4 buckets
  await runStep(
    5,
    'Trends weeks=4 (admin) → 200, 4 buckets',
    async () => {
      const res = await requestJson<TrendsData>(
        `/analytics/projects/${projectId}/trends?weeks=4`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          res.body.data?.weeks === 4 &&
          Array.isArray(res.body.data.buckets) &&
          res.body.data.buckets.length === 4,
        `Unexpected trends response: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 6. Dependencies (admin) → 200
  await runStep(
    6,
    'Dependencies (admin) → 200',
    async () => {
      const res = await requestJson<DependenciesData>(
        `/analytics/projects/${projectId}/dependencies`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          res.body.data?.blockedTaskCount === 1 &&
          res.body.data?.openBlockerEdgeCount === 1 &&
          Array.isArray(res.body.data.blockedTasks) &&
          res.body.data.blockedTasks.length === 1,
        `Unexpected dependencies response: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 7. Risks weeks=4 (admin) → 200, dataAvailable: false (pre-PIRAE)
  await runStep(
    7,
    'Risks weeks=4 (admin) → 200, dataAvailable: false',
    async () => {
      const res = await requestJson<RiskTrendsData>(
        `/analytics/projects/${projectId}/risks?weeks=4`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          res.body.data?.weeks === 4 &&
          Array.isArray(res.body.data.buckets) &&
          res.body.data.buckets.length === 4 &&
          res.body.data.dataAvailable === false,
        `Unexpected risks response: HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 8. RBAC — viewer on summary → 200
  await runStep(
    8,
    'RBAC — viewer on summary → 200',
    async () => {
      const res = await requestJson<ProjectSummaryData>(
        `/analytics/projects/${projectId}`,
        { token: viewerToken },
      );
      assertCondition(
        res.status === 200 &&
          res.body.success === true &&
          res.body.data?.projectId === projectId,
        `Expected 200 for viewer on summary, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 9. 404 non-existent project → 404 PROJECT_NOT_FOUND
  await runStep(
    9,
    'Non-existent project → 404 PROJECT_NOT_FOUND',
    async () => {
      const res = await requestJson(`/analytics/projects/${MISSING_PROJECT_ID}`, {
        token: adminToken,
      });
      assertCondition(
        res.status === 404 &&
          res.body.success === false &&
          res.body.error?.code === 'PROJECT_NOT_FOUND',
        `Expected 404 PROJECT_NOT_FOUND, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 10. 422 malformed UUID → 422 VALIDATION_ERROR
  await runStep(
    10,
    'Malformed projectId UUID → 422 VALIDATION_ERROR',
    async () => {
      const res = await requestJson('/analytics/projects/not-a-uuid', {
        token: adminToken,
      });
      assertCondition(
        res.status === 422 &&
          res.body.success === false &&
          res.body.error?.code === 'VALIDATION_ERROR',
        `Expected 422 VALIDATION_ERROR, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 11. 422 weeks=0 → 422 VALIDATION_ERROR
  await runStep(
    11,
    'Invalid weeks=0 on /trends → 422 VALIDATION_ERROR',
    async () => {
      const res = await requestJson(
        `/analytics/projects/${projectId}/trends?weeks=0`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 422 &&
          res.body.success === false &&
          res.body.error?.code === 'VALIDATION_ERROR',
        `Expected 422 VALIDATION_ERROR for weeks=0, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 12. 422 page=0 → 422 VALIDATION_ERROR
  await runStep(
    12,
    'Invalid page=0 on /overdue → 422 VALIDATION_ERROR',
    async () => {
      const res = await requestJson(
        `/analytics/projects/${projectId}/overdue?page=0`,
        { token: adminToken },
      );
      assertCondition(
        res.status === 422 &&
          res.body.success === false &&
          res.body.error?.code === 'VALIDATION_ERROR',
        `Expected 422 VALIDATION_ERROR for page=0, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 13. 401 no token → 401 UNAUTHORIZED
  await runStep(
    13,
    'Unauthenticated request → 401 UNAUTHORIZED',
    async () => {
      const res = await requestJson(`/analytics/projects/${projectId}`);
      assertCondition(
        res.status === 401 &&
          res.body.success === false &&
          res.body.error?.code === 'UNAUTHORIZED',
        `Expected 401 UNAUTHORIZED, got HTTP ${res.status} ${JSON.stringify(res.body)}`,
      );
      passed += 1;
    },
    bestEffortCleanup,
  );

  // 14. Cleanup: DELETE /teams/:teamId (cascades project + tasks + deps + members)
  await runStep(14, 'Cleanup (DELETE /teams/:teamId)', async () => {
    const delTeam = await requestJson(`/teams/${teamId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assertCondition(
      delTeam.status === 200,
      `Delete team cleanup failed: HTTP ${delTeam.status} ${JSON.stringify(delTeam.body)}`,
    );
    passed += 1;
  });

  console.info(`\nPHASE 10 SMOKE: ${passed}/${totalSteps} passed`);
}

main().catch((err: unknown) => {
  console.error('✗ 0. Unexpected fatal error');
  console.error(err);
  process.exit(1);
});
