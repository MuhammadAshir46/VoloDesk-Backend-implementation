/**
 * @file src/modules/comments/comments.types.ts
 * @description Domain types, DTO contracts, constants, and extension hook
 * signatures for the Comments & Mentions module (Phase 7A).
 *
 * Schema authority: `prisma/schema.prisma` (`Comment`, `CommentMention`, `User`)
 * and SRS v3.0 §4.8, §6.2, Appendix A. Flat comment model (no threading).
 */

import type { Prisma } from '@prisma/client';
import { APP_CONSTANTS } from '../../config/constants.js';
import type { PaginationMeta } from '../../core/responses/index.js';
import type { PendingNotificationEmit } from '../notifications/notifications.types.js';
import type {
  CreateCommentInput,
  ListCommentsQuery,
  UpdateCommentInput,
} from './comments.validation.js';

/**
 * BR-COL-02 / FR-COMM-03: 15-minute edit window from comment creation,
 * referenced directly from frozen `APP_CONSTANTS`.
 */
export const COMMENT_EDIT_WINDOW_MS = APP_CONSTANTS.COMMENT_EDIT_WINDOW_MS;

export type { CreateCommentInput, UpdateCommentInput, ListCommentsQuery };

/**
 * Minimal public author projection included on each `CommentDTO`.
 */
export interface CommentAuthorDTO {
  id: string;
  email: string;
  fullName: string;
  globalRole: string;
}

/**
 * Public DTO returned by every endpoint that exposes a Comment.
 * Matches SRS §6.2 (`body`, `updatedAt`) and OpenAPI `Comment` schema
 * (`mentions`, computed `editableUntil`).
 */
export interface CommentDTO {
  id: string;
  taskId: string;
  authorId: string;
  author: CommentAuthorDTO;
  body: string;
  mentions: string[];
  editableUntil: string;
  createdAt: string;
  updatedAt: string | null;
}

/**
 * Paginated list payload compatible with `sendPaginated` (`data` + `meta`).
 */
export interface CommentListDTO {
  data: CommentDTO[];
  meta: PaginationMeta;
}

/**
 * Caller authorization and tracing context passed into comment service operations.
 */
export interface CommentAuthority {
  actorId: string;
  actorGlobalRole: string;
  projectRole: 'Manager' | 'Contributor' | 'Viewer';
  correlationId?: string;
}

/**
 * Input passed to the Phase 8 notification hook when a comment with
 * validated mentions is created inside a transaction.
 */
export interface CommentNotificationHookInput {
  commentId: string;
  taskId: string;
  projectId: string;
  authorId: string;
  mentionedUserIds: string[];
  body: string;
  tx: Prisma.TransactionClient;
}

/**
 * Extension hook for Phase 8 (Notifications) integration.
 * Persists notifications inside `input.tx` and returns pending descriptors
 * for post-commit real-time emission (`DEC-803`).
 */
export type CommentNotificationHook = (
  input: CommentNotificationHookInput,
) => Promise<PendingNotificationEmit[]>;
