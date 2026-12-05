/**
 * @file src/modules/tasks/dependencies/dependency.validation.ts
 * @description Zod validation schemas and inferred TypeScript types for dependency endpoints.
 */

import { z } from "zod";

/**
 * Path param for `/tasks/:taskId/dependencies` routes.
 */
export const taskIdParamSchema = z.object({
  taskId: z.string().uuid("Invalid task ID"),
});

/**
 * Path params for `/tasks/:taskId/dependencies/:dependencyId`.
 */
export const dependencyIdParamSchema = z.object({
  taskId: z.string().uuid("Invalid task ID"),
  dependencyId: z.string().uuid("Invalid dependency ID"),
});

/**
 * Request body for `POST /tasks/:taskId/dependencies`.
 * `blockingTaskId` is the prerequisite; the URL task is the dependent.
 */
export const addDependencyRequestSchema = z
  .object({
    blockingTaskId: z.string().uuid("Invalid blocking task ID"),
  })
  .strict();

/** Validated `:taskId` route parameter payload for dependency endpoints. */
export type TaskIdParam = z.infer<typeof taskIdParamSchema>;

/** Validated `:taskId` and `:dependencyId` route parameter payload. */
export type DependencyIdParam = z.infer<typeof dependencyIdParamSchema>;

/** Validated request body payload for creating a task dependency. */
export type AddDependencyRequest = z.infer<typeof addDependencyRequestSchema>;
