/**
 * @file tests/integration/risks/critical-notifications.int.test.ts
 * @description Phase 12.x-BE — Critical risk inbox notification integration tests.
 *
 * Exercises real PostgreSQL + real `processProjectEvaluation` + real `notifyCriticalRisks`.
 * Spies:
 *  - `vi.spyOn(notificationEvents, 'emitNotificationCreated')` for post-commit emit verification
 *  - `vi.spyOn(publisherModule, 'publishRealtime')` to suppress Redis transport in PG-only runs
 *
 * Zero `vi.mock()`, zero `vi.spyOn(prisma.*)` (DEC-12.5-05).
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
  type MockInstance,
} from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import * as notificationEvents from '../../../src/modules/notifications/notifications.events.js';
import * as publisherModule from '../../../src/infra/redis/publisher.js';
import { processProjectEvaluation } from '../../../src/modules/risks/risk.worker.js';
import { PIRAE_SYSTEM_ACTOR_ID } from '../../../src/modules/risks/risk.publisher.js';

const SUFFIX = randomUUID().slice(0, 8);
const T0 = new Date('2026-12-30T12:00:00.000Z');
const T_MINUS_23H = new Date(T0.getTime() - 23 * 60 * 60 * 1000);
const T_MINUS_25H = new Date(T0.getTime() - 25 * 60 * 60 * 1000);

describe('Critical Risk Notifications (Real PostgreSQL, Phase 12.x-BE)', () => {
  let admin: TempUser; // global Administrator, NOT project member (Q1 exclusion)
  let activePm: TempUser; // ProjectMember Manager, active (Q1 recipient)
  let contributor: TempUser; // ProjectMember Contributor (Q1 exclusion)
  let viewer: TempUser; // ProjectMember Viewer (Q1 exclusion)
  let inactivePm: TempUser; // ProjectMember Manager, isActive: false (Q1 exclusion)
  let worker: TempUser; // 40h capacity, assigned 50h task -> Critical WORKLOAD

  let teamId = '';
  let projectId = '';
  let taskId = '';

  const createdUserIds: string[] = [];
  let emitSpy: MockInstance<typeof notificationEvents.emitNotificationCreated>;
  let publishSpy: MockInstance<typeof publisherModule.publishRealtime>;

  beforeAll(async () => {
    admin = await seedTempUser({
      globalRole: 'Administrator',
      email: `crit-ntf-admin-${SUFFIX}@fyp.local`,
    });
    activePm = await seedTempUser({
      globalRole: 'Project Manager',
      email: `crit-ntf-pm-${SUFFIX}@fyp.local`,
    });
    contributor = await seedTempUser({
      globalRole: 'Team Member',
      email: `crit-ntf-contrib-${SUFFIX}@fyp.local`,
    });
    viewer = await seedTempUser({
      globalRole: 'Viewer',
      email: `crit-ntf-viewer-${SUFFIX}@fyp.local`,
    });
    inactivePm = await seedTempUser({
      globalRole: 'Project Manager',
      email: `crit-ntf-inactpm-${SUFFIX}@fyp.local`,
    });
    worker = await seedTempUser({
      globalRole: 'Team Member',
      email: `crit-ntf-worker-${SUFFIX}@fyp.local`,
    });

    createdUserIds.push(admin.id, activePm.id, contributor.id, viewer.id, inactivePm.id, worker.id);

    await prisma.user.update({
      where: { id: worker.id },
      data: { configuredCapacityHours: 40 },
    });
    await prisma.user.update({
      where: { id: inactivePm.id },
      data: { isActive: false },
    });

    const team = await prisma.team.create({
      data: { name: `crit-ntf-team-${SUFFIX}` },
    });
    teamId = team.id;

    const project = await prisma.project.create({
      data: {
        teamId,
        title: `Crit Ntf Project ${SUFFIX}`,
        status: 'Active',
        members: {
          create: [
            { userId: activePm.id, role: 'Manager' },
            { userId: inactivePm.id, role: 'Manager' },
            { userId: contributor.id, role: 'Contributor' },
            { userId: viewer.id, role: 'Viewer' },
            { userId: worker.id, role: 'Contributor' },
          ],
        },
      },
    });
    projectId = project.id;

    // 50h effort against 40h capacity -> 1.25 ratio -> Critical WORKLOAD
    const task = await prisma.task.create({
      data: {
        projectId,
        title: `Crit Ntf Task ${SUFFIX}`,
        status: 'TODO',
        priority: 'MEDIUM',
        estimatedEffort: 50,
        assignees: { create: [{ userId: worker.id }] },
      },
    });
    taskId = task.id;
  }, 120_000);

  beforeEach(async () => {
    // Explicit cleanup required because deleteTempUser soft-deletes users
    // (ON DELETE CASCADE does not fire on soft-delete).
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await prisma.riskAssessment.deleteMany({ where: { projectId } });

    emitSpy = vi.spyOn(notificationEvents, 'emitNotificationCreated').mockResolvedValue(true);
    publishSpy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    if (teamId) {
      await prisma.team.delete({ where: { id: teamId } }).catch(() => undefined);
    }
    for (const id of createdUserIds) {
      await deleteTempUser(id).catch(() => undefined);
    }
  }, 60_000);

  it('Detected Critical WORKLOAD notifies active PM only (Q1)', async () => {
    await processProjectEvaluation(projectId, T0);

    const rows = await prisma.notification.findMany({
      where: { type: 'RISK_CRITICAL', userId: { in: createdUserIds } },
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(activePm.id);
  });

  it('RISK_CRITICAL payload matches contract with top-level projectId', async () => {
    await processProjectEvaluation(projectId, T0);

    const row = await prisma.notification.findFirst({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });

    expect(row).not.toBeNull();
    const payload = row!.payload as Record<string, unknown>;
    expect(payload.projectId).toBe(projectId);
    expect(payload.projectTitle).toBe(`Crit Ntf Project ${SUFFIX}`);
    expect(typeof payload.riskId).toBe('string');
    expect(payload.riskType).toBe('WORKLOAD');
    expect(payload.severity).toBe('Critical');
    expect(typeof payload.reason).toBe('string');
    expect(payload.trigger).toBe('detected');
    expect(payload.actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
    expect(payload.actorName).toBe('PIRAE');
    expect(payload.priorSeverity).toBeUndefined();
  });

  it('Non-Critical risks (High/Medium/Low) do not create RISK_CRITICAL notifications', async () => {
    await prisma.task.update({
      where: { id: taskId },
      data: { estimatedEffort: 30 },
    });

    try {
      await processProjectEvaluation(projectId, T0);

      const rows = await prisma.notification.findMany({
        where: { type: 'RISK_CRITICAL', userId: { in: createdUserIds } },
      });
      expect(rows).toHaveLength(0);
    } finally {
      await prisma.task.update({
        where: { id: taskId },
        data: { estimatedEffort: 50 },
      });
    }
  });

  it('24h cooldown (Q2): suppresses duplicate within 24h and fires after 24h', async () => {
    // First eval creates initial RISK_CRITICAL row
    await processProjectEvaluation(projectId, T0);
    expect(
      await prisma.notification.count({
        where: { type: 'RISK_CRITICAL', userId: activePm.id },
      }),
    ).toBe(1);

    // Backdate row deterministically to T0 - 23h (inside 24h window)
    await prisma.notification.updateMany({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
      data: { createdAt: T_MINUS_23H },
    });

    // Force a High -> Critical escalation on the existing Open risk
    await prisma.riskAssessment.updateMany({
      where: { projectId, status: 'Open' },
      data: { severity: 'High', riskScore: 60 },
    });

    await processProjectEvaluation(projectId, T0);
    expect(
      await prisma.notification.count({
        where: { type: 'RISK_CRITICAL', userId: activePm.id },
      }),
    ).toBe(1);

    // Backdate row deterministically to T0 - 25h (outside 24h window)
    await prisma.notification.updateMany({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
      data: { createdAt: T_MINUS_25H },
    });

    // Force another High -> Critical escalation
    await prisma.riskAssessment.updateMany({
      where: { projectId, status: 'Open' },
      data: { severity: 'High', riskScore: 60 },
    });

    await processProjectEvaluation(projectId, T0);
    expect(
      await prisma.notification.count({
        where: { type: 'RISK_CRITICAL', userId: activePm.id },
      }),
    ).toBe(2);
  });

  it('Escalated High->Critical payload includes trigger:"escalated" and priorSeverity', async () => {
    await processProjectEvaluation(projectId, T0);

    await prisma.riskAssessment.updateMany({
      where: { projectId, status: 'Open' },
      data: { severity: 'High', riskScore: 60 },
    });
    await prisma.notification.deleteMany({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });

    await processProjectEvaluation(projectId, T0);

    const rows = await prisma.notification.findMany({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });
    expect(rows).toHaveLength(1);
    const payload = rows[0]!.payload as Record<string, unknown>;
    expect(payload.trigger).toBe('escalated');
    expect(payload.priorSeverity).toBe('High');
    expect(payload.riskType).toBe('WORKLOAD');
  });

  it('Critical->Critical score delta (|Δscore| >= 5) does not re-notify', async () => {
    await processProjectEvaluation(projectId, T0);

    // Clear notification so we verify trigger filtering (not cooldown)
    await prisma.notification.deleteMany({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });
    await prisma.riskAssessment.updateMany({
      where: { projectId, status: 'Open' },
      data: { severity: 'Critical', riskScore: 70 },
    });

    await processProjectEvaluation(projectId, T0);

    const rows = await prisma.notification.findMany({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });
    expect(rows).toHaveLength(0);
  });

  it('Unchanged re-evaluation produces zero new notifications', async () => {
    await processProjectEvaluation(projectId, T0);
    const afterFirst = await prisma.notification.count({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });
    expect(afterFirst).toBe(1);

    await processProjectEvaluation(projectId, new Date(T0.getTime() + 60 * 60 * 1000));
    const afterSecond = await prisma.notification.count({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });
    expect(afterSecond).toBe(afterFirst);
  });

  it('Post-commit emitNotificationCreated called with PIRAE_SYSTEM_ACTOR_ID and projectId', async () => {
    await processProjectEvaluation(projectId, T0);

    expect(publishSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledTimes(1);

    const persisted = await prisma.notification.findFirst({
      where: { type: 'RISK_CRITICAL', userId: activePm.id },
    });
    const call = emitSpy.mock.calls[0]?.[0];
    expect(call?.notificationId).toBe(persisted?.id);
    expect(call?.userId).toBe(activePm.id);
    expect(call?.actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
    expect(call?.projectId).toBe(projectId);
    expect(call?.type).toBe('RISK_CRITICAL');
  });

  it('Best-effort: notification emit failure does not fail processProjectEvaluation', async () => {
    emitSpy.mockRejectedValueOnce(new Error('Simulated Redis outage'));

    await expect(processProjectEvaluation(projectId, T0)).resolves.toBeUndefined();
  });

  it('E-035: zero audit_logs writes during Critical risk notification dispatch', async () => {
    const before = await prisma.auditLog.count();
    await processProjectEvaluation(projectId, T0);
    const after = await prisma.auditLog.count();

    expect(after).toBe(before);
  });

  it('DC-08: zero operational table mutations beyond risk_assessments and notifications', async () => {
    const [tasksBefore, projectsBefore, usersBefore] = await Promise.all([
      prisma.task.count({ where: { projectId } }),
      prisma.project.count({ where: { id: projectId } }),
      prisma.user.count({ where: { id: { in: createdUserIds } } }),
    ]);

    await processProjectEvaluation(projectId, T0);

    const [tasksAfter, projectsAfter, usersAfter] = await Promise.all([
      prisma.task.count({ where: { projectId } }),
      prisma.project.count({ where: { id: projectId } }),
      prisma.user.count({ where: { id: { in: createdUserIds } } }),
    ]);

    expect(tasksAfter).toBe(tasksBefore);
    expect(projectsAfter).toBe(projectsBefore);
    expect(usersAfter).toBe(usersBefore);
  });
});
