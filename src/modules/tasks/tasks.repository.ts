/**
 * @file src/modules/tasks/tasks.repository.ts
 * @description Data-access layer for Task, TaskAssignee, and Task AuditLog history queries.
 *
 * Pure persistence only: no business logic, no authorization checks, no audit writes,
 * and no realtime event emission. Reads use the `prisma` singleton directly; writes
 * execute inside a `Prisma.TransactionClient` owned by the service layer (`tasksTx`).
 */

import type { Prisma, Task, TaskAssignee, User } from "@prisma/client";
import { prisma } from "../../core/db/prisma.js";
import type { ListTasksFilters, Subtask } from "../../modules/tasks/tasks.types.js";

/**
 * A `Task` row from Prisma bundled with its assignee user IDs.
 */
export interface TaskWithAssignees extends Task {
  assignees: { userId: string }[];
}

/**
 * A `TaskAssignee` row bundled with a minimal public user projection.
 */
export interface TaskAssigneeWithUser {
  taskId: string;
  userId: string;
  user: Pick<User, "id" | "email" | "fullName" | "globalRole">;
}

/**
 * Audit history entry projection for a task and its assignees.
 */
export interface TaskHistoryRow {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  oldValues: Prisma.JsonValue | null;
  newValues: Prisma.JsonValue | null;
  correlationId: string;
  timestamp: Date;
}

/**
 * Lists tasks for a project with pagination and optional status, priority, or assignee filters.
 */
async function list(
  projectId: string,
  filters: ListTasksFilters,
): Promise<{ rows: TaskWithAssignees[]; total: number }> {
  const where: Prisma.TaskWhereInput = { projectId };

  if (filters.status) {
    where.status = filters.status;
  }

  if (filters.priority) {
    where.priority = filters.priority;
  }

  if (filters.assigneeId) {
    where.assignees = {
      some: {
        userId: filters.assigneeId,
      },
    };
  }

  const skip = (filters.page - 1) * filters.limit;
  const take = filters.limit;

  const [total, rows] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip,
      take,
      include: {
        assignees: {
          select: { userId: true },
        },
      },
    }),
  ]);

  return { rows, total };
}

/**
 * Finds a single task by UUID primary key, including its assignee user IDs.
 */
async function findById(id: string): Promise<TaskWithAssignees | null> {
  return prisma.task.findUnique({
    where: { id },
    include: {
      assignees: {
        select: { userId: true },
      },
    },
  });
}

/**
 * Lists all assignees for a task with minimal public user projections, ordered stably by `userId`.
 */
async function listAssignees(taskId: string): Promise<TaskAssigneeWithUser[]> {
  return prisma.taskAssignee.findMany({
    where: { taskId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          globalRole: true,
        },
      },
    },
    orderBy: { userId: "asc" },
  });
}

/**
 * Finds a task assignment record by composite primary key `(taskId, userId)`.
 */
async function findAssignee(
  taskId: string,
  userId: string,
): Promise<TaskAssignee | null> {
  return prisma.taskAssignee.findUnique({
    where: {
      taskId_userId: {
        taskId,
        userId,
      },
    },
  });
}

/**
 * Lists audit log entries for a task (`Task` and `TaskAssignee` mutations), newest first.
 */
async function listHistory(
  taskId: string,
  limit: number,
  offset: number,
): Promise<TaskHistoryRow[]> {
  return prisma.auditLog.findMany({
    where: {
      entityId: taskId,
      entityType: {
        in: ["Task", "TaskAssignee"],
      },
    },
    orderBy: { timestamp: "desc" },
    take: limit,
    skip: offset,
    select: {
      id: true,
      actorId: true,
      action: true,
      entityType: true,
      oldValues: true,
      newValues: true,
      correlationId: true,
      timestamp: true,
    },
  });
}

/**
 * Counts total audit log entries for a task (`Task` and `TaskAssignee` mutations).
 */
async function countHistory(taskId: string): Promise<number> {
  return prisma.auditLog.count({
    where: {
      entityId: taskId,
      entityType: {
        in: ["Task", "TaskAssignee"],
      },
    },
  });
}

/**
 * Inserts a new task row inside an active transaction.
 */
async function create(
  tx: Prisma.TransactionClient,
  data: Prisma.TaskCreateInput,
): Promise<Task> {
  return tx.task.create({ data });
}

/**
 * Updates mutable fields on a task row inside an active transaction.
 */
async function update(
  tx: Prisma.TransactionClient,
  id: string,
  data: Prisma.TaskUpdateInput,
): Promise<Task> {
  return tx.task.update({
    where: { id },
    data,
  });
}

/**
 * Deletes a task row inside an active transaction (cascades `task_assignees` per schema).
 */
async function deleteTask(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<Task> {
  return tx.task.delete({
    where: { id },
  });
}

/**
 * Creates a task assignment row inside an active transaction.
 */
async function addAssignee(
  tx: Prisma.TransactionClient,
  taskId: string,
  userId: string,
): Promise<TaskAssignee> {
  return tx.taskAssignee.create({
    data: {
      taskId,
      userId,
    },
  });
}

/**
 * Deletes a task assignment row inside an active transaction.
 */
async function removeAssignee(
  tx: Prisma.TransactionClient,
  taskId: string,
  userId: string,
): Promise<TaskAssignee> {
  return tx.taskAssignee.delete({
    where: {
      taskId_userId: {
        taskId,
        userId,
      },
    },
  });
}

/**
 * Replaces the `subtasks` JSONB column on a task row inside an active transaction.
 */
async function updateSubtasks(
  tx: Prisma.TransactionClient,
  taskId: string,
  subtasks: Subtask[],
): Promise<Task> {
  return tx.task.update({
    where: { id: taskId },
    data: {
      subtasks: subtasks as unknown as Prisma.InputJsonValue,
    },
  });
}

/**
 * Read-only tasks repository singleton.
 */
export const tasksRepository = {
  list,
  findById,
  listAssignees,
  findAssignee,
  listHistory,
  countHistory,
};

/**
 * Transactional task mutation helpers executed within `prisma.$transaction`.
 */
export const tasksTx = {
  create,
  update,
  delete: deleteTask,
  addAssignee,
  removeAssignee,
  updateSubtasks,
};
