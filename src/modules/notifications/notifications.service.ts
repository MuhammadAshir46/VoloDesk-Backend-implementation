/**
 * @file src/modules/notifications/notifications.service.ts
 * @description Business logic and orchestration for the Notifications module (Phase 8 C4).
 *
 * Enforces self-suppression, active-user filtering, per-recipient deduplication,
 * pre-generated UUIDs for post-commit Socket.IO emission, and anti-enumeration 404s.
 */

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { logger } from '../../core/logger/index.js';
import { NotFoundError } from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import {
  createMany,
  listByUser,
  countUnreadByUser,
  markReadAtomic,
  markAllReadForUser,
  type CreateNotificationRow,
} from './notifications.repository.js';
import {
  toNotificationDTO,
  toNotificationListDTO,
} from './notifications.mapper.js';
import type {
  NotificationDTO,
  NotificationListDTO,
  UnreadCountDTO,
  MarkAllReadDTO,
  PendingNotificationEmit,
  CreateNotificationInput,
  ListNotificationsFilters,
} from './notifications.types.js';
import * as notificationEvents from './notifications.events.js';

/**
 * 1. Persists deduplicated notifications for active non-actor recipients inside caller's transaction.
 * Does NOT emit any real-time events; returns `PendingNotificationEmit[]` for post-commit dispatch.
 */
export async function createInTransaction(
  tx: Prisma.TransactionClient,
  actorId: string,
  inputs: CreateNotificationInput[],
): Promise<PendingNotificationEmit[]> {
  if (inputs.length === 0) {
    return [];
  }

  // 1. Self-suppression: exclude actor's own userId
  const nonSelf = inputs.filter((input) => input.userId !== actorId);
  if (nonSelf.length === 0) {
    return [];
  }

  // 2. Active-user filter within the same transaction
  const uniqueUserIds = Array.from(new Set(nonSelf.map((input) => input.userId)));
  const activeUsers = await tx.user.findMany({
    where: { id: { in: uniqueUserIds }, isActive: true },
    select: { id: true },
  });
  const activeSet = new Set(activeUsers.map((user) => user.id));
  const activeInputs = nonSelf.filter((input) => activeSet.has(input.userId));
  if (activeInputs.length === 0) {
    return [];
  }

  // 3. Per-recipient deduplication (first occurrence wins)
  const seen = new Set<string>();
  const survivors: CreateNotificationInput[] = [];
  for (const input of activeInputs) {
    const key = `${input.userId}:${input.type}:${input.dedupeKey}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    survivors.push(input);
  }

  if (survivors.length === 0) {
    return [];
  }

  // 4. Pre-generate UUIDs so pending emits reference persisted notification IDs
  const rows: CreateNotificationRow[] = [];
  const pending: PendingNotificationEmit[] = [];

  for (const survivor of survivors) {
    const id = randomUUID();
    rows.push({
      id,
      userId: survivor.userId,
      type: survivor.type,
      payload: survivor.payload,
    });

    const projectId =
      typeof survivor.payload.projectId === 'string'
        ? survivor.payload.projectId
        : undefined;

    pending.push({
      notificationId: id,
      userId: survivor.userId,
      type: survivor.type,
      payload: survivor.payload,
      ...(projectId !== undefined ? { projectId } : {}),
    });
  }

  await createMany(rows, tx);
  return pending;
}

/**
 * 2. Dispatches pending `notification.created` real-time events post-commit.
 * Best-effort per item: logs warnings and never throws.
 */
export async function emitPendingNotifications(
  pending: PendingNotificationEmit[],
  actorId: string,
): Promise<void> {
  if (pending.length === 0) {
    return;
  }

  for (const item of pending) {
    try {
      await notificationEvents.emitNotificationCreated({
        notificationId: item.notificationId,
        userId: item.userId,
        type: item.type,
        payload: item.payload,
        projectId: item.projectId,
        actorId,
      });
    } catch (err: unknown) {
      logger.warn(
        { err, notificationId: item.notificationId, userId: item.userId },
        'Failed to emit pending notification (non-fatal)',
      );
    }
  }
}

/**
 * 3. Lists paginated notifications for the authenticated user.
 */
export async function listForUser(
  userId: string,
  filters: ListNotificationsFilters,
): Promise<NotificationListDTO> {
  const { rows, total } = await listByUser(userId, filters);
  return toNotificationListDTO(rows, total, filters.page, filters.limit);
}

/**
 * 4. Returns unread notification count for the authenticated user.
 */
export async function getUnreadCount(userId: string): Promise<UnreadCountDTO> {
  const count = await countUnreadByUser(userId);
  return { unreadCount: count };
}

/**
 * 5. Atomically and idempotently marks a user-owned notification as read.
 * Maps both missing and cross-user notifications to 404 NOTIFICATION_NOT_FOUND.
 */
export async function markAsRead(
  userId: string,
  notificationId: string,
): Promise<NotificationDTO> {
  const result = await markReadAtomic(notificationId, userId);

  if (!result.found || !result.notification) {
    throw new NotFoundError('Notification not found', ERROR_CODES.NOTIFICATION_NOT_FOUND);
  }

  return toNotificationDTO(result.notification);
}

/**
 * 6. Marks all unread notifications for the user as read.
 */
export async function markAllAsRead(userId: string): Promise<MarkAllReadDTO> {
  const result = await markAllReadForUser(userId);
  return {
    updatedCount: result.updatedCount,
    readAt: result.readAt.toISOString(),
  };
}
