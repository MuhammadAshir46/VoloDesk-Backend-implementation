/**
 * @file tests/unit/analytics/analytics.repository.test.ts
 * @description Real-PostgreSQL integration tests for all 15 functions in `analytics.repository.ts`
 * (Phase 10 Chunk B). Zero `vi.mock` of Prisma — matches `tests/unit/notifications/service.test.ts`.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../../../src/core/db/prisma.js';
import {
  analyticsRepository,
  findProjectBasic,
  countTasksByStatus,
  countTasksByPriority,
  countOverdueTasks,
  findCompletedForCycleTime,
  findOverdueTasks,
  findWorkloadPerMember,
  findDependencyBlockingSummary,
  findBlockedTasksDetail,
  findTrendsBuckets,
  findRiskTrendsBuckets,
  findRiskBreakdownBySeverity,
  findRiskBreakdownByType,
  countRisksByStatus,
  countTotalRisksForProject,
} from '../../../src/modules/analytics/analytics.repository.js';

const FIXED_NOW = new Date('2026-12-23T15:00:00.000Z');
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

function hoursAgo(hours: number): Date {
  return new Date(FIXED_NOW.getTime() - hours * MS_PER_HOUR);
}

function daysFromNow(days: number): Date {
  return new Date(FIXED_NOW.getTime() + days * MS_PER_DAY);
}

async function pgWeekStartIso(dateIso: string): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ weekStart: Date }>>`
    SELECT date_trunc('week', ${dateIso}::timestamptz, 'UTC') AS "weekStart"
  `;
  const row = rows[0];
  if (!row) {
    throw new Error(`Failed to compute week start for ${dateIso}`);
  }
  return row.weekStart.toISOString();
}

describe('analytics.repository (Real PostgreSQL)', () => {
  const createdUserIds: string[] = [];
  let teamId = '';
  let projectAId = '';
  let projectBId = '';

  let adminId = '';
  let pmId = '';
  let tmId = '';
  let viewerId = '';

  let t1Id = '';
  let t2Id = '';
  let t3Id = '';
  let t4Id = '';
  let t5Id = '';

  beforeAll(async () => {
    const suffix = randomUUID().slice(0, 8);

    const [admin, pm, tm, viewer] = await Promise.all([
      prisma.user.create({
        data: {
          email: `an-admin-${suffix}@fyp.local`,
          passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'Admin Alpha',
          globalRole: 'Administrator',
          configuredCapacityHours: 40,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `an-pm-${suffix}@fyp.local`,
          passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'PM Beta',
          globalRole: 'Project Manager',
          configuredCapacityHours: 40,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `an-tm-${suffix}@fyp.local`,
          passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'TM Gamma',
          globalRole: 'Team Member',
          configuredCapacityHours: 20,
          isActive: true,
        },
      }),
      prisma.user.create({
        data: {
          email: `an-viewer-${suffix}@fyp.local`,
          passwordHash: '$2a$12$testplaceholderhashfortestsonly000000000000000000000000',
          fullName: 'Viewer Delta',
          globalRole: 'Viewer',
          configuredCapacityHours: 40,
          isActive: true,
        },
      }),
    ]);

    adminId = admin.id;
    pmId = pm.id;
    tmId = tm.id;
    viewerId = viewer.id;
    createdUserIds.push(adminId, pmId, tmId, viewerId);

    const team = await prisma.team.create({
      data: {
        name: `Analytics Test Team ${suffix}`,
        members: {
          create: [
            { userId: adminId, role: 'Admin-Assigned', assignedBy: adminId },
            { userId: pmId, role: 'Member', assignedBy: adminId },
            { userId: tmId, role: 'Member', assignedBy: adminId },
            { userId: viewerId, role: 'Member', assignedBy: adminId },
          ],
        },
      },
    });
    teamId = team.id;

    // Project A — rich fixture set
    const projectA = await prisma.project.create({
      data: {
        teamId,
        title: `Analytics Project A ${suffix}`,
        status: 'Active',
        priority: 'HIGH',
        members: {
          create: [
            { userId: adminId, role: 'Manager' },
            { userId: pmId, role: 'Contributor' },
            { userId: tmId, role: 'Contributor' },
            { userId: viewerId, role: 'Viewer' },
          ],
        },
      },
    });
    projectAId = projectA.id;

    // Project B — empty fixture set (no tasks, no deps, no risks, no members)
    const projectB = await prisma.project.create({
      data: {
        teamId,
        title: `Analytics Project B ${suffix}`,
        status: 'Active',
        priority: 'LOW',
      },
    });
    projectBId = projectB.id;

    // Tasks on Project A
    const nov1 = new Date('2026-11-01T12:00:00.000Z');
    const nov2 = new Date('2026-11-02T09:00:00.000Z');
    const nov3 = new Date('2026-11-03T12:00:00.000Z');
    const nov4 = new Date('2026-11-04T12:00:00.000Z');
    const nov5 = new Date('2026-11-05T12:00:00.000Z');
    const nov20 = new Date('2026-11-20T12:00:00.000Z');

    const t1 = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: 'T1 DONE HIGH',
        status: 'DONE',
        priority: 'HIGH',
        estimatedEffort: 8,
        startDate: nov2,
        dueDate: nov3,
        firstCompletedAt: nov4,
        completedAt: nov4,
        createdAt: nov1,
        assignees: { create: [{ userId: adminId }] },
      },
    });
    t1Id = t1.id;

    const t2 = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: 'T2 IN_PROGRESS CRITICAL (multi-assignee)',
        status: 'IN_PROGRESS',
        priority: 'CRITICAL',
        estimatedEffort: 12,
        dueDate: hoursAgo(48),
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        assignees: { create: [{ userId: adminId }, { userId: pmId }] },
      },
    });
    t2Id = t2.id;

    const t3 = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: 'T3 TODO LOW (future due)',
        status: 'TODO',
        priority: 'LOW',
        estimatedEffort: 6,
        dueDate: daysFromNow(5),
        createdAt: new Date('2026-12-02T10:00:00.000Z'),
        assignees: { create: [{ userId: pmId }] },
      },
    });
    t3Id = t3.id;

    const t4 = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: 'T4 TODO MEDIUM (overdue -72h)',
        status: 'TODO',
        priority: 'MEDIUM',
        estimatedEffort: 4,
        dueDate: hoursAgo(72),
        createdAt: new Date('2026-12-03T10:00:00.000Z'),
        assignees: { create: [{ userId: tmId }] },
      },
    });
    t4Id = t4.id;

    const t5 = await prisma.task.create({
      data: {
        projectId: projectAId,
        title: 'T5 DONE reopened+redone (Decision Y)',
        status: 'DONE',
        priority: 'MEDIUM',
        estimatedEffort: 3,
        dueDate: nov3,
        firstCompletedAt: nov4,
        completedAt: nov20,
        createdAt: nov1,
        assignees: { create: [{ userId: adminId }] },
      },
    });
    t5Id = t5.id;

    await prisma.task.create({
      data: {
        projectId: projectAId,
        title: 'T6 DONE LOW',
        status: 'DONE',
        priority: 'LOW',
        estimatedEffort: 2,
        dueDate: nov3,
        firstCompletedAt: nov5,
        completedAt: nov5,
        createdAt: nov1,
        assignees: { create: [{ userId: adminId }] },
      },
    });

    // Dependencies (all edges created at now - 48h)
    const edgeTime = hoursAgo(48);
    await prisma.taskDependency.createMany({
      data: [
        // D1: open (T2 IN_PROGRESS blocks T3 TODO) -> INCLUDED
        { blockingTaskId: t2Id, blockedTaskId: t3Id, type: 'BLOCKS', createdAt: edgeTime },
        // D2: blocking DONE (T1 DONE blocks T4 TODO) -> EXCLUDED
        { blockingTaskId: t1Id, blockedTaskId: t4Id, type: 'BLOCKS', createdAt: edgeTime },
        // D3: blocked DONE (T2 IN_PROGRESS blocks T5 DONE) -> EXCLUDED (defensive filter)
        { blockingTaskId: t2Id, blockedTaskId: t5Id, type: 'BLOCKS', createdAt: edgeTime },
      ],
    });

    // Risks on Project A
    await prisma.riskAssessment.createMany({
      data: [
        {
          projectId: projectAId,
          riskType: 'WORKLOAD',
          riskScore: 80,
          severity: 'High',
          reason: 'Member overloaded',
          recommendation: 'Rebalance work',
          status: 'Open',
          targetKey: `user:${adminId}`,
          affectedUserId: adminId,
          generatedAt: new Date('2026-11-10T12:00:00.000Z'),
        },
        {
          projectId: projectAId,
          riskType: 'DELAY',
          riskScore: 55,
          severity: 'Medium',
          reason: 'Task approaching deadline',
          recommendation: 'Review timeline',
          status: 'Resolved',
          targetKey: `task:${t4Id}`,
          taskId: t4Id,
          resolvedAt: new Date('2026-11-18T12:00:00.000Z'),
          generatedAt: new Date('2026-11-15T12:00:00.000Z'),
        },
        {
          projectId: projectAId,
          riskType: 'PRIORITY',
          riskScore: 90,
          severity: 'Critical',
          reason: 'Elevated critical task count',
          recommendation: 'Prioritize critical work',
          status: 'Open',
          targetKey: `task:${t2Id}`,
          taskId: t2Id,
          generatedAt: FIXED_NOW,
        },
      ],
    });
  }, 60_000);

  afterAll(async () => {
    const projectIds = [projectAId, projectBId].filter(Boolean);
    if (projectIds.length > 0) {
      await prisma.taskDependency.deleteMany({
        where: {
          OR: [
            { blockedTask: { projectId: { in: projectIds } } },
            { blockingTask: { projectId: { in: projectIds } } },
          ],
        },
      });
      await prisma.taskAssignee.deleteMany({
        where: { task: { projectId: { in: projectIds } } },
      });
      await prisma.riskAssessment.deleteMany({
        where: { projectId: { in: projectIds } },
      });
      await prisma.task.deleteMany({
        where: { projectId: { in: projectIds } },
      });
      await prisma.projectMember.deleteMany({
        where: { projectId: { in: projectIds } },
      });
      await prisma.project.deleteMany({
        where: { id: { in: projectIds } },
      });
    }
    if (teamId) {
      await prisma.teamMember.deleteMany({ where: { teamId } });
      await prisma.team.deleteMany({ where: { id: teamId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  }, 30_000);

  describe('analyticsRepository singleton export', () => {
    it('exports all 15 functions on the singleton', () => {
      expect(Object.keys(analyticsRepository).sort()).toEqual(
        [
          'countOverdueTasks',
          'countRisksByStatus',
          'countTasksByPriority',
          'countTasksByStatus',
          'countTotalRisksForProject',
          'findBlockedTasksDetail',
          'findCompletedForCycleTime',
          'findDependencyBlockingSummary',
          'findOverdueTasks',
          'findProjectBasic',
          'findRiskBreakdownBySeverity',
          'findRiskBreakdownByType',
          'findRiskTrendsBuckets',
          'findTrendsBuckets',
          'findWorkloadPerMember',
        ].sort(),
      );
    });
  });

  describe('findProjectBasic', () => {
    it('returns id and status for valid Project A', async () => {
      const res = await findProjectBasic(projectAId);
      expect(res).toEqual({ id: projectAId, status: 'Active' });
    });

    it('returns null for unknown UUID', async () => {
      const res = await findProjectBasic(randomUUID());
      expect(res).toBeNull();
    });

    it('returns id and status for empty Project B', async () => {
      const res = await findProjectBasic(projectBId);
      expect(res).toEqual({ id: projectBId, status: 'Active' });
    });
  });

  describe('countTasksByStatus', () => {
    it('returns exact status distribution for Project A', async () => {
      const res = await countTasksByStatus(projectAId);
      expect(res).toEqual({ DONE: 3, IN_PROGRESS: 1, TODO: 2 });
    });

    it('returns empty object for empty Project B', async () => {
      const res = await countTasksByStatus(projectBId);
      expect(res).toEqual({});
    });

    it('returns empty object for non-existent project UUID', async () => {
      const res = await countTasksByStatus(randomUUID());
      expect(res).toEqual({});
    });
  });

  describe('countTasksByPriority', () => {
    it('returns exact priority distribution for Project A', async () => {
      const res = await countTasksByPriority(projectAId);
      expect(res).toEqual({ HIGH: 1, CRITICAL: 1, LOW: 2, MEDIUM: 2 });
    });

    it('returns empty object for empty Project B', async () => {
      const res = await countTasksByPriority(projectBId);
      expect(res).toEqual({});
    });
  });

  describe('countOverdueTasks', () => {
    it('counts overdue non-DONE tasks once per task (not per assignee)', async () => {
      const count = await countOverdueTasks(projectAId, FIXED_NOW);
      expect(count).toBe(2); // T2 (2 assignees) + T4 (1 assignee); T1/T5/T6 DONE excluded; T3 future excluded
    });

    it('returns 0 for empty Project B', async () => {
      const count = await countOverdueTasks(projectBId, FIXED_NOW);
      expect(count).toBe(0);
    });
  });

  describe('findCompletedForCycleTime', () => {
    it('returns only rows with firstCompletedAt !== null (including reopened T5)', async () => {
      const rows = await findCompletedForCycleTime(projectAId);
      expect(rows).toHaveLength(3);

      const nov4Ms = new Date('2026-11-04T12:00:00.000Z').getTime();
      const nov5Ms = new Date('2026-11-05T12:00:00.000Z').getTime();
      const completedTimes = rows.map((r) => r.firstCompletedAt.getTime()).sort((a, b) => a - b);
      expect(completedTimes).toEqual([nov4Ms, nov4Ms, nov5Ms]);
    });

    it('returns empty array for empty Project B', async () => {
      const rows = await findCompletedForCycleTime(projectBId);
      expect(rows).toEqual([]);
    });
  });

  describe('findOverdueTasks', () => {
    it('returns overdue tasks ordered by dueDate ASC, id ASC with assignees', async () => {
      const res = await findOverdueTasks(projectAId, FIXED_NOW, 1, 20);
      expect(res.total).toBe(2);
      expect(res.rows.map((r) => r.id)).toEqual([t4Id, t2Id]); // T4 (-72h) before T2 (-48h)
      expect(res.rows[0]?.assignees).toHaveLength(1);
      expect(res.rows[1]?.assignees).toHaveLength(2);
    });

    it('paginates deterministically across page 1 and page 2', async () => {
      const p1 = await findOverdueTasks(projectAId, FIXED_NOW, 1, 1);
      const p2 = await findOverdueTasks(projectAId, FIXED_NOW, 2, 1);
      expect(p1.total).toBe(2);
      expect(p1.rows.map((r) => r.id)).toEqual([t4Id]);
      expect(p2.total).toBe(2);
      expect(p2.rows.map((r) => r.id)).toEqual([t2Id]);
    });

    it('returns { rows: [], total: 0 } for empty Project B', async () => {
      const res = await findOverdueTasks(projectBId, FIXED_NOW, 1, 20);
      expect(res).toEqual({ rows: [], total: 0 });
    });
  });

  describe('findWorkloadPerMember', () => {
    it('returns all 4 members in fullName ASC order including 0-task viewer and FULL multi-assignee effort', async () => {
      const rows = await findWorkloadPerMember(projectAId, FIXED_NOW);
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.fullName)).toEqual([
        'Admin Alpha',
        'PM Beta',
        'TM Gamma',
        'Viewer Delta',
      ]);

      const [adminRow, pmRow, tmRow, viewerRow] = rows;
      expect(adminRow).toMatchObject({
        userId: adminId,
        configuredCapacityHours: 40,
        activeTaskCount: 1,
        estimatedActiveHours: 12, // FULL T2 effort
        estimatedCompletedHours: 13, // T1(8) + T5(3) + T6(2)
        overdueCount: 1,
        highPriorityActiveCount: 1,
      });
      expect(pmRow).toMatchObject({
        userId: pmId,
        configuredCapacityHours: 40,
        activeTaskCount: 2, // T2 + T3
        estimatedActiveHours: 18, // FULL T2(12) + T3(6)
        estimatedCompletedHours: 0,
        overdueCount: 1, // T2
        highPriorityActiveCount: 1, // T2 CRITICAL
      });
      expect(tmRow).toMatchObject({
        userId: tmId,
        configuredCapacityHours: 20,
        activeTaskCount: 1, // T4
        estimatedActiveHours: 4,
        estimatedCompletedHours: 0,
        overdueCount: 1, // T4
        highPriorityActiveCount: 0, // T4 MEDIUM
      });
      expect(viewerRow).toMatchObject({
        userId: viewerId,
        configuredCapacityHours: 40,
        activeTaskCount: 0,
        estimatedActiveHours: 0,
        estimatedCompletedHours: 0,
        overdueCount: 0,
        highPriorityActiveCount: 0,
      });
    });

    it('returns empty array for Project B with no members', async () => {
      const rows = await findWorkloadPerMember(projectBId, FIXED_NOW);
      expect(rows).toEqual([]);
    });

    it('excludes inactive users from workload (Decision 1B)', async () => {
      try {
        // Flip admin to inactive
        await prisma.user.update({
          where: { id: adminId },
          data: { isActive: false },
        });

        const rows = await findWorkloadPerMember(projectAId, FIXED_NOW);

        // Admin excluded; pm, tm, viewer remain (3 users)
        expect(rows).toHaveLength(3);
        expect(rows.map((r) => r.userId)).not.toContain(adminId);
        expect(rows.map((r) => r.userId)).toEqual([pmId, tmId, viewerId]);
      } finally {
        // Restore admin to active
        await prisma.user.update({
          where: { id: adminId },
          data: { isActive: true },
        });
      }
    });
  });

  describe('findDependencyBlockingSummary', () => {
    it('applies defensive filter on both sides and computes age from provided now', async () => {
      const summary = await findDependencyBlockingSummary(projectAId, FIXED_NOW);
      expect(summary.blockedTaskCount).toBe(1);
      expect(summary.openBlockerEdgeCount).toBe(1);
      expect(summary.averageOpenEdgeAgeHours).not.toBeNull();
      expect(summary.averageOpenEdgeAgeHours!).toBeGreaterThan(47.9);
      expect(summary.averageOpenEdgeAgeHours!).toBeLessThan(48.1);

      // Decision V: shifting now by +24h increases age by 24h
      const shifted = await findDependencyBlockingSummary(projectAId, daysFromNow(1));
      expect(shifted.averageOpenEdgeAgeHours!).toBeGreaterThan(71.9);
      expect(shifted.averageOpenEdgeAgeHours!).toBeLessThan(72.1);
    });

    it('returns null averageOpenEdgeAgeHours on empty Project B (Decision L)', async () => {
      const summary = await findDependencyBlockingSummary(projectBId, FIXED_NOW);
      expect(summary).toEqual({
        blockedTaskCount: 0,
        openBlockerEdgeCount: 0,
        averageOpenEdgeAgeHours: null,
      });
    });
  });

  describe('findBlockedTasksDetail (Decision N5: no now param)', () => {
    it('takes exactly 1 argument and returns only D1 (excludes D2, D3)', async () => {
      expect(findBlockedTasksDetail.length).toBe(1);
      const rows = await findBlockedTasksDetail(projectAId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        blockedTaskId: t3Id,
        blockerTaskId: t2Id,
        blockedTaskStatus: 'TODO',
        blockerTaskStatus: 'IN_PROGRESS',
      });
      expect(rows[0]?.edgeCreatedAt.getTime()).toBe(hoursAgo(48).getTime());
    });

    it('returns multiple rows when a task has multiple open blockers', async () => {
      const extraDep = await prisma.taskDependency.create({
        data: {
          blockingTaskId: t4Id,
          blockedTaskId: t3Id,
          type: 'BLOCKS',
          createdAt: hoursAgo(12),
        },
      });
      try {
        const rows = await findBlockedTasksDetail(projectAId);
        expect(rows).toHaveLength(2);
        expect(rows.every((r) => r.blockedTaskId === t3Id)).toBe(true);
      } finally {
        await prisma.taskDependency.delete({ where: { id: extraDep.id } });
      }
    });

    it('returns empty array for empty Project B', async () => {
      const rows = await findBlockedTasksDetail(projectBId);
      expect(rows).toEqual([]);
    });
  });

  describe('findTrendsBuckets (Decision B, S, Y)', () => {
    it('returns 8 buckets with T5 counted in original Nov4 week (NOT Nov20) and exact cumulative < boundary', async () => {
      const nov4Week = await pgWeekStartIso('2026-11-04T12:00:00.000Z');
      const nov20Week = await pgWeekStartIso('2026-11-20T12:00:00.000Z');
      const nov1Week = await pgWeekStartIso('2026-11-01T12:00:00.000Z');

      const buckets = await findTrendsBuckets(projectAId, 8, FIXED_NOW);
      expect(buckets).toHaveLength(8);

      const bNov4 = buckets.find((b) => b.periodStart.toISOString() === nov4Week);
      const bNov20 = buckets.find((b) => b.periodStart.toISOString() === nov20Week);
      expect(bNov4).toBeDefined();
      expect(bNov4?.completedCount).toBe(3); // T1, T5 (via firstCompletedAt), T6
      expect(bNov4?.cumulativeCompleted).toBe(3); // < Nov 9 UTC
      expect(bNov20).toBeDefined();
      expect(bNov20?.completedCount).toBe(0); // T5 NOT counted in Nov20 week
      expect(bNov20?.cumulativeCompleted).toBe(3);

      // Confirm Nov1 UTC (Sunday) falls in prior week before Nov2 bucket
      expect(nov1Week).not.toBe(nov4Week);
    });

    it('returns 8 zero-filled buckets for empty Project B', async () => {
      const buckets = await findTrendsBuckets(projectBId, 8, FIXED_NOW);
      expect(buckets).toHaveLength(8);
      for (const b of buckets) {
        expect(b.createdCount).toBe(0);
        expect(b.completedCount).toBe(0);
        expect(b.cumulativeCompleted).toBe(0);
      }
    });

    it('supports weeks=1 and weeks=52', async () => {
      const b1 = await findTrendsBuckets(projectBId, 1, FIXED_NOW);
      const b52 = await findTrendsBuckets(projectBId, 52, FIXED_NOW);
      expect(b1).toHaveLength(1);
      expect(b52).toHaveLength(52);
    });

    it('separates Sunday 23:59 UTC and Monday 00:01 UTC into distinct ISO weeks', async () => {
      const sunTask = await prisma.task.create({
        data: {
          projectId: projectBId,
          title: 'Sunday UTC',
          status: 'TODO',
          createdAt: new Date('2026-12-20T23:59:00.000Z'),
        },
      });
      const monTask = await prisma.task.create({
        data: {
          projectId: projectBId,
          title: 'Monday UTC',
          status: 'TODO',
          createdAt: new Date('2026-12-21T00:01:00.000Z'),
        },
      });
      try {
        const buckets = await findTrendsBuckets(projectBId, 2, FIXED_NOW);
        expect(buckets).toHaveLength(2);
        expect(buckets[0]?.createdCount).toBe(1); // Week of 2026-12-14 (includes Sun Dec 20 23:59 UTC)
        expect(buckets[1]?.createdCount).toBe(1); // Week of 2026-12-21 (includes Mon Dec 21 00:01 UTC)
      } finally {
        await prisma.task.deleteMany({ where: { id: { in: [sunTask.id, monTask.id] } } });
      }
    });
  });

  describe('findRiskTrendsBuckets', () => {
    it('groups R1, R2, R3 into expected UTC week buckets with exact totals', async () => {
      const r1Week = await pgWeekStartIso('2026-11-10T12:00:00.000Z');
      const r2Week = await pgWeekStartIso('2026-11-15T12:00:00.000Z');
      const nowWeek = await pgWeekStartIso(FIXED_NOW.toISOString());

      const buckets = await findRiskTrendsBuckets(projectAId, 8, FIXED_NOW);
      expect(buckets).toHaveLength(8);
      expect(r1Week).toBe(r2Week); // Tue Nov 10 and Sun Nov 15 share Monday Nov 9 UTC week

      const bNov9 = buckets.find((b) => b.periodStart.toISOString() === r1Week);
      const bNow = buckets.find((b) => b.periodStart.toISOString() === nowWeek);

      expect(bNov9).toMatchObject({
        WORKLOAD: 1,
        DELAY: 1,
        DEPENDENCY: 0,
        PRIORITY: 0,
        total: 2,
      });
      expect(bNow).toMatchObject({
        WORKLOAD: 0,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 1,
        total: 1,
      });
    });

    it('returns 8 zero-filled buckets for empty Project B (pre-PIRAE safe, Decision E)', async () => {
      const buckets = await findRiskTrendsBuckets(projectBId, 8, FIXED_NOW);
      expect(buckets).toHaveLength(8);
      for (const b of buckets) {
        expect(b).toMatchObject({
          WORKLOAD: 0,
          DELAY: 0,
          DEPENDENCY: 0,
          PRIORITY: 0,
          total: 0,
        });
      }
    });

    it('returns 4 buckets when weeks=4', async () => {
      const buckets = await findRiskTrendsBuckets(projectAId, 4, FIXED_NOW);
      expect(buckets).toHaveLength(4);
    });
  });

  describe('findRiskBreakdownBySeverity', () => {
    it('returns Open and Resolved severity maps for Project A', async () => {
      expect(await findRiskBreakdownBySeverity(projectAId, 'Open')).toEqual({
        High: 1,
        Critical: 1,
      });
      expect(await findRiskBreakdownBySeverity(projectAId, 'Resolved')).toEqual({
        Medium: 1,
      });
    });

    it('returns empty object for empty Project B', async () => {
      expect(await findRiskBreakdownBySeverity(projectBId, 'Open')).toEqual({});
    });
  });

  describe('findRiskBreakdownByType', () => {
    it('returns Open and Resolved type maps for Project A', async () => {
      expect(await findRiskBreakdownByType(projectAId, 'Open')).toEqual({
        WORKLOAD: 1,
        PRIORITY: 1,
      });
      expect(await findRiskBreakdownByType(projectAId, 'Resolved')).toEqual({
        DELAY: 1,
      });
    });
  });

  describe('countRisksByStatus', () => {
    it('counts Open and Resolved risks for Project A and returns zeros for Project B', async () => {
      expect(await countRisksByStatus(projectAId)).toEqual({ open: 2, resolved: 1 });
      expect(await countRisksByStatus(projectBId)).toEqual({ open: 0, resolved: 0 });
    });
  });

  describe('countTotalRisksForProject', () => {
    it('counts total risks for Project A, Project B, and non-existent project', async () => {
      expect(await countTotalRisksForProject(projectAId)).toBe(3);
      expect(await countTotalRisksForProject(projectBId)).toBe(0);
      expect(await countTotalRisksForProject(randomUUID())).toBe(0);
    });
  });

  describe('Concurrency / Consistency (Decision V)', () => {
    it('returns deterministic identical results for repeated and parallel calls using the same now', async () => {
      const [c1, c2] = await Promise.all([
        countOverdueTasks(projectAId, FIXED_NOW),
        countOverdueTasks(projectAId, FIXED_NOW),
      ]);
      expect(c1).toBe(c2);

      const [w1, d1, t1] = await Promise.all([
        findWorkloadPerMember(projectAId, FIXED_NOW),
        findDependencyBlockingSummary(projectAId, FIXED_NOW),
        findTrendsBuckets(projectAId, 8, FIXED_NOW),
      ]);
      const [w2, d2, t2] = await Promise.all([
        findWorkloadPerMember(projectAId, FIXED_NOW),
        findDependencyBlockingSummary(projectAId, FIXED_NOW),
        findTrendsBuckets(projectAId, 8, FIXED_NOW),
      ]);
      expect(w1).toEqual(w2);
      expect(d1).toEqual(d2);
      expect(t1).toEqual(t2);

      const [o1, o2] = await Promise.all([
        findOverdueTasks(projectAId, FIXED_NOW, 1, 20),
        findOverdueTasks(projectAId, FIXED_NOW, 1, 20),
      ]);
      expect(o1).toEqual(o2);
    });
  });

  describe('SQL Injection Safety', () => {
    it('parameterizes inputs safely and leaves tasks table intact on malformed values', async () => {
      const countBefore = await prisma.task.count();

      // PostgreSQL rejects non-UUID values cleanly via parameterized bind error (never executes SQL)
      await expect(findProjectBasic(';;; DROP TABLE tasks; --')).rejects.toThrow();
      await expect(countTasksByStatus('not-a-uuid')).rejects.toThrow();

      const countAfter = await prisma.task.count();
      expect(countAfter).toBe(countBefore);
    });
  });
});
