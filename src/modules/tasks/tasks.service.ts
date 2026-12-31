/**
 * @file src/modules/tasks/tasks.service.ts
 * @description Business logic, transactional orchestration, audit logging, and post-commit
 * realtime event emission for Tasks, TaskAssignees, and Subtasks.
 *
 * ARCHITECTURAL DESIGN:
 * - Sprint 6 scope: Task CRUD, Kanban status transitions, assignees, JSONB subtasks, and
 *   audit history. No dependency CRUD and no DONE-transition blocker gate (deferred to Sprint 7).
 * - Authorization-free: all RBAC and project membership checks are enforced upstream by Express
 *   middleware (`resolveTaskProject`, `requireProjectMember`, `authorize`). The service reads
 *   `ctx.actorId` solely for audit provenance and realtime actor attribution.
 * - Audit-in-tx: every mutation executes inside `prisma.$transaction` and writes an append-only
 *   `audit_logs` row via `tx.auditLog.create` with `correlationId` (matching `projects.service.ts`).
 * - Realtime-after-commit: every mutation emits its frozen SRS §7.2 event AFTER the transaction
 *   commits via best-effort `emitBestEffort` (never inside the transaction, never throwing).
 * - Deferred Sprint 7 additions: dependency-blocker gate (`assertCanTransitionToDone`) in
 *   `updateStatus` and `update`.
 *
 * LOCKED DECISIONS (Phase 4):
 * - D1: `updateStatus` permits all transitions in Sprint 6 (no DONE gate).
 * - D2: `updateSubtask` is an approved additive endpoint (OpenAPI patch in Chunk 4C).
 * - D3: `TaskDTO` includes `startDate`, `completedAt`, and `updatedAt` via `toTaskDTO()`.
 * - A1: `delete` performs a hard delete (`tasksTx.delete`); `task_assignees` cascade.
 * - A2: `estimatedEffort` max(1000) is enforced at the Zod boundary, not here.
 * - A3: `status` and `priority` Zod defaults apply before `create()`; no service fallback.
 */

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';
import {
  AppError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import { logger } from '../../core/logger/index.js';
import type { PaginationMeta } from '../../core/responses/index.js';
import { publishRealtime } from '../../infra/redis/publisher.js';
import {
  REALTIME_EVENTS,
  projectRoom,
  userRoom,
  type ProjectRoomId,
  type RealtimeEventName,
  type RealtimePriority,
  type RealtimeTaskStatus,
  type TaskAssignedData,
  type TaskCreatedData,
  type TaskDeletedData,
  type TaskStatusChangedData,
  type TaskUpdatedData,
  type UserRoomId,
} from '../../../shared/socket.contract.js';
import { tasksRepository, tasksTx } from './tasks.repository.js';
import { toTaskDTO } from './tasks.mapper.js';
import { diffTaskUpdate, recordTaskAudit } from './tasks.audit.js';
import { dependenciesTx } from './dependencies/dependency.repository.js';
import {
  createInTransaction,
  emitPendingNotifications,
  type CreateNotificationInput,
  type PendingNotificationEmit,
} from '../notifications/index.js';
import { enqueueProjectEvaluation } from '../risks/risk.worker.js';
import type {
  AddSubtaskRequest,
  CreateTaskRequest,
  ListTasksQuery,
  UpdateSubtaskRequest,
  UpdateTaskRequest,
} from './tasks.validation.js';
import type {
  ListTasksFilters,
  ServiceContext,
  Subtask,
  TaskDTO,
  TaskStatus,
} from './tasks.types.js';

export type { PaginationMeta };

/**
 * Public audit history item returned by `tasksService.getHistory`.
 */
interface TaskHistoryDTO {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  oldValues: unknown;
  newValues: unknown;
  timestamp: string;
  correlationId: string;
}

/**
 * Validates that every candidate assignee is (a) an existing active user
 * and (b) a member of the project. Rejects the whole batch on the first
 * violation (matches the projects service pattern).
 */
async function assertAssigneesAreProjectMembers(
  projectId: string,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) {
    return;
  }

  const users = await prisma.user.findMany({
    where: { id: { in: userIds }, isActive: true },
    select: { id: true },
  });
  if (users.length !== userIds.length) {
    throw new ValidationError('One or more assignees do not exist or are inactive');
  }

  const members = await prisma.projectMember.findMany({
    where: { projectId, userId: { in: userIds } },
    select: { userId: true },
  });
  const memberIds = new Set(members.map((m) => m.userId));
  const outsiders = userIds.filter((id) => !memberIds.has(id));
  if (outsiders.length > 0) {
    throw new ValidationError('Assignees must be project members');
  }
}

/**
 * Best-effort realtime emit. Never throws — logs a warning on failure.
 * The DB commit already succeeded by the time this is called, so emit
 * failure must not fail the HTTP response.
 */
async function emitBestEffort<T>(
  event: RealtimeEventName,
  projectId: string | undefined,
  actorId: string,
  data: T,
  rooms: Array<ProjectRoomId | UserRoomId>,
): Promise<void> {
  try {
    await publishRealtime(event, projectId, actorId, data, rooms);
  } catch (err: unknown) {
    logger.warn({ err, projectId, event }, 'Realtime emit failed (non-fatal)');
  }
}

/**
 * DONE gate — FR-TASK-15 / FR-KAN-03.
 *
 * Rejects the transition to DONE if the task has any open blocker — a
 * dependency where this task is `blockedTaskId` and the blocking task's
 * status is not DONE. Must be called inside a `prisma.$transaction` so
 * the graph state is consistent with the subsequent write.
 *
 * Throws `ConflictError(TASK_BLOCKED_BY_DEPENDENCIES)` with
 * `details.blockedBy` listing each open blocker `{ id, title, status }` —
 * exposed to the frontend via `error.details.blockedBy` in the 409 body.
 *
 * Called from both `tasksService.updateStatus` (dedicated Kanban endpoint)
 * and `tasksService.update` (generic PATCH, ERRATA-001 E-010 fix).
 */
async function assertCanTransitionToDone(
  tx: Prisma.TransactionClient,
  taskId: string,
): Promise<void> {
  const blockers = await dependenciesTx.loadOpenBlockers(tx, taskId);
  if (blockers.length > 0) {
    throw new ConflictError(
      'Task is blocked by incomplete dependencies',
      ERROR_CODES.TASK_BLOCKED_BY_DEPENDENCIES,
      { blockedBy: blockers },
    );
  }
}

/**
 * Lists tasks belonging to a project with pagination and optional status,
 * priority, and assignee filters. Pure read — no audit or realtime side effects.
 *
 * @param projectId Target project UUID.
 * @param query Validated pagination and filter parameters.
 * @returns Paginated `TaskDTO` rows and pagination metadata.
 */
export async function list(
  projectId: string,
  query: ListTasksQuery,
): Promise<{ rows: TaskDTO[]; meta: PaginationMeta }> {
  const filters: ListTasksFilters = {
    page: query.page,
    limit: query.limit,
    status: query.status,
    priority: query.priority,
    assigneeId: query.assigneeId,
  };

  const { rows, total } = await tasksRepository.list(projectId, filters);
  const totalPages = Math.ceil(total / query.limit);

  return {
    rows: rows.map(toTaskDTO),
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}

/**
 * Retrieves a single task by UUID. Pure read — no audit or realtime side effects.
 *
 * @param taskId Task UUID.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function getById(taskId: string): Promise<TaskDTO> {
  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }
  return toTaskDTO(task);
}

/**
 * Creates a new task inside a non-archived project, optionally attaches initial
 * project-member assignees, records a transactional `CREATE` audit row, and emits
 * `task.created` to `project:${projectId}` after commit.
 *
 * @param projectId Target project UUID.
 * @param input Zod-validated create payload (`status` and `priority` defaulted by Zod per A3).
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`PROJECT_NOT_FOUND`) if the project does not exist.
 * @throws ConflictError (`PROJECT_ARCHIVED`) if the project is archived.
 * @throws ValidationError if any assignee is inactive, missing, or not a project member.
 */
export async function create(
  projectId: string,
  input: CreateTaskRequest,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, status: true },
  });
  if (!project) {
    throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
  }
  if (project.status === 'Archived') {
    throw new ConflictError('Project is archived', ERROR_CODES.PROJECT_ARCHIVED);
  }

  const assigneeIds = Array.from(new Set(input.assigneeIds ?? []));
  await assertAssigneesAreProjectMembers(projectId, assigneeIds);

  const { task, pendingNotifications } = await prisma.$transaction(async (tx) => {
    // Decision Y + R-02: single Date instance so completedAt === firstCompletedAt.
    const completedNow = input.status === 'DONE' ? new Date() : null;

    const created = await tasksTx.create(tx, {
      project: { connect: { id: projectId } },
      title: input.title,
      description: input.description ?? null,
      status: input.status,
      priority: input.priority,
      dueDate: input.dueDate ?? null,
      startDate: input.startDate ?? null,
      estimatedEffort: input.estimatedEffort ?? 0,
      ...(completedNow ? { completedAt: completedNow, firstCompletedAt: completedNow } : {}),
      subtasks: [] as unknown as Prisma.InputJsonValue,
      assignees: {
        create: assigneeIds.map((userId) => ({
          user: { connect: { id: userId } },
        })),
      },
    });

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'Task',
      entityId: created.id,
      action: 'CREATE',
      oldValues: {},
      newValues: {
        title: created.title,
        status: created.status,
        priority: created.priority,
        dueDate: created.dueDate?.toISOString() ?? null,
        startDate: created.startDate?.toISOString() ?? null,
        estimatedEffort: Number(created.estimatedEffort),
        assigneeIds,
      },
      correlationId,
      projectId,
    });

    let pending: PendingNotificationEmit[] = [];
    if (assigneeIds.length > 0) {
      const actor = await tx.user.findUnique({
        where: { id: ctx.actorId },
        select: { fullName: true },
      });
      if (actor) {
        const notificationInputs: CreateNotificationInput[] = assigneeIds.map((userId) => ({
          userId,
          type: 'TASK_ASSIGNED',
          payload: {
            projectId,
            taskId: created.id,
            taskTitle: created.title,
            actorId: ctx.actorId,
            actorName: actor.fullName,
          },
          dedupeKey: created.id,
        }));
        pending = await createInTransaction(tx, ctx.actorId, notificationInputs);
      }
    }

    return { task: created, pendingNotifications: pending };
  });

  const withAssignees = await tasksRepository.findById(task.id);
  if (!withAssignees) {
    logger.error(
      { taskId: task.id, correlationId },
      'Created task could not be reloaded after transaction commit',
    );
    throw new AppError('Failed to load created task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const payload: TaskCreatedData = {
    taskId: withAssignees.id,
    title: withAssignees.title,
    status: withAssignees.status as RealtimeTaskStatus,
    priority: withAssignees.priority as RealtimePriority,
  };
  await emitBestEffort(
    REALTIME_EVENTS.TASK_CREATED,
    withAssignees.projectId,
    ctx.actorId,
    payload,
    [projectRoom(withAssignees.projectId)],
  );

  await emitPendingNotifications(pendingNotifications, ctx.actorId);
  await enqueueProjectEvaluation(withAssignees.projectId);

  return toTaskDTO(withAssignees);
}

/**
 * Updates mutable fields of a task with transactional diff audit logging.
 * Automatically sets or clears `completedAt` on transitions to/from `"DONE"`,
 * short-circuits no-op updates, and emits `task.updated` (plus `task.status_changed`
 * when `status` changed) after commit.
 *
 * Sprint 6 does NOT enforce the DONE gate (FR-TASK-15); Sprint 7 patches this in-place.
 *
 * @param taskId Target task UUID.
 * @param input Zod-validated partial update payload.
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function update(
  taskId: string,
  input: UpdateTaskRequest,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const before = await tasksRepository.findById(taskId);
  if (!before) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  const { oldValues, newValues } = diffTaskUpdate(before, input);

  // No-op short-circuit: skip DB write, audit row, and realtime emit when nothing changed.
  if (Object.keys(newValues).length === 0) {
    return toTaskDTO(before);
  }

  // Detect Kanban status transitions to manage completedAt and emit task.status_changed.
  const statusTransitioning = input.status !== undefined && input.status !== before.status;
  const becameDone = statusTransitioning && input.status === 'DONE';
  const reopened = statusTransitioning && before.status === 'DONE';

  const { pendingNotifications } = await prisma.$transaction(async (tx) => {
    if (becameDone) {
      await assertCanTransitionToDone(tx, taskId);
    }

    // R-01 + Decision Y: atomic guard for firstCompletedAt immutability.
    const now = becameDone ? new Date() : null;

    await tasksTx.update(tx, taskId, {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
      ...(input.estimatedEffort !== undefined ? { estimatedEffort: input.estimatedEffort } : {}),
      ...(becameDone && now ? { completedAt: now } : {}),
      ...(reopened ? { completedAt: null } : {}),
    });

    // Conditional atomic set: only if currently NULL (race-safe).
    if (becameDone && now) {
      await tx.task.updateMany({
        where: { id: taskId, firstCompletedAt: null },
        data: { firstCompletedAt: now },
      });
    }

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'Task',
      entityId: taskId,
      action: 'UPDATE',
      oldValues,
      newValues,
      correlationId,
      projectId: before.projectId,
    });

    let pending: PendingNotificationEmit[] = [];
    if (statusTransitioning && before.assignees.length > 0) {
      const actor = await tx.user.findUnique({
        where: { id: ctx.actorId },
        select: { fullName: true },
      });
      if (actor) {
        const notificationInputs: CreateNotificationInput[] = before.assignees.map((a) => ({
          userId: a.userId,
          type: 'TASK_STATUS_CHANGED',
          payload: {
            projectId: before.projectId,
            taskId,
            taskTitle: before.title,
            oldStatus: before.status,
            newStatus: input.status!,
            actorId: ctx.actorId,
            actorName: actor.fullName,
          },
          dedupeKey: `${taskId}:${input.status}`,
        }));
        pending = await createInTransaction(tx, ctx.actorId, notificationInputs);
      }
    }

    return { pendingNotifications: pending };
  });

  const after = await tasksRepository.findById(taskId);
  if (!after) {
    logger.error(
      { taskId, correlationId },
      'Updated task could not be reloaded after transaction commit',
    );
    throw new AppError('Failed to load updated task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const updatedPayload: TaskUpdatedData = {
    taskId: after.id,
    changes: newValues,
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_UPDATED, after.projectId, ctx.actorId, updatedPayload, [
    projectRoom(after.projectId),
  ]);

  if (statusTransitioning) {
    const statusPayload: TaskStatusChangedData = {
      taskId: after.id,
      oldStatus: before.status as TaskStatus,
      newStatus: after.status as TaskStatus,
    };
    await emitBestEffort(
      REALTIME_EVENTS.TASK_STATUS_CHANGED,
      after.projectId,
      ctx.actorId,
      statusPayload,
      [projectRoom(after.projectId)],
    );
  }

  await emitPendingNotifications(pendingNotifications, ctx.actorId);
  await enqueueProjectEvaluation(after.projectId);

  return toTaskDTO(after);
}

/**
 * Permanently deletes a task (hard delete per Decision A1; `task_assignees` are
 * removed via `onDelete: Cascade`), records a transactional `DELETE` audit entry,
 * and emits `task.deleted` to `project:${projectId}` after commit.
 *
 * @param taskId Target task UUID.
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function deleteTask(taskId: string, ctx: ServiceContext): Promise<void> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  await prisma.$transaction(async (tx) => {
    await tasksTx.delete(tx, taskId);

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'Task',
      entityId: taskId,
      action: 'DELETE',
      oldValues: {
        title: task.title,
        status: task.status,
        priority: task.priority,
        projectId: task.projectId,
        assigneeIds: task.assignees.map((a) => a.userId),
      },
      newValues: {},
      correlationId,
      projectId: task.projectId,
    });
  });

  const payload: TaskDeletedData = {
    taskId,
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_DELETED, task.projectId, ctx.actorId, payload, [
    projectRoom(task.projectId),
  ]);
  await enqueueProjectEvaluation(task.projectId);
}

/**
 * Transitions a task's Kanban status (`TODO` | `IN_PROGRESS` | `DONE`), sets or clears
 * `completedAt` on `"DONE"` transitions, records an audit entry, and emits
 * `task.status_changed` to `project:${projectId}` after commit.
 *
 * Sprint 6 does NOT enforce the DONE gate (FR-TASK-15). Sprint 7 adds
 * dependency-blocker validation via assertCanTransitionToDone. Until
 * then, any transition to DONE is permitted by the service; the gate
 * lives in Sprint 7's tasksService patch.
 *
 * @param taskId Target task UUID.
 * @param newStatus Target Kanban status.
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function updateStatus(
  taskId: string,
  newStatus: TaskStatus,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const before = await tasksRepository.findById(taskId);
  if (!before) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  // No-op short-circuit when target status equals current status.
  if (before.status === newStatus) {
    return toTaskDTO(before);
  }

  const becameDone = newStatus === 'DONE';
  const reopened = before.status === 'DONE' && newStatus !== 'DONE';

  const { pendingNotifications } = await prisma.$transaction(async (tx) => {
    if (becameDone) {
      await assertCanTransitionToDone(tx, taskId);
    }

    // R-01 + Decision Y: atomic guard for firstCompletedAt immutability.
    const now = becameDone ? new Date() : null;

    await tasksTx.update(tx, taskId, {
      status: newStatus,
      ...(becameDone && now ? { completedAt: now } : {}),
      ...(reopened ? { completedAt: null } : {}),
    });

    if (becameDone && now) {
      await tx.task.updateMany({
        where: { id: taskId, firstCompletedAt: null },
        data: { firstCompletedAt: now },
      });
    }

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'Task',
      entityId: taskId,
      action: 'UPDATE',
      oldValues: { status: before.status },
      newValues: { status: newStatus },
      correlationId,
      projectId: before.projectId,
    });

    let pending: PendingNotificationEmit[] = [];
    if (before.assignees.length > 0) {
      const actor = await tx.user.findUnique({
        where: { id: ctx.actorId },
        select: { fullName: true },
      });
      if (actor) {
        const notificationInputs: CreateNotificationInput[] = before.assignees.map((a) => ({
          userId: a.userId,
          type: 'TASK_STATUS_CHANGED',
          payload: {
            projectId: before.projectId,
            taskId,
            taskTitle: before.title,
            oldStatus: before.status,
            newStatus,
            actorId: ctx.actorId,
            actorName: actor.fullName,
          },
          dedupeKey: `${taskId}:${newStatus}`,
        }));
        pending = await createInTransaction(tx, ctx.actorId, notificationInputs);
      }
    }

    return { pendingNotifications: pending };
  });

  const after = await tasksRepository.findById(taskId);
  if (!after) {
    logger.error({ taskId, correlationId }, 'Task could not be reloaded after status transition');
    throw new AppError('Failed to load updated task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const payload: TaskStatusChangedData = {
    taskId: after.id,
    oldStatus: before.status as TaskStatus,
    newStatus: after.status as TaskStatus,
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_STATUS_CHANGED, after.projectId, ctx.actorId, payload, [
    projectRoom(after.projectId),
  ]);

  await emitPendingNotifications(pendingNotifications, ctx.actorId);
  await enqueueProjectEvaluation(after.projectId);

  return toTaskDTO(after);
}

/**
 * Assigns an active project member to a task, writes a `TaskAssignee` `CREATE`
 * audit row inside a transaction, and emits `task.assigned` (`action: "assigned"`)
 * to both `project:${projectId}` and `user:${userId}` after commit.
 *
 * @param taskId Target task UUID.
 * @param userId Assignee user UUID.
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if the task does not exist.
 * @throws ValidationError if the user is missing, inactive, or not a project member.
 * @throws ConflictError (`TASK_ALREADY_ASSIGNED`) if already assigned.
 */
export async function assign(
  taskId: string,
  userId: string,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  await assertAssigneesAreProjectMembers(task.projectId, [userId]);

  const existing = await tasksRepository.findAssignee(taskId, userId);
  if (existing) {
    throw new ConflictError(
      'User is already assigned to this task',
      ERROR_CODES.TASK_ALREADY_ASSIGNED,
    );
  }

  const { pendingNotifications } = await prisma.$transaction(async (tx) => {
    await tasksTx.addAssignee(tx, taskId, userId);

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'TaskAssignee',
      entityId: taskId,
      action: 'CREATE',
      oldValues: {},
      newValues: { taskId, userId },
      correlationId,
      projectId: task.projectId,
    });

    const actor = await tx.user.findUnique({
      where: { id: ctx.actorId },
      select: { fullName: true },
    });
    let pending: PendingNotificationEmit[] = [];
    if (actor) {
      pending = await createInTransaction(tx, ctx.actorId, [
        {
          userId,
          type: 'TASK_ASSIGNED',
          payload: {
            projectId: task.projectId,
            taskId,
            taskTitle: task.title,
            actorId: ctx.actorId,
            actorName: actor.fullName,
          },
          dedupeKey: taskId,
        },
      ]);
    }

    return { pendingNotifications: pending };
  });

  const after = await tasksRepository.findById(taskId);
  if (!after) {
    logger.error(
      { taskId, userId, correlationId },
      'Task could not be reloaded after assignee addition',
    );
    throw new AppError('Failed to load task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const payload: TaskAssignedData = {
    taskId: after.id,
    assigned: {
      userId,
      action: 'assigned',
    },
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_ASSIGNED, after.projectId, ctx.actorId, payload, [
    projectRoom(after.projectId),
    userRoom(userId),
  ]);

  await emitPendingNotifications(pendingNotifications, ctx.actorId);
  await enqueueProjectEvaluation(after.projectId);

  return toTaskDTO(after);
}

/**
 * Unassigns a user from a task, writes a `TaskAssignee` `DELETE` audit row inside
 * a transaction, and emits `task.assigned` (`action: "unassigned"`) to both
 * `project:${projectId}` and `user:${userId}` after commit.
 *
 * @param taskId Target task UUID.
 * @param userId Assignee user UUID.
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if the task does not exist.
 * @throws NotFoundError (`TASK_NOT_ASSIGNED`) if the user is not assigned to the task.
 */
export async function unassign(
  taskId: string,
  userId: string,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  const existing = await tasksRepository.findAssignee(taskId, userId);
  if (!existing) {
    throw new NotFoundError('User is not assigned to this task', ERROR_CODES.TASK_NOT_ASSIGNED);
  }

  const { pendingNotifications } = await prisma.$transaction(async (tx) => {
    await tasksTx.removeAssignee(tx, taskId, userId);

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'TaskAssignee',
      entityId: taskId,
      action: 'DELETE',
      oldValues: { taskId, userId },
      newValues: {},
      correlationId,
      projectId: task.projectId,
    });

    const actor = await tx.user.findUnique({
      where: { id: ctx.actorId },
      select: { fullName: true },
    });
    let pending: PendingNotificationEmit[] = [];
    if (actor) {
      pending = await createInTransaction(tx, ctx.actorId, [
        {
          userId,
          type: 'TASK_UNASSIGNED',
          payload: {
            projectId: task.projectId,
            taskId,
            taskTitle: task.title,
            actorId: ctx.actorId,
            actorName: actor.fullName,
          },
          dedupeKey: taskId,
        },
      ]);
    }

    return { pendingNotifications: pending };
  });

  const after = await tasksRepository.findById(taskId);
  if (!after) {
    logger.error(
      { taskId, userId, correlationId },
      'Task could not be reloaded after assignee removal',
    );
    throw new AppError('Failed to load task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const payload: TaskAssignedData = {
    taskId: after.id,
    assigned: {
      userId,
      action: 'unassigned',
    },
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_ASSIGNED, after.projectId, ctx.actorId, payload, [
    projectRoom(after.projectId),
    userRoom(userId),
  ]);

  await emitPendingNotifications(pendingNotifications, ctx.actorId);
  await enqueueProjectEvaluation(after.projectId);

  return toTaskDTO(after);
}

/**
 * Appends a new JSONB subtask entry to a task, writes a transactional `UPDATE`
 * audit row, and emits `task.updated` with `{ subtasks }` changes after commit.
 *
 * @param taskId Target task UUID.
 * @param input Zod-validated subtask payload.
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function addSubtask(
  taskId: string,
  input: AddSubtaskRequest,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  const current = toTaskDTO(task).subtasks;
  const subtask: Subtask = {
    id: randomUUID(),
    title: input.title.trim(),
    done: input.done,
    createdAt: new Date().toISOString(),
  };
  const next = [...current, subtask];

  await prisma.$transaction(async (tx) => {
    await tasksTx.updateSubtasks(tx, taskId, next);

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'Task',
      entityId: taskId,
      action: 'UPDATE',
      oldValues: { subtasks: current },
      newValues: { subtasks: next },
      correlationId,
      projectId: task.projectId,
    });
  });

  const after = await tasksRepository.findById(taskId);
  if (!after) {
    logger.error({ taskId, correlationId }, 'Task could not be reloaded after adding subtask');
    throw new AppError('Failed to load task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const payload: TaskUpdatedData = {
    taskId: after.id,
    changes: { subtasks: next },
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_UPDATED, after.projectId, ctx.actorId, payload, [
    projectRoom(after.projectId),
  ]);

  return toTaskDTO(after);
}

/**
 * Updates an existing JSONB subtask's `title` and/or `done` state inside a task.
 *
 * Approved additive endpoint per Decision D2 (required by FR-TASK-06 for mutable
 * subtask completion; OpenAPI documentation patch lands in Chunk 4C).
 * Short-circuits no-op updates without writing audit rows or emitting events.
 *
 * @param taskId Target task UUID.
 * @param input Zod-validated subtask update payload (`subtaskId`, optional `title`, `done`).
 * @param ctx Actor and correlation metadata.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if the task does not exist.
 * @throws NotFoundError (`TASK_SUBTASK_INVALID`) if `subtaskId` is not found on the task.
 */
export async function updateSubtask(
  taskId: string,
  input: UpdateSubtaskRequest,
  ctx: ServiceContext,
): Promise<TaskDTO> {
  const correlationId = ctx.correlationId ?? randomUUID();

  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  const current = toTaskDTO(task).subtasks;

  // Locate target subtask by its stable UUID within the JSONB array.
  const index = current.findIndex((subtask: Subtask) => subtask.id === input.subtaskId);
  if (index < 0) {
    throw new NotFoundError('Subtask not found', ERROR_CODES.TASK_SUBTASK_INVALID);
  }

  const prev = current[index]!;
  const trimmedTitle = input.title !== undefined ? input.title.trim() : undefined;
  const hasChange =
    (trimmedTitle !== undefined && trimmedTitle !== prev.title) ||
    (input.done !== undefined && input.done !== prev.done);

  // No-op short-circuit: skip DB write, audit row, and realtime emit if unchanged.
  if (!hasChange) {
    return toTaskDTO(task);
  }

  const updated: Subtask = {
    ...prev,
    ...(trimmedTitle !== undefined ? { title: trimmedTitle } : {}),
    ...(input.done !== undefined ? { done: input.done } : {}),
  };
  const next: Subtask[] = current.map((subtask: Subtask, i: number): Subtask =>
    i === index ? updated : subtask,
  );

  await prisma.$transaction(async (tx) => {
    await tasksTx.updateSubtasks(tx, taskId, next);

    await recordTaskAudit(tx, {
      actorId: ctx.actorId,
      entityType: 'Task',
      entityId: taskId,
      action: 'UPDATE',
      oldValues: { subtasks: current },
      newValues: { subtasks: next },
      correlationId,
      projectId: task.projectId,
    });
  });

  const after = await tasksRepository.findById(taskId);
  if (!after) {
    logger.error({ taskId, correlationId }, 'Task could not be reloaded after updating subtask');
    throw new AppError('Failed to load task', 500, ERROR_CODES.INTERNAL_SERVER_ERROR);
  }

  const payload: TaskUpdatedData = {
    taskId: after.id,
    changes: { subtasks: next },
  };
  await emitBestEffort(REALTIME_EVENTS.TASK_UPDATED, after.projectId, ctx.actorId, payload, [
    projectRoom(after.projectId),
  ]);

  return toTaskDTO(after);
}

/**
 * Retrieves paginated audit history (`Task` and `TaskAssignee` mutations) for a task.
 * Pure read — no audit or realtime side effects.
 *
 * @param taskId Target task UUID.
 * @param page 1-based page number.
 * @param limit Maximum items per page.
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function getHistory(
  taskId: string,
  page: number,
  limit: number,
): Promise<{ rows: TaskHistoryDTO[]; meta: PaginationMeta }> {
  const task = await tasksRepository.findById(taskId);
  if (!task) {
    throw new NotFoundError('Task not found', ERROR_CODES.TASK_NOT_FOUND);
  }

  const offset = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    tasksRepository.listHistory(taskId, limit, offset),
    tasksRepository.countHistory(taskId),
  ]);

  const mappedRows: TaskHistoryDTO[] = rows.map((row) => ({
    id: row.id,
    actorId: row.actorId,
    action: row.action,
    entityType: row.entityType,
    oldValues: row.oldValues,
    newValues: row.newValues,
    timestamp: row.timestamp.toISOString(),
    correlationId: row.correlationId,
  }));

  const totalPages = Math.ceil(total / limit);

  return {
    rows: mappedRows,
    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

/**
 * Tasks domain service singleton.
 */
export const tasksService = {
  list,
  getById,
  create,
  update,
  delete: deleteTask,
  updateStatus,
  assign,
  unassign,
  addSubtask,
  updateSubtask,
  getHistory,
};
