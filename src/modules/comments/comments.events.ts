/**
 * @file src/modules/comments/comments.events.ts
 * @description Real-time event emission helpers for the Comments module.
 * Wraps `publishRealtime` in `emitBestEffort` (matching `tasks.service.ts`)
 * so event broadcast failures never fail or roll back committed DB mutations.
 *
 * All 3 events target the `project:${projectId}` room per `shared/socket.contract.ts`.
 */

import { logger } from "../../core/logger/index.js";
import { publishRealtime } from "../../infra/redis/publisher.js";
import {
  REALTIME_EVENTS,
  projectRoom,
  type CommentCreatedData,
  type CommentDeletedData,
  type CommentUpdatedData,
  type ProjectRoomId,
  type RealtimeEventName,
  type UserRoomId,
} from "../../../shared/socket.contract.js";

/**
 * Best-effort realtime emit mirroring `tasks.service.ts`.
 * Called strictly AFTER transaction commit; logs a warning and never throws.
 */
async function emitBestEffort<T>(
  event: RealtimeEventName,
  projectId: string,
  actorId: string,
  data: T,
  rooms: Array<ProjectRoomId | UserRoomId>,
): Promise<void> {
  try {
    await publishRealtime(event, projectId, actorId, data, rooms);
  } catch (err: unknown) {
    logger.warn({ err, projectId, event }, "Realtime emit failed (non-fatal)");
  }
}

/**
 * Emits frozen `comment.created` event to `project:${projectId}` after commit.
 * Payload matches `CommentCreatedData`: `{ commentId, taskId, body }`.
 */
export async function emitCommentCreated(input: {
  commentId: string;
  taskId: string;
  projectId: string;
  actorId: string;
  body: string;
}): Promise<void> {
  const payload: CommentCreatedData = {
    commentId: input.commentId,
    taskId: input.taskId,
    body: input.body,
  };

  await emitBestEffort(
    REALTIME_EVENTS.COMMENT_CREATED,
    input.projectId,
    input.actorId,
    payload,
    [projectRoom(input.projectId)],
  );
}

/**
 * Emits frozen `comment.updated` event to `project:${projectId}` after commit.
 * Payload matches `CommentUpdatedData`: `{ commentId, taskId, body, updatedAt }`.
 */
export async function emitCommentUpdated(input: {
  commentId: string;
  taskId: string;
  projectId: string;
  actorId: string;
  body: string;
  updatedAt: string;
}): Promise<void> {
  const payload: CommentUpdatedData = {
    commentId: input.commentId,
    taskId: input.taskId,
    body: input.body,
    updatedAt: input.updatedAt,
  };

  await emitBestEffort(
    REALTIME_EVENTS.COMMENT_UPDATED,
    input.projectId,
    input.actorId,
    payload,
    [projectRoom(input.projectId)],
  );
}

/**
 * Emits frozen `comment.deleted` event to `project:${projectId}` after commit.
 * Payload matches `CommentDeletedData`: `{ commentId, taskId }`.
 */
export async function emitCommentDeleted(input: {
  commentId: string;
  taskId: string;
  projectId: string;
  actorId: string;
}): Promise<void> {
  const payload: CommentDeletedData = {
    commentId: input.commentId,
    taskId: input.taskId,
  };

  await emitBestEffort(
    REALTIME_EVENTS.COMMENT_DELETED,
    input.projectId,
    input.actorId,
    payload,
    [projectRoom(input.projectId)],
  );
}
