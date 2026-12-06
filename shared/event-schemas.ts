/**
 * @file shared/event-schemas.ts
 * @description Runtime Zod validation schemas for all 13 frozen SRS §7.2 real-time events.
 *
 * Payload shapes match `shared/socket.contract.ts` and existing `publishRealtime`
 * callsites in `src/modules/**` exactly.
 */

import { z } from 'zod';
import {
  FROZEN_REALTIME_EVENTS,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from '../src/config/policy.js';

export const TaskCreatedSchema = z.object({
  taskId: z.string().uuid(),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  priority: z.enum(TASK_PRIORITIES),
});

export const TaskUpdatedSchema = z.object({
  taskId: z.string().uuid(),
  changes: z.record(z.unknown()),
});

export const TaskStatusChangedSchema = z.object({
  taskId: z.string().uuid(),
  oldStatus: z.enum(TASK_STATUSES),
  newStatus: z.enum(TASK_STATUSES),
});

export const TaskAssignedSchema = z.object({
  taskId: z.string().uuid(),
  assigned: z.object({
    userId: z.string().uuid(),
    action: z.enum(['assigned', 'unassigned']),
  }),
});

export const TaskDeletedSchema = z.object({
  taskId: z.string().uuid(),
});

export const CommentCreatedSchema = z.object({
  commentId: z.string().uuid(),
  taskId: z.string().uuid(),
  body: z.string(),
});

export const CommentUpdatedSchema = z.object({
  commentId: z.string().uuid(),
  taskId: z.string().uuid(),
  body: z.string(),
  updatedAt: z.string().datetime(),
});

export const CommentDeletedSchema = z.object({
  commentId: z.string().uuid(),
  taskId: z.string().uuid(),
});

export const ProjectUpdatedSchema = z.object({
  projectId: z.string().uuid(),
  changes: z.record(z.unknown()),
});

export const NotificationCreatedSchema = z.object({
  notificationId: z.string().uuid(),
  type: z.string(),
  payload: z.record(z.unknown()),
});

export const RiskDetectedSchema = z.object({
  riskId: z.string().uuid(),
  riskType: z.enum(['WORKLOAD', 'DELAY', 'DEPENDENCY', 'PRIORITY']),
  severity: z.enum(['Low', 'Medium', 'High', 'Critical']),
  reason: z.string(),
});

export const RiskUpdatedSchema = z.object({
  riskId: z.string().uuid(),
  status: z.enum(['Open', 'Resolved']),
  resolvedAt: z.string().datetime().nullable(),
});

export const MembershipChangedSchema = z.object({
  userId: z.string().uuid(),
  role: z.string(),
  action: z.enum(['added', 'removed', 'role_updated']),
});

export const EVENT_SCHEMAS = {
  'task.created': TaskCreatedSchema,
  'task.updated': TaskUpdatedSchema,
  'task.status_changed': TaskStatusChangedSchema,
  'task.assigned': TaskAssignedSchema,
  'task.deleted': TaskDeletedSchema,
  'comment.created': CommentCreatedSchema,
  'comment.updated': CommentUpdatedSchema,
  'comment.deleted': CommentDeletedSchema,
  'project.updated': ProjectUpdatedSchema,
  'notification.created': NotificationCreatedSchema,
  'risk.detected': RiskDetectedSchema,
  'risk.updated': RiskUpdatedSchema,
  'membership.changed': MembershipChangedSchema,
} as const;

export type EventName = keyof typeof EVENT_SCHEMAS;
export type EventPayload<E extends EventName> = z.infer<(typeof EVENT_SCHEMAS)[E]>;

// Compile-time check: EVENT_SCHEMAS keys must exactly match FROZEN_REALTIME_EVENTS values
type FrozenEventName = (typeof FROZEN_REALTIME_EVENTS)[keyof typeof FROZEN_REALTIME_EVENTS];
export type EventContractAlignmentCheck = FrozenEventName extends EventName
  ? EventName extends FrozenEventName
    ? true
    : never
  : never;

export const EVENT_SCHEMA_CONTRACT_CHECK: EventContractAlignmentCheck = true;
