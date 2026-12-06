/**
 * @file tests/unit/notifications/mapper.test.ts
 * @description Unit tests for pure notification DTO and list mapper functions.
 */

import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  NOTIFICATION_TYPES,
  toNotificationDTO,
  toNotificationListDTO,
  type MappableNotificationRow,
} from '../../../src/modules/notifications/index.js';

describe('Notifications Pure Mappers', () => {
  it('toNotificationDTO maps all fields and serializes Date fields to ISO-8601', () => {
    const id = randomUUID();
    const userId = randomUUID();
    const createdAt = new Date('2026-12-05T08:30:00.000Z');
    const readAt = new Date('2026-12-05T09:00:00.000Z');

    const row: MappableNotificationRow = {
      id,
      userId,
      type: 'TASK_ASSIGNED',
      payload: { taskId: randomUUID(), projectId: randomUUID(), title: 'Fix auth' },
      readAt,
      createdAt,
    };

    const dto = toNotificationDTO(row);

    expect(dto).toEqual({
      id,
      userId,
      type: 'TASK_ASSIGNED',
      payload: row.payload,
      readAt: '2026-12-05T09:00:00.000Z',
      createdAt: '2026-12-05T08:30:00.000Z',
    });
  });

  it('toNotificationDTO preserves readAt: null as null', () => {
    const row: MappableNotificationRow = {
      id: randomUUID(),
      userId: randomUUID(),
      type: 'COMMENT_MENTION',
      payload: { commentId: randomUUID(), taskId: randomUUID() },
      readAt: null,
      createdAt: new Date('2026-12-05T08:30:00.000Z'),
    };

    const dto = toNotificationDTO(row);
    expect(dto.readAt).toBeNull();
    expect(dto.createdAt).toBe('2026-12-05T08:30:00.000Z');
  });

  it('toNotificationDTO safely falls back to {} when payload is non-object', () => {
    const row: MappableNotificationRow = {
      id: randomUUID(),
      userId: randomUUID(),
      type: 'PROJECT_ARCHIVED',
      payload: null,
      readAt: null,
      createdAt: new Date('2026-12-05T08:30:00.000Z'),
    };

    expect(toNotificationDTO(row).payload).toEqual({});
  });

  it('toNotificationListDTO maps rows and computes totalPages correctly', () => {
    const rows: MappableNotificationRow[] = [
      {
        id: randomUUID(),
        userId: randomUUID(),
        type: 'TASK_STATUS_CHANGED',
        payload: { taskId: randomUUID(), oldStatus: 'TODO', newStatus: 'IN_PROGRESS' },
        readAt: null,
        createdAt: new Date('2026-12-05T10:00:00.000Z'),
      },
      {
        id: randomUUID(),
        userId: randomUUID(),
        type: 'PROJECT_MEMBER_ADDED',
        payload: { projectId: randomUUID(), role: 'Contributor' },
        readAt: new Date('2026-12-05T10:05:00.000Z'),
        createdAt: new Date('2026-12-05T10:01:00.000Z'),
      },
    ];

    const list = toNotificationListDTO(rows, 45, 2, 20);

    expect(list.rows).toHaveLength(2);
    expect(list.meta).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      totalPages: 3,
    });
  });

  it('toNotificationListDTO returns empty rows and totalPages: 0 when total is 0', () => {
    const list = toNotificationListDTO([], 0, 1, 20);

    expect(list).toEqual({
      rows: [],
      meta: {
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      },
    });
  });

  it('toNotificationDTO preserves empty object and deeply nested payload structures', () => {
    const emptyRow: MappableNotificationRow = {
      id: randomUUID(),
      userId: randomUUID(),
      type: 'PROJECT_ARCHIVED',
      payload: {},
      readAt: null,
      createdAt: new Date('2026-12-05T11:00:00.000Z'),
    };
    expect(toNotificationDTO(emptyRow).payload).toEqual({});

    const nestedPayload = {
      projectId: randomUUID(),
      details: { tags: ['alpha', 'beta'], counts: [1, 2, 3], nested: { ok: true } },
    };
    const nestedRow: MappableNotificationRow = {
      ...emptyRow,
      id: randomUUID(),
      payload: nestedPayload,
    };
    expect(toNotificationDTO(nestedRow).payload).toEqual(nestedPayload);
  });

  it('toNotificationDTO falls back to {} for arrays and primitive payload values', () => {
    const base = {
      id: randomUUID(),
      userId: randomUUID(),
      type: 'TASK_ASSIGNED',
      readAt: null,
      createdAt: new Date('2026-12-05T11:00:00.000Z'),
    };

    expect(toNotificationDTO({ ...base, payload: [1, 2, 3] }).payload).toEqual({});
    expect(toNotificationDTO({ ...base, payload: 'string-payload' }).payload).toEqual({});
    expect(toNotificationDTO({ ...base, payload: 42 }).payload).toEqual({});
  });

  it('toNotificationDTO preserves every frozen NotificationType and UUID faithfully', () => {
    for (const type of NOTIFICATION_TYPES) {
      const id = randomUUID();
      const userId = randomUUID();
      const dto = toNotificationDTO({
        id,
        userId,
        type,
        payload: { kind: type },
        readAt: null,
        createdAt: new Date('2026-12-05T12:00:00.000Z'),
      });
      expect(dto.id).toBe(id);
      expect(dto.userId).toBe(userId);
      expect(dto.type).toBe(type);
    }
  });

  it('toNotificationListDTO computes totalPages accurately across exact divisors and ceil boundaries', () => {
    expect(toNotificationListDTO([], 20, 1, 20).meta.totalPages).toBe(1);
    expect(toNotificationListDTO([], 40, 1, 20).meta.totalPages).toBe(2);
    expect(toNotificationListDTO([], 21, 2, 20).meta.totalPages).toBe(2);
    expect(toNotificationListDTO([], 100, 5, 10).meta).toEqual({
      page: 5,
      limit: 10,
      total: 100,
      totalPages: 10,
    });
    expect(toNotificationListDTO([], 1, 1, 100).meta.totalPages).toBe(1);
  });

  it('toNotificationListDTO returns totalPages: 0 when limit <= 0', () => {
    expect(toNotificationListDTO([], 25, 1, 0).meta.totalPages).toBe(0);
    expect(toNotificationListDTO([], 25, 1, -5).meta.totalPages).toBe(0);
  });

  it('toNotificationListDTO maps multiple rows in input order with exact 4 meta keys', () => {
    const sampleRows: MappableNotificationRow[] = Array.from({ length: 4 }, (_, i) => ({
      id: randomUUID(),
      userId: randomUUID(),
      type: 'TASK_ASSIGNED',
      payload: { idx: i },
      readAt: null,
      createdAt: new Date('2026-12-05T12:00:00.000Z'),
    }));

    const dto = toNotificationListDTO(sampleRows, 4, 1, 10);
    expect(dto.rows.map((r) => r.id)).toEqual(sampleRows.map((r) => r.id));
    expect(Object.keys(dto.meta).sort()).toEqual(['limit', 'page', 'total', 'totalPages']);
  });
});

