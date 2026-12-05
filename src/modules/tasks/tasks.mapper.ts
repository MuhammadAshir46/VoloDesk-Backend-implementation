/**
 * @file src/modules/tasks/tasks.mapper.ts
 * @description Pure synchronous mappers transforming Prisma `Task` records into public `TaskDTO` shapes.
 */

import { randomUUID } from "node:crypto";
import type { Task } from "@prisma/client";
import type { Priority, Subtask, TaskDTO, TaskStatus } from "./tasks.types.js";
import type { TaskWithAssignees } from "./tasks.repository.js";

/**
 * Narrows a stored task status string to the frozen `TaskStatus` union.
 */
function toTaskStatus(value: string): TaskStatus {
  if (value === "TODO" || value === "IN_PROGRESS" || value === "DONE") {
    return value;
  }
  return "TODO";
}

/**
 * Narrows a stored priority string to the frozen `Priority` union.
 */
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
 * Safely normalizes an unknown JSONB `subtasks` value into a well-typed `Subtask[]`.
 * Never throws on malformed or legacy JSONB rows.
 */
export function normalizeSubtasks(raw: unknown): Subtask[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const result: Subtask[] = [];

  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }

    const record = item as Record<string, unknown>;
    const id =
      typeof record.id === "string" && record.id.length > 0
        ? record.id
        : randomUUID();
    const title =
      typeof record.title === "string"
        ? record.title
        : String(record.title ?? "");
    const done = Boolean(record.done);
    const createdAt =
      typeof record.createdAt === "string" && record.createdAt.length > 0
        ? record.createdAt
        : record.createdAt instanceof Date
          ? record.createdAt.toISOString()
          : new Date().toISOString();

    result.push({
      id,
      title,
      done,
      createdAt,
    });
  }

  return result;
}

/**
 * Maps a `TaskWithAssignees` Prisma record into a public `TaskDTO`.
 */
export function toTaskDTO(task: TaskWithAssignees): TaskDTO {
  return {
    id: task.id,
    projectId: task.projectId,
    title: task.title,
    description: task.description,
    status: toTaskStatus(task.status),
    priority: toPriority(task.priority),
    dueDate: task.dueDate ? task.dueDate.toISOString() : null,
    startDate: task.startDate ? task.startDate.toISOString() : null,
    estimatedEffort: Number(task.estimatedEffort),
    subtasks: normalizeSubtasks(task.subtasks),
    assigneeIds: task.assignees.map((a) => a.userId),
    completedAt: task.completedAt ? task.completedAt.toISOString() : null,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

/**
 * Maps a raw Prisma `Task` record and a pre-fetched list of assignee user IDs
 * into a public `TaskDTO`.
 */
export function toTaskDTOFromRaw(task: Task, assigneeIds: string[]): TaskDTO {
  return toTaskDTO({
    ...task,
    assignees: assigneeIds.map((userId) => ({ userId })),
  });
}
