/**
 * @file src/modules/comments/comments.notifications.hook.ts
 * @description Notification integration hook for the Comments module.
 *
 * PHASE 7 MVP: This is a production NO-OP stub conforming to the frozen
 * `CommentNotificationHook` contract from `comments.types.ts` (Phase 7A).
 * Phase 8 (Notifications) will replace this implementation body without
 * modifying `comments.service.ts` call sites.
 *
 * Invoked INSIDE the comment creation `prisma.$transaction` so Phase 8 can
 * persist `notifications` rows atomically with comment creation (CA-12).
 */

import type { CommentNotificationHook } from "./comments.types.js";

/**
 * No-op notification hook for Phase 7.
 * Phase 8 will replace this implementation to persist notification rows for
 * `mentionedUserIds` and emit `notification.created` to `user:${userId}` rooms.
 */
export const noOpCommentNotificationHook: CommentNotificationHook = async (
  _input,
) => {
  // Intentionally empty in Phase 7 (Notifications deferred to Phase 8).
  return;
};
