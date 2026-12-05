/**
 * @file src/modules/kanban/kanban.validation.ts
 * @description Zod validation schemas for Kanban board route and query parameters.
 *
 * Tier 1: fixed 3-column board (TODO, IN_PROGRESS, DONE). No WIP, no config schema.
 */

import { z } from "zod";

/**
 * Validates the `:projectId` path parameter on Kanban board routes.
 */
export const kanbanProjectParamSchema = z
  .object({
    projectId: z.string().uuid("Invalid project ID"),
  })
  .strict();

/**
 * Validates and coerces query parameters for `GET /api/v1/projects/:projectId/kanban`.
 * - `perColumnLimit`: integer 1..100, defaults to 50.
 * - `includeDone`: accepts boolean (`true`/`false`) or string (`"true"`/`"false"`),
 *   defaults to `true`.
 */
export const kanbanBoardQuerySchema = z
  .object({
    perColumnLimit: z.coerce
      .number()
      .int("perColumnLimit must be an integer")
      .min(1, "perColumnLimit must be at least 1")
      .max(100, "perColumnLimit cannot exceed 100")
      .default(50),
    includeDone: z
      .union([
        z.boolean(),
        z.enum(["true", "false"]).transform((value) => value === "true"),
      ])
      .default(true),
  })
  .strict();

/** Validated `:projectId` route parameter payload. */
export type KanbanProjectParam = z.infer<typeof kanbanProjectParamSchema>;

/** Validated and coerced Kanban board query payload. */
export type KanbanBoardQueryInput = z.infer<typeof kanbanBoardQuerySchema>;
