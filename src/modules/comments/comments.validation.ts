/**
 * @file src/modules/comments/comments.validation.ts
 * @description Zod validation schemas and inferred request/query/param types
 * for the Comments module (SRS v3.0 §4.8, OpenAPI 3.1).
 */

import { z } from "zod";

/**
 * Validates `:taskId` route parameter as a UUID.
 */
export const taskIdParamSchema = z
  .object({
    taskId: z.string().uuid(),
  })
  .strict();

/**
 * Validates `:taskId` and `:commentId` route parameters as UUIDs
 * for nested `/tasks/:taskId/comments/:commentId` routes (`mergeParams: true`).
 */
export const commentIdParamSchema = z
  .object({
    taskId: z.string().uuid(),
    commentId: z.string().uuid(),
  })
  .strict();

/**
 * Validates request body for creating a comment (`POST /api/v1/tasks/:taskId/comments`).
 * OpenAPI authority: `body` (1..5000 chars), optional `mentions` (UUID array, max 50).
 */
export const createCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(5000),
    mentions: z.array(z.string().uuid()).max(50).optional(),
  })
  .strict();

/**
 * Validates request body for updating a comment (`PATCH /api/v1/comments/:commentId`).
 * Content-only update per OpenAPI (`body` 1..5000 chars).
 */
export const updateCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(5000),
  })
  .strict();

/**
 * Validates pagination and sorting query parameters for listing task comments
 * (`GET /api/v1/tasks/:taskId/comments`).
 */
export const listCommentsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["createdAt", "updatedAt"]).default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

/** Validated `:taskId` route parameters. */
export type TaskIdParam = z.infer<typeof taskIdParamSchema>;

/** Validated `:commentId` route parameters. */
export type CommentIdParam = z.infer<typeof commentIdParamSchema>;

/** Validated payload for creating a comment. */
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

/** Validated payload for updating a comment. */
export type UpdateCommentInput = z.infer<typeof updateCommentSchema>;

/** Validated query parameters for listing comments on a task. */
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;
