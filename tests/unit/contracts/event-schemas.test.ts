/**
 * @file tests/unit/contracts/event-schemas.test.ts
 * @description Unit tests verifying Zod schemas for all 13 frozen SRS §7.2 real-time events.
 */

import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { EVENT_SCHEMAS, type EventName } from '../../../shared/event-schemas.js';
import { FROZEN_REALTIME_EVENTS } from '../../../src/config/policy.js';

const validPayloads: Record<EventName, unknown> = {
  'task.created': {
    taskId: randomUUID(),
    title: 'Implement auth',
    status: 'TODO',
    priority: 'HIGH',
  },
  'task.updated': {
    taskId: randomUUID(),
    changes: { title: 'Updated title', priority: 'CRITICAL' },
  },
  'task.status_changed': {
    taskId: randomUUID(),
    oldStatus: 'TODO',
    newStatus: 'IN_PROGRESS',
  },
  'task.assigned': {
    taskId: randomUUID(),
    assigned: {
      userId: randomUUID(),
      action: 'assigned',
    },
  },
  'task.deleted': {
    taskId: randomUUID(),
  },
  'comment.created': {
    commentId: randomUUID(),
    taskId: randomUUID(),
    body: 'Looks good to me!',
  },
  'comment.updated': {
    commentId: randomUUID(),
    taskId: randomUUID(),
    body: 'Edited comment',
    updatedAt: new Date().toISOString(),
  },
  'comment.deleted': {
    commentId: randomUUID(),
    taskId: randomUUID(),
  },
  'project.updated': {
    projectId: randomUUID(),
    changes: { title: 'New Project Name' },
  },
  'notification.created': {
    notificationId: randomUUID(),
    type: 'TASK_ASSIGNED',
    payload: { taskId: randomUUID() },
  },
  'risk.detected': {
    riskId: randomUUID(),
    riskType: 'WORKLOAD',
    severity: 'High',
    reason: 'Assignee workload exceeds threshold',
  },
  'risk.updated': {
    riskId: randomUUID(),
    status: 'Resolved',
    resolvedAt: new Date().toISOString(),
  },
  'membership.changed': {
    userId: randomUUID(),
    role: 'Contributor',
    action: 'added',
  },
};

const invalidPayloads: Record<EventName, unknown> = {
  'task.created': {
    taskId: 'not-a-uuid',
    title: 'Missing valid status',
    status: 'INVALID_STATUS',
    priority: 'HIGH',
  },
  'task.updated': {
    taskId: randomUUID(),
    // missing changes
  },
  'task.status_changed': {
    taskId: randomUUID(),
    oldStatus: 'TODO',
    newStatus: 'BLOCKED',
  },
  'task.assigned': {
    taskId: randomUUID(),
    assigned: {
      userId: randomUUID(),
      action: 'reassigned',
    },
  },
  'task.deleted': {
    taskId: 12345,
  },
  'comment.created': {
    commentId: randomUUID(),
    taskId: randomUUID(),
    // missing body
  },
  'comment.updated': {
    commentId: randomUUID(),
    taskId: randomUUID(),
    body: 'Edited comment',
    updatedAt: 'not-an-iso-datetime',
  },
  'comment.deleted': {
    commentId: 'not-a-uuid',
    taskId: randomUUID(),
  },
  'project.updated': {
    projectId: randomUUID(),
    changes: 'not-an-object',
  },
  'notification.created': {
    notificationId: randomUUID(),
    type: 42,
    payload: {},
  },
  'risk.detected': {
    riskId: randomUUID(),
    riskType: 'UNKNOWN_RISK',
    severity: 'High',
    reason: 'Invalid riskType',
  },
  'risk.updated': {
    riskId: randomUUID(),
    status: 'Open',
    resolvedAt: 'invalid-date',
  },
  'membership.changed': {
    userId: randomUUID(),
    role: 'Contributor',
    action: 'promoted',
  },
};

describe('EVENT_SCHEMAS — 13 Frozen Real-Time Event Contracts', () => {
  it('contains schemas for all 13 FROZEN_REALTIME_EVENTS and no extras', () => {
    const schemaKeys = Object.keys(EVENT_SCHEMAS).sort();
    const frozenValues = Object.values(FROZEN_REALTIME_EVENTS).sort();

    expect(schemaKeys).toHaveLength(13);
    expect(frozenValues).toHaveLength(13);
    expect(schemaKeys).toEqual(frozenValues);
  });

  it.each(Object.keys(EVENT_SCHEMAS) as EventName[])(
    'validates a known-valid payload for %s',
    (eventName) => {
      const schema = EVENT_SCHEMAS[eventName];
      const result = schema.safeParse(validPayloads[eventName]);
      expect(result.success).toBe(true);
    },
  );

  it.each(Object.keys(EVENT_SCHEMAS) as EventName[])(
    'rejects an invalid payload for %s',
    (eventName) => {
      const schema = EVENT_SCHEMAS[eventName];
      const result = schema.safeParse(invalidPayloads[eventName]);
      expect(result.success).toBe(false);
    },
  );

  it('accepts null resolvedAt for open risk.updated payloads', () => {
    const result = EVENT_SCHEMAS['risk.updated'].safeParse({
      riskId: randomUUID(),
      status: 'Open',
      resolvedAt: null,
    });
    expect(result.success).toBe(true);
  });
});
