/**
 * @file src/modules/notifications/notifications.types.ts
 * @description Frozen notification type constants, DTO contracts, and service/repository interfaces.
 */

import type { PaginationMeta } from '../../core/responses/index.js';

/**
 * Frozen SRS v3.0 / Phase 8 C0 (DEC-802) notification event types (VARCHAR(50)).
 */
export const NOTIFICATION_TYPES = [
  'COMMENT_MENTION',
  'TASK_ASSIGNED',
  'TASK_UNASSIGNED',
  'TASK_STATUS_CHANGED',
  'PROJECT_MEMBER_ADDED',
  'PROJECT_MEMBER_ROLE_UPDATED',
  'PROJECT_MEMBER_REMOVED',
  'PROJECT_ARCHIVED',
] as const;

/**
 * Literal union of the 8 frozen notification types.
 */
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * Public DTO returned for every notification record.
 */
export interface NotificationDTO {
  id: string;
  userId: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

/**
 * Paginated notification list payload matching `sendPaginated` semantics.
 */
export interface NotificationListDTO {
  rows: NotificationDTO[];
  meta: PaginationMeta;
}

/**
 * Unread notification badge counter DTO.
 */
export interface UnreadCountDTO {
  unreadCount: number;
}

/**
 * Bulk mark-all-read response DTO.
 */
export interface MarkAllReadDTO {
  updatedCount: number;
  readAt: string;
}

/**
 * Query filters passed from controller/validation to repository and service layers.
 */
export interface ListNotificationsFilters {
  page: number;
  limit: number;
  unreadOnly: boolean;
  type?: NotificationType;
  since?: string;
}

/**
 * Post-commit real-time emission descriptor returned by `createInTransaction`
 * and consumed by `emitPendingNotifications`.
 */
export interface PendingNotificationEmit {
  notificationId: string;
  userId: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  projectId?: string;
}

/**
 * Input required to persist a deduplicated notification inside an active transaction.
 */
export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  dedupeKey: string;
}

/**
 * Minimal structural notification row accepted by pure mappers (decoupled from Prisma imports).
 */
export interface MappableNotificationRow {
  id: string;
  userId: string;
  type: string;
  payload: unknown;
  readAt: Date | null;
  createdAt: Date;
}
