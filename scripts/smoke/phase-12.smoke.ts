#!/usr/bin/env tsx

/**
 * Phase 12 — PIRAE Risks Module — Smoke Test
 *
 * Standalone HTTP-only. Zero imports from src/, Prisma, or Redis.
 * Native fetch + AbortController (5000ms timeout).
 *
 * IMPORTANT: Phase 12.5 producer hooks are wired (2026-12-31). This smoke remains
 * HTTP-only by design — it does NOT wait for the async worker eval to complete
 * (which would introduce Redis-availability flakiness). Eval pipeline is
 * verified by 12-B/C/D tests. This smoke verifies:
 *  - HTTP contract for all 6 endpoints
 *  - Auth 401 / RBAC 403 / Validation 422 / Scope / INFO_LEAK
 *  - Middleware order (authorize before validate)
 *  - Live workload-global task aggregation (works without eval)
 *  - Trends endpoint shape
 *
 * Requires: live server + seeded DB (admin@fyp.local, pm@fyp.local, dev1@fyp.local, viewer@fyp.local).
 * Run: npm run smoke:phase-12
 */

const BASE_URL = (process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const API_URL = `${BASE_URL}/api/v1`;
const REQUEST_TIMEOUT_MS = 5_000;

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

interface TrendResponse {
  projectId: string;
  days: number;
  buckets: Array<{ date: string }>;
}

interface WorkloadGlobalResponse {
  userId: string;
  totalAssignedHours: number;
  projects: Array<{ projectId: string; assignedHours: number }>;
}

const SEED_PASSWORD = ['Admin', '@1234'].join('');
const ADMIN = { email: 'admin@fyp.local', password: SEED_PASSWORD };
const PM = { email: 'pm@fyp.local', password: SEED_PASSWORD };
const DEV1 = { email: 'dev1@fyp.local', password: SEED_PASSWORD };
const VIEWER = { email: 'viewer@fyp.local', password: SEED_PASSWORD };

function assertCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function apiRequest<T = unknown>(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; body: ApiResponse<T> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed = {} as ApiResponse<T>;
    if (text) {
      try {
        parsed = JSON.parse(text) as ApiResponse<T>;
      } catch {
        parsed = { success: false } as ApiResponse<T>;
      }
    }
    return { status: res.status, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function login(creds: {
  email: string;
  password: string;
}): Promise<{ token: string; userId: string }> {
  const res = await apiRequest<LoginData>('POST', '/auth/login', undefined, creds);
  assertCondition(
    res.status === 200 && res.body.success === true && Boolean(res.body.data?.accessToken),
    `Login failed for ${creds.email}: HTTP ${res.status} ${JSON.stringify(res.body)}`,
  );
  return {
    token: res.body.data!.accessToken,
    userId: res.body.data!.user.id,
  };
}

let passed = 0;
let totalSteps = 0;

async function runStep(
  stepNumber: number,
  label: string,
  fn: () => Promise<void>,
  onFail?: () => Promise<void>,
): Promise<void> {
  totalSteps++;
  try {
    await fn();
    passed++;
    console.info(`✓ Step ${stepNumber}: ${label}`);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`✗ Step ${stepNumber}: ${label}`);
    console.error(`  Error: ${reason}`);
    if (onFail) {
      await onFail().catch(() => undefined);
    }
    process.exit(1);
  }
}

async function main(): Promise<void> {
  let teamId = '';
  let projectAId = '';
  let projectBId = '';
  let dev1Id = '';
  const unknownUuid = '00000000-0000-0000-0000-000000000001';

  let adminToken = '';
  let pmToken = '';
  let pmUserId = '';
  let dev1Token = '';
  let viewerToken = '';

  const bestEffortCleanup = async (): Promise<void> => {
    if (adminToken && teamId) {
      await apiRequest('DELETE', `/teams/${teamId}`, adminToken).catch(() => undefined);
    }
  };

  await runStep(1, 'Login admin', async () => {
    const r = await login(ADMIN);
    adminToken = r.token;
  });

  await runStep(2, 'Login pm', async () => {
    const r = await login(PM);
    pmToken = r.token;
    pmUserId = r.userId;
  });

  await runStep(3, 'Login dev1 (Team Member)', async () => {
    const r = await login(DEV1);
    dev1Token = r.token;
    dev1Id = r.userId;
  });

  await runStep(4, 'Login viewer', async () => {
    const r = await login(VIEWER);
    viewerToken = r.token;
  });

  await runStep(
    5,
    'Setup: team + projectA (pm Manager, dev1 Contributor) + projectB (no pm) + 50h task assigned to dev1',
    async () => {
      const suffix = Date.now().toString(36);

      const teamRes = await apiRequest<{ id: string }>('POST', '/teams', adminToken, {
        name: `smoke-p12-${suffix}`,
        description: 'Phase 12 PIRAE smoke team',
      });
      assertCondition(
        (teamRes.status === 201 || teamRes.status === 200) && Boolean(teamRes.body.data?.id),
        `create team failed: HTTP ${teamRes.status} ${JSON.stringify(teamRes.body)}`,
      );
      teamId = teamRes.body.data!.id;

      const addPmTeam = await apiRequest('POST', `/teams/${teamId}/members`, adminToken, {
        userId: pmUserId,
        role: 'Member',
      });
      assertCondition(
        addPmTeam.status === 201 || addPmTeam.status === 200,
        `add pm to team failed: HTTP ${addPmTeam.status}`,
      );

      const addDevTeam = await apiRequest('POST', `/teams/${teamId}/members`, adminToken, {
        userId: dev1Id,
        role: 'Member',
      });
      assertCondition(
        addDevTeam.status === 201 || addDevTeam.status === 200,
        `add dev1 to team failed: HTTP ${addDevTeam.status}`,
      );

      const projARes = await apiRequest<{ id: string }>('POST', '/projects', adminToken, {
        teamId,
        title: `Phase 12 Smoke Project A ${suffix}`,
        priority: 'HIGH',
      });
      assertCondition(
        (projARes.status === 201 || projARes.status === 200) && Boolean(projARes.body.data?.id),
        `create projectA failed: HTTP ${projARes.status} ${JSON.stringify(projARes.body)}`,
      );
      projectAId = projARes.body.data!.id;

      const addPmProj = await apiRequest('POST', `/projects/${projectAId}/members`, adminToken, {
        userId: pmUserId,
        role: 'Manager',
      });
      assertCondition(
        addPmProj.status === 201 || addPmProj.status === 200,
        `add pm to projectA failed: HTTP ${addPmProj.status}`,
      );

      const addDevProj = await apiRequest('POST', `/projects/${projectAId}/members`, adminToken, {
        userId: dev1Id,
        role: 'Contributor',
      });
      assertCondition(
        addDevProj.status === 201 || addDevProj.status === 200,
        `add dev1 to projectA failed: HTTP ${addDevProj.status}`,
      );

      const projBRes = await apiRequest<{ id: string }>('POST', '/projects', adminToken, {
        teamId,
        title: `Phase 12 Smoke Project B ${suffix}`,
        priority: 'LOW',
      });
      assertCondition(
        (projBRes.status === 201 || projBRes.status === 200) && Boolean(projBRes.body.data?.id),
        `create projectB failed: HTTP ${projBRes.status} ${JSON.stringify(projBRes.body)}`,
      );
      projectBId = projBRes.body.data!.id;

      const taskRes = await apiRequest<{ id: string }>(
        'POST',
        `/projects/${projectAId}/tasks`,
        adminToken,
        {
          title: `Phase 12 Smoke 50h Task ${suffix}`,
          status: 'TODO',
          priority: 'MEDIUM',
          estimatedEffort: 50,
          assigneeIds: [dev1Id],
        },
      );
      assertCondition(
        (taskRes.status === 201 || taskRes.status === 200) && Boolean(taskRes.body.data?.id),
        `create 50h task failed: HTTP ${taskRes.status} ${JSON.stringify(taskRes.body)}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    6,
    'GET /risks without token → 401 UNAUTHORIZED',
    async () => {
      const res = await apiRequest('GET', '/risks');
      assertCondition(res.status === 401, `expected 401, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'UNAUTHORIZED',
        `expected UNAUTHORIZED, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    7,
    'GET /risks as dev1 (Team Member) → 403 AUTHZ_FORBIDDEN',
    async () => {
      const res = await apiRequest('GET', '/risks', dev1Token);
      assertCondition(res.status === 403, `expected 403, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'AUTHZ_FORBIDDEN',
        `expected AUTHZ_FORBIDDEN, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    8,
    'GET /risks as viewer → 403 AUTHZ_FORBIDDEN',
    async () => {
      const res = await apiRequest('GET', '/risks', viewerToken);
      assertCondition(res.status === 403, `expected 403, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'AUTHZ_FORBIDDEN',
        `expected AUTHZ_FORBIDDEN, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    9,
    'Middleware order: GET /risks/not-a-uuid as dev1 → 403 (not 422)',
    async () => {
      const res = await apiRequest('GET', '/risks/not-a-uuid', dev1Token);
      assertCondition(
        res.status === 403,
        `expected 403 (authorize before validate), got ${res.status}`,
      );
      assertCondition(
        res.body.error?.code === 'AUTHZ_FORBIDDEN',
        `expected AUTHZ_FORBIDDEN, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    10,
    'GET /risks/users/:dev1Id/workload-global as pm → 403 AUTHZ_FORBIDDEN (12C-D4)',
    async () => {
      const res = await apiRequest('GET', `/risks/users/${dev1Id}/workload-global`, pmToken);
      assertCondition(res.status === 403, `expected 403, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'AUTHZ_FORBIDDEN',
        `expected AUTHZ_FORBIDDEN, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    11,
    'GET /risks?page=0 as admin → 422 VALIDATION_ERROR',
    async () => {
      const res = await apiRequest('GET', '/risks?page=0', adminToken);
      assertCondition(res.status === 422, `expected 422, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'VALIDATION_ERROR',
        `expected VALIDATION_ERROR, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    12,
    'GET /risks/not-a-uuid as admin → 422 VALIDATION_ERROR',
    async () => {
      const res = await apiRequest('GET', '/risks/not-a-uuid', adminToken);
      assertCondition(res.status === 422, `expected 422, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'VALIDATION_ERROR',
        `expected VALIDATION_ERROR, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    13,
    'GET /risks as admin → 200 paginated envelope',
    async () => {
      const res = await apiRequest<unknown[]>('GET', '/risks?limit=10', adminToken);
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      assertCondition(res.body.success === true, 'expected success: true');
      assertCondition(Array.isArray(res.body.data), 'expected data array');
      assertCondition(
        Boolean(res.body.meta) && typeof res.body.meta?.page === 'number',
        'expected pagination meta',
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    14,
    'GET /risks/projects/:projectAId as pm → 200 array envelope',
    async () => {
      const res = await apiRequest<unknown[]>('GET', `/risks/projects/${projectAId}`, pmToken);
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      assertCondition(res.body.success === true, 'expected success: true');
      assertCondition(Array.isArray(res.body.data), 'expected data array');
    },
    bestEffortCleanup,
  );

  await runStep(
    15,
    'GET /risks/projects/:projectBId as pm → 403 AUTHZ_NOT_PROJECT_MEMBER',
    async () => {
      const res = await apiRequest('GET', `/risks/projects/${projectBId}`, pmToken);
      assertCondition(res.status === 403, `expected 403, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'AUTHZ_NOT_PROJECT_MEMBER',
        `expected AUTHZ_NOT_PROJECT_MEMBER, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    16,
    'GET /risks?projectId=:projectBId as pm → 403 AUTHZ_NOT_PROJECT_MEMBER',
    async () => {
      const res = await apiRequest('GET', `/risks?projectId=${projectBId}`, pmToken);
      assertCondition(res.status === 403, `expected 403, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'AUTHZ_NOT_PROJECT_MEMBER',
        `expected AUTHZ_NOT_PROJECT_MEMBER, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    17,
    'GET /risks/:unknownUuid as pm → 404 RISK_NOT_FOUND',
    async () => {
      const res = await apiRequest('GET', `/risks/${unknownUuid}`, pmToken);
      assertCondition(res.status === 404, `expected 404, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'RISK_NOT_FOUND',
        `expected RISK_NOT_FOUND, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    18,
    'PATCH /risks/:unknownUuid/resolve as pm → 404 RISK_NOT_FOUND',
    async () => {
      const res = await apiRequest('PATCH', `/risks/${unknownUuid}/resolve`, pmToken);
      assertCondition(res.status === 404, `expected 404, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'RISK_NOT_FOUND',
        `expected RISK_NOT_FOUND, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    19,
    'GET /risks/projects/:projectAId/trends?days=7 as pm → 200 with 8 buckets; ?days=6 → 422',
    async () => {
      const res = await apiRequest<TrendResponse>(
        'GET',
        `/risks/projects/${projectAId}/trends?days=7`,
        pmToken,
      );
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      assertCondition(
        res.body.data?.buckets?.length === 8,
        `expected 8 buckets, got ${res.body.data?.buckets?.length}`,
      );

      const badRes = await apiRequest(
        'GET',
        `/risks/projects/${projectAId}/trends?days=6`,
        pmToken,
      );
      assertCondition(badRes.status === 422, `expected 422 for days=6, got ${badRes.status}`);
    },
    bestEffortCleanup,
  );

  await runStep(
    20,
    'GET /risks/users/:dev1Id/workload-global as admin → 200 with live task aggregation',
    async () => {
      const res = await apiRequest<WorkloadGlobalResponse>(
        'GET',
        `/risks/users/${dev1Id}/workload-global`,
        adminToken,
      );
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      const data = res.body.data;
      assertCondition(
        typeof data?.totalAssignedHours === 'number' && data.totalAssignedHours >= 50,
        `expected totalAssignedHours >= 50, got ${data?.totalAssignedHours}`,
      );
      assertCondition(Array.isArray(data?.projects), 'expected projects array');
      assertCondition(
        data!.projects.some((p) => p.projectId === projectAId),
        'expected projectAId in projects[]',
      );
    },
    bestEffortCleanup,
  );

  await runStep(21, 'Cleanup: DELETE /teams/:teamId', async () => {
    if (teamId) {
      const res = await apiRequest('DELETE', `/teams/${teamId}`, adminToken);
      assertCondition(
        res.status === 200 || res.status === 204 || res.status === 404,
        `cleanup team failed: HTTP ${res.status}`,
      );
    }
  });

  console.info(`\nPHASE 12 SMOKE: ${passed}/${totalSteps} passed`);
}

main().catch((err: unknown) => {
  console.error('PHASE 12 SMOKE FAILED:', err);
  process.exit(1);
});
