/**
 * @file tests/integration/risks/producer-hooks.int.test.ts
 * @description Producer hook integration tests for Phase 12.5 (post-commit enqueueProjectEvaluation).
 *
 * Verifies all 12 producer mutation sites across 4 services:
 *  - tasks.service.ts (6 sites + 2 no-op guards)
 *  - dependency.service.ts (2 sites)
 *  - projects.service.ts (3 sites + 1 roleChanged no-op guard)
 *  - auth.service.ts (1 capacity site — non-Archived multi-project fan-out + unchanged guard)
 * Plus:
 *  - DEC-12.5-01 best-effort non-throwing behavior when BullMQ queue.add rejects
 *  - DEC-12.5-06 test-mode debug logging when piraeQueue === null
 *
 * Uses module-namespace spy on `riskWorker.enqueueProjectEvaluation` (DEC-12.5-05).
 * Zero `vi.mock()`, zero `vi.spyOn(prisma.*)` calls.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { prisma } from '../../../src/core/db/prisma.js';
import { logger } from '../../../src/core/logger/index.js';
import * as bullmqModule from '../../../src/infra/redis/bullmq.js';
import {
  seedTempUser,
  deleteTempUser,
  type TempUser,
} from '../../helpers/auth-test-helpers.js';
import * as riskWorker from '../../../src/modules/risks/risk.worker.js';
import { tasksService } from '../../../src/modules/tasks/tasks.service.js';
import { dependencyService } from '../../../src/modules/tasks/dependencies/dependency.service.js';
import { projectsService } from '../../../src/modules/projects/projects.service.js';
import { authService } from '../../../src/modules/auth/auth.service.js';

const SUFFIX = randomUUID().slice(0, 8);

describe('Phase 12.5 — PIRAE Producer Hooks', () => {
  let admin: TempUser;
  let pm: TempUser;
  let dev: TempUser;
  let extraUser: TempUser;

  let teamId = '';
  let projectAId = '';
  let projectBId = '';
  let archivedProjectId = '';

  let adminCtx: { actorId: string; actorGlobalRole: string; correlationId: string };
  let pmCtx: { actorId: string; actorGlobalRole: string; correlationId: string };

  function spyEnqueue() {
    return vi.spyOn(riskWorker, 'enqueueProjectEvaluation').mockResolvedValue(undefined);
  }

  async function seedTask(
    projectId: string,
    title: string,
    assigneeIds: string[] = [],
  ): Promise<string> {
    const created = await prisma.task.create({
      data: {
        projectId,
        title,
        status: 'TODO',
        priority: 'MEDIUM',
        estimatedEffort: 8,
        subtasks: [],
        ...(assigneeIds.length > 0
          ? {
              assignees: {
                create: assigneeIds.map((userId) => ({ userId })),
              },
            }
          : {}),
      },
      select: { id: true },
    });
    return created.id;
  }

  beforeAll(async () => {
    [admin, pm, dev, extraUser] = await Promise.all([
      seedTempUser({ globalRole: 'Administrator' }),
      seedTempUser({ globalRole: 'Project Manager' }),
      seedTempUser({ globalRole: 'Team Member' }),
      seedTempUser({ globalRole: 'Team Member' }),
    ]);

    adminCtx = {
      actorId: admin.id,
      actorGlobalRole: 'Administrator',
      correlationId: randomUUID(),
    };
    pmCtx = {
      actorId: pm.id,
      actorGlobalRole: 'Project Manager',
      correlationId: randomUUID(),
    };

    const team = await prisma.team.create({
      data: {
        name: `p12-5-hooks-${SUFFIX}`,
        description: 'Phase 12.5 producer hooks test team',
      },
      select: { id: true },
    });
    teamId = team.id;

    const [projA, projB, projArchived] = await Promise.all([
      prisma.project.create({
        data: {
          teamId,
          title: `P12.5 Project A ${SUFFIX}`,
          status: 'Active',
          priority: 'HIGH',
        },
        select: { id: true },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `P12.5 Project B ${SUFFIX}`,
          status: 'OnHold',
          priority: 'MEDIUM',
        },
        select: { id: true },
      }),
      prisma.project.create({
        data: {
          teamId,
          title: `P12.5 Archived ${SUFFIX}`,
          status: 'Archived',
          priority: 'LOW',
        },
        select: { id: true },
      }),
    ]);

    projectAId = projA.id;
    projectBId = projB.id;
    archivedProjectId = projArchived.id;

    await prisma.projectMember.createMany({
      data: [
        { projectId: projectAId, userId: pm.id, role: 'Manager' },
        { projectId: projectAId, userId: dev.id, role: 'Contributor' },
        { projectId: projectBId, userId: pm.id, role: 'Manager' },
        { projectId: archivedProjectId, userId: pm.id, role: 'Manager' },
      ],
    });
  });

  afterEach(async () => {
    riskWorker.__setPiraeWorkerForceStartForTest(null);
    await riskWorker.stopPiraeWorker();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await bullmqModule.closeBullmqConnection();
    if (teamId) {
      await prisma.team.deleteMany({ where: { id: teamId } });
    }
    await Promise.all([
      deleteTempUser(admin.id),
      deleteTempUser(pm.id),
      deleteTempUser(dev.id),
      deleteTempUser(extraUser.id),
    ]);
  });

  // ---------------------------------------------------------------------------
  // tasks.service.ts (6 sites + 2 no-op guards)
  // ---------------------------------------------------------------------------

  it('tasksService.create enqueues evaluation once with projectId', async () => {
    const spy = spyEnqueue();

    const created = await tasksService.create(
      projectAId,
      {
        title: `Hook Create ${SUFFIX}`,
        status: 'TODO',
        priority: 'HIGH',
        estimatedEffort: 12,
        assigneeIds: [dev.id],
      },
      adminCtx,
    );

    expect(created.projectId).toBe(projectAId);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('tasksService.update enqueues evaluation when fields change', async () => {
    const taskId = await seedTask(projectAId, `Hook Update ${SUFFIX}`);
    const spy = spyEnqueue();

    const updated = await tasksService.update(
      taskId,
      { title: `Hook Update Renamed ${SUFFIX}`, estimatedEffort: 24 },
      pmCtx,
    );

    expect(updated.projectId).toBe(projectAId);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('tasksService.update no-op does NOT enqueue evaluation', async () => {
    const title = `Hook Update NoOp ${SUFFIX}`;
    const taskId = await seedTask(projectAId, title);
    const spy = spyEnqueue();

    await tasksService.update(taskId, { title, priority: 'MEDIUM' }, pmCtx);

    expect(spy).not.toHaveBeenCalled();
  });

  it('tasksService.delete enqueues evaluation with deleted task projectId', async () => {
    const taskId = await seedTask(projectAId, `Hook Delete ${SUFFIX}`, [dev.id]);
    const spy = spyEnqueue();

    await tasksService.delete(taskId, pmCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('tasksService.updateStatus enqueues evaluation when status changes', async () => {
    const taskId = await seedTask(projectAId, `Hook Status ${SUFFIX}`);
    const spy = spyEnqueue();

    await tasksService.updateStatus(taskId, 'IN_PROGRESS', pmCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('tasksService.updateStatus no-op (same status) does NOT enqueue evaluation', async () => {
    const taskId = await seedTask(projectAId, `Hook Status NoOp ${SUFFIX}`);
    const spy = spyEnqueue();

    await tasksService.updateStatus(taskId, 'TODO', pmCtx);

    expect(spy).not.toHaveBeenCalled();
  });

  it('tasksService.assign enqueues evaluation with projectId', async () => {
    const taskId = await seedTask(projectAId, `Hook Assign ${SUFFIX}`);
    const spy = spyEnqueue();

    await tasksService.assign(taskId, dev.id, pmCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('tasksService.unassign enqueues evaluation with projectId', async () => {
    const taskId = await seedTask(projectAId, `Hook Unassign ${SUFFIX}`, [dev.id]);
    const spy = spyEnqueue();

    await tasksService.unassign(taskId, dev.id, pmCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  // ---------------------------------------------------------------------------
  // dependency.service.ts (2 sites)
  // ---------------------------------------------------------------------------

  it('dependencyService.add enqueues evaluation with blocked task projectId', async () => {
    const blockerId = await seedTask(projectAId, `Hook Blocker ${SUFFIX}`);
    const blockedId = await seedTask(projectAId, `Hook Blocked ${SUFFIX}`);
    const spy = spyEnqueue();

    await dependencyService.add(blockedId, { blockingTaskId: blockerId }, pmCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('dependencyService.remove enqueues evaluation with blocked task projectId', async () => {
    const blockerId = await seedTask(projectAId, `Hook Rm Blocker ${SUFFIX}`);
    const blockedId = await seedTask(projectAId, `Hook Rm Blocked ${SUFFIX}`);
    const dep = await prisma.taskDependency.create({
      data: { blockingTaskId: blockerId, blockedTaskId: blockedId },
      select: { id: true },
    });
    const spy = spyEnqueue();

    await dependencyService.remove(blockedId, dep.id, pmCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  // ---------------------------------------------------------------------------
  // projects.service.ts (3 sites + 1 no-op guard)
  // ---------------------------------------------------------------------------

  it('projectsService.addMember enqueues evaluation with projectId', async () => {
    const spy = spyEnqueue();

    await projectsService.addMember(
      projectAId,
      { userId: extraUser.id, role: 'Viewer' },
      adminCtx,
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('projectsService.updateMemberRole enqueues evaluation when role changes', async () => {
    const spy = spyEnqueue();

    await projectsService.updateMemberRole(
      projectAId,
      extraUser.id,
      { role: 'Contributor' },
      adminCtx,
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  it('projectsService.updateMemberRole no-op (same role) does NOT enqueue evaluation', async () => {
    const spy = spyEnqueue();

    await projectsService.updateMemberRole(
      projectAId,
      extraUser.id,
      { role: 'Contributor' },
      adminCtx,
    );

    expect(spy).not.toHaveBeenCalled();
  });

  it('projectsService.removeMember enqueues evaluation with projectId', async () => {
    const spy = spyEnqueue();

    await projectsService.removeMember(projectAId, extraUser.id, adminCtx);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(projectAId);
  });

  // ---------------------------------------------------------------------------
  // auth.service.ts (1 capacity site — multi-project fan-out + unchanged guard)
  // ---------------------------------------------------------------------------

  it('authService.updateProfile enqueues each non-Archived project when capacity changes', async () => {
    const spy = spyEnqueue();

    const updated = await authService.updateProfile(
      pm.id,
      { configuredCapacityHours: 32 },
      { correlationId: randomUUID() },
    );

    expect(updated.configuredCapacityHours).toBe(32);
    expect(spy).toHaveBeenCalledTimes(2);
    const calledProjectIds = spy.mock.calls.map((c) => c[0]).sort();
    expect(calledProjectIds).toEqual([projectAId, projectBId].sort());
    expect(calledProjectIds).not.toContain(archivedProjectId);
  });

  it('authService.updateProfile does NOT enqueue when capacity is unchanged or omitted', async () => {
    const spy = spyEnqueue();

    await authService.updateProfile(
      pm.id,
      { fullName: `PM Renamed ${SUFFIX}` },
      { correlationId: randomUUID() },
    );
    await authService.updateProfile(
      pm.id,
      { configuredCapacityHours: 32 },
      { correlationId: randomUUID() },
    );

    expect(spy).not.toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------------
  // Best-effort resilience (DEC-12.5-01) & test-mode null queue guard (DEC-12.5-06)
  // ---------------------------------------------------------------------------

  it('DEC-12.5-01: task mutation still succeeds and warns when BullMQ queue.add rejects', async () => {
    riskWorker.__setPiraeWorkerForceStartForTest(true);
    await riskWorker.startPiraeWorker();

    const addSpy = vi
      .spyOn(Queue.prototype, 'add')
      .mockRejectedValueOnce(new Error('Simulated BullMQ failure'));
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const created = await tasksService.create(
      projectAId,
      {
        title: `Hook Resilience ${SUFFIX}`,
        status: 'TODO',
        priority: 'LOW',
        estimatedEffort: 4,
      },
      adminCtx,
    );

    expect(created.projectId).toBe(projectAId);
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: projectAId }),
      'PIRAE evaluate:project enqueue failed (non-fatal)',
    );
  });

  it('DEC-12.5-06: enqueueProjectEvaluation logs debug (not warn) when piraeQueue is null in test mode', async () => {
    const debugSpy = vi.spyOn(logger, 'debug').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    await expect(riskWorker.enqueueProjectEvaluation(projectAId)).resolves.toBeUndefined();

    expect(debugSpy).toHaveBeenCalledWith(
      { projectId: projectAId },
      'PIRAE queue not initialized; skipping evaluate:project enqueue (test mode)',
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
