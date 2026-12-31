/**
 * @file tests/integration/risks/pirae-evaluation.int.test.ts
 * @description Integration tests for end-to-end PIRAE evaluation (Phase 12 Chunk 12-B).
 *
 * Exercises `processProjectEvaluation` and `listActiveProjectIds` against real PostgreSQL:
 *  1. All 4 SRS 3.0 rules detected end-to-end (including Critical WORKLOAD)
 *  2. D13 isActive=false exclusion for WORKLOAD members and DELAY assignee capacity
 *  3. E-035 zero audit_logs writes
 *  4. DC-08 zero mutations to tasks/projects/users
 *  5. Cron fan-out listActiveProjectIds excludes Archived only (Q3)
 *  6. Q1/Q2 negative test: zero notification rows created
 *  7. Re-evaluation idempotency (second call emits zero events and creates zero duplicates)
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import * as publisherModule from '../../../src/infra/redis/publisher.js';
import { deleteTempUser } from '../../helpers/auth-test-helpers.js';
import { listActiveProjectIds } from '../../../src/modules/risks/risk.evaluator.js';
import { processProjectEvaluation } from '../../../src/modules/risks/risk.worker.js';

const SUFFIX = randomUUID().slice(0, 8);
const FIXED_NOW = new Date('2026-12-29T12:00:00.000Z');
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

describe('PIRAE Evaluation Integration (Real PostgreSQL)', () => {
  let teamId = '';
  let activeUserId = '';
  let inactiveUserId = '';
  let projectMainId = '';
  let projectD13Id = '';
  let projectOnHoldId = '';
  let projectCompletedId = '';
  let projectArchivedId = '';
  let publishSpy: MockInstance<typeof publisherModule.publishRealtime>;

  beforeAll(async () => {
    const [activeUser, inactiveUser] = await Promise.all([
      prisma.user.create({
        data: {
          email: `pirae-int-active-${SUFFIX}@fyp.local`,
          passwordHash:
            '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'Active Engineer',
          globalRole: 'Team Member',
          configuredCapacityHours: 40,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `pirae-int-inactive-${SUFFIX}@fyp.local`,
          passwordHash:
            '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'Inactive Engineer',
          globalRole: 'Team Member',
          configuredCapacityHours: 40,
          isActive: false,
        },
      }),
    ]);
    activeUserId = activeUser.id;
    inactiveUserId = inactiveUser.id;

    const team = await prisma.team.create({
      data: { name: `PIRAE Int Team ${SUFFIX}` },
    });
    teamId = team.id;

    const [pMain, pD13, pOnHold, pCompleted, pArchived] = await Promise.all([
      prisma.project.create({
        data: {
          teamId,
          title: `PIRAE Main ${SUFFIX}`,
          status: 'Active',
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `PIRAE D13 ${SUFFIX}`,
          status: 'Active',
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `PIRAE OnHold ${SUFFIX}`,
          status: 'OnHold',
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `PIRAE Completed ${SUFFIX}`,
          status: 'Completed',
        },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `PIRAE Archived ${SUFFIX}`,
          status: 'Archived',
        },
      }),
    ]);
    projectMainId = pMain.id;
    projectD13Id = pD13.id;
    projectOnHoldId = pOnHold.id;
    projectCompletedId = pCompleted.id;
    projectArchivedId = pArchived.id;

    // Memberships on main project
    await prisma.projectMember.create({
      data: { projectId: projectMainId, userId: activeUserId, role: 'Contributor' },
    });

    // Seed tasks triggering all 4 rules on projectMainId:
    // 1. Overdue blocker task (30h effort) → triggers DELAY + WORKLOAD contributor
    const blockerTask = await prisma.task.create({
      data: {
        projectId: projectMainId,
        title: `Overdue Blocker ${SUFFIX}`,
        status: 'IN_PROGRESS',
        priority: 'LOW',
        startDate: new Date(FIXED_NOW.getTime() - 10 * MS_PER_DAY),
        dueDate: new Date(FIXED_NOW.getTime() - 2 * MS_PER_DAY),
        createdAt: new Date(FIXED_NOW.getTime() - 10 * MS_PER_DAY),
        estimatedEffort: 30,
      },
    });

    // 2. Dependent HIGH task due in 12h (25h effort) → triggers DEPENDENCY + PRIORITY + WORKLOAD (>1.20 Critical: 55/40 = 1.375)
    const urgentBlockedTask = await prisma.task.create({
      data: {
        projectId: projectMainId,
        title: `Urgent Blocked Task ${SUFFIX}`,
        status: 'TODO',
        priority: 'HIGH',
        startDate: new Date(FIXED_NOW.getTime() - 5 * MS_PER_DAY),
        dueDate: new Date(FIXED_NOW.getTime() + 12 * MS_PER_HOUR),
        createdAt: new Date(FIXED_NOW.getTime() - 5 * MS_PER_DAY),
        estimatedEffort: 25,
      },
    });

    await prisma.taskAssignee.createMany({
      data: [
        { taskId: blockerTask.id, userId: activeUserId },
        { taskId: urgentBlockedTask.id, userId: activeUserId },
      ],
    });

    await prisma.taskDependency.create({
      data: {
        blockingTaskId: blockerTask.id,
        blockedTaskId: urgentBlockedTask.id,
        type: 'BLOCKS',
      },
    });

    // Seed D13 project: ONLY inactive user is assigned and is a member.
    // Inactive user has 60h effort (would be Critical WORKLOAD if active),
    // and task has 4h effort with 10 days window (DELAY stays Low when capacity=1 vs 40).
    await prisma.projectMember.create({
      data: { projectId: projectD13Id, userId: inactiveUserId, role: 'Contributor' },
    });

    const d13Task = await prisma.task.create({
      data: {
        projectId: projectD13Id,
        title: `D13 Task ${SUFFIX}`,
        status: 'IN_PROGRESS',
        priority: 'LOW',
        startDate: new Date(FIXED_NOW.getTime() - 1 * MS_PER_DAY),
        dueDate: new Date(FIXED_NOW.getTime() + 2 * MS_PER_DAY),
        createdAt: new Date(FIXED_NOW.getTime() - 1 * MS_PER_DAY),
        estimatedEffort: 10,
      },
    });

    await prisma.taskAssignee.create({
      data: { taskId: d13Task.id, userId: inactiveUserId },
    });
  });

  beforeEach(async () => {
    await prisma.riskAssessment.deleteMany({
      where: {
        projectId: { in: [projectMainId, projectD13Id] },
      },
    });
    publishSpy = vi
      .spyOn(publisherModule, 'publishRealtime')
      .mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.team.delete({ where: { id: teamId } });
    await deleteTempUser(activeUserId);
    await deleteTempUser(inactiveUserId);
  });

  it('detects all 4 SRS 3.0 risk types end-to-end including Critical WORKLOAD', async () => {
    await processProjectEvaluation(projectMainId, FIXED_NOW);

    const risks = await prisma.riskAssessment.findMany({
      where: { projectId: projectMainId },
    });
    const types = new Set(risks.map((r) => r.riskType));

    expect(types.has('WORKLOAD')).toBe(true);
    expect(types.has('DELAY')).toBe(true);
    expect(types.has('DEPENDENCY')).toBe(true);
    expect(types.has('PRIORITY')).toBe(true);

    const workloadRisk = risks.find((r) => r.riskType === 'WORKLOAD');
    expect(workloadRisk?.severity).toBe('Critical');
    expect(workloadRisk?.affectedUserId).toBe(activeUserId);
  });

  it('D13: excludes inactive users from WORKLOAD and DELAY capacity sums', async () => {
    await processProjectEvaluation(projectD13Id, FIXED_NOW);

    const risks = await prisma.riskAssessment.findMany({
      where: { projectId: projectD13Id },
    });

    // Inactive user must NEVER produce a WORKLOAD risk
    expect(risks.filter((r) => r.riskType === 'WORKLOAD')).toHaveLength(0);

    // Because inactive assignee capacity (40h) is excluded, effective capacity falls back to 1h,
    // causing DELAY score to clamp to 100 (High) rather than ~29 (Low, below Medium floor).
    const delayRisk = risks.find((r) => r.riskType === 'DELAY');
    expect(delayRisk).toBeDefined();
    expect(delayRisk?.riskScore).toBe(100);
    expect(delayRisk?.severity).toBe('High');
  });

  it('E-035: writes zero rows to audit_logs during evaluation', async () => {
    const before = await prisma.auditLog.count();
    await processProjectEvaluation(projectMainId, FIXED_NOW);
    const after = await prisma.auditLog.count();

    expect(after).toBe(before);
  });

  it('DC-08: does not mutate tasks, projects, or users tables', async () => {
    const [tasksBefore, projectsBefore, usersBefore] = await Promise.all([
      prisma.task.findMany({
        where: { projectId: projectMainId },
        select: { id: true, status: true, priority: true, updatedAt: true },
        orderBy: { id: 'asc' },
      }),
      prisma.project.findUnique({
        where: { id: projectMainId },
        select: { id: true, status: true, updatedAt: true },
      }),
      prisma.user.findUnique({
        where: { id: activeUserId },
        select: { id: true, configuredCapacityHours: true, isActive: true, updatedAt: true },
      }),
    ]);

    await processProjectEvaluation(projectMainId, FIXED_NOW);

    const [tasksAfter, projectsAfter, usersAfter] = await Promise.all([
      prisma.task.findMany({
        where: { projectId: projectMainId },
        select: { id: true, status: true, priority: true, updatedAt: true },
        orderBy: { id: 'asc' },
      }),
      prisma.project.findUnique({
        where: { id: projectMainId },
        select: { id: true, status: true, updatedAt: true },
      }),
      prisma.user.findUnique({
        where: { id: activeUserId },
        select: { id: true, configuredCapacityHours: true, isActive: true, updatedAt: true },
      }),
    ]);

    expect(tasksAfter).toEqual(tasksBefore);
    expect(projectsAfter).toEqual(projectsBefore);
    expect(usersAfter).toEqual(usersBefore);
  });

  it('Q3 fan-out: listActiveProjectIds returns non-Archived projects only', async () => {
    const activeIds = await listActiveProjectIds();

    expect(activeIds).toContain(projectMainId);
    expect(activeIds).toContain(projectOnHoldId);
    expect(activeIds).toContain(projectCompletedId);
    expect(activeIds).not.toContain(projectArchivedId);
  });

  it('Q1/Q2 deferred negative test: creates zero notification rows even for Critical risks', async () => {
    const before = await prisma.notification.count();
    await processProjectEvaluation(projectMainId, FIXED_NOW);
    const after = await prisma.notification.count();

    expect(after).toBe(before);

    // Sanity check: Critical risk WAS persisted so negative assertion is meaningful
    const criticalCount = await prisma.riskAssessment.count({
      where: { projectId: projectMainId, severity: 'Critical' },
    });
    expect(criticalCount).toBeGreaterThanOrEqual(1);
  });

  it('re-evaluation is idempotent and emits zero events on unchanged second run', async () => {
    await processProjectEvaluation(projectMainId, FIXED_NOW);
    const firstRunRiskCount = await prisma.riskAssessment.count({
      where: { projectId: projectMainId },
    });
    const firstRunEmitCount = publishSpy.mock.calls.length;

    expect(firstRunRiskCount).toBeGreaterThan(0);
    expect(firstRunEmitCount).toBe(firstRunRiskCount);

    publishSpy.mockClear();
    await processProjectEvaluation(projectMainId, FIXED_NOW);

    const secondRunRiskCount = await prisma.riskAssessment.count({
      where: { projectId: projectMainId },
    });
    expect(secondRunRiskCount).toBe(firstRunRiskCount);
    expect(publishSpy).not.toHaveBeenCalled();
  });
});
