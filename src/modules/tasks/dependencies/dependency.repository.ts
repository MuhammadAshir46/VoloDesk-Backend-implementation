/**
 * @file src/modules/tasks/dependencies/dependency.repository.ts
 * @description Data-access layer for the `task_dependencies` table.
 *
 * Pure persistence only: no business logic, no authorization checks, no audit writes,
 * and no realtime event emission. Reads use the `prisma` singleton directly; writes
 * and cycle-traversal reads execute inside a `Prisma.TransactionClient` (`dependenciesTx`).
 */

import type { Prisma, Task, TaskDependency } from "@prisma/client";
import { prisma } from "../../../core/db/prisma.js";

/**
 * A `TaskDependency` row bundled with minimal task refs (for response DTOs).
 */
export interface DependencyWithRefs extends TaskDependency {
  blockingTask: Pick<Task, "id" | "title" | "status">;
  blockedTask: Pick<Task, "id" | "title" | "status">;
}

/**
 * Minimal task shape returned by `loadTwoTasks` — used by the service
 * (Chunk 5B) to validate existence, project identity, and current status.
 */
export interface DependencyTasksPair {
  blocking: Task | null;
  blocked: Task | null;
}

const TASK_REF_SELECT = {
  select: { id: true, title: true, status: true },
} as const;

/**
 * Lists upstream dependencies blocking the given task (`blockedTaskId = taskId`).
 */
async function listBlockingFor(taskId: string): Promise<DependencyWithRefs[]> {
  return prisma.taskDependency.findMany({
    where: { blockedTaskId: taskId },
    include: {
      blockingTask: TASK_REF_SELECT,
      blockedTask: TASK_REF_SELECT,
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Lists downstream dependencies blocked by the given task (`blockingTaskId = taskId`).
 */
async function listBlockedBy(taskId: string): Promise<DependencyWithRefs[]> {
  return prisma.taskDependency.findMany({
    where: { blockingTaskId: taskId },
    include: {
      blockingTask: TASK_REF_SELECT,
      blockedTask: TASK_REF_SELECT,
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Finds a dependency record by UUID primary key with expanded task refs.
 */
async function findById(
  dependencyId: string,
): Promise<DependencyWithRefs | null> {
  return prisma.taskDependency.findUnique({
    where: { id: dependencyId },
    include: {
      blockingTask: TASK_REF_SELECT,
      blockedTask: TASK_REF_SELECT,
    },
  });
}

/**
 * Finds a dependency record by its composite unique key `(blockingTaskId, blockedTaskId)`.
 */
async function findByPair(
  blockingTaskId: string,
  blockedTaskId: string,
): Promise<TaskDependency | null> {
  return prisma.taskDependency.findUnique({
    where: {
      blockingTaskId_blockedTaskId: {
        blockingTaskId,
        blockedTaskId,
      },
    },
  });
}

/**
 * Loads both the blocking and blocked tasks in parallel for validation.
 */
async function loadTwoTasks(
  blockingTaskId: string,
  blockedTaskId: string,
): Promise<DependencyTasksPair> {
  const [blocking, blocked] = await Promise.all([
    prisma.task.findUnique({ where: { id: blockingTaskId } }),
    prisma.task.findUnique({ where: { id: blockedTaskId } }),
  ]);

  return { blocking, blocked };
}

/**
 * Inserts a new `BLOCKS` dependency row inside an active transaction.
 */
async function create(
  tx: Prisma.TransactionClient,
  data: { blockingTaskId: string; blockedTaskId: string },
): Promise<TaskDependency> {
  return tx.taskDependency.create({
    data: {
      blockingTaskId: data.blockingTaskId,
      blockedTaskId: data.blockedTaskId,
      type: "BLOCKS",
    },
  });
}

/**
 * Deletes a dependency row by UUID primary key inside an active transaction.
 */
async function deleteDependency(
  tx: Prisma.TransactionClient,
  dependencyId: string,
): Promise<TaskDependency> {
  return tx.taskDependency.delete({
    where: { id: dependencyId },
  });
}

/**
 * Returns one BFS layer of downstream `blockedTaskId` values reachable from `fromIds`
 * within the active transaction.
 */
async function nextLayer(
  tx: Prisma.TransactionClient,
  fromIds: string[],
): Promise<string[]> {
  if (fromIds.length === 0) {
    return [];
  }

  const rows = await tx.taskDependency.findMany({
    where: { blockingTaskId: { in: fromIds } },
    select: { blockedTaskId: true },
  });

  return rows.map((r) => r.blockedTaskId);
}

/**
 * Lists all prerequisite tasks blocking `blockedTaskId` whose status is not `"DONE"`.
 * Used by the `DONE`-gate helper (Chunk 5C).
 */
async function loadOpenBlockers(
  tx: Prisma.TransactionClient,
  blockedTaskId: string,
): Promise<Array<Pick<Task, "id" | "title" | "status">>> {
  const rows = await tx.taskDependency.findMany({
    where: {
      blockedTaskId,
      blockingTask: {
        status: { not: "DONE" },
      },
    },
    select: {
      blockingTask: TASK_REF_SELECT,
    },
  });

  return rows.map((r) => r.blockingTask);
}

/**
 * Read-only dependency repository singleton.
 */
export const dependenciesRepository = {
  listBlockingFor,
  listBlockedBy,
  findById,
  findByPair,
  loadTwoTasks,
};

/**
 * Transactional dependency mutation and graph-traversal helpers executed within `prisma.$transaction`.
 */
export const dependenciesTx = {
  create,
  delete: deleteDependency,
  nextLayer,
  loadOpenBlockers,
};
