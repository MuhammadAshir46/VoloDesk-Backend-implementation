/**
 * @file src/modules/notifications/notifications.repository.ts
 * @description Pure Prisma data-access layer for the `notifications` table.
 *
 * Contains zero business logic, zero Socket.IO emission, and zero HTTP concerns.
 */

import type { Prisma, Notification } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';
import type {
  NotificationType,
  ListNotificationsFilters,
} from './notifications.types.js';

export interface CreateNotificationRow {
  id: string;
  userId: string;
  type: NotificationType;
  payload: Record<string, unknown>;
}

export interface MarkReadResult {
  found: boolean;
  notification: Notification | null;
}

export interface MarkAllReadResult {
  updatedCount: number;
  readAt: Date;
}

/**
 * 1. Bulk-inserts notification rows inside a required caller transaction.
 */
export async function createMany(
  rows: CreateNotificationRow[],
  tx: Prisma.TransactionClient,
): Promise<number> {
  if (rows.length === 0) {
    return 0;
  }

  const result = await tx.notification.createMany({
    data: rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      type: row.type,
      payload: row.payload as Prisma.InputJsonValue,
    })),
  });

  return result.count;
}

/**
 * 2. Finds a single notification scoped strictly to `userId`.
 */
export async function findByIdForUser(
  id: string,
  userId: string,
  tx?: Prisma.TransactionClient,
): Promise<Notification | null> {
  return (tx ?? prisma).notification.findFirst({
    where: { id, userId },
  });
}

/**
 * 3. Lists paginated notifications for a user with optional unread, type, and since filters.
 */
export async function listByUser(
  userId: string,
  filters: ListNotificationsFilters,
): Promise<{ rows: Notification[]; total: number }> {
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(filters.unreadOnly ? { readAt: null } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.since ? { createdAt: { gte: new Date(filters.since) } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
    }),
    prisma.notification.count({ where }),
  ]);

  return { rows, total };
}

/**
 * 4. Counts unread (`readAt IS NULL`) notifications for a user.
 */
export async function countUnreadByUser(
  userId: string,
  tx?: Prisma.TransactionClient,
): Promise<number> {
  return (tx ?? prisma).notification.count({
    where: { userId, readAt: null },
  });
}

/**
 * 5. Atomically and idempotently marks a single user-owned notification as read.
 */
export async function markReadAtomic(
  id: string,
  userId: string,
  tx?: Prisma.TransactionClient,
): Promise<MarkReadResult> {
  const db = tx ?? prisma;

  await db.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });

  const currentRow = await db.notification.findFirst({
    where: { id, userId },
  });

  return {
    found: currentRow !== null,
    notification: currentRow,
  };
}

/**
 * 6. Marks all unread notifications for a user as read with a shared timestamp.
 */
export async function markAllReadForUser(
  userId: string,
): Promise<MarkAllReadResult> {
  const readAt = new Date();
  const result = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt },
  });

  return {
    updatedCount: result.count,
    readAt,
  };
}

/**
 * 7. Deletes up to `batchSize` notifications created strictly before `cutoff`.
 */
export async function deleteOlderThanBatch(
  cutoff: Date,
  batchSize: number,
): Promise<number> {
  if (batchSize <= 0) {
    return 0;
  }

  const batch = await prisma.notification.findMany({
    where: { createdAt: { lt: cutoff } },
    select: { id: true },
    take: batchSize,
  });

  if (batch.length === 0) {
    return 0;
  }

  const result = await prisma.notification.deleteMany({
    where: { id: { in: batch.map((row) => row.id) } },
  });

  return result.count;
}
