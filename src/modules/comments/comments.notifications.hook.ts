/**
 * @file src/modules/comments/comments.notifications.hook.ts
 * @description Transaction-safe COMMENT_MENTION notification producer for the Comments module
 * (Phase 8 Package D — NP-01, DEC-803).
 *
 * Persists `notifications` rows atomically inside `input.tx` via `createInTransaction`
 * and returns `PendingNotificationEmit[]` for post-commit Socket.IO emission.
 * Never emits Socket.IO / Redis Pub/Sub events inside this hook.
 */

import { logger } from '../../core/logger/index.js';
import { createInTransaction } from '../notifications/notifications.service.js';
import type { CreateNotificationInput } from '../notifications/notifications.types.js';
import type { CommentNotificationHook } from './comments.types.js';

const SNIPPET_MAX_LENGTH = 160;
const SNIPPET_ELLIPSIS = '...';

function truncateSnippet(body: string): string {
  if (body.length <= SNIPPET_MAX_LENGTH) {
    return body;
  }
  // Surrogate-safe truncation (Package 8 G.5a fix).
  // body.slice() operates on UTF-16 code units — slicing mid-emoji produces
  // an orphan high surrogate, which Prisma cannot serialize to JSONB
  // (throws "unexpected end of hex escape"). Iterate code points instead
  // and stop before exceeding the UTF-16 budget so emoji never split.
  const budget = SNIPPET_MAX_LENGTH - SNIPPET_ELLIPSIS.length;
  let out = '';
  for (const cp of Array.from(body)) {
    if (out.length + cp.length > budget) break;
    out += cp;
  }
  return `${out}${SNIPPET_ELLIPSIS}`;
}

/**
 * Persists deduplicated `COMMENT_MENTION` notifications for active, non-self
 * mentioned users inside `input.tx` and returns pending descriptors for
 * post-commit real-time delivery.
 */
export const commentNotificationHook: CommentNotificationHook = async (input) => {
  if (input.mentionedUserIds.length === 0) {
    return [];
  }

  const [actorRow, taskRow] = await Promise.all([
    input.tx.user.findUnique({
      where: { id: input.authorId },
      select: { fullName: true },
    }),
    input.tx.task.findUnique({
      where: { id: input.taskId },
      select: { title: true },
    }),
  ]);

  if (!actorRow || !taskRow) {
    logger.warn(
      {
        commentId: input.commentId,
        taskId: input.taskId,
        authorId: input.authorId,
        hasActor: Boolean(actorRow),
        hasTask: Boolean(taskRow),
      },
      'Skipping COMMENT_MENTION notifications: actor or task not found in transaction',
    );
    return [];
  }

  const snippet = truncateSnippet(input.body);

  const notificationInputs: CreateNotificationInput[] = input.mentionedUserIds.map((userId) => ({
    userId,
    type: 'COMMENT_MENTION',
    payload: {
      projectId: input.projectId,
      taskId: input.taskId,
      taskTitle: taskRow.title,
      commentId: input.commentId,
      actorId: input.authorId,
      actorName: actorRow.fullName,
      snippet,
    },
    dedupeKey: input.commentId,
  }));

  return createInTransaction(input.tx, input.authorId, notificationInputs);
};
