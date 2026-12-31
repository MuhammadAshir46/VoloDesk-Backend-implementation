/**
 * @file tests/unit/notifications/coverage-matrix.test.ts
 * @description Cross-module structural invariant tests for frozen Phase 8 exports and notification types.
 */

import { describe, it, expect } from 'vitest';
import * as notificationsBarrel from '../../../src/modules/notifications/index.js';
import * as validationModule from '../../../src/modules/notifications/notifications.validation.js';
import * as mapperModule from '../../../src/modules/notifications/notifications.mapper.js';
import * as repositoryModule from '../../../src/modules/notifications/notifications.repository.js';
import * as serviceModule from '../../../src/modules/notifications/notifications.service.js';
import * as eventsModule from '../../../src/modules/notifications/notifications.events.js';
import * as retentionModule from '../../../src/modules/notifications/notifications.retention.js';
import * as typesModule from '../../../src/modules/notifications/notifications.types.js';

describe('Notifications Module Coverage Matrix & Frozen Contracts', () => {
  it('NOTIFICATION_TYPES has exactly 9 notification types (8 frozen + RISK_CRITICAL)', () => {
    expect(typesModule.NOTIFICATION_TYPES).toHaveLength(9);
  });

  it('NOTIFICATION_TYPES matches exact frozen Phase 8 enum values plus RISK_CRITICAL', () => {
    expect([...typesModule.NOTIFICATION_TYPES].sort()).toEqual(
      [
        'COMMENT_MENTION',
        'PROJECT_ARCHIVED',
        'PROJECT_MEMBER_ADDED',
        'PROJECT_MEMBER_REMOVED',
        'PROJECT_MEMBER_ROLE_UPDATED',
        'RISK_CRITICAL',
        'TASK_ASSIGNED',
        'TASK_STATUS_CHANGED',
        'TASK_UNASSIGNED',
      ].sort(),
    );
  });

  it('NOTIFICATION_TYPES excludes all out-of-scope types (TASK_COMMENT, PROJECT_UPDATED, TEAM_MEMBER_*, TASK_DEPENDENCY_ADDED)', () => {
    const forbidden = [
      'TASK_COMMENT',
      'PROJECT_UPDATED',
      'TEAM_MEMBER_ADDED',
      'TEAM_MEMBER_REMOVED',
      'TASK_DEPENDENCY_ADDED',
    ];
    for (const bad of forbidden) {
      expect(typesModule.NOTIFICATION_TYPES).not.toContain(bad);
    }
  });

  it('validation module exports Zod schemas with .parse and .safeParse', () => {
    expect(typeof validationModule.notificationIdParamSchema.parse).toBe('function');
    expect(typeof validationModule.notificationIdParamSchema.safeParse).toBe('function');
    expect(typeof validationModule.listNotificationsQuerySchema.parse).toBe('function');
    expect(typeof validationModule.listNotificationsQuerySchema.safeParse).toBe('function');
  });

  it('mapper module exports toNotificationDTO and toNotificationListDTO functions', () => {
    expect(typeof mapperModule.toNotificationDTO).toBe('function');
    expect(typeof mapperModule.toNotificationListDTO).toBe('function');
  });

  it('repository module exports all 7 frozen data-access functions', () => {
    expect(typeof repositoryModule.createMany).toBe('function');
    expect(typeof repositoryModule.findByIdForUser).toBe('function');
    expect(typeof repositoryModule.listByUser).toBe('function');
    expect(typeof repositoryModule.countUnreadByUser).toBe('function');
    expect(typeof repositoryModule.markReadAtomic).toBe('function');
    expect(typeof repositoryModule.markAllReadForUser).toBe('function');
    expect(typeof repositoryModule.deleteOlderThanBatch).toBe('function');
  });

  it('service module exports all 6 frozen business-logic functions', () => {
    expect(typeof serviceModule.createInTransaction).toBe('function');
    expect(typeof serviceModule.emitPendingNotifications).toBe('function');
    expect(typeof serviceModule.listForUser).toBe('function');
    expect(typeof serviceModule.getUnreadCount).toBe('function');
    expect(typeof serviceModule.markAsRead).toBe('function');
    expect(typeof serviceModule.markAllAsRead).toBe('function');
  });

  it('events module exports emitNotificationCreated function', () => {
    expect(typeof eventsModule.emitNotificationCreated).toBe('function');
  });

  it('retention module exports all 3 retention lifecycle/worker functions and barrel re-exports all runtime symbols', () => {
    expect(typeof retentionModule.startRetentionWorker).toBe('function');
    expect(typeof retentionModule.stopRetentionWorker).toBe('function');
    expect(typeof retentionModule.processRetentionBatch).toBe('function');

    const expectedBarrelKeys = [
      'NOTIFICATION_TYPES',
      'notificationIdParamSchema',
      'listNotificationsQuerySchema',
      'toNotificationDTO',
      'toNotificationListDTO',
      'createMany',
      'findByIdForUser',
      'listByUser',
      'countUnreadByUser',
      'markReadAtomic',
      'markAllReadForUser',
      'deleteOlderThanBatch',
      'createInTransaction',
      'emitPendingNotifications',
      'listForUser',
      'getUnreadCount',
      'markAsRead',
      'markAllAsRead',
      'emitNotificationCreated',
      'startRetentionWorker',
      'stopRetentionWorker',
      'processRetentionBatch',
    ];

    for (const key of expectedBarrelKeys) {
      expect(notificationsBarrel).toHaveProperty(key);
    }
  });
});
