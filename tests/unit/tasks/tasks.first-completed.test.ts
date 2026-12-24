/**
 * @file tests/unit/tasks/tasks.first-completed.test.ts
 * @description Real-PostgreSQL tests verifying `tasks.firstCompletedAt` lifecycle invariants
 * introduced in Phase 10 Chunk A (Decision Y, R-01 atomic concurrency guard, R-02 single Date).
 *
 * Matches `tests/unit/notifications/service.test.ts`: executes against real PostgreSQL with
 * zero `vi.mock` of Prisma.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../../../src/core/db/prisma.js';
import { ConflictError } from '../../../src/core/errors/AppError.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import { tasksService, type ServiceContext } from '../../../src/modules/tasks/index.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  cleanupTeams,
  seedTempProject,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Tasks firstCompletedAt lifecycle (Real PostgreSQL)', () => {
  let actor: TempUser;
  let teamId: string;
  let projectId: string;
  let ctx: ServiceContext;
  const serviceCreatedTaskIds: string[] = [];

  beforeAll(async () => {
    actor = await seedTempUser({ globalRole: 'Project Manager' });
    const team = await seedTempTeam(actor.id);
    teamId = team.id;
    const project = await seedTempProject(teamId, actor.id);
    projectId = project.id;
    ctx = {
      actorId: actor.id,
      actorGlobalRole: actor.globalRole,
    };
  }, 60_000);

  afterAll(async () => {
    if (serviceCreatedTaskIds.length > 0) {
      await prisma.task.deleteMany({
        where: { id: { in: serviceCreatedTaskIds } },
      });
      serviceCreatedTaskIds.length = 0;
    }

    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(actor.id);
  }, 30_000);

  async function createViaService(
    status: 'TODO' | 'IN_PROGRESS' | 'DONE',
    title = `FC Test ${status}`,
  ): Promise<string> {
    const dto = await tasksService.create(
      projectId,
      { title, status, priority: 'MEDIUM' },
      ctx,
    );
    serviceCreatedTaskIds.push(dto.id);
    return dto.id;
  }

  async function readTimestamps(taskId: string): Promise<{
    status: string;
    completedAt: Date | null;
    firstCompletedAt: Date | null;
  }> {
    const row = await prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        status: true,
        completedAt: true,
        firstCompletedAt: true,
      },
    });
    return row;
  }

  async function sleepMs(ms: number): Promise<void> {
    await new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  it('1. create with status DONE sets completedAt === firstCompletedAt (single Date, R-02)', async () => {
    const taskId = await createViaService('DONE', 'Create DONE');
    const row = await readTimestamps(taskId);

    expect(row.status).toBe('DONE');
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(row.firstCompletedAt).toBeInstanceOf(Date);
    expect(row.completedAt?.getTime()).toBe(row.firstCompletedAt?.getTime());
  });

  it('2. create with status TODO leaves both completedAt and firstCompletedAt null', async () => {
    const taskId = await createViaService('TODO', 'Create TODO');
    const row = await readTimestamps(taskId);

    expect(row.status).toBe('TODO');
    expect(row.completedAt).toBeNull();
    expect(row.firstCompletedAt).toBeNull();
  });

  it('3. create with status IN_PROGRESS leaves both completedAt and firstCompletedAt null', async () => {
    const taskId = await createViaService('IN_PROGRESS', 'Create IN_PROGRESS');
    const row = await readTimestamps(taskId);

    expect(row.status).toBe('IN_PROGRESS');
    expect(row.completedAt).toBeNull();
    expect(row.firstCompletedAt).toBeNull();
  });

  it('4. update TODO -> DONE sets both completedAt and firstCompletedAt equally', async () => {
    const taskId = await createViaService('TODO', 'Update TODO to DONE');
    await tasksService.update(taskId, { status: 'DONE' }, ctx);
    const row = await readTimestamps(taskId);

    expect(row.status).toBe('DONE');
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(row.firstCompletedAt).toBeInstanceOf(Date);
    expect(row.completedAt?.getTime()).toBe(row.firstCompletedAt?.getTime());
  });

  it('5. update IN_PROGRESS -> DONE sets both completedAt and firstCompletedAt equally', async () => {
    const taskId = await createViaService('IN_PROGRESS', 'Update IN_PROGRESS to DONE');
    await tasksService.update(taskId, { status: 'DONE' }, ctx);
    const row = await readTimestamps(taskId);

    expect(row.status).toBe('DONE');
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(row.firstCompletedAt).toBeInstanceOf(Date);
    expect(row.completedAt?.getTime()).toBe(row.firstCompletedAt?.getTime());
  });

  it('6. update DONE -> IN_PROGRESS (reopen) clears completedAt but preserves firstCompletedAt', async () => {
    const taskId = await createViaService('DONE', 'Update reopen');
    const initial = await readTimestamps(taskId);
    expect(initial.firstCompletedAt).toBeInstanceOf(Date);

    await tasksService.update(taskId, { status: 'IN_PROGRESS' }, ctx);
    const afterReopen = await readTimestamps(taskId);

    expect(afterReopen.status).toBe('IN_PROGRESS');
    expect(afterReopen.completedAt).toBeNull();
    expect(afterReopen.firstCompletedAt?.getTime()).toBe(initial.firstCompletedAt?.getTime());
  });

  it('7. update DONE -> IN_PROGRESS -> DONE refreshes completedAt and preserves original firstCompletedAt', async () => {
    const taskId = await createViaService('DONE', 'Update re-complete');
    const initial = await readTimestamps(taskId);
    expect(initial.firstCompletedAt).toBeInstanceOf(Date);

    await tasksService.update(taskId, { status: 'IN_PROGRESS' }, ctx);
    await sleepMs(15);
    await tasksService.update(taskId, { status: 'DONE' }, ctx);

    const afterRecomplete = await readTimestamps(taskId);
    expect(afterRecomplete.status).toBe('DONE');
    expect(afterRecomplete.completedAt).toBeInstanceOf(Date);
    expect(afterRecomplete.firstCompletedAt?.getTime()).toBe(initial.firstCompletedAt?.getTime());
    expect(afterRecomplete.completedAt!.getTime()).toBeGreaterThan(
      initial.firstCompletedAt!.getTime(),
    );
  });

  it('8. updateStatus TODO -> DONE sets both completedAt and firstCompletedAt equally', async () => {
    const taskId = await createViaService('TODO', 'Status TODO to DONE');
    await tasksService.updateStatus(taskId, 'DONE', ctx);
    const row = await readTimestamps(taskId);

    expect(row.status).toBe('DONE');
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(row.firstCompletedAt).toBeInstanceOf(Date);
    expect(row.completedAt?.getTime()).toBe(row.firstCompletedAt?.getTime());
  });

  it('9. updateStatus DONE -> IN_PROGRESS clears completedAt and preserves firstCompletedAt', async () => {
    const taskId = await createViaService('DONE', 'Status reopen');
    const initial = await readTimestamps(taskId);

    await tasksService.updateStatus(taskId, 'IN_PROGRESS', ctx);
    const afterReopen = await readTimestamps(taskId);

    expect(afterReopen.status).toBe('IN_PROGRESS');
    expect(afterReopen.completedAt).toBeNull();
    expect(afterReopen.firstCompletedAt?.getTime()).toBe(initial.firstCompletedAt?.getTime());
  });

  it('10. updateStatus re-complete refreshes completedAt and preserves original firstCompletedAt', async () => {
    const taskId = await createViaService('DONE', 'Status re-complete');
    const initial = await readTimestamps(taskId);

    await tasksService.updateStatus(taskId, 'IN_PROGRESS', ctx);
    await sleepMs(15);
    await tasksService.updateStatus(taskId, 'DONE', ctx);

    const afterRecomplete = await readTimestamps(taskId);
    expect(afterRecomplete.status).toBe('DONE');
    expect(afterRecomplete.firstCompletedAt?.getTime()).toBe(initial.firstCompletedAt?.getTime());
    expect(afterRecomplete.completedAt!.getTime()).toBeGreaterThan(
      initial.firstCompletedAt!.getTime(),
    );
  });

  it('11. concurrent Promise.all updateStatus(DONE) keeps firstCompletedAt non-null and immutable (R-01)', async () => {
    const taskId = await createViaService('TODO', 'Concurrent DONE race');

    await Promise.all([
      tasksService.updateStatus(taskId, 'DONE', ctx),
      tasksService.updateStatus(taskId, 'DONE', ctx),
    ]);

    const afterRace = await readTimestamps(taskId);
    expect(afterRace.status).toBe('DONE');
    expect(afterRace.firstCompletedAt).toBeInstanceOf(Date);
    expect(afterRace.completedAt).toBeInstanceOf(Date);

    // Subsequent reopen + re-complete must still preserve the race winner's firstCompletedAt.
    await tasksService.updateStatus(taskId, 'TODO', ctx);
    await sleepMs(15);
    await tasksService.updateStatus(taskId, 'DONE', ctx);

    const afterFollowUp = await readTimestamps(taskId);
    expect(afterFollowUp.firstCompletedAt?.getTime()).toBe(afterRace.firstCompletedAt?.getTime());
  });

  it('12. blocked task transition throws 409 and leaves completedAt and firstCompletedAt null', async () => {
    const blocker = await seedTempTask(projectId, actor.id, {
      title: 'Open blocker',
      status: 'TODO',
    });
    const blocked = await seedTempTask(projectId, actor.id, {
      title: 'Blocked target',
      status: 'TODO',
    });

    await prisma.taskDependency.create({
      data: {
        blockingTaskId: blocker.id,
        blockedTaskId: blocked.id,
        type: 'BLOCKS',
      },
    });

    let caught: unknown;
    try {
      await tasksService.updateStatus(blocked.id, 'DONE', ctx);
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConflictError);
    expect((caught as ConflictError).code).toBe(ERROR_CODES.TASK_BLOCKED_BY_DEPENDENCIES);

    const row = await readTimestamps(blocked.id);
    expect(row.status).toBe('TODO');
    expect(row.completedAt).toBeNull();
    expect(row.firstCompletedAt).toBeNull();
  });

  it('13. metadata-only update on DONE task leaves both timestamps unchanged', async () => {
    const taskId = await createViaService('DONE', 'Metadata edit original');
    const initial = await readTimestamps(taskId);

    await sleepMs(15);
    await tasksService.update(taskId, { title: 'Metadata edit updated', priority: 'HIGH' }, ctx);
    const afterEdit = await readTimestamps(taskId);

    expect(afterEdit.status).toBe('DONE');
    expect(afterEdit.completedAt?.getTime()).toBe(initial.completedAt?.getTime());
    expect(afterEdit.firstCompletedAt?.getTime()).toBe(initial.firstCompletedAt?.getTime());
  });

  it('14. calling updateStatus(DONE) on already DONE task is idempotent and preserves firstCompletedAt', async () => {
    const taskId = await createViaService('DONE', 'Idempotent DONE');
    const initial = await readTimestamps(taskId);

    await sleepMs(15);
    await tasksService.updateStatus(taskId, 'DONE', ctx);
    const afterRepeat = await readTimestamps(taskId);

    expect(afterRepeat.status).toBe('DONE');
    expect(afterRepeat.completedAt?.getTime()).toBe(initial.completedAt?.getTime());
    expect(afterRepeat.firstCompletedAt?.getTime()).toBe(initial.firstCompletedAt?.getTime());
  });
});
