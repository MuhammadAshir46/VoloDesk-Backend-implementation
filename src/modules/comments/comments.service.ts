/**
 * @file src/modules/comments/comments.service.ts
 * @description Business logic, resource-level authorization, 15-minute edit
 * window enforcement (FR-COMM-03 / BR-COL-02), two-stage mention validation,
 * transactional audit logging, and post-commit realtime event emission for
 * Comments & Mentions (Phase 7B).
 *
 * AUTHORIZATION BOUNDARIES:
 * - Middleware (Chunk 7C) enforces authentication, project membership, and
 *   global/project role gates.
 * - Service enforces resource-level ownership & temporal policy:
 *   - Edit (`updateComment`): author-only + within 15-minute creation window.
 *   - Delete (`deleteComment`): Option A (SRS Appendix A + Sprint 8 E-012) —
 *     author OR project `Manager` OR global `Administrator`.
 */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../core/db/prisma.js";
import { AppError, NotFoundError } from "../../core/errors/AppError.js";
import { ERROR_CODES } from "../../core/errors/codes.js";
import type { GlobalRole } from "../../core/middleware/authorize.js";
import type { ProjectRole } from "../projects/index.js";
import {
  COMMENT_EDIT_WINDOW_MS,
  type CommentDTO,
  type CommentListDTO,
  type CommentNotificationHookInput,
  type CreateCommentInput,
  type ListCommentsQuery,
  type UpdateCommentInput,
} from "./comments.types.js";
import {
  create as repoCreate,
  filterExistingActiveUsers,
  filterProjectMembers,
  findById,
  hardDelete as repoHardDelete,
  listByTask,
  loadTaskContext,
  update as repoUpdate,
} from "./comments.repository.js";
import { toCommentDTO, toCommentListDTO } from "./comments.mapper.js";
import { normalizeMentionIds } from "./comments.mentions.parser.js";
import {
  emitCommentCreated,
  emitCommentDeleted,
  emitCommentUpdated,
} from "./comments.events.js";
import { noOpCommentNotificationHook } from "./comments.notifications.hook.js";

/**
 * Creates a comment on a task inside `prisma.$transaction`, validates mentions
 * in two stages (active user check -> project membership check), invokes the
 * deferred Phase 8 notification hook, writes an inline `Comment` `CREATE` audit
 * row, and emits `comment.created` to `project:${projectId}` after commit.
 *
 * @throws NotFoundError (`TASK_NOT_FOUND`) if task does not exist or belongs to another project.
 * @throws AppError (422 `MENTION_INVALID_USER`) if any mentioned user is missing or inactive.
 * @throws AppError (422 `MENTION_NOT_PROJECT_MEMBER`) if any mentioned user is not a member of `projectId`.
 */
export async function createComment(args: {
  taskId: string;
  projectId: string;
  actorId: string;
  input: CreateCommentInput;
  correlationId: string | undefined;
}): Promise<CommentDTO> {
  const correlationId = args.correlationId ?? randomUUID();

  const result = await prisma.$transaction(async (tx) => {
    const task = await loadTaskContext(args.taskId, tx);
    if (!task || task.projectId !== args.projectId) {
      throw new NotFoundError("Task not found", ERROR_CODES.TASK_NOT_FOUND);
    }

    const normalizedMentions = normalizeMentionIds(args.input.mentions);

    if (normalizedMentions.length > 0) {
      // Stage 1: verify all candidate user IDs exist and are active.
      const existingActiveIds = await filterExistingActiveUsers(
        normalizedMentions,
        tx,
      );
      const existingSet = new Set(existingActiveIds);
      const invalidUserIds = normalizedMentions.filter(
        (id) => !existingSet.has(id),
      );
      if (invalidUserIds.length > 0) {
        throw new AppError(
          "One or more mentioned users do not exist or are inactive",
          422,
          ERROR_CODES.MENTION_INVALID_USER,
          { invalidUserIds },
        );
      }

      // Stage 2: verify all active users are members of the target project.
      const memberIds = await filterProjectMembers(
        args.projectId,
        existingActiveIds,
        tx,
      );
      const memberSet = new Set(memberIds);
      const nonMemberUserIds = existingActiveIds.filter(
        (id) => !memberSet.has(id),
      );
      if (nonMemberUserIds.length > 0) {
        throw new AppError(
          "One or more mentioned users are not project members",
          422,
          ERROR_CODES.MENTION_NOT_PROJECT_MEMBER,
          { nonMemberUserIds },
        );
      }
    }

    const comment = await repoCreate(
      {
        taskId: args.taskId,
        authorId: args.actorId,
        body: args.input.body,
        mentions: normalizedMentions,
      },
      tx,
    );

    const hookInput: CommentNotificationHookInput = {
      commentId: comment.id,
      taskId: comment.taskId,
      projectId: task.projectId,
      authorId: comment.authorId,
      mentionedUserIds: normalizedMentions,
      tx,
    };
    await noOpCommentNotificationHook(hookInput);

    await tx.auditLog.create({
      data: {
        actorId: args.actorId,
        action: "CREATE",
        entityType: "Comment",
        entityId: comment.id,
        correlationId,
        oldValues: {} as Prisma.InputJsonObject,
        newValues: {
          body: comment.body,
          mentions: normalizedMentions,
          taskId: comment.taskId,
        } as Prisma.InputJsonObject,
      },
    });

    return toCommentDTO(comment);
  });

  await emitCommentCreated({
    commentId: result.id,
    taskId: result.taskId,
    projectId: args.projectId,
    actorId: args.actorId,
    body: result.body,
  });

  return result;
}

/**
 * Lists paginated comments for a task. Pure read — no audit log, no realtime event.
 *
 * @throws NotFoundError (`TASK_NOT_FOUND`) if no matching task exists.
 */
export async function listComments(args: {
  taskId: string;
  query: ListCommentsQuery;
}): Promise<CommentListDTO> {
  const task = await loadTaskContext(args.taskId);
  if (!task) {
    throw new NotFoundError("Task not found", ERROR_CODES.TASK_NOT_FOUND);
  }

  const { rows, total } = await listByTask(args.taskId, args.query);
  return toCommentListDTO(rows, total, args.query.page, args.query.limit);
}

/**
 * Retrieves a single comment scoped to a task. Pure read — no audit log, no realtime event.
 *
 * @throws NotFoundError (`COMMENT_NOT_FOUND`) if comment is missing or belongs to another task.
 */
export async function getComment(args: {
  commentId: string;
  taskId: string;
}): Promise<CommentDTO> {
  const comment = await findById(args.commentId);
  if (!comment || comment.taskId !== args.taskId) {
    throw new NotFoundError("Comment not found", ERROR_CODES.COMMENT_NOT_FOUND);
  }

  return toCommentDTO(comment);
}

/**
 * Edits an existing comment inside `prisma.$transaction`.
 *
 * Enforces author-only ownership first (no admin/manager override per FR-COMM-03),
 * then enforces the 15-minute creation edit window (BR-COL-02). Writes an inline
 * `Comment` `UPDATE` audit row and emits `comment.updated` after commit.
 *
 * @throws NotFoundError (`COMMENT_NOT_FOUND`) if comment is missing or belongs to another task.
 * @throws AppError (403 `COMMENT_NOT_AUTHOR`) if caller is not the comment author.
 * @throws AppError (403 `COMMENT_EDIT_WINDOW_EXPIRED`) if more than 15 minutes elapsed since creation.
 */
export async function updateComment(args: {
  commentId: string;
  taskId: string;
  projectId: string;
  actorId: string;
  actorGlobalRole: GlobalRole;
  actorProjectRole: ProjectRole;
  input: UpdateCommentInput;
  correlationId: string | undefined;
}): Promise<CommentDTO> {
  const correlationId = args.correlationId ?? randomUUID();

  const result = await prisma.$transaction(async (tx) => {
    const comment = await findById(args.commentId, tx);
    if (!comment || comment.taskId !== args.taskId) {
      throw new NotFoundError(
        "Comment not found",
        ERROR_CODES.COMMENT_NOT_FOUND,
      );
    }

    // Author check runs first: non-authors receive COMMENT_NOT_AUTHOR rather
    // than a misleading window-expired message. No Admin/Manager edit override.
    if (comment.authorId !== args.actorId) {
      throw new AppError(
        "Only the comment author can edit this comment",
        403,
        ERROR_CODES.COMMENT_NOT_AUTHOR,
      );
    }

    const editableUntilMs =
      comment.createdAt.getTime() + COMMENT_EDIT_WINDOW_MS;
    if (Date.now() > editableUntilMs) {
      /**
       * 403 — temporal authorization expiry per FR-COMM-03 / BR-COL-02.
       * Not 400/422: request payload is valid and caller is authenticated;
       * the 15-minute edit authorization window has closed.
       */
      throw new AppError(
        "Edit window (15 minutes) has expired",
        403,
        ERROR_CODES.COMMENT_EDIT_WINDOW_EXPIRED,
      );
    }

    const oldValues = { body: comment.body };
    const updated = await repoUpdate(
      comment.id,
      { body: args.input.body },
      tx,
    );

    await tx.auditLog.create({
      data: {
        actorId: args.actorId,
        action: "UPDATE",
        entityType: "Comment",
        entityId: comment.id,
        correlationId,
        oldValues: oldValues as Prisma.InputJsonObject,
        newValues: { body: updated.body } as Prisma.InputJsonObject,
      },
    });

    return toCommentDTO(updated);
  });

  await emitCommentUpdated({
    commentId: result.id,
    taskId: result.taskId,
    projectId: args.projectId,
    actorId: args.actorId,
    body: result.body,
    updatedAt: result.updatedAt ?? new Date().toISOString(),
  });

  return result;
}

/**
 * Permanently deletes a comment inside `prisma.$transaction` (hard delete;
 * cascades `comment_mentions` and `attachments` via DB foreign keys).
 *
 * Enforces Option A delete authorization (SRS Appendix A + Sprint 8 E-012):
 * author OR project `Manager` OR global `Administrator`. The `isAuthor` check
 * applies regardless of current role so downgraded users can still delete their
 * own comments. Writes an inline `Comment` `DELETE` audit row and emits
 * `comment.deleted` after commit.
 *
 * @throws NotFoundError (`COMMENT_NOT_FOUND`) if comment is missing or belongs to another task.
 * @throws AppError (403 `COMMENT_NOT_AUTHOR`) if caller lacks delete authority.
 */
export async function deleteComment(args: {
  commentId: string;
  taskId: string;
  projectId: string;
  actorId: string;
  actorGlobalRole: GlobalRole;
  actorProjectRole: ProjectRole;
  correlationId: string | undefined;
}): Promise<void> {
  const correlationId = args.correlationId ?? randomUUID();

  await prisma.$transaction(async (tx) => {
    const comment = await findById(args.commentId, tx);
    if (!comment || comment.taskId !== args.taskId) {
      throw new NotFoundError(
        "Comment not found",
        ERROR_CODES.COMMENT_NOT_FOUND,
      );
    }

    const isAuthor = comment.authorId === args.actorId;
    const isManager = args.actorProjectRole === "Manager";
    const isAdmin = args.actorGlobalRole === "Administrator";
    if (!isAuthor && !isManager && !isAdmin) {
      throw new AppError(
        "Not authorized to delete this comment",
        403,
        ERROR_CODES.COMMENT_NOT_AUTHOR,
      );
    }

    const oldValues = {
      body: comment.body,
      authorId: comment.authorId,
      taskId: comment.taskId,
    };

    await repoHardDelete(comment.id, tx);

    await tx.auditLog.create({
      data: {
        actorId: args.actorId,
        action: "DELETE",
        entityType: "Comment",
        entityId: comment.id,
        correlationId,
        oldValues: oldValues as Prisma.InputJsonObject,
        newValues: {} as Prisma.InputJsonObject,
      },
    });
  });

  await emitCommentDeleted({
    commentId: args.commentId,
    taskId: args.taskId,
    projectId: args.projectId,
    actorId: args.actorId,
  });
}

/**
 * Comments domain service singleton.
 */
export const commentsService = {
  createComment,
  listComments,
  getComment,
  updateComment,
  deleteComment,
};
