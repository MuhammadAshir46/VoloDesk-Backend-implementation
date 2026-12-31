/**
 * @file tests/unit/notifications/validation.test.ts
 * @description Unit tests for strict notification parameter and query Zod validation schemas.
 */

import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  NOTIFICATION_TYPES,
  listNotificationsQuerySchema,
  notificationIdParamSchema,
} from '../../../src/modules/notifications/index.js';

describe('Notifications Validation Schemas', () => {
  it('parses an empty list query with canonical defaults', () => {
    const parsed = listNotificationsQuerySchema.parse({});
    expect(parsed).toEqual({
      page: 1,
      limit: 20,
      unreadOnly: false,
    });
  });

  it('parses unreadOnly: "false" explicitly to boolean false (avoids z.coerce.boolean bug)', () => {
    const parsed = listNotificationsQuerySchema.parse({ unreadOnly: 'false' });
    expect(parsed.unreadOnly).toBe(false);
  });

  it('parses unreadOnly: "true" to boolean true', () => {
    const parsed = listNotificationsQuerySchema.parse({ unreadOnly: 'true' });
    expect(parsed.unreadOnly).toBe(true);
  });

  it('rejects unreadOnly: "yes" with a validation error', () => {
    const result = listNotificationsQuerySchema.safeParse({ unreadOnly: 'yes' });
    expect(result.success).toBe(false);
  });

  it('rejects invalid UUID in :id route param', () => {
    const result = notificationIdParamSchema.safeParse({ id: 'not-a-uuid' });
    expect(result.success).toBe(false);
  });

  it('accepts valid UUID in :id route param and rejects unknown param keys', () => {
    const id = randomUUID();
    expect(notificationIdParamSchema.parse({ id })).toEqual({ id });
    expect(notificationIdParamSchema.safeParse({ id, extra: '1' }).success).toBe(false);
  });

  it('rejects limit > 100', () => {
    const result = listNotificationsQuerySchema.safeParse({ limit: '101' });
    expect(result.success).toBe(false);
  });

  it('rejects unknown query keys via .strict()', () => {
    const result = listNotificationsQuerySchema.safeParse({
      page: '1',
      unknownFilter: 'abc',
    });
    expect(result.success).toBe(false);
  });

  it('rejects out-of-scope notification types such as TASK_COMMENT', () => {
    const result = listNotificationsQuerySchema.safeParse({
      type: 'TASK_COMMENT',
    });
    expect(result.success).toBe(false);
  });

  it('accepts all 9 notification types (8 frozen + RISK_CRITICAL)', () => {
    expect(NOTIFICATION_TYPES).toHaveLength(9);
    for (const type of NOTIFICATION_TYPES) {
      const result = listNotificationsQuerySchema.safeParse({ type });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.type).toBe(type);
      }
    }
  });

  it('rejects non-ISO since timestamp and accepts ISO-8601 since timestamp', () => {
    expect(listNotificationsQuerySchema.safeParse({ since: 'not-a-date' }).success).toBe(false);
    const iso = '2026-12-05T10:15:30.000Z';
    const ok = listNotificationsQuerySchema.safeParse({ since: iso });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.since).toBe(iso);
    }
  });

  it('rejects page=0 and permissive numeric strings like "12abc"', () => {
    expect(listNotificationsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ page: '12abc' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ limit: '20px' }).success).toBe(false);
  });

  it('accepts UUID v1, UUID v4, and uppercase UUID strings for :id param', () => {
    const v4 = randomUUID();
    const v1 = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
    const upper = v4.toUpperCase();

    expect(notificationIdParamSchema.parse({ id: v4 })).toEqual({ id: v4 });
    expect(notificationIdParamSchema.parse({ id: v1 })).toEqual({ id: v1 });
    expect(notificationIdParamSchema.parse({ id: upper })).toEqual({ id: upper });
  });

  it('rejects empty string, number, null, and missing id in :id param schema', () => {
    expect(notificationIdParamSchema.safeParse({ id: '' }).success).toBe(false);
    expect(notificationIdParamSchema.safeParse({ id: 12345 }).success).toBe(false);
    expect(notificationIdParamSchema.safeParse({ id: null }).success).toBe(false);
    expect(notificationIdParamSchema.safeParse({}).success).toBe(false);
  });

  it('rejects non-canonical unreadOnly strings ("0", "1", "TRUE", "FALSE")', () => {
    expect(listNotificationsQuerySchema.safeParse({ unreadOnly: '0' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ unreadOnly: '1' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ unreadOnly: 'TRUE' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ unreadOnly: 'FALSE' }).success).toBe(false);
  });

  it('explicitly rejects all out-of-scope notification type strings', () => {
    const outOfScope = [
      'TASK_COMMENT',
      'PROJECT_UPDATED',
      'TEAM_MEMBER_ADDED',
      'TEAM_MEMBER_REMOVED',
      'TASK_DEPENDENCY_ADDED',
    ];
    for (const type of outOfScope) {
      expect(listNotificationsQuerySchema.safeParse({ type }).success).toBe(false);
    }
  });

  it('accepts ISO-8601 since without milliseconds and with timezone offset, rejecting date-only strings', () => {
    expect(listNotificationsQuerySchema.safeParse({ since: '2026-12-05T10:15:30Z' }).success).toBe(
      true,
    );
    expect(
      listNotificationsQuerySchema.safeParse({ since: '2026-12-05T10:15:30+05:00' }).success,
    ).toBe(true);
    expect(listNotificationsQuerySchema.safeParse({ since: '2026-12-05' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ since: '' }).success).toBe(false);
  });

  it('rejects negative, fractional, empty, and zero values for page and limit while accepting 1 and 100 bounds', () => {
    expect(listNotificationsQuerySchema.safeParse({ page: '-1' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ page: '1.5' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ page: '   ' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ page: '' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ limit: '-10' }).success).toBe(false);
    expect(listNotificationsQuerySchema.safeParse({ limit: '1.5' }).success).toBe(false);

    expect(listNotificationsQuerySchema.parse({ page: 1, limit: 1 })).toEqual({
      page: 1,
      limit: 1,
      unreadOnly: false,
    });
    expect(listNotificationsQuerySchema.parse({ page: '2', limit: '100' })).toEqual({
      page: 2,
      limit: 100,
      unreadOnly: false,
    });
  });

  it('parses combined full filter query accurately', () => {
    const since = '2026-12-05T10:15:30.000Z';
    const parsed = listNotificationsQuerySchema.parse({
      page: '3',
      limit: '50',
      unreadOnly: 'true',
      type: 'COMMENT_MENTION',
      since,
    });

    expect(parsed).toEqual({
      page: 3,
      limit: 50,
      unreadOnly: true,
      type: 'COMMENT_MENTION',
      since,
    });
  });
});
