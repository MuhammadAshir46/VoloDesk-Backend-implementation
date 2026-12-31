/**
 * @file src/modules/notifications/notifications.types.ts
 * @description Frozen notification type constants, DTO contracts, and service/repository interfaces.
 */

import type { PaginationMeta } from '../../core/responses/index.js';

/**
 * Frozen SRS v3.0 / Phase 8 C0 (DEC-802) notification event types (VARCHAR(50)).
 * Phase 12.x-BE (DEC-12x-01) added `RISK_CRITICAL` for advisory PIRAE Critical risk inbox alerts.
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
  'RISK_CRITICAL',
] as const;

/**
 * Literal union of the 9 notification types (8 frozen Phase 8 + RISK_CRITICAL).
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
 * Phase 12.x-BE — Payload shape for `RISK_CRITICAL` notifications.
 *
 * Emitted when PIRAE detects a new Critical risk or escalates an existing
 * Open risk to Critical severity. Advisory only — no autonomous action.
 *
 * Extends `Record<string, unknown>` so it is directly assignable to
 * `CreateNotificationInput.payload` without casts.
 * `riskType` and `priorSeverity` are typed as `string` to avoid importing
 * from the `risks` module (zero circular import risk).
 */
export interface RiskCriticalNotificationPayload extends Record<string, unknown> {
  /** Project context — required for notification.created envelope + future FE deep link. */
  projectId: string;
  projectTitle: string;
  /** Risk record UUID — enables 24h cooldown DB dedupe (DEC-12x-04). */
  riskId: string;
  /** 'WORKLOAD' is the only rule emitting Critical per SRS 3.0 §8.5. */
  riskType: string;
  severity: 'Critical';
  /** Advisory reason text from SyncDetectedItem / SyncUpdatedItem. */
  reason: string;
  /** 'detected' = new Critical; 'escalated' = non-Critical -> Critical transition. */
  trigger: 'detected' | 'escalated';
  /** Present only when trigger === 'escalated'. */
  priorSeverity?: string;
  /** PIRAE_SYSTEM_ACTOR_ID — system-generated advisory. */
  actorId: string;
  actorName: string;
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
