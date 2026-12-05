/**
 * @file src/modules/comments/comments.mapper.ts
 * @description Pure synchronous mappers transforming Prisma `Comment` records
 * and author projections into public `CommentDTO` and `CommentListDTO` shapes.
 *
 * Pure module: no database access, no side effects, never throws.
 */

import {
  COMMENT_EDIT_WINDOW_MS,
  type CommentAuthorDTO,
  type CommentDTO,
  type CommentListDTO,
} from "./comments.types.js";

/**
 * Minimal comment row shape accepted by the pure mapper.
 */
export interface MappableCommentRow {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: Date;
  updatedAt: Date | null;
  mentions: ReadonlyArray<{ userId: string }>;
  author?: CommentAuthorDTO;
}

function fallbackAuthor(authorId: string): CommentAuthorDTO {
  return {
    id: authorId,
    email: "",
    fullName: "",
    globalRole: "Team Member",
  };
}

/**
 * Computes the BR-COL-02 15-minute edit cutoff timestamp in ISO-8601 format.
 */
export function computeEditableUntil(createdAt: Date): string {
  return new Date(createdAt.getTime() + COMMENT_EDIT_WINDOW_MS).toISOString();
}

/**
 * Maps a persisted comment row and its author projection into a `CommentDTO`.
 */
export function toCommentDTO(
  row: MappableCommentRow,
  author?: CommentAuthorDTO,
): CommentDTO {
  const resolvedAuthor = author ?? row.author ?? fallbackAuthor(row.authorId);

  return {
    id: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    author: {
      id: resolvedAuthor.id,
      email: resolvedAuthor.email,
      fullName: resolvedAuthor.fullName,
      globalRole: resolvedAuthor.globalRole,
    },
    body: row.body,
    mentions: row.mentions.map((mention) => mention.userId),
    editableUntil: computeEditableUntil(row.createdAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

/**
 * Maps a paginated set of comment rows into the standard `CommentListDTO`
 * (`data` + `meta` matching `sendPaginated`).
 */
export function toCommentListDTO(
  rows: ReadonlyArray<MappableCommentRow>,
  total: number,
  page: number,
  limit: number,
  authorsMap?: ReadonlyMap<string, CommentAuthorDTO>,
): CommentListDTO {
  const totalPages = limit > 0 ? Math.ceil(total / limit) : 0;

  return {
    data: rows.map((row) =>
      toCommentDTO(row, authorsMap?.get(row.authorId) ?? row.author),
    ),
    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}
