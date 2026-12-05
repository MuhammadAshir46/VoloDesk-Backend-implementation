/**
 * @file src/modules/tasks/dependencies/dependency.types.ts
 * @description Shared TypeScript domain types and DTOs for the task dependencies sub-module.
 *
 * Pure types only — DTO mappers live in `dependency.mapper.ts` (Chunk 5B).
 */

import type { TaskStatus } from "../tasks.types.js";

/**
 * Minimal task projection embedded inside `DependencyDTO` responses.
 */
export interface DependencyTaskRef {
  id: string;
  title: string;
  status: TaskStatus;
}

/**
 * Full dependency row with expanded task refs — for API responses.
 *
 * Note: `type` is the literal `"BLOCKS"` (SRS CA-11 defines only this
 * relationship). The underlying DB column is `VARCHAR(50)` with a default
 * of `"BLOCKS"` — NOT a Prisma enum.
 */
export interface DependencyDTO {
  id: string;
  blockingTaskId: string;
  blockedTaskId: string;
  type: "BLOCKS";
  createdAt: string; // ISO-8601
  /** The prerequisite task — must complete before `blockedTask` can reach DONE. */
  blockingTask: DependencyTaskRef;
  /** The dependent task — blocked until `blockingTask` reaches DONE. */
  blockedTask: DependencyTaskRef;
}

/**
 * Response shape for `GET /tasks/:taskId/dependencies`.
 * `blockedBy` = deps where this task is the blocked side (upstream blockers).
 * `blocks`    = deps where this task is the blocking side (downstream dependents).
 */
export interface DependencyListDTO {
  blockedBy: DependencyDTO[];
  blocks: DependencyDTO[];
}

/**
 * Input for `POST /tasks/:taskId/dependencies`.
 * `blockingTaskId` is the prerequisite task; `:taskId` from the URL is the
 * dependent (blocked) task.
 */
export interface AddDependencyInput {
  blockingTaskId: string;
}
