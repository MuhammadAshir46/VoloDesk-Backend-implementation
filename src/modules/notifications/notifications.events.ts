/**
 * @file src/modules/notifications/notifications.events.ts
 * @description Single-event real-time emitter for `notification.created` (Event #10).
 *
 * Emits exclusively to the recipient's personal user room (`user:${userId}`) post-commit.
 */

import { publishRealtime } from '../../infra/redis/publisher.js';
import { logger } from '../../core/logger/index.js';
import {
  REALTIME_EVENTS,
  userRoom,
} from '../../../shared/socket.contract.js';
import type { NotificationType } from './notifications.types.js';

export interface EmitNotificationCreatedInput {
  notificationId: string;
  userId: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  projectId?: string;
  actorId: string;
}

/**
 * Emit a single `notification.created` (Event #10) to the recipient's personal room.
 * Best-effort: never throws. Returns true on success, false on failure.
 * MUST be called post-commit only.
 */
export async function emitNotificationCreated(
  input: EmitNotificationCreatedInput,
): Promise<boolean> {
  try {
    const ok = await publishRealtime(
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      input.projectId,
      input.actorId,
      {
        notificationId: input.notificationId,
        type: input.type,
        payload: input.payload,
      },
      [userRoom(input.userId)],
    );
    if (!ok) {
      logger.warn(
        { notificationId: input.notificationId, userId: input.userId },
        'notification.created publish returned false',
      );
    }
    return ok;
  } catch (err: unknown) {
    logger.warn(
      { err, notificationId: input.notificationId },
      'notification.created emit threw unexpectedly',
    );
    return false;
  }
}
