/**
 * @file tests/helpers/analytics-test-helpers.ts
 * @description Real-PostgreSQL fixture and FK-safe cleanup helpers for Phase 10
 * Chunk D HTTP integration tests (`tests/api/analytics.api.test.ts`).
 *
 * Design notes:
 * - B3: `inProgressCritical.dueDate` is set to `now + 2d` (future) so exactly 2 tasks
 *   are overdue (`inProgressOverdue` and `todoMedium`).
 * - B4: All 3 projects (A, B, C) are created via raw `prisma.project.create` — NOT
 *   `seedTempProject` — so Projects B and C have zero members (admin accesses via
 *   `requireProjectMember` bypass).
 * - B5: Users are soft-deleted via `deleteTempUser` because `audit_logs.actor_id`
 *   uses `ON DELETE SET NULL`, which hits the append-only `audit_logs_no_update` trigger.
 * - LINT: Does NOT import or re-export `bearer` (test file imports `bearer` directly
 *   from `./auth-test-helpers.js`).
 */

import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../../src/core/db/prisma.js';
import { deleteTempUser } from './auth-test-helpers.js';

const BCRYPT_COST = 12;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

export interface AnalyticsFixture {
  adminId: string;
  pm1Id: string; // PM global, Project A Manager
  pm2Id: string; // PM global, Project A Contributor
  tm1Id: string; // TM global, Project A Contributor
  tm2Id: string; // TM global, Project A Viewer
  viewerId: string; // Viewer global, Project A Viewer

  adminEmail: string;
  pm1Email: string;
  pm2Email: string;
  tm1Email: string;
  tm2Email: string;
  viewerEmail: string;

  teamId: string;
  projectAId: string; // Rich fixture (6 members, 8 tasks, 3 deps, 3 risks)
  projectBId: string; // Empty (no members, no data) — B4 fix
  projectCId: string; // Non-member test (no members, no data) — B4 fix

  taskIds: {
    doneHigh: string;
    doneLow: string;
    doneReopened: string; // firstCompletedAt=20d ago, completedAt=2d ago (Decision Y)
    inProgressCritical: string; // B3 fix: dueDate = now+2d (NOT overdue)
    inProgressOverdue: string; // dueDate=now-3d (overdue)
    todoLow: string; // dueDate=now+5d (future)
    todoMedium: string; // dueDate=now-2d (overdue)
    multiAssignee: string; // tm1+tm2 (Decision O test)
  };

  depIds: {
    open: string;
    blockingDone: string;
    blockedDone: string;
  };

  riskIds: {
    openHighWorkload: string;
    openCriticalPriority: string;
    resolvedMediumDelay: string;
  };
}

/**
 * Seeds an isolated analytics test fixture in PostgreSQL with a unique UUID suffix.
 */
export async function createAnalyticsFixture(): Promise<AnalyticsFixture> {
  const suffix = randomUUID().slice(0, 8);
  const now = new Date();
  const daysFromNow = (days: number): Date =>
    new Date(now.getTime() + days * MS_PER_DAY);
  const hoursAgo = (hours: number): Date =>
    new Date(now.getTime() - hours * MS_PER_HOUR);

  const passwordHash = await bcrypt.hash('Test@1234', BCRYPT_COST);

  // 1. Create 6 isolated users across global roles
  const [admin, pm1, pm2, tm1, tm2, viewer] = await Promise.all([
    prisma.user.create({
      data: {
        email: `an-d-admin-${suffix}@fyp.local`,
        passwordHash,
        fullName: `Analytics Admin ${suffix}`,
        globalRole: 'Administrator',
        configuredCapacityHours: 40,
        isActive: true,
      },
    }),
    prisma.user.create({
      data: {
        email: `an-d-pm1-${suffix}@fyp.local`,
        passwordHash,
        fullName: `Analytics PM1 ${suffix}`,
        globalRole: 'Project Manager',
        configuredCapacityHours: 40,
        isActive: true,
      },
    }),
    prisma.user.create({
      data: {
        email: `an-d-pm2-${suffix}@fyp.local`,
        passwordHash,
        fullName: `Analytics PM2 ${suffix}`,
        globalRole: 'Project Manager',
        configuredCapacityHours: 40,
        isActive: true,
      },
    }),
    prisma.user.create({
      data: {
        email: `an-d-tm1-${suffix}@fyp.local`,
        passwordHash,
        fullName: `Analytics TM1 ${suffix}`,
        globalRole: 'Team Member',
        configuredCapacityHours: 40,
        isActive: true,
      },
    }),
    prisma.user.create({
      data: {
        email: `an-d-tm2-${suffix}@fyp.local`,
        passwordHash,
        fullName: `Analytics TM2 ${suffix}`,
        globalRole: 'Team Member',
        configuredCapacityHours: 40,
        isActive: true,
      },
    }),
    prisma.user.create({
      data: {
        email: `an-d-viewer-${suffix}@fyp.local`,
        passwordHash,
        fullName: `Analytics Viewer ${suffix}`,
        globalRole: 'Viewer',
        configuredCapacityHours: 40,
        isActive: true,
      },
    }),
  ]);

  // 2. Create 1 team with all 6 users as members
  const team = await prisma.team.create({
    data: {
      name: `Analytics D Team ${suffix}`,
      members: {
        create: [
          { userId: admin.id, role: 'Admin-Assigned', assignedBy: admin.id },
          { userId: pm1.id, role: 'Member', assignedBy: admin.id },
          { userId: pm2.id, role: 'Member', assignedBy: admin.id },
          { userId: tm1.id, role: 'Member', assignedBy: admin.id },
          { userId: tm2.id, role: 'Member', assignedBy: admin.id },
          { userId: viewer.id, role: 'Member', assignedBy: admin.id },
        ],
      },
    },
  });

  // 3. Create 3 projects via raw prisma.project.create (B4 fix — no auto-enrolling admin)
  const projectA = await prisma.project.create({
    data: {
      teamId: team.id,
      title: `analytics-test-A-${suffix}`,
      status: 'Active',
      priority: 'HIGH',
      members: {
        create: [
          { userId: admin.id, role: 'Manager' },
          { userId: pm1.id, role: 'Manager' },
          { userId: pm2.id, role: 'Contributor' },
          { userId: tm1.id, role: 'Contributor' },
          { userId: tm2.id, role: 'Viewer' },
          { userId: viewer.id, role: 'Viewer' },
        ],
      },
    },
  });

  const projectB = await prisma.project.create({
    data: {
      teamId: team.id,
      title: `analytics-test-B-${suffix}`,
      status: 'Active',
      priority: 'MEDIUM',
    },
  });

  const projectC = await prisma.project.create({
    data: {
      teamId: team.id,
      title: `analytics-test-C-${suffix}`,
      status: 'Active',
      priority: 'MEDIUM',
    },
  });

  // 4. Create 8 tasks in Project A (B3 fix: inProgressCritical dueDate = now + 2d)
  const [
    doneHigh,
    doneLow,
    doneReopened,
    inProgressCritical,
    inProgressOverdue,
    todoLow,
    todoMedium,
    multiAssignee,
  ] = await Promise.all([
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_doneHigh ${suffix}`,
        status: 'DONE',
        priority: 'HIGH',
        estimatedEffort: 8,
        dueDate: daysFromNow(-10),
        firstCompletedAt: daysFromNow(-10),
        completedAt: daysFromNow(-10),
        createdAt: daysFromNow(-12),
        assignees: { create: [{ userId: admin.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_doneLow ${suffix}`,
        status: 'DONE',
        priority: 'LOW',
        estimatedEffort: 2,
        dueDate: daysFromNow(-5),
        firstCompletedAt: daysFromNow(-5),
        completedAt: daysFromNow(-5),
        createdAt: daysFromNow(-7),
        assignees: { create: [{ userId: admin.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_doneReopened ${suffix}`,
        status: 'DONE',
        priority: 'MEDIUM',
        estimatedEffort: 3,
        dueDate: daysFromNow(-20),
        firstCompletedAt: daysFromNow(-20),
        completedAt: daysFromNow(-2),
        createdAt: daysFromNow(-22),
        assignees: { create: [{ userId: admin.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_inProgressCritical ${suffix}`,
        status: 'IN_PROGRESS',
        priority: 'CRITICAL',
        estimatedEffort: 12,
        dueDate: daysFromNow(2), // B3 fix: future due date — NOT overdue
        createdAt: daysFromNow(-4),
        assignees: { create: [{ userId: admin.id }, { userId: pm1.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_inProgressOverdue ${suffix}`,
        status: 'IN_PROGRESS',
        priority: 'MEDIUM',
        estimatedEffort: 5,
        dueDate: daysFromNow(-3),
        createdAt: daysFromNow(-6),
        assignees: { create: [{ userId: tm1.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_todoLow ${suffix}`,
        status: 'TODO',
        priority: 'LOW',
        estimatedEffort: 4,
        dueDate: daysFromNow(5),
        createdAt: daysFromNow(-3),
        assignees: { create: [{ userId: tm1.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_todoMedium ${suffix}`,
        status: 'TODO',
        priority: 'MEDIUM',
        estimatedEffort: 6,
        dueDate: daysFromNow(-2),
        createdAt: daysFromNow(-5),
        assignees: { create: [{ userId: tm2.id }] },
      },
    }),
    prisma.task.create({
      data: {
        projectId: projectA.id,
        title: `T_multiAssignee ${suffix}`,
        status: 'TODO',
        priority: 'HIGH',
        estimatedEffort: 10,
        dueDate: daysFromNow(7),
        createdAt: daysFromNow(-3),
        assignees: { create: [{ userId: tm1.id }, { userId: tm2.id }] },
      },
    }),
  ]);

  // 5. Create 3 dependencies in Project A (all created 48h ago)
  const edgeCreatedAt = hoursAgo(48);
  const [depOpen, depBlockingDone, depBlockedDone] = await Promise.all([
    prisma.taskDependency.create({
      data: {
        blockingTaskId: inProgressCritical.id,
        blockedTaskId: todoMedium.id,
        type: 'BLOCKS',
        createdAt: edgeCreatedAt,
      },
    }),
    prisma.taskDependency.create({
      data: {
        blockingTaskId: doneHigh.id,
        blockedTaskId: todoLow.id,
        type: 'BLOCKS',
        createdAt: edgeCreatedAt,
      },
    }),
    prisma.taskDependency.create({
      data: {
        blockingTaskId: inProgressCritical.id,
        blockedTaskId: doneLow.id,
        type: 'BLOCKS',
        createdAt: edgeCreatedAt,
      },
    }),
  ]);

  // 6. Create 3 risk assessments in Project A (distinct targetKey per idx_risk_open_unique)
  const [openHighWorkload, openCriticalPriority, resolvedMediumDelay] =
    await Promise.all([
      prisma.riskAssessment.create({
        data: {
          projectId: projectA.id,
          riskType: 'WORKLOAD',
          severity: 'High',
          status: 'Open',
          targetKey: `fixture-${suffix}-workload`,
          generatedAt: daysFromNow(-3),
          riskScore: 80,
          reason: 'Test',
          recommendation: 'Test',
        },
      }),
      prisma.riskAssessment.create({
        data: {
          projectId: projectA.id,
          riskType: 'PRIORITY',
          severity: 'Critical',
          status: 'Open',
          targetKey: `fixture-${suffix}-priority`,
          generatedAt: daysFromNow(-1),
          riskScore: 90,
          reason: 'Test',
          recommendation: 'Test',
        },
      }),
      prisma.riskAssessment.create({
        data: {
          projectId: projectA.id,
          riskType: 'DELAY',
          severity: 'Medium',
          status: 'Resolved',
          targetKey: `fixture-${suffix}-delay`,
          generatedAt: daysFromNow(-10),
          resolvedAt: daysFromNow(-4),
          riskScore: 55,
          reason: 'Test',
          recommendation: 'Test',
        },
      }),
    ]);

  return {
    adminId: admin.id,
    pm1Id: pm1.id,
    pm2Id: pm2.id,
    tm1Id: tm1.id,
    tm2Id: tm2.id,
    viewerId: viewer.id,

    adminEmail: admin.email,
    pm1Email: pm1.email,
    pm2Email: pm2.email,
    tm1Email: tm1.email,
    tm2Email: tm2.email,
    viewerEmail: viewer.email,

    teamId: team.id,
    projectAId: projectA.id,
    projectBId: projectB.id,
    projectCId: projectC.id,

    taskIds: {
      doneHigh: doneHigh.id,
      doneLow: doneLow.id,
      doneReopened: doneReopened.id,
      inProgressCritical: inProgressCritical.id,
      inProgressOverdue: inProgressOverdue.id,
      todoLow: todoLow.id,
      todoMedium: todoMedium.id,
      multiAssignee: multiAssignee.id,
    },

    depIds: {
      open: depOpen.id,
      blockingDone: depBlockingDone.id,
      blockedDone: depBlockedDone.id,
    },

    riskIds: {
      openHighWorkload: openHighWorkload.id,
      openCriticalPriority: openCriticalPriority.id,
      resolvedMediumDelay: resolvedMediumDelay.id,
    },
  };
}

/**
 * FK-safe cleanup for `AnalyticsFixture`. Soft-deletes users via `deleteTempUser` (B5 fix).
 */
export async function cleanupAnalyticsFixture(
  fixture: AnalyticsFixture,
): Promise<void> {
  const taskIdList = Object.values(fixture.taskIds);
  const projectIdList = [
    fixture.projectAId,
    fixture.projectBId,
    fixture.projectCId,
  ];

  // Delete projects/tasks/deps/risks/teamMembers/team via deleteMany (safe)
  await prisma.taskDependency.deleteMany({
    where: {
      OR: [
        { blockedTaskId: { in: taskIdList } },
        { blockingTaskId: { in: taskIdList } },
      ],
    },
  });
  await prisma.taskAssignee.deleteMany({
    where: { taskId: { in: taskIdList } },
  });
  await prisma.riskAssessment.deleteMany({
    where: { projectId: { in: projectIdList } },
  });
  await prisma.task.deleteMany({ where: { projectId: fixture.projectAId } });
  await prisma.projectMember.deleteMany({
    where: { projectId: { in: projectIdList } },
  });
  await prisma.project.deleteMany({ where: { id: { in: projectIdList } } });
  await prisma.teamMember.deleteMany({ where: { teamId: fixture.teamId } });
  await prisma.team.deleteMany({ where: { id: fixture.teamId } });

  // B5 fix: Users — SOFT DELETE via helper (audit_logs trigger blocks hard delete)
  const userIds = [
    fixture.adminId,
    fixture.pm1Id,
    fixture.pm2Id,
    fixture.tm1Id,
    fixture.tm2Id,
    fixture.viewerId,
  ];
  for (const userId of userIds) {
    await deleteTempUser(userId);
  }
}
