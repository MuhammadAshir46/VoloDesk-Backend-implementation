/**
 * @file src/modules/notifications/index.ts
 * @description Public barrel entry point for the notifications module.
 */

export {
  NOTIFICATION_TYPES,
  type NotificationType,
  type NotificationDTO,
  type NotificationListDTO,
  type UnreadCountDTO,
  type MarkAllReadDTO,
  type ListNotificationsFilters,
  type PendingNotificationEmit,
  type CreateNotificationInput,
  type RiskCriticalNotificationPayload,
  type MappableNotificationRow,
} from './notifications.types.js';

export {
  notificationIdParamSchema,
  listNotificationsQuerySchema,
  type NotificationIdParam,
  type ListNotificationsQuery,
} from './notifications.validation.js';

export { toNotificationDTO, toNotificationListDTO } from './notifications.mapper.js';

export {
  createMany,
  findByIdForUser,
  listByUser,
  countUnreadByUser,
  markReadAtomic,
  markAllReadForUser,
  deleteOlderThanBatch,
  type CreateNotificationRow,
  type MarkReadResult,
  type MarkAllReadResult,
} from './notifications.repository.js';

// Package C — service and events
export {
  createInTransaction,
  emitPendingNotifications,
  listForUser,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
} from './notifications.service.js';
export {
  emitNotificationCreated,
  type EmitNotificationCreatedInput,
} from './notifications.events.js';

// Package F — retention worker
export {
  startRetentionWorker,
  stopRetentionWorker,
  processRetentionBatch,
} from './notifications.retention.js';
