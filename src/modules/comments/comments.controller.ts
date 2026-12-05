/**
 * @file src/modules/comments/comments.controller.ts
 * @description Thin HTTP handlers for the Comments module (Phase 7C).
 * Delegates all business logic to `commentsService` and forwards errors via
 * Express 4 `try/catch -> next(err)`. Contains no Prisma or domain logic.
 */

import type { NextFunction, Request, Response } from "express";
import { sendPaginated, sendSuccess } from "../../core/responses/index.js";
import { commentsService } from "./comments.service.js";
import {
  listCommentsQuerySchema,
  type CreateCommentInput,
  type UpdateCommentInput,
} from "./comments.validation.js";

/**
 * POST /api/v1/tasks/:taskId/comments
 * Creates a comment on a task with optional validated mentions.
 * Response: HTTP 201 with `CommentDTO`.
 */
export async function createComment(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const dto = await commentsService.createComment({
      taskId: req.params.taskId!,
      projectId: req.projectContext!.projectId,
      actorId: req.user!.id,
      input: req.body as CreateCommentInput,
      correlationId: req.correlationId,
    });
    sendSuccess(res, dto, 201);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * GET /api/v1/tasks/:taskId/comments
 * Lists paginated comments for a task.
 * Response: HTTP 200 with paginated `CommentDTO[]` + `PaginationMeta`.
 */
export async function listComments(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const query = listCommentsQuerySchema.parse(req.query);
    const dto = await commentsService.listComments({
      taskId: req.params.taskId!,
      query,
    });
    sendPaginated(res, dto.data, dto.meta);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * GET /api/v1/tasks/:taskId/comments/:commentId
 * Retrieves a single comment scoped to its task.
 * Response: HTTP 200 with `CommentDTO`.
 */
export async function getComment(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const dto = await commentsService.getComment({
      commentId: req.params.commentId!,
      taskId: req.params.taskId!,
    });
    sendSuccess(res, dto);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * PATCH /api/v1/tasks/:taskId/comments/:commentId
 * Edits a comment (author-only within 15-minute window per FR-COMM-03).
 * Passes `req.projectContext!.projectId` for post-commit realtime emission.
 * Response: HTTP 200 with updated `CommentDTO`.
 */
export async function updateComment(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const dto = await commentsService.updateComment({
      commentId: req.params.commentId!,
      taskId: req.params.taskId!,
      projectId: req.projectContext!.projectId,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
      actorProjectRole: req.projectContext!.projectRole,
      input: req.body as UpdateCommentInput,
      correlationId: req.correlationId,
    });
    sendSuccess(res, dto);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * DELETE /api/v1/tasks/:taskId/comments/:commentId
 * Hard-deletes a comment (Option A: author OR project Manager OR global Administrator).
 * Passes `req.projectContext!.projectId` for post-commit realtime emission.
 * Response: HTTP 200 `{ success: true, data: null }` matching `tasks.controller.ts`.
 */
export async function deleteComment(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await commentsService.deleteComment({
      commentId: req.params.commentId!,
      taskId: req.params.taskId!,
      projectId: req.projectContext!.projectId,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
      actorProjectRole: req.projectContext!.projectRole,
      correlationId: req.correlationId,
    });
    sendSuccess(res, null);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * Comments controller singleton.
 */
export const commentsController = {
  createComment,
  listComments,
  getComment,
  updateComment,
  deleteComment,
};
