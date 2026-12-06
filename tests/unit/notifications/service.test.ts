/**
 * @file tests/unit/notifications/service.test.ts
 * @description Unit/service tests for notifications business logic against real PostgreSQL.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import { NotFoundError } from '../../../src/core/errors/AppError.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import {
  createInTransaction,
  emitPendingNotifications,
  listForUser,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  type CreateNotificationInput,
  type PendingNotificationEmit,
} from '../../../src/modules/notifications/index.js';
import * as notificationEvents from '../../../src/modules/notifications/notifications.events.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';

describe('Notifications Service (Real PostgreSQL)', () => {
  let actorUser: TempUser;
  let recipientUser: TempUser;
  let secondRecipient: TempUser;
  let inactiveUser: TempUser;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    actorUser = await seedTempUser();
    recipientUser = await seedTempUser();
    secondRecipient = await seedTempUser();
    inactiveUser = await seedTempUser();

    await prisma.user.update({
      where: { id: inactiveUser.id },
      data: { isActive: false },
    });

    createdUserIds.push(actorUser.id, recipientUser.id, secondRecipient.id, inactiveUser.id);
  });

  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    for (const userId of createdUserIds) {
      await deleteTempUser(userId);
    }
  });

  describe('createInTransaction', () => {
    it('returns empty array immediately when inputs are empty', async () => {
      const pending = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, []),
      );
      expect(pending).toEqual([]);
    });

    it('enforces self-suppression by excluding actorId while keeping other recipients', async () => {
      const taskId = randomUUID();
      const inputs: CreateNotificationInput[] = [
        {
          userId: actorUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId },
          dedupeKey: `task:${taskId}`,
        },
        {
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId },
          dedupeKey: `task:${taskId}`,
        },
      ];

      const pending = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, inputs),
      );

      expect(pending).toHaveLength(1);
      expect(pending[0]?.userId).toBe(recipientUser.id);

      const actorCount = await prisma.notification.count({ where: { userId: actorUser.id } });
      const recipientCount = await prisma.notification.count({
        where: { userId: recipientUser.id },
      });
      expect(actorCount).toBe(0);
      expect(recipientCount).toBe(1);
    });

    it('filters out inactive users within the transaction', async () => {
      const inputs: CreateNotificationInput[] = [
        {
          userId: inactiveUser.id,
          type: 'COMMENT_MENTION',
          payload: { commentId: randomUUID() },
          dedupeKey: 'mention:1',
        },
      ];

      const pending = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, inputs),
      );

      expect(pending).toEqual([]);
      const persisted = await prisma.notification.count({
        where: { userId: inactiveUser.id },
      });
      expect(persisted).toBe(0);
    });

    it('deduplicates repeated (userId, type, dedupeKey) keeping first occurrence', async () => {
      const sharedDedupeKey = `comment:${randomUUID()}`;
      const inputs: CreateNotificationInput[] = [
        {
          userId: recipientUser.id,
          type: 'COMMENT_MENTION',
          payload: { order: 'first' },
          dedupeKey: sharedDedupeKey,
        },
        {
          userId: recipientUser.id,
          type: 'COMMENT_MENTION',
          payload: { order: 'duplicate' },
          dedupeKey: sharedDedupeKey,
        },
        {
          userId: secondRecipient.id,
          type: 'COMMENT_MENTION',
          payload: { order: 'second-user' },
          dedupeKey: sharedDedupeKey,
        },
      ];

      const pending = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, inputs),
      );

      expect(pending).toHaveLength(2);
      const firstForRecipient = pending.find((p) => p.userId === recipientUser.id);
      expect(firstForRecipient?.payload).toEqual({ order: 'first' });

      const countForRecipient = await prisma.notification.count({
        where: { userId: recipientUser.id },
      });
      expect(countForRecipient).toBe(1);
    });

    it('derives projectId from payload.projectId when string and omits when absent', async () => {
      const projectId = randomUUID();
      const inputs: CreateNotificationInput[] = [
        {
          userId: recipientUser.id,
          type: 'PROJECT_MEMBER_ADDED',
          payload: { projectId, role: 'Contributor' },
          dedupeKey: `member:${projectId}`,
        },
        {
          userId: secondRecipient.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId: randomUUID() },
          dedupeKey: 'no-project',
        },
      ];

      const pending = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, inputs),
      );

      expect(pending).toHaveLength(2);
      const withProject = pending.find((p) => p.userId === recipientUser.id);
      const withoutProject = pending.find((p) => p.userId === secondRecipient.id);

      expect(withProject?.projectId).toBe(projectId);
      expect(withoutProject?.projectId).toBeUndefined();
    });
  });

  describe('emitPendingNotifications', () => {
    it('does nothing and does not throw when pending array is empty', async () => {
      const spy = vi
        .spyOn(notificationEvents, 'emitNotificationCreated')
        .mockResolvedValue(true);

      try {
        await expect(emitPendingNotifications([], actorUser.id)).resolves.toBeUndefined();
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it('invokes emitNotificationCreated for each pending item with actorId and projectId', async () => {
      const spy = vi
        .spyOn(notificationEvents, 'emitNotificationCreated')
        .mockResolvedValue(true);

      const projectId = randomUUID();
      const n1 = randomUUID();
      const n2 = randomUUID();
      const pending: PendingNotificationEmit[] = [
        {
          notificationId: n1,
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId: randomUUID(), projectId },
          projectId,
        },
        {
          notificationId: n2,
          userId: secondRecipient.id,
          type: 'COMMENT_MENTION',
          payload: { commentId: randomUUID() },
        },
      ];

      try {
        await emitPendingNotifications(pending, actorUser.id);

        expect(spy).toHaveBeenCalledTimes(2);
        expect(spy).toHaveBeenNthCalledWith(1, {
          notificationId: n1,
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: pending[0]!.payload,
          projectId,
          actorId: actorUser.id,
        });
        expect(spy).toHaveBeenNthCalledWith(2, {
          notificationId: n2,
          userId: secondRecipient.id,
          type: 'COMMENT_MENTION',
          payload: pending[1]!.payload,
          projectId: undefined,
          actorId: actorUser.id,
        });
      } finally {
        spy.mockRestore();
      }
    });

    it('continues emitting remaining notifications if one emit throws unexpectedly', async () => {
      const spy = vi
        .spyOn(notificationEvents, 'emitNotificationCreated')
        .mockRejectedValueOnce(new Error('Simulated emit crash'))
        .mockResolvedValueOnce(true);

      const pending: PendingNotificationEmit[] = [
        {
          notificationId: randomUUID(),
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: {},
        },
        {
          notificationId: randomUUID(),
          userId: secondRecipient.id,
          type: 'TASK_UNASSIGNED',
          payload: {},
        },
      ];

      try {
        await expect(emitPendingNotifications(pending, actorUser.id)).resolves.toBeUndefined();
        expect(spy).toHaveBeenCalledTimes(2);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('markAsRead', () => {
    it('returns NotificationDTO with readAt populated for owner', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: {
          id,
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId: randomUUID() },
        },
      });

      const dto = await markAsRead(recipientUser.id, id);
      expect(dto.id).toBe(id);
      expect(dto.userId).toBe(recipientUser.id);
      expect(dto.readAt).not.toBeNull();
      expect(typeof dto.createdAt).toBe('string');
    });

    it('throws NotFoundError(NOTIFICATION_NOT_FOUND) for cross-user or missing ID', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: {
          id,
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: {},
        },
      });

      await expect(markAsRead(secondRecipient.id, id)).rejects.toSatisfy((err: unknown) => {
        return err instanceof NotFoundError && err.code === ERROR_CODES.NOTIFICATION_NOT_FOUND;
      });

      await expect(markAsRead(recipientUser.id, randomUUID())).rejects.toSatisfy(
        (err: unknown) => {
          return err instanceof NotFoundError && err.code === ERROR_CODES.NOTIFICATION_NOT_FOUND;
        },
      );
    });
  });

  describe('markAllAsRead', () => {
    it('marks only caller unread rows and returns updatedCount: 0 on second call', async () => {
      await prisma.notification.createMany({
        data: [
          {
            id: randomUUID(),
            userId: recipientUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
          },
          {
            id: randomUUID(),
            userId: recipientUser.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
          },
          {
            id: randomUUID(),
            userId: secondRecipient.id,
            type: 'PROJECT_ARCHIVED',
            payload: {},
            readAt: null,
          },
        ],
      });

      const first = await markAllAsRead(recipientUser.id);
      expect(first.updatedCount).toBe(2);
      expect(typeof first.readAt).toBe('string');

      const second = await markAllAsRead(recipientUser.id);
      expect(second.updatedCount).toBe(0);

      const otherUnread = await prisma.notification.count({
        where: { userId: secondRecipient.id, readAt: null },
      });
      expect(otherUnread).toBe(1);
    });

    it('returns updatedCount: 0 and ISO-8601 readAt when caller has only already-read rows', async () => {
      await prisma.notification.create({
        data: {
          id: randomUUID(),
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: {},
          readAt: new Date(),
        },
      });

      const res = await markAllAsRead(recipientUser.id);
      expect(res.updatedCount).toBe(0);
      expect(typeof res.readAt).toBe('string');
      expect(Number.isNaN(Date.parse(res.readAt))).toBe(false);
    });
  });

  describe('extended service coverage (listForUser, getUnreadCount, dedupe & emit edges)', () => {
    it('createInTransaction skips non-string projectId, distinguishes unique dedupeKeys, and generates unique UUIDs', async () => {
      const taskId = randomUUID();
      const inputs: CreateNotificationInput[] = [
        {
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId, projectId: 12345 },
          dedupeKey: `k1:${taskId}`,
        },
        {
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId },
          dedupeKey: `k2:${taskId}`,
        },
        {
          userId: recipientUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId },
          dedupeKey: `k3:${taskId}`,
        },
      ];

      const pending = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, inputs),
      );

      expect(pending).toHaveLength(3);
      expect(pending[0]?.projectId).toBeUndefined();
      expect(new Set(pending.map((p) => p.notificationId)).size).toBe(3);

      const dbCount = await prisma.notification.count({
        where: { userId: recipientUser.id },
      });
      expect(dbCount).toBe(3);
    });

    it('createInTransaction returns [] when all inputs belong to actorId or inactive users', async () => {
      const onlyActor = await prisma.$transaction((tx) =>
        createInTransaction(tx, actorUser.id, [
          {
            userId: actorUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            dedupeKey: 'self',
          },
        ]),
      );
      expect(onlyActor).toEqual([]);
    });

    it('emitPendingNotifications emits 3 items in order and continues when one returns false', async () => {
      const spy = vi
        .spyOn(notificationEvents, 'emitNotificationCreated')
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);

      const items: PendingNotificationEmit[] = [0, 1, 2].map((i) => ({
        notificationId: randomUUID(),
        userId: recipientUser.id,
        type: 'TASK_STATUS_CHANGED',
        payload: { step: i },
      }));

      try {
        await expect(emitPendingNotifications(items, actorUser.id)).resolves.toBeUndefined();
        expect(spy).toHaveBeenCalledTimes(3);
        expect(spy.mock.calls.map((c) => c[0].notificationId)).toEqual(
          items.map((i) => i.notificationId),
        );
      } finally {
        spy.mockRestore();
      }
    });

    it('listForUser maps DTOs with totalPages on page=2 and returns totalPages=0 when empty', async () => {
      const empty = await listForUser(recipientUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: false,
      });
      expect(empty).toEqual({
        rows: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
      });

      const base = new Date('2026-12-04T00:00:00.000Z').getTime();
      await prisma.notification.createMany({
        data: [0, 1, 2, 3, 4].map((idx) => ({
          id: randomUUID(),
          userId: recipientUser.id,
          type: idx % 2 === 0 ? 'TASK_ASSIGNED' : 'COMMENT_MENTION',
          payload: { idx },
          readAt: idx === 0 ? new Date() : null,
          createdAt: new Date(base + idx * 1000),
        })),
      });

      const page2 = await listForUser(recipientUser.id, {
        page: 2,
        limit: 2,
        unreadOnly: false,
      });
      expect(page2.rows).toHaveLength(2);
      expect(page2.meta).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });
      expect(typeof page2.rows[0]?.createdAt).toBe('string');

      const filtered = await listForUser(recipientUser.id, {
        page: 1,
        limit: 10,
        unreadOnly: true,
        type: 'TASK_ASSIGNED',
      });
      expect(filtered.meta.total).toBe(2);
    });

    it('getUnreadCount returns { unreadCount: N } scoped strictly to caller', async () => {
      await prisma.notification.createMany({
        data: [
          { id: randomUUID(), userId: recipientUser.id, type: 'TASK_ASSIGNED', payload: {} },
          { id: randomUUID(), userId: recipientUser.id, type: 'TASK_ASSIGNED', payload: {} },
          {
            id: randomUUID(),
            userId: recipientUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: new Date(),
          },
          { id: randomUUID(), userId: secondRecipient.id, type: 'TASK_ASSIGNED', payload: {} },
        ],
      });

      expect(await getUnreadCount(recipientUser.id)).toEqual({ unreadCount: 2 });
      expect(await getUnreadCount(secondRecipient.id)).toEqual({ unreadCount: 1 });
    });
  });
});

