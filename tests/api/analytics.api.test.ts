/**
 * @file tests/api/analytics.api.test.ts
 * @description Real-HTTP Supertest integration tests for Phase 10 Advanced Analytics
 * (Chunk D). Executes against `createApp()`, real PostgreSQL, real Redis, and real
 * bcrypt cost-12 authentication — zero mocks.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { loginAs, bearer } from '../helpers/auth-test-helpers.js';
import { prisma } from '../../src/core/db/prisma.js';
import {
  createAnalyticsFixture,
  cleanupAnalyticsFixture,
  type AnalyticsFixture,
} from '../helpers/analytics-test-helpers.js';

type OpenEndpoint = 'summary' | 'overdue' | 'trends' | 'dependencies' | 'risks';

type RbacCase = {
  endpoint: OpenEndpoint;
  role: 'admin' | 'pm1' | 'pm2' | 'tm1' | 'tm2' | 'viewer';
  token: () => string;
  expected: 200;
};

type WorkloadRowShape = {
  userId: string;
  estimatedActiveHours: number;
  estimatedCompletedHours: number;
  activeTaskCount: number;
  overdueCount: number;
  workloadRatio: number;
  severity: string;
};

const MISSING_PROJECT_ID = '00000000-0000-4000-8000-000000000000';
const ISO_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function endpointUrl(projectId: string, endpoint: OpenEndpoint | 'workload'): string {
  return endpoint === 'summary'
    ? `/api/v1/analytics/projects/${projectId}`
    : `/api/v1/analytics/projects/${projectId}/${endpoint}`;
}

describe('Analytics API (Real HTTP + PostgreSQL)', () => {
  let fixture: AnalyticsFixture;
  let app: Express;
  let adminToken: string;
  let pm1Token: string;
  let pm2Token: string;
  let tm1Token: string;
  let tm2Token: string;
  let viewerToken: string;

  beforeAll(async () => {
    app = createApp();
    fixture = await createAnalyticsFixture();
    const [adminLogin, pm1Login, pm2Login, tm1Login, tm2Login, viewerLogin] = await Promise.all([
      loginAs(app, fixture.adminEmail, 'Test@1234'),
      loginAs(app, fixture.pm1Email, 'Test@1234'),
      loginAs(app, fixture.pm2Email, 'Test@1234'),
      loginAs(app, fixture.tm1Email, 'Test@1234'),
      loginAs(app, fixture.tm2Email, 'Test@1234'),
      loginAs(app, fixture.viewerEmail, 'Test@1234'),
    ]);
    adminToken = adminLogin.accessToken;
    pm1Token = pm1Login.accessToken;
    pm2Token = pm2Login.accessToken;
    tm1Token = tm1Login.accessToken;
    tm2Token = tm2Login.accessToken;
    viewerToken = viewerLogin.accessToken;
  }, 120_000);

  afterAll(async () => {
    await cleanupAnalyticsFixture(fixture);
  }, 60_000);

  // ==========================================================================
  // Suite 1 — Envelope & DTO Shapes
  // ==========================================================================
  describe('Envelope & DTO Shapes', () => {
    it('GET /projects/:projectId returns ProjectAnalyticsDTO envelope', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'summary'))
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const data = res.body.data;
      expect(data.projectId).toBe(fixture.projectAId);
      expect(typeof data.generatedAt).toBe('string');
      expect(data.generatedAt).toMatch(ISO_UTC_REGEX);
      expect(typeof data.completionPercentage).toBe('number');
      expect(data.totalTasks).toBe(8);
      expect(data.completedTasks).toBe(3);
      expect(data.overdueTasks).toBe(2);
      expect(data.statusDistribution).toEqual({
        TODO: 3,
        IN_PROGRESS: 2,
        DONE: 3,
      });
      expect(data.priorityDistribution).toEqual({
        LOW: 2,
        MEDIUM: 3,
        HIGH: 2,
        CRITICAL: 1,
      });
      expect(typeof data.cycleTime.sampleSize).toBe('number');
      expect(typeof data.dependencyBlocking.blockedTaskCount).toBe('number');
      expect(typeof data.riskSummary.totalOpen).toBe('number');
      expect(typeof data.riskSummary.totalResolved).toBe('number');
    });

    it('GET /projects/:projectId/workload returns WorkloadEntryDTO[] envelope', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.meta).toBeUndefined();
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data).toHaveLength(6);

      const entry = res.body.data[0];
      expect(typeof entry.userId).toBe('string');
      expect(typeof entry.fullName).toBe('string');
      expect(typeof entry.email).toBe('string');
      expect(typeof entry.configuredCapacityHours).toBe('number');
      expect(typeof entry.activeTaskCount).toBe('number');
      expect(typeof entry.estimatedActiveHours).toBe('number');
      expect(typeof entry.estimatedCompletedHours).toBe('number');
      expect(typeof entry.overdueCount).toBe('number');
      expect(typeof entry.highPriorityActiveCount).toBe('number');
      expect(typeof entry.workloadRatio).toBe('number');
      expect(['Low', 'Medium', 'High', 'Critical']).toContain(entry.severity);
    });

    it('GET /projects/:projectId/overdue returns paginated OverdueTaskDTO[] envelope', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=1&limit=20`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 2,
        totalPages: 1,
      });
      const row = res.body.data[0];
      expect(typeof row.id).toBe('string');
      expect(typeof row.title).toBe('string');
      expect(typeof row.status).toBe('string');
      expect(typeof row.priority).toBe('string');
      expect(row.dueDate).toMatch(ISO_UTC_REGEX);
      expect(typeof row.daysOverdue).toBe('number');
      expect(Array.isArray(row.assigneeIds)).toBe(true);
    });

    it('GET /projects/:projectId/trends returns TrendsDTO envelope', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'trends')}?weeks=4`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.projectId).toBe(fixture.projectAId);
      expect(res.body.data.weeks).toBe(4);
      expect(res.body.data.buckets).toHaveLength(4);
      const bucket = res.body.data.buckets[0];
      expect(bucket.periodStart).toMatch(ISO_UTC_REGEX);
      expect(bucket.periodEnd).toMatch(ISO_UTC_REGEX);
      expect(typeof bucket.createdCount).toBe('number');
      expect(typeof bucket.completedCount).toBe('number');
      expect(typeof bucket.cumulativeCompleted).toBe('number');
    });

    it('GET /projects/:projectId/dependencies returns DependenciesAnalyticsDTO envelope', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'dependencies'))
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const data = res.body.data;
      expect(data.projectId).toBe(fixture.projectAId);
      expect(data.blockedTaskCount).toBe(1);
      expect(data.openBlockerEdgeCount).toBe(1);
      expect(typeof data.averageOpenEdgeAgeHours).toBe('number');
      expect(data.blockedTasks).toHaveLength(1);
      const blocked = data.blockedTasks[0];
      expect(blocked.taskId).toBe(fixture.taskIds.todoMedium);
      expect(blocked.openBlockers).toHaveLength(1);
      expect(blocked.openBlockers[0].taskId).toBe(fixture.taskIds.inProgressCritical);
      expect(typeof blocked.openBlockers[0].ageHours).toBe('number');
    });

    it('GET /projects/:projectId/risks returns RiskTrendsDTO envelope', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'risks')}?weeks=4`)
        .set(bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const data = res.body.data;
      expect(data.projectId).toBe(fixture.projectAId);
      expect(data.weeks).toBe(4);
      expect(data.buckets).toHaveLength(4);
      const bucket = data.buckets[0];
      expect(bucket.periodStart).toMatch(ISO_UTC_REGEX);
      expect(bucket.periodEnd).toMatch(ISO_UTC_REGEX);
      expect(typeof bucket.WORKLOAD).toBe('number');
      expect(typeof bucket.DELAY).toBe('number');
      expect(typeof bucket.DEPENDENCY).toBe('number');
      expect(typeof bucket.PRIORITY).toBe('number');
      expect(typeof bucket.total).toBe('number');
      expect(data.currentOpenBySeverity).toEqual({
        Low: 0,
        Medium: 0,
        High: 1,
        Critical: 1,
      });
      expect(data.currentOpenByType).toEqual({
        WORKLOAD: 1,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 1,
      });
      expect(data.dataAvailable).toBe(true);
    });
  });

  // ==========================================================================
  // Suite 2 — RBAC Matrix — 5 open endpoints
  // ==========================================================================
  describe('RBAC Matrix — 5 open endpoints', () => {
    const openEndpoints: OpenEndpoint[] = ['summary', 'overdue', 'trends', 'dependencies', 'risks'];

    const roleGetters: Array<{
      role: RbacCase['role'];
      token: () => string;
    }> = [
      { role: 'admin', token: () => adminToken },
      { role: 'pm1', token: () => pm1Token },
      { role: 'pm2', token: () => pm2Token },
      { role: 'tm1', token: () => tm1Token },
      { role: 'tm2', token: () => tm2Token },
      { role: 'viewer', token: () => viewerToken },
    ];

    const rbacMatrix: RbacCase[] = openEndpoints.flatMap((endpoint) =>
      roleGetters.map(({ role, token }) => ({
        endpoint,
        role,
        token,
        expected: 200 as const,
      })),
    );

    it.each(rbacMatrix)(
      '$role on /$endpoint → $expected',
      async ({ endpoint, token, expected }) => {
        const res = await request(app)
          .get(endpointUrl(fixture.projectAId, endpoint))
          .set(bearer(token()));
        expect(res.status).toBe(expected);
      },
    );

    it('pm1 on Project C (non-member) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      for (const endpoint of openEndpoints) {
        const res = await request(app)
          .get(endpointUrl(fixture.projectCId, endpoint))
          .set(bearer(pm1Token));
        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
      }
    });

    it('tm1 on Project C (non-member) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectCId, 'summary'))
        .set(bearer(tm1Token));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('viewer on Project C (non-member) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectCId, 'summary'))
        .set(bearer(viewerToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('No token → 401 UNAUTHORIZED', async () => {
      const res = await request(app).get(endpointUrl(fixture.projectAId, 'summary'));
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('Invalid token → 401 TOKEN_INVALID', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'summary'))
        .set(bearer('not-a-valid-jwt'));
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });
  });

  // ==========================================================================
  // Suite 3 — RBAC Matrix — /workload (Viewer privacy, Decision F)
  // ==========================================================================
  describe('RBAC Matrix — /workload (Viewer privacy)', () => {
    it('admin → 200 on /workload', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
    });

    it('pm1 (Manager) → 200 on /workload', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(pm1Token));
      expect(res.status).toBe(200);
    });

    it('pm2 (Contributor) → 200 on /workload', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(pm2Token));
      expect(res.status).toBe(200);
    });

    it('tm1 (Contributor) → 200 on /workload', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(tm1Token));
      expect(res.status).toBe(200);
    });

    it('tm2 (TM global + project Viewer) → 403 AUTHZ_FORBIDDEN (requireProjectContributor)', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(tm2Token));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('viewer (global Viewer + project Viewer) → 403 AUTHZ_FORBIDDEN (authorize gate)', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(viewerToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('pm1 on Project C (non-member) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectCId, 'workload'))
        .set(bearer(pm1Token));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('tm1 on Project C (non-member) → 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectCId, 'workload'))
        .set(bearer(tm1Token));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('viewer on Project C → 403 AUTHZ_FORBIDDEN (blocked at authorize gate before membership)', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectCId, 'workload'))
        .set(bearer(viewerToken));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN');
    });

    it('No token on /workload → 401 UNAUTHORIZED', async () => {
      const res = await request(app).get(endpointUrl(fixture.projectAId, 'workload'));
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  // ==========================================================================
  // Suite 4 — Error Handling — 404 + 422 + 401
  // ==========================================================================
  describe('Error Handling — 404 + 422', () => {
    const allEndpoints: Array<OpenEndpoint | 'workload'> = [
      'summary',
      'workload',
      'overdue',
      'trends',
      'dependencies',
      'risks',
    ];

    it.each(allEndpoints)(
      '404 PROJECT_NOT_FOUND on /%s for unknown project UUID',
      async (endpoint) => {
        const res = await request(app)
          .get(endpointUrl(MISSING_PROJECT_ID, endpoint))
          .set(bearer(adminToken));
        expect(res.status).toBe(404);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');
      },
    );

    it.each(allEndpoints)(
      '422 VALIDATION_ERROR on /%s for malformed projectId UUID',
      async (endpoint) => {
        const res = await request(app)
          .get(endpointUrl('not-a-uuid', endpoint))
          .set(bearer(adminToken));
        expect(res.status).toBe(422);
        expect(res.body.success).toBe(false);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      },
    );

    it('422 on /overdue for invalid pagination (page=0, limit=0, limit=101, limit=abc)', async () => {
      for (const qs of ['page=0', 'limit=0', 'limit=101', 'limit=abc']) {
        const res = await request(app)
          .get(`${endpointUrl(fixture.projectAId, 'overdue')}?${qs}`)
          .set(bearer(adminToken));
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('200 on /overdue with coerced page="5"', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=5`)
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.page).toBe(5);
    });

    it('422 on /trends for invalid weeks (0, 53, -1, abc, 1.5)', async () => {
      for (const w of ['0', '53', '-1', 'abc', '1.5']) {
        const res = await request(app)
          .get(`${endpointUrl(fixture.projectAId, 'trends')}?weeks=${w}`)
          .set(bearer(adminToken));
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('422 on /risks for invalid weeks (0, 53)', async () => {
      for (const w of ['0', '53']) {
        const res = await request(app)
          .get(`${endpointUrl(fixture.projectAId, 'risks')}?weeks=${w}`)
          .set(bearer(adminToken));
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('401 on invalid token across /workload', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer('invalid.jwt.token'));
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('TOKEN_INVALID');
    });
  });

  // ==========================================================================
  // Suite 5 — Pagination — /overdue
  // ==========================================================================
  describe('Pagination — /overdue', () => {
    it('page=1&limit=20 returns meta.total=2 (B3 fix)', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=1&limit=20`)
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 2,
        totalPages: 1,
      });
    });

    it('page=1&limit=1 returns 1 task with meta.total=2 and totalPages=2', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=1&limit=1`)
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(fixture.taskIds.inProgressOverdue);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 1,
        total: 2,
        totalPages: 2,
      });
    });

    it('page=2&limit=1 returns second overdue task', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=2&limit=1`)
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(fixture.taskIds.todoMedium);
      expect(res.body.meta.total).toBe(2);
    });

    it('page=100&limit=20 returns empty array with meta.total=2', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=100&limit=20`)
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta.total).toBe(2);
    });

    it('defaults to page=1 and limit=20 when query params omitted', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'overdue'))
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.meta.page).toBe(1);
      expect(res.body.meta.limit).toBe(20);
    });
  });

  // ==========================================================================
  // Suite 6 — Decision Verifications
  // ==========================================================================
  describe('Decision Verifications', () => {
    it('Decision E — dataAvailable is true for Project A and false for Project B', async () => {
      const [resA, resB] = await Promise.all([
        request(app).get(endpointUrl(fixture.projectAId, 'risks')).set(bearer(adminToken)),
        request(app).get(endpointUrl(fixture.projectBId, 'risks')).set(bearer(adminToken)),
      ]);
      expect(resA.body.data.dataAvailable).toBe(true);
      expect(resB.body.data.dataAvailable).toBe(false);
      for (const bucket of resB.body.data.buckets) {
        expect(bucket.WORKLOAD).toBe(0);
        expect(bucket.DELAY).toBe(0);
        expect(bucket.DEPENDENCY).toBe(0);
        expect(bucket.PRIORITY).toBe(0);
        expect(bucket.total).toBe(0);
      }
    });

    it('Decision F — Viewer allowed on summary (200), blocked on workload (403), tm2 blocked on workload (403)', async () => {
      const [vSummary, vWorkload, tm2Workload, vC] = await Promise.all([
        request(app).get(endpointUrl(fixture.projectAId, 'summary')).set(bearer(viewerToken)),
        request(app).get(endpointUrl(fixture.projectAId, 'workload')).set(bearer(viewerToken)),
        request(app).get(endpointUrl(fixture.projectAId, 'workload')).set(bearer(tm2Token)),
        request(app).get(endpointUrl(fixture.projectCId, 'summary')).set(bearer(viewerToken)),
      ]);
      expect(vSummary.status).toBe(200);
      expect(vWorkload.status).toBe(403);
      expect(vWorkload.body.error.code).toBe('AUTHZ_FORBIDDEN');
      expect(tm2Workload.status).toBe(403);
      expect(tm2Workload.body.error.code).toBe('AUTHZ_FORBIDDEN');
      expect(vC.status).toBe(403);
      expect(vC.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });

    it('Decision H — /overdue meta.total=2 and totalPages matches Math.ceil(total/limit)', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=1&limit=1`)
        .set(bearer(adminToken));
      expect(res.body.meta.total).toBe(2);
      expect(res.body.meta.totalPages).toBe(Math.ceil(2 / 1));
    });

    it('Decision L — empty Project B returns nulls for cycle time and open edge age, [] for workload', async () => {
      const [summaryRes, workloadRes] = await Promise.all([
        request(app).get(endpointUrl(fixture.projectBId, 'summary')).set(bearer(adminToken)),
        request(app).get(endpointUrl(fixture.projectBId, 'workload')).set(bearer(adminToken)),
      ]);
      expect(summaryRes.body.data.dependencyBlocking.averageOpenEdgeAgeHours).toBeNull();
      expect(summaryRes.body.data.cycleTime).toEqual({
        sampleSize: 0,
        averageHours: null,
        medianHours: null,
      });
      expect(workloadRes.body.data).toEqual([]);
    });

    it('Decision O — multi-assignee tasks credit FULL estimatedEffort to each assignee', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'workload'))
        .set(bearer(adminToken));
      const rows = res.body.data as WorkloadRowShape[];
      const byId = new Map(rows.map((r) => [r.userId, r]));

      expect(byId.get(fixture.tm1Id)?.estimatedActiveHours).toBe(19); // 5+4+10
      expect(byId.get(fixture.tm2Id)?.estimatedActiveHours).toBe(16); // 6+10
      expect(byId.get(fixture.adminId)?.estimatedActiveHours).toBe(12); // full inProgressCritical
      expect(byId.get(fixture.pm1Id)?.estimatedActiveHours).toBe(12); // full inProgressCritical
    });

    it('Decision S — all enum keys present and 0-filled on Project A & B', async () => {
      const [resA, resB] = await Promise.all([
        request(app).get(endpointUrl(fixture.projectAId, 'summary')).set(bearer(adminToken)),
        request(app).get(endpointUrl(fixture.projectBId, 'summary')).set(bearer(adminToken)),
      ]);
      expect(Object.keys(resA.body.data.statusDistribution).sort()).toEqual([
        'DONE',
        'IN_PROGRESS',
        'TODO',
      ]);
      expect(Object.keys(resA.body.data.priorityDistribution).sort()).toEqual([
        'CRITICAL',
        'HIGH',
        'LOW',
        'MEDIUM',
      ]);
      expect(Object.keys(resA.body.data.riskSummary.openBySeverity).sort()).toEqual([
        'Critical',
        'High',
        'Low',
        'Medium',
      ]);
      expect(Object.keys(resA.body.data.riskSummary.openByType).sort()).toEqual([
        'DELAY',
        'DEPENDENCY',
        'PRIORITY',
        'WORKLOAD',
      ]);
      expect(resB.body.data.statusDistribution).toEqual({
        TODO: 0,
        IN_PROGRESS: 0,
        DONE: 0,
      });
      expect(resB.body.data.priorityDistribution).toEqual({
        LOW: 0,
        MEDIUM: 0,
        HIGH: 0,
        CRITICAL: 0,
      });
      expect(resB.body.data.riskSummary.openBySeverity).toEqual({
        Low: 0,
        Medium: 0,
        High: 0,
        Critical: 0,
      });
      expect(resB.body.data.riskSummary.openByType).toEqual({
        WORKLOAD: 0,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 0,
      });
    });

    it('Decision T — daysOverdue is an integer >= expected days for overdue tasks', async () => {
      const res = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'overdue')}?page=1&limit=20`)
        .set(bearer(adminToken));
      const tOverdue = res.body.data.find(
        (r: { id: string }) => r.id === fixture.taskIds.inProgressOverdue,
      );
      const tMedium = res.body.data.find(
        (r: { id: string }) => r.id === fixture.taskIds.todoMedium,
      );
      expect(Number.isInteger(tOverdue.daysOverdue)).toBe(true);
      expect(tOverdue.daysOverdue).toBeGreaterThanOrEqual(3);
      expect(Number.isInteger(tMedium.daysOverdue)).toBe(true);
      expect(tMedium.daysOverdue).toBeGreaterThanOrEqual(2);
    });

    it('Decision U — completionPercentage is 37.5 for Project A and 0 for empty Project B', async () => {
      const [resA, resB] = await Promise.all([
        request(app).get(endpointUrl(fixture.projectAId, 'summary')).set(bearer(adminToken)),
        request(app).get(endpointUrl(fixture.projectBId, 'summary')).set(bearer(adminToken)),
      ]);
      expect(resA.body.data.completionPercentage).toBe(37.5);
      expect(resB.body.data.completionPercentage).toBe(0);
    });

    it('Decision Y — reopened task is counted in original firstCompletedAt bucket (20d ago), not recent bucket', async () => {
      const trendsRes = await request(app)
        .get(`${endpointUrl(fixture.projectAId, 'trends')}?weeks=8`)
        .set(bearer(adminToken));

      const buckets = trendsRes.body.data.buckets;

      const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 3600 * 1000);
      const targetBucket = buckets.find(
        (b: { periodStart: string; periodEnd: string }) =>
          new Date(b.periodStart) <= twentyDaysAgo && new Date(b.periodEnd) > twentyDaysAgo,
      );
      expect(targetBucket).toBeDefined();
      expect(targetBucket.completedCount).toBeGreaterThanOrEqual(1);

      // recentBucket.completedCount should be 0 — no fixture DONE task has
      // firstCompletedAt within the recent 2-day window. T_doneReopened used
      // 20d-ago bucket (Decision Y), and T_doneHigh/T_doneLow are 10d/5d ago
      // (outside recent window). If >0 here, firstCompletedAt handling may be broken.
      const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600 * 1000);
      const recentBucket = buckets.find(
        (b: { periodStart: string; periodEnd: string }) =>
          new Date(b.periodStart) <= twoDaysAgo && new Date(b.periodEnd) > twoDaysAgo,
      );
      expect(recentBucket).toBeDefined();
      expect(recentBucket.completedCount).toBe(0);
    });

    it('Decision G — generatedAt is a valid ISO-8601 UTC string ending in Z', async () => {
      const res = await request(app)
        .get(endpointUrl(fixture.projectAId, 'summary'))
        .set(bearer(adminToken));
      expect(res.body.data.generatedAt).toMatch(ISO_UTC_REGEX);
      expect(res.body.data.generatedAt.endsWith('Z')).toBe(true);
    });

    it('Decision 1B — /workload excludes deactivated project member', async () => {
      try {
        // Baseline — all 6 project members appear in the workload response
        // (admin, pm1, pm2, tm1, tm2, viewer). RBAC gates apply to CALLERS,
        // not to RESPONSE DATA — once admin passes both gates (authorize +
        // requireProjectContributor via Manager project role), the response
        // contains every project member's workload, including project Viewers
        // (tm2) and global Viewers (viewer) who couldn't call the endpoint
        // themselves.
        const beforeRes = await request(app)
          .get(`/api/v1/analytics/projects/${fixture.projectAId}/workload`)
          .set(bearer(adminToken));
        expect(beforeRes.status).toBe(200);
        expect(beforeRes.body.data).toHaveLength(6);

        // Deactivate pm1 (PM global, project Manager — non-admin to preserve
        // admin's JWT. Flipping admin would invalidate the token used to call
        // the endpoint — see Chunk B test for admin-flip which uses direct
        // repo calls without JWT.)
        await prisma.user.update({
          where: { id: fixture.pm1Id },
          data: { isActive: false },
        });

        const afterRes = await request(app)
          .get(`/api/v1/analytics/projects/${fixture.projectAId}/workload`)
          .set(bearer(adminToken));
        expect(afterRes.status).toBe(200);
        expect(afterRes.body.data).toHaveLength(5);
        expect(afterRes.body.data.map((w: { userId: string }) => w.userId)).not.toContain(
          fixture.pm1Id,
        );
      } finally {
        // Restore pm1 to active
        await prisma.user.update({
          where: { id: fixture.pm1Id },
          data: { isActive: true },
        });
      }
    });

    it('Decision 2B — /dependencies returns blockedTasks sorted by openBlockers.length DESC', async () => {
      let newBlockedTaskId: string | undefined;
      let dep1Id: string | undefined;
      let dep2Id: string | undefined;
      try {
        // Create a new blocked task with 2 open blockers (existing todoMedium has 1)
        const newBlockedTask = await prisma.task.create({
          data: {
            projectId: fixture.projectAId,
            title: `Sort test blocked task ${randomUUID()}`,
            status: 'IN_PROGRESS',
            priority: 'LOW',
          },
        });
        newBlockedTaskId = newBlockedTask.id;

        // Add 2 open blockers using existing non-DONE fixture tasks
        const dep1 = await prisma.taskDependency.create({
          data: {
            blockingTaskId: fixture.taskIds.inProgressOverdue,
            blockedTaskId: newBlockedTask.id,
            type: 'BLOCKS',
          },
        });
        dep1Id = dep1.id;

        const dep2 = await prisma.taskDependency.create({
          data: {
            blockingTaskId: fixture.taskIds.todoLow,
            blockedTaskId: newBlockedTask.id,
            type: 'BLOCKS',
          },
        });
        dep2Id = dep2.id;

        // GET /dependencies — expect 2 blocked tasks: newBlockedTask (2 blockers) first,
        // todoMedium (1 blocker) second
        const res = await request(app)
          .get(`/api/v1/analytics/projects/${fixture.projectAId}/dependencies`)
          .set(bearer(adminToken));
        expect(res.status).toBe(200);

        const blockedTasks = res.body.data.blockedTasks;
        expect(blockedTasks).toHaveLength(2);

        // Sort assertion — newBlockedTask (2 blockers) MUST be first
        expect(blockedTasks[0].taskId).toBe(newBlockedTask.id);
        expect(blockedTasks[0].openBlockers).toHaveLength(2);

        // Second task is todoMedium with 1 blocker
        expect(blockedTasks[1].taskId).toBe(fixture.taskIds.todoMedium);
        expect(blockedTasks[1].openBlockers).toHaveLength(1);
      } finally {
        // Cleanup in FK-safe order: dependencies FIRST, then task
        if (dep1Id) {
          await prisma.taskDependency.delete({ where: { id: dep1Id } });
        }
        if (dep2Id) {
          await prisma.taskDependency.delete({ where: { id: dep2Id } });
        }
        if (newBlockedTaskId) {
          await prisma.task.delete({ where: { id: newBlockedTaskId } });
        }
      }
    });

    it('Decision 2B tie-breaker — equal openBlockers.length sorted by taskId ASC', async () => {
      const createdIds: string[] = [];
      const depIds: string[] = [];
      try {
        // Create 2 tasks with 1 open blocker each (same count as todoMedium's 1)
        const taskA = await prisma.task.create({
          data: {
            projectId: fixture.projectAId,
            title: `Tie-breaker A ${randomUUID()}`,
            status: 'IN_PROGRESS',
            priority: 'LOW',
          },
        });
        createdIds.push(taskA.id);

        const taskB = await prisma.task.create({
          data: {
            projectId: fixture.projectAId,
            title: `Tie-breaker B ${randomUUID()}`,
            status: 'IN_PROGRESS',
            priority: 'LOW',
          },
        });
        createdIds.push(taskB.id);

        // Both blocked by inProgressCritical (existing non-DONE task)
        const dep1 = await prisma.taskDependency.create({
          data: {
            blockingTaskId: fixture.taskIds.inProgressCritical,
            blockedTaskId: taskA.id,
            type: 'BLOCKS',
          },
        });
        depIds.push(dep1.id);

        const dep2 = await prisma.taskDependency.create({
          data: {
            blockingTaskId: fixture.taskIds.inProgressCritical,
            blockedTaskId: taskB.id,
            type: 'BLOCKS',
          },
        });
        depIds.push(dep2.id);

        const res = await request(app)
          .get(`/api/v1/analytics/projects/${fixture.projectAId}/dependencies`)
          .set(bearer(adminToken));
        expect(res.status).toBe(200);

        const blockedTasks = res.body.data.blockedTasks;

        // All 3 blocked tasks (taskA, taskB, todoMedium) have 1 open blocker each
        const threeBlocked = blockedTasks.filter(
          (t: { taskId: string }) =>
            t.taskId === taskA.id ||
            t.taskId === taskB.id ||
            t.taskId === fixture.taskIds.todoMedium,
        );
        expect(threeBlocked).toHaveLength(3);

        threeBlocked.forEach((t: { openBlockers: unknown[] }) => {
          expect(t.openBlockers.length).toBe(1);
        });

        // Tie-breaker: taskId ASC on equal blocker count
        const expectedOrder = [taskA.id, taskB.id, fixture.taskIds.todoMedium].sort();
        expect(threeBlocked.map((t: { taskId: string }) => t.taskId)).toEqual(expectedOrder);
      } finally {
        // Cleanup order: deps first (FK), then tasks
        for (const id of depIds) {
          await prisma.taskDependency.delete({ where: { id } }).catch(() => {});
        }
        for (const id of createdIds) {
          await prisma.task.delete({ where: { id } }).catch(() => {});
        }
      }
    });
  });

  // ==========================================================================
  // Suite 7 — Edge Cases
  // ==========================================================================
  describe('Edge Cases', () => {
    it('empty Project B returns clean empty defaults across all 6 endpoints', async () => {
      const [summaryRes, workloadRes, overdueRes, trendsRes, depsRes, risksRes] = await Promise.all(
        [
          request(app).get(endpointUrl(fixture.projectBId, 'summary')).set(bearer(adminToken)),
          request(app).get(endpointUrl(fixture.projectBId, 'workload')).set(bearer(adminToken)),
          request(app).get(endpointUrl(fixture.projectBId, 'overdue')).set(bearer(adminToken)),
          request(app).get(endpointUrl(fixture.projectBId, 'trends')).set(bearer(adminToken)),
          request(app).get(endpointUrl(fixture.projectBId, 'dependencies')).set(bearer(adminToken)),
          request(app).get(endpointUrl(fixture.projectBId, 'risks')).set(bearer(adminToken)),
        ],
      );

      expect(summaryRes.body.data.totalTasks).toBe(0);
      expect(summaryRes.body.data.completionPercentage).toBe(0);
      expect(summaryRes.body.data.cycleTime).toEqual({
        sampleSize: 0,
        averageHours: null,
        medianHours: null,
      });
      expect(workloadRes.body.data).toEqual([]);
      expect(overdueRes.body.data).toEqual([]);
      expect(overdueRes.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
      expect(trendsRes.body.data.buckets).toHaveLength(8);
      for (const b of trendsRes.body.data.buckets) {
        expect(b.createdCount).toBe(0);
        expect(b.completedCount).toBe(0);
        expect(b.cumulativeCompleted).toBe(0);
      }
      expect(depsRes.body.data).toEqual({
        projectId: fixture.projectBId,
        blockedTaskCount: 0,
        openBlockerEdgeCount: 0,
        averageOpenEdgeAgeHours: null,
        blockedTasks: [],
      });
      expect(risksRes.body.data.buckets).toHaveLength(8);
      expect(risksRes.body.data.dataAvailable).toBe(false);
    });

    it('supports weeks boundary values (1, default 8, 52) on /trends', async () => {
      const [w1, wDef, w52] = await Promise.all([
        request(app)
          .get(`${endpointUrl(fixture.projectBId, 'trends')}?weeks=1`)
          .set(bearer(adminToken)),
        request(app).get(endpointUrl(fixture.projectBId, 'trends')).set(bearer(adminToken)),
        request(app)
          .get(`${endpointUrl(fixture.projectBId, 'trends')}?weeks=52`)
          .set(bearer(adminToken)),
      ]);
      expect(w1.body.data.buckets).toHaveLength(1);
      expect(wDef.body.data.buckets).toHaveLength(8);
      expect(w52.body.data.buckets).toHaveLength(52);
    });

    it('supports weeks boundary values (1, default 8) on /risks', async () => {
      const [w1, wDef] = await Promise.all([
        request(app)
          .get(`${endpointUrl(fixture.projectBId, 'risks')}?weeks=1`)
          .set(bearer(adminToken)),
        request(app).get(endpointUrl(fixture.projectBId, 'risks')).set(bearer(adminToken)),
      ]);
      expect(w1.body.data.buckets).toHaveLength(1);
      expect(wDef.body.data.buckets).toHaveLength(8);
    });
  });

  // ==========================================================================
  // Suite 8 — Cross-Module Integration (try/finally cleanup, no assigneeIds)
  // ==========================================================================
  describe('Cross-Module Integration', () => {
    it('task creation → summary totalTasks increments', async () => {
      let createdTaskId: string | undefined;
      try {
        const createRes = await request(app)
          .post(`/api/v1/projects/${fixture.projectAId}/tasks`)
          .set(bearer(adminToken))
          .send({
            title: `Suite8 test ${randomUUID()}`,
            priority: 'LOW',
            status: 'TODO',
          });
        expect(createRes.status).toBe(201);
        createdTaskId = createRes.body.data.id;

        const summaryRes = await request(app)
          .get(endpointUrl(fixture.projectAId, 'summary'))
          .set(bearer(adminToken));
        expect(summaryRes.body.data.totalTasks).toBe(9);
      } finally {
        if (createdTaskId) {
          await prisma.task.delete({ where: { id: createdTaskId } });
        }
      }
    });

    it('task deletion → summary totalTasks decrements back', async () => {
      let createdTaskId: string | undefined;
      try {
        const createRes = await request(app)
          .post(`/api/v1/projects/${fixture.projectAId}/tasks`)
          .set(bearer(adminToken))
          .send({
            title: `Suite8 delete test ${randomUUID()}`,
            priority: 'LOW',
            status: 'TODO',
          });
        expect(createRes.status).toBe(201);
        createdTaskId = createRes.body.data.id;

        const delRes = await request(app)
          .delete(`/api/v1/tasks/${createdTaskId}`)
          .set(bearer(adminToken));
        expect(delRes.status).toBe(200);
        createdTaskId = undefined;

        const summaryRes = await request(app)
          .get(endpointUrl(fixture.projectAId, 'summary'))
          .set(bearer(adminToken));
        expect(summaryRes.body.data.totalTasks).toBe(8);
      } finally {
        if (createdTaskId) {
          await prisma.task.delete({ where: { id: createdTaskId } });
        }
      }
    });

    it('task status transition to DONE → completedTasks increments', async () => {
      let createdTaskId: string | undefined;
      try {
        const createRes = await request(app)
          .post(`/api/v1/projects/${fixture.projectAId}/tasks`)
          .set(bearer(adminToken))
          .send({
            title: `Suite8 status test ${randomUUID()}`,
            priority: 'LOW',
            status: 'TODO',
          });
        expect(createRes.status).toBe(201);
        createdTaskId = createRes.body.data.id;

        const patchRes = await request(app)
          .patch(`/api/v1/tasks/${createdTaskId}/status`)
          .set(bearer(adminToken))
          .send({ status: 'DONE' });
        expect(patchRes.status).toBe(200);

        const summaryRes = await request(app)
          .get(endpointUrl(fixture.projectAId, 'summary'))
          .set(bearer(adminToken));
        expect(summaryRes.body.data.completedTasks).toBe(4);
      } finally {
        if (createdTaskId) {
          await prisma.task.delete({ where: { id: createdTaskId } });
        }
      }
    });

    it('insert risk on Project B → dataAvailable flips false→true', async () => {
      let riskId: string | undefined;
      try {
        const beforeRes = await request(app)
          .get(endpointUrl(fixture.projectBId, 'risks'))
          .set(bearer(adminToken));
        expect(beforeRes.body.data.dataAvailable).toBe(false);

        const risk = await prisma.riskAssessment.create({
          data: {
            projectId: fixture.projectBId,
            riskType: 'WORKLOAD',
            riskScore: 50,
            severity: 'High',
            reason: 'Suite 8 test risk',
            recommendation: 'Suite 8 test recommendation',
            status: 'Open',
            targetKey: `suite8-${randomUUID()}`,
          },
        });
        riskId = risk.id;

        const afterRes = await request(app)
          .get(endpointUrl(fixture.projectBId, 'risks'))
          .set(bearer(adminToken));
        expect(afterRes.body.data.dataAvailable).toBe(true);
      } finally {
        if (riskId) {
          await prisma.riskAssessment.delete({ where: { id: riskId } });
        }
      }
    });
  });
});
