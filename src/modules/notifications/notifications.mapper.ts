/**
 * @file src/modules/notifications/notifications.mapper.ts
 * @description Pure synchronous mappers transforming persisted notification rows into public DTOs.
 */

import type {
  MappableNotificationRow,
  NotificationDTO,
  NotificationListDTO,
  NotificationType,
} from './notifications.types.js';

function toPayloadRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

/**
 * Maps a persisted notification row into a public `NotificationDTO`.
 */
export function toNotificationDTO(row: MappableNotificationRow): NotificationDTO {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type as NotificationType,
    payload: toPayloadRecord(row.payload),
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Maps a paginated slice of notification rows and total count into `NotificationListDTO`.
 */
export function toNotificationListDTO(
  rows: ReadonlyArray<MappableNotificationRow>,
  total: number,
  page: number,
  limit: number,
): NotificationListDTO {
  const totalPages = limit > 0 ? Math.ceil(total / limit) : 0;

  return {
    rows: rows.map(toNotificationDTO),
    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}
