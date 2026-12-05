/**
 * @file src/modules/tasks/tasks.types.ts
 * @description Shared TypeScript domain types and DTOs for the Tasks module.
 *
 * Implements frozen SRS v3.0 CA-01 (three-state Kanban status),
 * CA-09 (ALL-CAPS priority), and G-04 task date fields.
 */

/**
 * CA-01 — frozen three-state Kanban task status.
 */
export type TaskStatus = "TODO" | "IN_PROGRESS" | "DONE";

/**
 * CA-09 — frozen ALL-CAPS task priority.
 */
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

/**
 * Mirrors the JSONB array entries stored in `tasks.subtasks`.
 * Each entry has a stable `id` (UUID) created at insertion time so
 * `PATCH /tasks/:id/subtasks` can address individual entries.
 */
export interface Subtask {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

/**
 * Public DTO returned by every endpoint that exposes a Task.
 */
export interface TaskDTO {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: Priority;
  dueDate: string | null;
  startDate: string | null;
  estimatedEffort: number;
  subtasks: Subtask[];
  assigneeIds: string[];
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Filters accepted by the repository `list()` method (and by the
 * controller after Zod parses `req.query`).
 */
export interface ListTasksFilters {
  page: number;
  limit: number;
  status?: TaskStatus;
  priority?: Priority;
  assigneeId?: string;
}

/**
 * Actor and request-tracing metadata supplied to task service operations.
 * Matches the `projects` and `teams` modules' `ServiceContext` shape.
 */
export interface ServiceContext {
  actorId: string;
  actorGlobalRole: string;
  correlationId?: string;
}
