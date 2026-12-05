/**
 * @file src/modules/comments/comments.repository.ts
 * @description Pure Prisma persistence layer for `Comment` and `CommentMention`.
 *
 * No business logic, no authorization checks, no `AppError`, and no Zod imports.
 * Every function accepts an optional transaction client (`tx?: DbClient`) and
 * falls back to the shared `prisma` singleton when omitted.
 */

import type { Comment, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../../core/db/prisma.js";
import type { ListCommentsQuery } from "./comments.types.js";

/**
 * Database client union supporting both the singleton `prisma` instance
 * and an active `Prisma.TransactionClient`.
 */
export type DbClient = Prisma.TransactionClient | PrismaClient;

function clientOrDefault(tx?: DbClient): DbClient {
  return tx ?? prisma;
}

/**
 * Minimal public projection selected from `users` for comment authors.
 */
export const COMMENT_AUTHOR_SELECT = {
  id: true,
  email: true,
  fullName: true,
  globalRole: true,
} as const;

/**
 * Standard relational include for loading a comment with its author summary
 * and mentioned user IDs.
 */
export const COMMENT_WITH_RELATIONS_INCLUDE = {
  author: {
    select: COMMENT_AUTHOR_SELECT,
  },
  mentions: {
    select: { userId: true },
    orderBy: { userId: "asc" as const },
  },
} as const;

/**
 * Author projection row matching `COMMENT_AUTHOR_SELECT`.
 */
export type CommentAuthorRow = Prisma.UserGetPayload<{
  select: typeof COMMENT_AUTHOR_SELECT;
}>;

/**
 * Comment row bundled with its `author` summary and `mentions` join rows.
 */
export type CommentWithRelations = Prisma.CommentGetPayload<{
  include: typeof COMMENT_WITH_RELATIONS_INCLUDE;
}>;

/**
 * Task + parent project metadata needed before creating or listing comments.
 */
export interface TaskContextRow {
  id: string;
  projectId: string;
  status: string;
}

/**
 * Comment + owning task/project metadata used by `resolveCommentProject`
 * and service-layer edit/delete enforcement.
 */
export interface CommentTaskContextRow {
  commentId: string;
  taskId: string;
  authorId: string;
  projectId: string;
  createdAt: Date;
  body: string;
}

/**
 * Finds a single comment by UUID, including author summary and mention user IDs.
 */
export async function findById(
  id: string,
  tx?: DbClient,
): Promise<CommentWithRelations | null> {
  const db = clientOrDefault(tx);
  return db.comment.findUnique({
    where: { id },
    include: COMMENT_WITH_RELATIONS_INCLUDE,
  });
}

/**
 * Lists paginated comments for a task with deterministic sorting.
 */
export async function listByTask(
  taskId: string,
  query: ListCommentsQuery,
  tx?: DbClient,
): Promise<{ rows: CommentWithRelations[]; total: number }> {
  const db = clientOrDefault(tx);
  const where: Prisma.CommentWhereInput = { taskId };
  const skip = (query.page - 1) * query.limit;
  const take = query.limit;

  const orderBy: Prisma.CommentOrderByWithRelationInput[] =
    query.sort === "updatedAt"
      ? [
          { updatedAt: { sort: query.order, nulls: "last" } },
          { createdAt: query.order },
          { id: "asc" },
        ]
      : [{ createdAt: query.order }, { id: "asc" }];

  const [rows, total] = await Promise.all([
    db.comment.findMany({
      where,
      orderBy,
      skip,
      take,
      include: COMMENT_WITH_RELATIONS_INCLUDE,
    }),
    db.comment.count({ where }),
  ]);

  return { rows, total };
}

/**
 * Inserts a new `Comment` and optional deduplicated `CommentMention` rows
 * atomically, returning the comment with author and mention relations loaded.
 */
export async function create(
  data: {
    taskId: string;
    authorId: string;
    body: string;
    mentions: string[];
  },
  tx?: DbClient,
): Promise<CommentWithRelations> {
  const db = clientOrDefault(tx);
  const uniqueMentionIds = Array.from(new Set(data.mentions));

  return db.comment.create({
    data: {
      taskId: data.taskId,
      authorId: data.authorId,
      body: data.body,
      ...(uniqueMentionIds.length > 0
        ? {
            mentions: {
              create: uniqueMentionIds.map((userId) => ({ userId })),
            },
          }
        : {}),
    },
    include: COMMENT_WITH_RELATIONS_INCLUDE,
  });
}

/**
 * Updates a comment's `body` and explicitly stamps `updatedAt` (since
 * `Comment.updatedAt` is nullable without `@updatedAt` in `schema.prisma`).
 */
export async function update(
  id: string,
  data: { body: string },
  tx?: DbClient,
): Promise<CommentWithRelations> {
  const db = clientOrDefault(tx);
  return db.comment.update({
    where: { id },
    data: {
      body: data.body,
      updatedAt: new Date(),
    },
    include: COMMENT_WITH_RELATIONS_INCLUDE,
  });
}

/**
 * Permanently deletes a comment row (`comment_mentions` and `attachments`
 * cascade per `schema.prisma`).
 */
export async function hardDelete(id: string, tx?: DbClient): Promise<Comment> {
  const db = clientOrDefault(tx);
  return db.comment.delete({
    where: { id },
  });
}

/**
 * Loads minimal task and parent project status context for a task UUID.
 */
export async function loadTaskContext(
  taskId: string,
  tx?: DbClient,
): Promise<TaskContextRow | null> {
  const db = clientOrDefault(tx);
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      projectId: true,
      project: {
        select: { status: true },
      },
    },
  });

  if (!task) {
    return null;
  }

  return {
    id: task.id,
    projectId: task.projectId,
    status: task.project.status,
  };
}

/**
 * Filters candidate user UUIDs down to active members of `projectId`.
 * Returns immediately with `[]` when `userIds` is empty.
 */
export async function filterProjectMembers(
  projectId: string,
  userIds: string[],
  tx?: DbClient,
): Promise<string[]> {
  if (userIds.length === 0) {
    return [];
  }

  const db = clientOrDefault(tx);
  const uniqueIds = Array.from(new Set(userIds));
  const members = await db.projectMember.findMany({
    where: {
      projectId,
      userId: { in: uniqueIds },
      user: { isActive: true },
    },
    select: { userId: true },
  });

  return members.map((member) => member.userId);
}

/**
 * Loads comment ownership and parent project context for `:commentId` routes.
 */
export async function loadCommentTaskContext(
  commentId: string,
  tx?: DbClient,
): Promise<CommentTaskContextRow | null> {
  const db = clientOrDefault(tx);
  const row = await db.comment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      taskId: true,
      authorId: true,
      body: true,
      createdAt: true,
      task: {
        select: { projectId: true },
      },
    },
  });

  if (!row) {
    return null;
  }

  return {
    commentId: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    projectId: row.task.projectId,
    createdAt: row.createdAt,
    body: row.body,
  };
}

// ── Cross-module lookups ──

/**
 * Returns the subset of `userIds` that correspond to existing active users.
 * Used by `comments.service.ts` for two-stage mention validation:
 * - Stage 1: `filterExistingActiveUsers` -> missing/inactive -> `MENTION_INVALID_USER`
 * - Stage 2: `filterProjectMembers` -> non-members -> `MENTION_NOT_PROJECT_MEMBER`
 *
 * @param userIds - Candidate mention IDs (already normalized by mentions parser)
 * @param tx - Optional Prisma transaction client
 * @returns Array of valid active user IDs (subset of input)
 */
export async function filterExistingActiveUsers(
  userIds: string[],
  tx?: DbClient,
): Promise<string[]> {
  if (userIds.length === 0) {
    return [];
  }

  const db = clientOrDefault(tx);
  const uniqueIds = Array.from(new Set(userIds));
  const users = await db.user.findMany({
    where: {
      id: { in: uniqueIds },
      isActive: true,
    },
    select: { id: true },
  });

  return users.map((u) => u.id);
}

/**
 * Comments repository singleton.
 */
export const commentsRepository = {
  findById,
  listByTask,
  create,
  update,
  hardDelete,
  loadTaskContext,
  filterProjectMembers,
  filterExistingActiveUsers,
  loadCommentTaskContext,
};
