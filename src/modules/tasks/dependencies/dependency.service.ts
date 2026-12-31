/**
 * @file src/modules/tasks/dependencies/dependency.service.ts
 * @description Business logic, cycle detection, transactional audit logging, and
 * post-commit realtime event emission for task dependencies.
 *
 * Authorization-free (middleware-first per PM-02): route middleware enforces RBAC and
 * project membership; this layer validates structural invariants (self-ref, missing tasks,
 * cross-project, duplicate, cycle), persists `TaskDependency` + `AuditLog` in a single
 * `prisma.$transaction` (CA-12), and emits `task.updated` after commit (CA-07).
 */

import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/db/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../../core/errors/AppError.js';
import { ERROR_CODES } from '../../../core/errors/codes.js';
import { logger } from '../../../core/logger/index.js';
import { publishRealtime } from '../../../infra/redis/publisher.js';
import {
  REALTIME_EVENTS,
  projectRoom,
  type TaskUpdatedData,
} from '../../../../shared/socket.contract.js';
import { dependenciesRepository, dependenciesTx } from './dependency.repository.js';
import { enqueueProjectEvaluation } from '../../risks/risk.worker.js';
import { isReachable } from './cycle.js';
import { toDependencyDTO, toDependencyListDTO } from './dependency.mapper.js';
import type { DependencyDTO, DependencyListDTO } from './dependency.types.js';
import type { AddDependencyRequest } from './dependency.validation.js';
import type { ServiceContext } from '../tasks.types.js';

/**
 * Best-effort realtime emit. Never throws — logs a warning on failure.
 * The DB commit has already succeeded by the time this is called, so an
 * emit failure must not fail the HTTP response. Matches the pattern in
 * `tasks.service.ts` (Phase 4 Chunk 4B.2).
 */
async function emitBestEffort(
  event: typeof REALTIME_EVENTS.TASK_UPDATED,
  projectId: string,
  actorId: string,
  payload: TaskUpdatedData,
): Promise<void> {
  try {
    await publishRealtime(event, projectId, actorId, payload, [projectRoom(projectId)]);
  } catch (err: unknown) {
    logger.warn({ err, projectId }, 'Realtime emit failed (non-fatal)');
  }
}

/**
 * Lists both directions of a task's dependency graph:
 *   - `blockedBy`: upstream tasks that must complete before this task can
 *   - `blocks`:    downstream tasks that depend on this task
 *
 * Reads via `dependenciesRepository` (Prisma singleton). No audit, no
 * realtime — read-only method.
 *
 * Task existence is verified by `resolveTaskProject` middleware in the
 * route layer; this method includes a defensive existence check so
 * direct service calls (unit tests) also behave correctly.
 */
async function list(taskId: string): Promise<DependencyListDTO> {
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  const [blockedBy, blocks] = await Promise.all([
    dependenciesRepository.listBlockingFor(taskId),
    dependenciesRepository.listBlockedBy(taskId),
  ]);

  return toDependencyListDTO(blockedBy, blocks);
}

/**
 * Adds a dependency: `input.blockingTaskId` blocks `taskId` (the URL task).
 *
 * Validations (in order):
 *   1. Self-reference → 400 SELF_DEPENDENCY_FORBIDDEN
 *   2. Blocking task not found → 404 TASK_NOT_FOUND
 *   3. Blocked task not found → 404 TASK_NOT_FOUND
 *   4. Cross-project → 400 DEPENDENCY_CROSS_PROJECT
 *   5. Duplicate (pre-check + P2002 catch) → 409 DEPENDENCY_ALREADY_EXISTS
 *   6. Cycle → 409 DEPENDENCY_CYCLE_DETECTED
 *
 * Audit: writes one `TaskDependency` CREATE row inside the transaction with
 * correlationId (CA-12).
 *
 * Realtime: emits ONE `task.updated` for the URL (blocked) task after commit.
 * Both tasks are in the same project room; clients invalidate
 * `['tasks', projectId]` by prefix, refreshing both tasks' dependency panels.
 *
 * Cycle detection is BFS via `isReachable(tx, blockedTaskId, blockingTaskId)`.
 * KNOWN LIMITATION: two concurrent `add` requests could both pass cycle
 * detection before either inserts (READ COMMITTED isolation). Race window
 * documented for Phase 13 (SERIALIZABLE or advisory lock candidate).
 */
async function add(
  taskId: string,
  input: AddDependencyRequest,
  ctx: ServiceContext,
): Promise<DependencyDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  if (input.blockingTaskId === taskId) {
    throw new BadRequestError('A task cannot block itself', ERROR_CODES.SELF_DEPENDENCY_FORBIDDEN);
  }

  const { blocking, blocked } = await dependenciesRepository.loadTwoTasks(
    input.blockingTaskId,
    taskId,
  );
  if (!blocking) {
    throw new NotFoundError('Blocking task not found', ERROR_CODES.TASK_NOT_FOUND);
  }
  if (!blocked) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  if (blocking.projectId !== blocked.projectId) {
    throw new BadRequestError(
      'Both tasks must belong to the same project',
      ERROR_CODES.DEPENDENCY_CROSS_PROJECT,
    );
  }

  const existing = await dependenciesRepository.findByPair(input.blockingTaskId, taskId);
  if (existing) {
    throw new ConflictError(
      'This dependency already exists',
      ERROR_CODES.DEPENDENCY_ALREADY_EXISTS,
    );
  }

  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      // Cycle detection inside the transaction so the graph state is
      // consistent with the insert. Adding edge (blocking → blocked)
      // creates a cycle iff blockingTaskId is reachable FROM taskId.
      // i.e., `isReachable(tx, startId=blockedTaskId, targetId=blockingTaskId)`.
      const wouldCycle = await isReachable(tx, taskId, input.blockingTaskId);
      if (wouldCycle) {
        throw new ConflictError(
          'Adding this dependency would create a cycle',
          ERROR_CODES.DEPENDENCY_CYCLE_DETECTED,
        );
      }

      const row = await dependenciesTx.create(tx, {
        blockingTaskId: input.blockingTaskId,
        blockedTaskId: taskId,
      });

      await tx.auditLog.create({
        data: {
          actorId: ctx.actorId,
          entityType: 'TaskDependency',
          entityId: row.id,
          action: 'CREATE',
          oldValues: {} as Prisma.InputJsonObject,
          newValues: {
            blockingTaskId: row.blockingTaskId,
            blockedTaskId: row.blockedTaskId,
            type: row.type,
          } as Prisma.InputJsonObject,
          correlationId,
          projectId: blocked.projectId,
        },
      });

      return row;
    });
  } catch (err: unknown) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError(
        'This dependency already exists',
        ERROR_CODES.DEPENDENCY_ALREADY_EXISTS,
      );
    }
    throw err;
  }

  const reloaded = await dependenciesRepository.findById(created.id);
  if (!reloaded) {
    logger.error({ depId: created.id, correlationId }, 'Created dependency not reloadable');
    throw new ConflictError(
      'Dependency created but could not be loaded',
      ERROR_CODES.DEPENDENCY_NOT_FOUND,
    );
  }

  const payload: TaskUpdatedData = {
    taskId,
    changes: {
      dependencies: {
        action: 'added',
        blockingTaskId: created.blockingTaskId,
        blockedTaskId: created.blockedTaskId,
      },
    },
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_UPDATED, blocked.projectId, ctx.actorId, payload);
  await enqueueProjectEvaluation(blocked.projectId);

  return toDependencyDTO(reloaded);
}

/**
 * Removes a dependency by ID.
 *
 * Validations:
 *   - Dependency not found → 404 DEPENDENCY_NOT_FOUND
 *   - URL taskId is not the blocked side of this dependency →
 *     404 DEPENDENCY_NOT_FOUND (defense in depth — the URL task must be the
 *     dependent; to remove a dependency where the URL task is the blocker,
 *     DELETE via the blocked task's URL instead)
 *
 * Audit: writes one `TaskDependency` DELETE row inside the transaction
 * with correlationId (CA-12).
 *
 * Realtime: emits ONE `task.updated` for the URL task after commit with
 * `dependencies: { action: "removed", dependencyId, ... }` so clients can
 * invalidate their dependency panels.
 */
async function remove(taskId: string, dependencyId: string, ctx: ServiceContext): Promise<void> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const dep = await dependenciesRepository.findById(dependencyId);
  if (!dep) {
    throw new NotFoundError('Dependency not found', ERROR_CODES.DEPENDENCY_NOT_FOUND);
  }

  if (dep.blockedTaskId !== taskId) {
    throw new NotFoundError('Dependency not found', ERROR_CODES.DEPENDENCY_NOT_FOUND);
  }

  const blockedTask = await prisma.task.findUnique({
    where: { id: taskId },
    select: { projectId: true },
  });
  if (!blockedTask) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  await prisma.$transaction(async (tx) => {
    await dependenciesTx.delete(tx, dependencyId);

    await tx.auditLog.create({
      data: {
        actorId: ctx.actorId,
        entityType: 'TaskDependency',
        entityId: dependencyId,
        action: 'DELETE',
        oldValues: {
          blockingTaskId: dep.blockingTaskId,
          blockedTaskId: dep.blockedTaskId,
          type: dep.type,
        } as Prisma.InputJsonObject,
        newValues: {} as Prisma.InputJsonObject,
        correlationId,
        projectId: blockedTask.projectId,
      },
    });
  });

  const payload: TaskUpdatedData = {
    taskId,
    changes: {
      dependencies: {
        action: 'removed',
        dependencyId,
        blockingTaskId: dep.blockingTaskId,
        blockedTaskId: dep.blockedTaskId,
      },
    },
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_UPDATED, blockedTask.projectId, ctx.actorId, payload);
  await enqueueProjectEvaluation(blockedTask.projectId);
}

/**
 * Dependency domain service singleton.
 */
export const dependencyService = {
  list,
  add,
  remove,
};
