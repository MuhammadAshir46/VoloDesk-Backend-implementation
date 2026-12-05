/**
 * @file src/modules/kanban/kanban.mapper.ts
 * @description Pure functions converting Prisma board rows to Kanban DTOs.
 *
 * No DB access. No throwing. No clock reads except `generatedAt` in `buildBoardDTO`.
 *
 * Ordering note: Priority sort (`CRITICAL` first) is a frontend concern per Tier 1
 * backend scope; the backend orders columns by `dueDate ASC, createdAt DESC` only.
 */

import type {
  KanbanBoardDTO,
  KanbanCardDTO,
  KanbanColumnDTO,
  Priority,
  TaskStatus,
} from "./kanban.types.js";
import type { BoardRow, PerStatusBucket } from "./kanban.repository.js";

/**
 * Canonical column order — SRS v3.0 §4.6 fixed set (Tier 1: NOT configurable).
 */
export const KANBAN_STATUS_ORDER: readonly TaskStatus[] = [
  "TODO",
  "IN_PROGRESS",
  "DONE",
] as const;

/**
 * Canonical display labels — SRS v3.0 §4.6 fixed set (Tier 1: NOT configurable).
 */
export const KANBAN_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  TODO: "To Do",
  IN_PROGRESS: "In Progress",
  DONE: "Done",
} as const;

function toTaskStatus(value: string): TaskStatus {
  if (value === "TODO" || value === "IN_PROGRESS" || value === "DONE") {
    return value;
  }
  return "TODO";
}

function toPriority(value: string): Priority {
  if (
    value === "LOW" ||
    value === "MEDIUM" ||
    value === "HIGH" ||
    value === "CRITICAL"
  ) {
    return value;
  }
  return "MEDIUM";
}

/**
 * Computes `{ subtaskTotal, subtaskDone }` from a task's JSONB `subtasks` array
 * (shape `{ id: string, title: string, done: boolean, createdAt: string }[]`
 * per `src/modules/tasks/tasks.types.ts`). Zero DB round-trips.
 */
function countSubtasks(raw: BoardRow["subtasks"]): {
  subtaskTotal: number;
  subtaskDone: number;
} {
  if (!Array.isArray(raw)) {
    return { subtaskTotal: 0, subtaskDone: 0 };
  }

  let subtaskTotal = 0;
  let subtaskDone = 0;

  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    subtaskTotal += 1;
    if ("done" in item && item.done === true) {
      subtaskDone += 1;
    }
  }

  return { subtaskTotal, subtaskDone };
}

/**
 * Maps a single Prisma `BoardRow` + its open blocker count into a `KanbanCardDTO`.
 */
export function toKanbanCardDTO(
  row: BoardRow,
  openBlockerCount: number,
): KanbanCardDTO {
  const { subtaskTotal, subtaskDone } = countSubtasks(row.subtasks);

  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    status: toTaskStatus(row.status),
    priority: toPriority(row.priority),
    dueDate: row.dueDate ? row.dueDate.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    assigneeIds: row.assignees.map((assignee) => assignee.userId),
    subtaskTotal,
    subtaskDone,
    isBlocked: openBlockerCount > 0,
    blockedByCount: openBlockerCount,
  };
}

/**
 * Maps one status bucket into a `KanbanColumnDTO`.
 */
export function toKanbanColumnDTO(
  status: TaskStatus,
  displayOrder: number,
  bucket: PerStatusBucket,
  openBlockerMap: ReadonlyMap<string, number>,
): KanbanColumnDTO {
  const cards = bucket.rows.map((row) =>
    toKanbanCardDTO(row, openBlockerMap.get(row.id) ?? 0),
  );

  return {
    status,
    label: KANBAN_STATUS_LABELS[status],
    displayOrder,
    taskCount: bucket.total,
    cards,
    hasMore: cards.length < bucket.total,
  };
}

/**
 * Assembles the full `KanbanBoardDTO` from per-status buckets and open-blocker counts.
 * `statuses` controls which columns are included (e.g., excluding `"DONE"` when
 * `includeDone === false`).
 */
export function buildBoardDTO(
  projectId: string,
  statuses: readonly TaskStatus[],
  buckets: ReadonlyMap<TaskStatus, PerStatusBucket>,
  openBlockerMap: ReadonlyMap<string, number>,
): KanbanBoardDTO {
  const columns: KanbanColumnDTO[] = statuses.map((status) => {
    const bucket = buckets.get(status) ?? { rows: [], total: 0 };
    const orderIndex = KANBAN_STATUS_ORDER.indexOf(status);
    return toKanbanColumnDTO(
      status,
      orderIndex >= 0 ? orderIndex : 0,
      bucket,
      openBlockerMap,
    );
  });

  const totalTaskCount = columns.reduce(
    (sum, column) => sum + column.taskCount,
    0,
  );

  return {
    projectId,
    columns,
    totalTaskCount,
    generatedAt: new Date().toISOString(),
  };
}
