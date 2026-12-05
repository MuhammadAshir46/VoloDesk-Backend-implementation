/**
 * @file src/modules/tasks/dependencies/dependency.mapper.ts
 * @description Pure synchronous mappers transforming `TaskDependency` Prisma rows
 * into public `DependencyDTO` and `DependencyListDTO` shapes.
 */

import type { TaskStatus } from "../tasks.types.js";
import type {
  DependencyDTO,
  DependencyListDTO,
  DependencyTaskRef,
} from "./dependency.types.js";
import type { DependencyWithRefs } from "./dependency.repository.js";

/**
 * Narrows a stored task status string to the frozen `TaskStatus` union.
 * Mirrors `tasks.mapper.ts` normalization. Falls back to `"TODO"` for
 * legacy/corrupt data (should never trigger in practice — DB CHECK
 * constraint + Zod validation keep status valid).
 */
function toTaskStatus(value: string): TaskStatus {
  if (value === "TODO" || value === "IN_PROGRESS" || value === "DONE") {
    return value;
  }
  return "TODO";
}

/**
 * Projects a task row ref into the public `DependencyTaskRef` shape.
 */
function toTaskRef(t: {
  id: string;
  title: string;
  status: string;
}): DependencyTaskRef {
  return {
    id: t.id,
    title: t.title,
    status: toTaskStatus(t.status),
  };
}

/**
 * Maps a `DependencyWithRefs` Prisma row into the public `DependencyDTO`.
 */
export function toDependencyDTO(dep: DependencyWithRefs): DependencyDTO {
  return {
    id: dep.id,
    blockingTaskId: dep.blockingTaskId,
    blockedTaskId: dep.blockedTaskId,
    // CA-11: `task_dependencies.type` is VARCHAR(50) default "BLOCKS".
    // Prisma returns `string`; we narrow to the literal since the schema
    // only allows BLOCKS via the enum-like convention.
    type: "BLOCKS",
    createdAt: dep.createdAt.toISOString(),
    blockingTask: toTaskRef(dep.blockingTask),
    blockedTask: toTaskRef(dep.blockedTask),
  };
}

/**
 * Maps the two directions of a task's dependency graph into the response
 * shape returned by `GET /tasks/:taskId/dependencies`.
 */
export function toDependencyListDTO(
  blockedBy: DependencyWithRefs[],
  blocks: DependencyWithRefs[],
): DependencyListDTO {
  return {
    blockedBy: blockedBy.map(toDependencyDTO),
    blocks: blocks.map(toDependencyDTO),
  };
}
