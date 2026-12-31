#!/usr/bin/env tsx
/**
 * @file scripts/smoke/phase-11.smoke.ts
 * @description Self-contained HTTP end-to-end smoke test for Phase 11 Audit Module.
 *
 * Mirrors scripts/smoke/phase-10.smoke.ts pattern (standalone, HTTP-only,
 * zero imports from src/ or pg/prisma, native fetch + AbortController,
 * fail-fast, DELETE /teams/:teamId cleanup).
 *
 * Prerequisites:
 *   - Server running on http://localhost:3000 (`npm run dev`) or SMOKE_BASE_URL
 *   - Seeded users exist (`npm run prisma:seed`: admin@fyp.local, pm@fyp.local,
 *     dev1@fyp.local, viewer@fyp.local)
 *
 * Run: npm run smoke:phase-11
 */

const BASE_URL = (process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(
  /\/+$/,
  '',
);
const API_BASE = `${BASE_URL}/api/v1`;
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

interface AuditLogItem {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  correlationId: string;
  projectId: string | null;
  projectTitle: string | null;
  timestamp: string;
  [key: string]: unknown;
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

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; body: ApiResponse<T> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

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

    const text = await res.text();
    let body = {} as ApiResponse<T>;
    if (text) {
      try {
        body = JSON.parse(text) as ApiResponse<T>;
      } catch {
        body = { success: false } as ApiResponse<T>;
      }
    }
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function login(creds: {
  email: string;
  password: string;
}): Promise<{ token: string; userId: string }> {
  const res = await requestJson<LoginData>('/auth/login', {
    method: 'POST',
    body: creds,
  });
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
  let adminToken = '';
  let pmToken = '';
  let pmUserId = '';
  let dev1Token = '';
  let viewerToken = '';

  let teamId = '';
  let projectId = '';
  let auditId = '';

  const bestEffortCleanup = async (): Promise<void> => {
    if (adminToken && teamId) {
      await requestJson(`/teams/${teamId}`, {
        method: 'DELETE',
        token: adminToken,
      }).catch(() => undefined);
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
  });

  await runStep(4, 'Login viewer', async () => {
    const r = await login(VIEWER);
    viewerToken = r.token;
  });

  await runStep(
    5,
    'Setup: create team + add PM to team + create project + add PM as Manager',
    async () => {
      const suffix = Date.now().toString(36);

      const teamRes = await requestJson<{ id: string }>('/teams', {
        method: 'POST',
        token: adminToken,
        body: {
          name: `smoke-p11-${suffix}`,
          description: 'Phase 11 Audit smoke team',
        },
      });
      assertCondition(
        (teamRes.status === 201 || teamRes.status === 200) && Boolean(teamRes.body.data?.id),
        `create team failed: HTTP ${teamRes.status} ${JSON.stringify(teamRes.body)}`,
      );
      teamId = teamRes.body.data!.id;

      const addTeamMember = await requestJson(`/teams/${teamId}/members`, {
        method: 'POST',
        token: adminToken,
        body: { userId: pmUserId, role: 'Member' },
      });
      assertCondition(
        addTeamMember.status === 201 || addTeamMember.status === 200,
        `add PM to team failed: HTTP ${addTeamMember.status}`,
      );

      const projRes = await requestJson<{ id: string }>('/projects', {
        method: 'POST',
        token: adminToken,
        body: {
          teamId,
          title: `Phase 11 Smoke Project ${suffix}`,
        },
      });
      assertCondition(
        (projRes.status === 201 || projRes.status === 200) && Boolean(projRes.body.data?.id),
        `create project failed: HTTP ${projRes.status} ${JSON.stringify(projRes.body)}`,
      );
      projectId = projRes.body.data!.id;

      const addProjMember = await requestJson(`/projects/${projectId}/members`, {
        method: 'POST',
        token: adminToken,
        body: { userId: pmUserId, role: 'Manager' },
      });
      assertCondition(
        addProjMember.status === 201 || addProjMember.status === 200,
        `add PM as project Manager failed: HTTP ${addProjMember.status}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    6,
    '401 UNAUTHORIZED without token',
    async () => {
      const res = await requestJson('/audit');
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
    '403 AUTHZ_FORBIDDEN for Team Member list',
    async () => {
      const res = await requestJson('/audit', { token: dev1Token });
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
    '403 AUTHZ_FORBIDDEN for Viewer list',
    async () => {
      const res = await requestJson('/audit', { token: viewerToken });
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
    'Middleware order: Team Member + malformed auditId -> 403 (not 422)',
    async () => {
      const res = await requestJson('/audit/not-a-uuid', { token: dev1Token });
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
    'Admin list -> 200, DTO shape (no ipAddress/userAgent), extract auditId',
    async () => {
      const res = await requestJson<AuditLogItem[]>('/audit?limit=10', { token: adminToken });
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      assertCondition(res.body.success === true, 'expected success: true');
      assertCondition(Array.isArray(res.body.data), 'expected data array');
      assertCondition(res.body.data!.length > 0, 'expected at least 1 audit row from setup');

      const firstRow = res.body.data![0]!;
      assertCondition('id' in firstRow, 'missing id');
      assertCondition('correlationId' in firstRow, 'missing correlationId');
      assertCondition('timestamp' in firstRow, 'missing timestamp');
      assertCondition(!('ipAddress' in firstRow), 'ipAddress must not appear in DTO (D6)');
      assertCondition(!('userAgent' in firstRow), 'userAgent must not appear in DTO (D6)');

      // Prefer the non-project-scoped Team row created by admin in Step 5 so
      // Step 15 INFO_LEAK assertion holds both pre-11.5 and post-11.5.
      const nonProjectAdminRow =
        res.body.data!.find((r) => r.entityType === 'Team' && r.entityId === teamId) ??
        res.body.data!.find((r) => r.projectId === null && r.actorId !== pmUserId) ??
        firstRow;
      auditId = nonProjectAdminRow.id;
    },
    bestEffortCleanup,
  );

  await runStep(
    11,
    'Admin detail -> 200 with correlationId + ISO-8601 timestamp',
    async () => {
      const res = await requestJson<AuditLogItem>(`/audit/${auditId}`, { token: adminToken });
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      assertCondition(res.body.data?.id === auditId, 'id mismatch');
      assertCondition(
        typeof res.body.data?.correlationId === 'string' &&
          res.body.data.correlationId.length > 0,
        'correlationId empty',
      );
      const ts = res.body.data?.timestamp;
      assertCondition(
        typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(ts),
        `timestamp not ISO-8601: ${String(ts)}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    12,
    'Admin list page=0 -> 422 VALIDATION_ERROR',
    async () => {
      const res = await requestJson('/audit?page=0', { token: adminToken });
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
    'Admin list from > to -> 422 VALIDATION_ERROR',
    async () => {
      const res = await requestJson(
        '/audit?from=2026-12-26T00:00:00.000Z&to=2026-12-25T00:00:00.000Z',
        { token: adminToken },
      );
      assertCondition(res.status === 422, `expected 422, got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'VALIDATION_ERROR',
        `expected VALIDATION_ERROR, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    14,
    'PM self scope -> 200, every returned row has actorId === pmUserId',
    async () => {
      const res = await requestJson<AuditLogItem[]>('/audit?limit=20', { token: pmToken });
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      // Vacuous truth: passes cleanly if empty; otherwise every row must belong to PM.
      for (const row of res.body.data ?? []) {
        assertCondition(
          row.actorId === pmUserId,
          `row.actorId=${String(row.actorId)} !== pmUserId=${pmUserId}`,
        );
      }
    },
    bestEffortCleanup,
  );

  await runStep(
    15,
    'PM detail on admin audit -> 404 AUDIT_NOT_FOUND (INFO_LEAK)',
    async () => {
      const res = await requestJson(`/audit/${auditId}`, { token: pmToken });
      assertCondition(res.status === 404, `expected 404 (INFO_LEAK), got ${res.status}`);
      assertCondition(
        res.body.error?.code === 'AUDIT_NOT_FOUND',
        `expected AUDIT_NOT_FOUND, got ${res.body.error?.code}`,
      );
    },
    bestEffortCleanup,
  );

  await runStep(
    16,
    'PM list ?projectId=<non-member-project> -> 403 AUTHZ_NOT_PROJECT_MEMBER',
    async () => {
      const suffix2 = `${Date.now().toString(36)}-other`;
      const otherRes = await requestJson<{ id: string }>('/projects', {
        method: 'POST',
        token: adminToken,
        body: {
          teamId,
          title: `Phase 11 Smoke Other Project ${suffix2}`,
        },
      });
      assertCondition(
        (otherRes.status === 201 || otherRes.status === 200) &&
          Boolean(otherRes.body.data?.id),
        `create other project failed: HTTP ${otherRes.status}`,
      );
      const otherProjectId = otherRes.body.data!.id;

      const res = await requestJson(`/audit?projectId=${otherProjectId}`, { token: pmToken });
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
    'PM list ?projectId=<member-project> -> 200, new mutations have projectId',
    async () => {
      const res = await requestJson<AuditLogItem[]>(`/audit?projectId=${projectId}`, {
        token: pmToken,
      });
      assertCondition(res.status === 200, `expected 200, got ${res.status}`);
      assertCondition(Array.isArray(res.body.data), 'expected data array');
      const rows = res.body.data!;
      // Post-11.5: Step 5 creates Project CREATE + 2 ProjectMember CREATEs (creator + PM)
      // -> at least 3 project-scoped audit rows, each with projectId === projectId.
      assertCondition(
        rows.length >= 3,
        `expected at least 3 rows (Project + ProjectMember audits), got ${rows.length}`,
      );
      for (const row of rows) {
        assertCondition(
          row.projectId === projectId,
          `row.projectId=${String(row.projectId)} !== expected=${projectId}`,
        );
      }
      const hasProjectRow = rows.some(
        (r) => r.entityType === 'Project' && r.entityId === projectId,
      );
      assertCondition(hasProjectRow, 'expected Project CREATE audit row in PM projectId list');
    },
    bestEffortCleanup,
  );

  await runStep(18, 'Cleanup: DELETE /teams/:teamId', async () => {
    if (teamId) {
      const res = await requestJson(`/teams/${teamId}`, {
        method: 'DELETE',
        token: adminToken,
      });
      assertCondition(
        res.status === 200 || res.status === 204 || res.status === 404,
        `cleanup team failed: HTTP ${res.status}`,
      );
    }
  });

  console.info(`\nPHASE 11 SMOKE: ${passed}/${totalSteps} passed`);
}

main().catch((err: unknown) => {
  console.error('PHASE 11 SMOKE FAILED:', err);
  process.exit(1);
});
