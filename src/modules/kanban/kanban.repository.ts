/**
 * @file src/modules/kanban/kanban.repository.ts
 * @description Prisma read-only queries for the Tier-1 Kanban board.
 *
 * All functions accept an optional transaction client (`tx?: DbClient`).
 * This repository NEVER throws `AppError` and NEVER validates with Zod —
 * orchestration and HTTP error mapping belong to the service layer (Chunk 5.2B).
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../core/db/prisma.js";
import type { TaskStatus } from "../tasks/index.js";

/**
 * Database client union supporting both the singleton `prisma` instance
 * and an active `Prisma.TransactionClient`.
 */
export type DbClient = Prisma.TransactionClient | PrismaClient;

function clientOrDefault(tx?: DbClient): DbClient {
  return tx ?? prisma;
}

/**
 * Board card select projection — single source of truth for fields fetched
 * per card across all status columns.
 */
export const BOARD_CARD_SELECT = {
  id: true,
  projectId: true,
  title: true,
  status: true,
  priority: true,
  dueDate: true,
  completedAt: true,
  subtasks: true,
  assignees: {
    select: { userId: true },
  },
} as const;

/**
 * Strongly typed Prisma row shape matching `BOARD_CARD_SELECT`.
 */
export type BoardRow = Prisma.TaskGetPayload<{
  select: typeof BOARD_CARD_SELECT;
}>;

/**
 * Paginated per-status column bucket returned by `listBoardTasksByStatus`.
 */
export interface PerStatusBucket {
  rows: BoardRow[];
  total: number;
}

/**
 * Fetches live tasks for ONE Kanban status column (`TODO` | `IN_PROGRESS` | `DONE`)
 * within a project.
 *
 * Ordered by `dueDate ASC`, then `createdAt DESC`. Priority sorting (`CRITICAL` first)
 * is handled client-side within the fetched window (Tier-1 backend boundary).
 * Subtask completion counts are computed in-memory by the mapper from `subtasks` JSONB.
 */
export async function listBoardTasksByStatus(
  projectId: string,
  status: TaskStatus,
  limit: number,
  tx?: DbClient,
): Promise<PerStatusBucket> {
  const db = clientOrDefault(tx);
  const where: Prisma.TaskWhereInput = {
    projectId,
    status,
  };

  const [rows, total] = await Promise.all([
    db.task.findMany({
      where,
      select: BOARD_CARD_SELECT,
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
      take: limit,
    }),
    db.task.count({ where }),
  ]);

  return { rows, total };
}

/**
 * Returns a map of `taskId -> openBlockerCount` for the given task IDs.
 *
 * "Open blocker" = `TaskDependency` row where `blockedTaskId = taskId`
 * and the prerequisite `blockingTask.status` is NOT `"DONE"`
 * (matches Phase 5 `dependenciesTx.loadOpenBlockers` semantics).
 *
 * Executes a single grouped query — no N+1 queries.
 */
export async function findOpenBlockerCounts(
  taskIds: string[],
  tx?: DbClient,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (taskIds.length === 0) {
    return counts;
  }

  const db = clientOrDefault(tx);
  const grouped = await db.taskDependency.groupBy({
    by: ["blockedTaskId"],
    where: {
      blockedTaskId: { in: taskIds },
      blockingTask: {
        status: { not: "DONE" },
      },
    },
    _count: {
      _all: true,
    },
  });

  for (const row of grouped) {
    counts.set(row.blockedTaskId, row._count._all);
  }

  return counts;
}
