/**
 * @file tests/unit/risks/risk.repository.test.ts
 * @description Real-PostgreSQL tests for risk.repository.ts (Phase 12 Chunk 12-B).
 *
 * Tests sync insert/skip/update/auto-resolve/re-create/P2002/idempotency,
 * list filters + allowedProjectIds scoping, findById relations, and
 * latestForProject ordering + 200-row limit.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../src/core/db/prisma.js';
import { deleteTempUser } from '../../helpers/auth-test-helpers.js';
import {
  sync,
  list,
  findById,
  latestForProject,
} from '../../../src/modules/risks/risk.repository.js';
import type { RiskCandidate } from '../../../src/modules/risks/risk.types.js';
import type { ListRisksQuery } from '../../../src/modules/risks/risk.validation.js';

const SUFFIX = randomUUID().slice(0, 8);
const T1 = new Date('2026-12-29T10:00:00.000Z');
const T2 = new Date('2026-12-29T11:00:00.000Z');

function buildListQuery(overrides: Partial<ListRisksQuery> = {}): ListRisksQuery {
  return {
    page: 1,
    limit: 20,
    ...overrides,
  };
}

describe('risk.repository (Real PostgreSQL)', () => {
  let teamId = '';
  let userId = '';
  let projectAId = '';
  let projectBId = '';
  let projectLimitId = '';
  let taskAId = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `risk-repo-${SUFFIX}@fyp.local`,
        passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
        fullName: 'Risk Repo User',
        globalRole: 'Project Manager',
        configuredCapacityHours: 40,
        isActive: true,
      },
    });
    userId = user.id;

    const team = await prisma.team.create({
      data: { name: `Risk Repo Team ${SUFFIX}` },
    });
    teamId = team.id;

    const [projA, projB, projLimit] = await Promise.all([
      prisma.project.create({
        data: {
          teamId,
          title: `Risk Project A ${SUFFIX}`,
          status: 'Active',
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `Risk Project B ${SUFFIX}`,
          status: 'Active',
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `Risk Project Limit ${SUFFIX}`,
          status: 'Active',
        },
      }),
    ]);
    projectAId = projA.id;
    projectBId = projB.id;
    projectLimitId = projLimit.id;

    const taskA = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: `Risk Task A ${SUFFIX}`,
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        estimatedEffort: 12,
      },
    });
    taskAId = taskA.id;
  });

  beforeEach(async () => {
    await prisma.riskAssessment.deleteMany({
      where: {
        projectId: { in: [projectAId, projectBId, projectLimitId] },
      },
    });
  });

  afterAll(async () => {
    await prisma.riskAssessment.deleteMany({
      where: {
        projectId: { in: [projectAId, projectBId, projectLimitId] },
      },
    });
    await prisma.team.delete({ where: { id: teamId } });
    await deleteTempUser(userId);
  });

  function makeWorkloadCandidate(overrides: Partial<RiskCandidate> = {}): RiskCandidate {
    return {
      riskType: 'WORKLOAD',
      riskScore: 70,
      severity: 'High',
      reason: 'Allocated 40h against 40h',
      recommendation: 'Rebalance workload',
      targetKey: `user:${userId}`,
      affectedUserId: userId,
      ...overrides,
    };
  }

  it('sync inserts new candidate and returns it in detected', async () => {
    const result = await sync(projectAId, [makeWorkloadCandidate()], T1);

    expect(result.detected).toHaveLength(1);
    expect(result.updated).toHaveLength(0);
    expect(result.resolved).toHaveLength(0);
    expect(result.detected[0]).toMatchObject({
      riskType: 'WORKLOAD',
      severity: 'High',
      projectId: projectAId,
      targetKey: `user:${userId}`,
    });

    const rows = await prisma.riskAssessment.findMany({
      where: { projectId: projectAId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('Open');
  });

  it('sync skips update when |Δscore| < 5 and severity is unchanged', async () => {
    await sync(projectAId, [makeWorkloadCandidate({ riskScore: 70 })], T1);

    const second = await sync(
      projectAId,
      [makeWorkloadCandidate({ riskScore: 74, severity: 'High' })],
      T2,
    );

    expect(second.detected).toHaveLength(0);
    expect(second.updated).toHaveLength(0);
    expect(second.resolved).toHaveLength(0);

    const row = await prisma.riskAssessment.findFirst({
      where: { projectId: projectAId },
    });
    expect(row?.riskScore).toBe(70);
  });

  it('sync updates when |Δscore| >= 5 and includes priorSeverity and reason', async () => {
    const initial = await sync(
      projectAId,
      [makeWorkloadCandidate({ riskScore: 70, severity: 'High' })],
      T1,
    );

    const second = await sync(
      projectAId,
      [
        makeWorkloadCandidate({
          riskScore: 75,
          severity: 'High',
          reason: 'Allocated 43h against 40h',
        }),
      ],
      T2,
    );

    expect(second.detected).toHaveLength(0);
    expect(second.resolved).toHaveLength(0);
    expect(second.updated).toHaveLength(1);
    expect(second.updated[0]).toEqual({
      id: initial.detected[0]!.id,
      riskType: 'WORKLOAD',
      status: 'Open',
      resolvedAt: null,
      severity: 'High',
      priorSeverity: 'High',
      reason: 'Allocated 43h against 40h',
      projectId: projectAId,
    });
  });

  it('sync updates when severity changes even if |Δscore| < 5', async () => {
    await sync(projectAId, [makeWorkloadCandidate({ riskScore: 84, severity: 'High' })], T1);

    const second = await sync(
      projectAId,
      [
        makeWorkloadCandidate({
          riskScore: 86,
          severity: 'Critical',
          reason: 'Crossed 120% threshold',
        }),
      ],
      T2,
    );

    expect(second.updated).toHaveLength(1);
    expect(second.updated[0]?.priorSeverity).toBe('High');
    expect(second.updated[0]?.severity).toBe('Critical');
  });

  it('sync auto-resolves cleared condition with resolvedAt ISO and appended suffix', async () => {
    const initial = await sync(
      projectAId,
      [makeWorkloadCandidate({ reason: 'Overloaded user' })],
      T1,
    );

    const cleared = await sync(projectAId, [], T2);

    expect(cleared.detected).toHaveLength(0);
    expect(cleared.updated).toHaveLength(0);
    expect(cleared.resolved).toHaveLength(1);
    expect(cleared.resolved[0]).toEqual({
      id: initial.detected[0]!.id,
      status: 'Resolved',
      resolvedAt: T2.toISOString(),
      severity: 'High',
      projectId: projectAId,
    });

    const row = await prisma.riskAssessment.findUnique({
      where: { id: initial.detected[0]!.id },
    });
    expect(row?.status).toBe('Resolved');
    expect(row?.resolvedAt?.toISOString()).toBe(T2.toISOString());
    expect(row?.reason).toBe('Overloaded user (condition cleared by PIRAE)');
  });

  it('sync re-creates Open row after prior risk was manually resolved', async () => {
    const first = await sync(projectAId, [makeWorkloadCandidate()], T1);

    await prisma.riskAssessment.update({
      where: { id: first.detected[0]!.id },
      data: { status: 'Resolved', resolvedAt: T1 },
    });

    const second = await sync(projectAId, [makeWorkloadCandidate()], T2);

    expect(second.detected).toHaveLength(1);
    expect(second.detected[0]!.id).not.toBe(first.detected[0]!.id);

    const all = await prisma.riskAssessment.findMany({
      where: { projectId: projectAId },
    });
    expect(all).toHaveLength(2);
  });

  it('sync catches P2002 unique constraint race on concurrent insert without throwing', async () => {
    // Read the real function via Proxy get trap BEFORE overriding
    const realCreate = prisma.riskAssessment.create;
    const p2002Error = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '6.0.0',
    });
    prisma.riskAssessment.create = (async () => {
      throw p2002Error;
    }) as unknown as typeof prisma.riskAssessment.create;

    try {
      const result = await sync(projectAId, [makeWorkloadCandidate()], T1);
      expect(result.detected).toHaveLength(0);
      expect(result.updated).toHaveLength(0);
      expect(result.resolved).toHaveLength(0);
    } finally {
      // Always restore — safe even if assertion throws
      prisma.riskAssessment.create = realCreate;
    }
  });

  it('sync is idempotent when called twice with identical candidates', async () => {
    const candidates = [makeWorkloadCandidate()];
    const first = await sync(projectAId, candidates, T1);
    const second = await sync(projectAId, candidates, T2);

    expect(first.detected).toHaveLength(1);
    expect(second).toEqual({ detected: [], updated: [], resolved: [] });
  });

  it('list respects projectId, riskType, severity, and status filters', async () => {
    await prisma.riskAssessment.createMany({
      data: [
        {
          projectId: projectAId,
          riskType: 'WORKLOAD',
          riskScore: 90,
          severity: 'Critical',
          reason: 'Workload critical',
          recommendation: 'Fix workload',
          status: 'Open',
          targetKey: `user:${userId}`,
          affectedUserId: userId,
          generatedAt: T1,
        },
        {
          projectId: projectAId,
          riskType: 'DELAY',
          riskScore: 80,
          severity: 'High',
          reason: 'Delay high',
          recommendation: 'Fix delay',
          status: 'Resolved',
          targetKey: `task:${taskAId}`,
          taskId: taskAId,
          resolvedAt: T2,
          generatedAt: T2,
        },
        {
          projectId: projectBId,
          riskType: 'WORKLOAD',
          riskScore: 60,
          severity: 'Medium',
          reason: 'Other project',
          recommendation: 'Monitor',
          status: 'Open',
          targetKey: `user:${userId}`,
          affectedUserId: userId,
          generatedAt: T1,
        },
      ],
    });

    const byProjectAndType = await list(
      buildListQuery({
        projectId: projectAId,
        riskType: 'WORKLOAD',
        severity: 'Critical',
        status: 'Open',
      }),
    );

    expect(byProjectAndType.total).toBe(1);
    expect(byProjectAndType.rows).toHaveLength(1);
    expect(byProjectAndType.rows[0]?.riskType).toBe('WORKLOAD');
    expect(byProjectAndType.rows[0]?.severity).toBe('Critical');
  });

  it('list enforces allowedProjectIds scope restriction', async () => {
    await prisma.riskAssessment.createMany({
      data: [
        {
          projectId: projectAId,
          riskType: 'WORKLOAD',
          riskScore: 70,
          severity: 'High',
          reason: 'Project A risk',
          recommendation: 'Act',
          status: 'Open',
          targetKey: `user:${userId}`,
          generatedAt: T1,
        },
        {
          projectId: projectBId,
          riskType: 'WORKLOAD',
          riskScore: 70,
          severity: 'High',
          reason: 'Project B risk',
          recommendation: 'Act',
          status: 'Open',
          targetKey: `user:${userId}`,
          generatedAt: T2,
        },
      ],
    });

    const scoped = await list(buildListQuery(), [projectAId]);
    expect(scoped.total).toBe(1);
    expect(scoped.rows[0]?.projectId).toBe(projectAId);

    const attemptedEscape = await list(buildListQuery({ projectId: projectBId }), [projectAId]);
    expect(attemptedEscape.total).toBe(0);
    expect(attemptedEscape.rows).toHaveLength(0);
  });

  it('findById returns null for missing ID and includes relations when found', async () => {
    expect(await findById(randomUUID())).toBeNull();

    const created = await prisma.riskAssessment.create({
      data: {
        projectId: projectAId,
        riskType: 'DELAY',
        riskScore: 75,
        severity: 'High',
        reason: 'Task slipping',
        recommendation: 'Review timeline',
        status: 'Open',
        targetKey: `task:${taskAId}`,
        taskId: taskAId,
        affectedUserId: userId,
        generatedAt: T1,
      },
    });

    const found = await findById(created.id);
    expect(found).not.toBeNull();
    expect(found?.project?.title).toBe(`Risk Project A ${SUFFIX}`);
    expect(found?.task?.id).toBe(taskAId);
    expect(found?.affectedUser?.fullName).toBe('Risk Repo User');
  });

  it('latestForProject returns Open before Resolved and caps at 200 rows', async () => {
    const bulkRows = Array.from({ length: 205 }, (_, i) => ({
      projectId: projectLimitId,
      riskType: 'DELAY',
      riskScore: 60,
      severity: 'Medium',
      reason: `Bulk risk ${i}`,
      recommendation: 'Monitor',
      status: i < 5 ? 'Open' : 'Resolved',
      targetKey: `task:${randomUUID()}`,
      resolvedAt: i < 5 ? null : T2,
      generatedAt: new Date(T1.getTime() + i * 1000),
    }));

    await prisma.riskAssessment.createMany({ data: bulkRows });

    const latest = await latestForProject(projectLimitId);
    expect(latest).toHaveLength(200);
    expect(latest.slice(0, 5).every((r) => r.status === 'Open')).toBe(true);
    expect(latest[5]?.status).toBe('Resolved');
  });
});
