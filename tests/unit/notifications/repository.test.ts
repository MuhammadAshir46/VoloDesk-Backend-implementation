/**
 * @file tests/unit/notifications/repository.test.ts
 * @description Integration-backed unit tests for `notifications.repository.ts` against real PostgreSQL via Prisma.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import {
  createMany,
  findByIdForUser,
  listByUser,
  countUnreadByUser,
  markReadAtomic,
  markAllReadForUser,
  deleteOlderThanBatch,
  type CreateNotificationRow,
} from '../../../src/modules/notifications/index.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';

describe('Notifications Repository (Real PostgreSQL)', () => {
  let primaryUser: TempUser;
  let otherUser: TempUser;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    primaryUser = await seedTempUser();
    otherUser = await seedTempUser();
    createdUserIds.push(primaryUser.id, otherUser.id);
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

  describe('createMany', () => {
    it('inserts all rows with pre-generated UUIDs inside caller transaction and returns count', async () => {
      const id1 = randomUUID();
      const id2 = randomUUID();
      const rows: CreateNotificationRow[] = [
        {
          id: id1,
          userId: primaryUser.id,
          type: 'TASK_ASSIGNED',
          payload: { taskId: randomUUID(), projectId: randomUUID() },
        },
        {
          id: id2,
          userId: primaryUser.id,
          type: 'COMMENT_MENTION',
          payload: { commentId: randomUUID(), taskId: randomUUID() },
        },
      ];

      const inserted = await prisma.$transaction((tx) => createMany(rows, tx));
      expect(inserted).toBe(2);

      const persisted = await prisma.notification.findMany({
        where: { id: { in: [id1, id2] } },
      });
      expect(persisted).toHaveLength(2);
      expect(persisted.map((r) => r.id).sort()).toEqual([id1, id2].sort());
    });

    it('returns 0 immediately for empty input without failing', async () => {
      const inserted = await prisma.$transaction((tx) => createMany([], tx));
      expect(inserted).toBe(0);
    });
  });

  describe('findByIdForUser', () => {
    it('returns notification row when id and userId match', async () => {
      const id = randomUUID();
      await prisma.$transaction((tx) =>
        createMany(
          [
            {
              id,
              userId: primaryUser.id,
              type: 'TASK_ASSIGNED',
              payload: { taskId: randomUUID() },
            },
          ],
          tx,
        ),
      );

      const found = await findByIdForUser(id, primaryUser.id);
      expect(found).not.toBeNull();
      expect(found?.id).toBe(id);
      expect(found?.userId).toBe(primaryUser.id);
    });

    it('returns null when row exists but belongs to a different user', async () => {
      const id = randomUUID();
      await prisma.$transaction((tx) =>
        createMany(
          [
            {
              id,
              userId: primaryUser.id,
              type: 'TASK_ASSIGNED',
              payload: { taskId: randomUUID() },
            },
          ],
          tx,
        ),
      );

      const found = await findByIdForUser(id, otherUser.id);
      expect(found).toBeNull();
    });

    it('returns null when row does not exist', async () => {
      const found = await findByIdForUser(randomUUID(), primaryUser.id);
      expect(found).toBeNull();
    });
  });

  describe('listByUser', () => {
    it('returns all user rows ordered createdAt DESC, id DESC', async () => {
      const t1 = new Date('2026-12-01T10:00:00.000Z');
      const t2 = new Date('2026-12-01T11:00:00.000Z');
      const t3 = new Date('2026-12-01T12:00:00.000Z');

      const id1 = randomUUID();
      const id2 = randomUUID();
      const id3 = randomUUID();

      await prisma.notification.createMany({
        data: [
          { id: id1, userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {}, createdAt: t1 },
          { id: id2, userId: primaryUser.id, type: 'COMMENT_MENTION', payload: {}, createdAt: t2 },
          { id: id3, userId: primaryUser.id, type: 'PROJECT_ARCHIVED', payload: {}, createdAt: t3 },
          {
            id: randomUUID(),
            userId: otherUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: t3,
          },
        ],
      });

      const result = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: false,
      });

      expect(result.total).toBe(3);
      expect(result.rows.map((r) => r.id)).toEqual([id3, id2, id1]);
    });

    it('filters by unreadOnly: true and excludes read rows', async () => {
      const unreadId = randomUUID();
      const readId = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: unreadId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
          },
          {
            id: readId,
            userId: primaryUser.id,
            type: 'TASK_UNASSIGNED',
            payload: {},
            readAt: new Date(),
          },
        ],
      });

      const result = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: true,
      });

      expect(result.total).toBe(1);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]?.id).toBe(unreadId);
    });

    it('filters by type and returns only matching rows', async () => {
      const matchingId = randomUUID();

      await prisma.notification.createMany({
        data: [
          { id: matchingId, userId: primaryUser.id, type: 'COMMENT_MENTION', payload: {} },
          { id: randomUUID(), userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {} },
        ],
      });

      const result = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: false,
        type: 'COMMENT_MENTION',
      });

      expect(result.total).toBe(1);
      expect(result.rows[0]?.id).toBe(matchingId);
    });

    it('filters by since and returns only rows with createdAt >= since', async () => {
      const oldId = randomUUID();
      const newId = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: oldId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: new Date('2026-12-01T08:00:00.000Z'),
          },
          {
            id: newId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: new Date('2026-12-02T08:00:00.000Z'),
          },
        ],
      });

      const result = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: false,
        since: '2026-12-02T00:00:00.000Z',
      });

      expect(result.total).toBe(1);
      expect(result.rows[0]?.id).toBe(newId);
    });

    it('paginates with page=2, limit=2 returning correct slice and total', async () => {
      const base = new Date('2026-12-03T00:00:00.000Z').getTime();
      const ids = [0, 1, 2, 3, 4].map(() => randomUUID());

      await prisma.notification.createMany({
        data: ids.map((id, idx) => ({
          id,
          userId: primaryUser.id,
          type: 'TASK_STATUS_CHANGED',
          payload: { index: idx },
          createdAt: new Date(base + idx * 1000),
        })),
      });

      const page2 = await listByUser(primaryUser.id, {
        page: 2,
        limit: 2,
        unreadOnly: false,
      });

      expect(page2.total).toBe(5);
      expect(page2.rows.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    });
  });

  describe('markReadAtomic', () => {
    it('sets readAt on first call and returns { found: true, notification }', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: { id, userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {} },
      });

      const res = await markReadAtomic(id, primaryUser.id);
      expect(res.found).toBe(true);
      expect(res.notification).not.toBeNull();
      expect(res.notification?.readAt).toBeInstanceOf(Date);
    });

    it('preserves original readAt timestamp on second call (idempotent)', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: { id, userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {} },
      });

      const first = await markReadAtomic(id, primaryUser.id);
      const originalReadAt = first.notification?.readAt;
      expect(originalReadAt).toBeInstanceOf(Date);

      await new Promise((resolve) => setTimeout(resolve, 15));

      const second = await markReadAtomic(id, primaryUser.id);
      expect(second.found).toBe(true);
      expect(second.notification?.readAt?.toISOString()).toBe(originalReadAt?.toISOString());
    });

    it('returns { found: false, notification: null } for cross-user access without modifying row', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: { id, userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
      });

      const res = await markReadAtomic(id, otherUser.id);
      expect(res).toEqual({ found: false, notification: null });

      const unchanged = await prisma.notification.findUnique({ where: { id } });
      expect(unchanged?.readAt).toBeNull();
    });
  });

  describe('countUnreadByUser', () => {
    it('counts only readAt: null rows for the given user', async () => {
      await prisma.notification.createMany({
        data: [
          { id: randomUUID(), userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
          { id: randomUUID(), userId: primaryUser.id, type: 'COMMENT_MENTION', payload: {}, readAt: null },
          { id: randomUUID(), userId: primaryUser.id, type: 'PROJECT_ARCHIVED', payload: {}, readAt: new Date() },
          { id: randomUUID(), userId: otherUser.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
        ],
      });

      const count = await countUnreadByUser(primaryUser.id);
      expect(count).toBe(2);
    });
  });

  describe('markAllReadForUser', () => {
    it('updates only unread rows for the user and returns 0 on second call', async () => {
      await prisma.notification.createMany({
        data: [
          { id: randomUUID(), userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
          { id: randomUUID(), userId: primaryUser.id, type: 'COMMENT_MENTION', payload: {}, readAt: null },
          { id: randomUUID(), userId: otherUser.id, type: 'TASK_ASSIGNED', payload: {}, readAt: null },
        ],
      });

      const first = await markAllReadForUser(primaryUser.id);
      expect(first.updatedCount).toBe(2);
      expect(first.readAt).toBeInstanceOf(Date);
      expect(await countUnreadByUser(primaryUser.id)).toBe(0);
      expect(await countUnreadByUser(otherUser.id)).toBe(1);

      const second = await markAllReadForUser(primaryUser.id);
      expect(second.updatedCount).toBe(0);
    });
  });

  describe('deleteOlderThanBatch', () => {
    const cutoff = new Date('2001-01-10T00:00:00.000Z');
    const oldDate = new Date('2001-01-01T00:00:00.000Z');
    const newerDate = new Date('2001-01-20T00:00:00.000Z');

    it('deletes exactly batchSize rows when batchSize < eligible rows', async () => {
      await prisma.notification.createMany({
        data: [0, 1, 2, 3, 4].map(() => ({
          id: randomUUID(),
          userId: primaryUser.id,
          type: 'TASK_ASSIGNED',
          payload: {},
          createdAt: oldDate,
        })),
      });

      const deleted = await deleteOlderThanBatch(cutoff, 2);
      expect(deleted).toBe(2);

      const remaining = await prisma.notification.count({
        where: { userId: primaryUser.id },
      });
      expect(remaining).toBe(3);
    });

    it('deletes all eligible rows and returns actual count when batchSize > eligible rows', async () => {
      await prisma.notification.createMany({
        data: [0, 1, 2].map(() => ({
          id: randomUUID(),
          userId: primaryUser.id,
          type: 'COMMENT_MENTION',
          payload: {},
          createdAt: oldDate,
        })),
      });

      const deleted = await deleteOlderThanBatch(cutoff, 10);
      expect(deleted).toBe(3);

      const remaining = await prisma.notification.count({
        where: { userId: primaryUser.id },
      });
      expect(remaining).toBe(0);
    });

    it('does NOT delete rows newer than cutoff', async () => {
      const oldId = randomUUID();
      const newerId = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: oldId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: oldDate,
          },
          {
            id: newerId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: newerDate,
          },
        ],
      });

      const deleted = await deleteOlderThanBatch(cutoff, 10);
      expect(deleted).toBe(1);

      const remaining = await prisma.notification.findMany({
        where: { userId: primaryUser.id },
      });
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.id).toBe(newerId);
    });
  });

  describe('extended edge cases and boundary conditions', () => {
    it('createMany bulk-inserts a 100-row batch inside a transaction', async () => {
      const rows: CreateNotificationRow[] = Array.from({ length: 100 }, (_, idx) => ({
        id: randomUUID(),
        userId: primaryUser.id,
        type: 'TASK_ASSIGNED',
        payload: { idx },
      }));

      const count = await prisma.$transaction((tx) => createMany(rows, tx));
      expect(count).toBe(100);

      const persisted = await prisma.notification.count({
        where: { userId: primaryUser.id },
      });
      expect(persisted).toBe(100);
    });

    it('createMany throws on duplicate primary key or nonexistent FK userId', async () => {
      const dupId = randomUUID();
      await expect(
        prisma.$transaction((tx) =>
          createMany(
            [
              { id: dupId, userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {} },
              { id: dupId, userId: primaryUser.id, type: 'TASK_ASSIGNED', payload: {} },
            ],
            tx,
          ),
        ),
      ).rejects.toThrow();

      await expect(
        prisma.$transaction((tx) =>
          createMany(
            [{ id: randomUUID(), userId: randomUUID(), type: 'TASK_ASSIGNED', payload: {} }],
            tx,
          ),
        ),
      ).rejects.toThrow();
    });

    it('listByUser handles past-end pagination, empty user, and limit=100 cleanly', async () => {
      const emptyRes = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: false,
      });
      expect(emptyRes).toEqual({ rows: [], total: 0 });

      await prisma.notification.createMany({
        data: [0, 1, 2].map((idx) => ({
          id: randomUUID(),
          userId: primaryUser.id,
          type: 'TASK_ASSIGNED',
          payload: { idx },
        })),
      });

      const pastEnd = await listByUser(primaryUser.id, {
        page: 5,
        limit: 20,
        unreadOnly: false,
      });
      expect(pastEnd.total).toBe(3);
      expect(pastEnd.rows).toEqual([]);

      const maxLimit = await listByUser(primaryUser.id, {
        page: 1,
        limit: 100,
        unreadOnly: false,
      });
      expect(maxLimit.total).toBe(3);
      expect(maxLimit.rows).toHaveLength(3);
    });

    it('listByUser combines unreadOnly + type + since as logical AND and applies id DESC tie-breaker', async () => {
      const sharedCreatedAt = new Date('2026-12-04T12:00:00.000Z');
      const idLower = '00000000-0000-4000-8000-000000000001';
      const idHigher = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
      const readMatchId = randomUUID();
      const wrongTypeId = randomUUID();
      const tooOldId = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: idLower,
            userId: primaryUser.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
            createdAt: sharedCreatedAt,
          },
          {
            id: idHigher,
            userId: primaryUser.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
            createdAt: sharedCreatedAt,
          },
          {
            id: readMatchId,
            userId: primaryUser.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: new Date(),
            createdAt: sharedCreatedAt,
          },
          {
            id: wrongTypeId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
            createdAt: sharedCreatedAt,
          },
          {
            id: tooOldId,
            userId: primaryUser.id,
            type: 'COMMENT_MENTION',
            payload: {},
            readAt: null,
            createdAt: new Date('2026-12-03T12:00:00.000Z'),
          },
        ],
      });

      const combined = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: true,
        type: 'COMMENT_MENTION',
        since: sharedCreatedAt.toISOString(),
      });

      expect(combined.total).toBe(2);
      expect(combined.rows.map((r) => r.id)).toEqual([idHigher, idLower]);

      const withRead = await listByUser(primaryUser.id, {
        page: 1,
        limit: 20,
        unreadOnly: false,
        type: 'COMMENT_MENTION',
        since: sharedCreatedAt.toISOString(),
      });
      expect(withRead.total).toBe(3);
    });

    it('markReadAtomic stays idempotent across 3 sequential calls and countUnreadByUser returns 0 when all read', async () => {
      const id = randomUUID();
      await prisma.notification.create({
        data: { id, userId: primaryUser.id, type: 'PROJECT_ARCHIVED', payload: {} },
      });

      const first = await markReadAtomic(id, primaryUser.id);
      const second = await markReadAtomic(id, primaryUser.id);
      const third = await markReadAtomic(id, primaryUser.id);

      expect(first.notification?.readAt?.toISOString()).toBe(
        second.notification?.readAt?.toISOString(),
      );
      expect(second.notification?.readAt?.toISOString()).toBe(
        third.notification?.readAt?.toISOString(),
      );
      expect(await countUnreadByUser(primaryUser.id)).toBe(0);
      expect(await countUnreadByUser(otherUser.id)).toBe(0);
    });

    it('markAllReadForUser returns 0 on empty inbox and updates only unread rows when mixed', async () => {
      const emptyCall = await markAllReadForUser(primaryUser.id);
      expect(emptyCall.updatedCount).toBe(0);

      const readTs = new Date('2026-12-01T00:00:00.000Z');
      const preReadId = randomUUID();
      await prisma.notification.createMany({
        data: [
          ...Array.from({ length: 5 }, () => ({
            id: randomUUID(),
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: null,
          })),
          {
            id: preReadId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: readTs,
          },
          {
            id: randomUUID(),
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: readTs,
          },
          {
            id: randomUUID(),
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            readAt: readTs,
          },
        ],
      });

      const res = await markAllReadForUser(primaryUser.id);
      expect(res.updatedCount).toBe(5);
      expect(res.readAt).toBeInstanceOf(Date);

      const preReadRow = await prisma.notification.findUnique({ where: { id: preReadId } });
      expect(preReadRow?.readAt?.toISOString()).toBe(readTs.toISOString());
    });

    it('deleteOlderThanBatch guards batchSize<=0, batches size 1 iteratively, obeys cutoff-1ms, and never touches audit_logs', async () => {
      const cutoff = new Date('2001-06-01T00:00:00.000Z');
      const minus1MsId = randomUUID();
      const exactCutoffId = randomUUID();

      await prisma.notification.createMany({
        data: [
          {
            id: minus1MsId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: new Date(cutoff.getTime() - 1),
          },
          {
            id: randomUUID(),
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: new Date(cutoff.getTime() - 10_000),
          },
          {
            id: randomUUID(),
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: new Date(cutoff.getTime() - 20_000),
          },
          {
            id: exactCutoffId,
            userId: primaryUser.id,
            type: 'TASK_ASSIGNED',
            payload: {},
            createdAt: cutoff,
          },
        ],
      });

      const auditBefore = await prisma.auditLog.count();

      expect(await deleteOlderThanBatch(cutoff, 0)).toBe(0);
      expect(await deleteOlderThanBatch(cutoff, -5)).toBe(0);

      expect(await deleteOlderThanBatch(cutoff, 1)).toBe(1);
      expect(await deleteOlderThanBatch(cutoff, 1)).toBe(1);
      expect(await deleteOlderThanBatch(cutoff, 1)).toBe(1);
      expect(await deleteOlderThanBatch(cutoff, 1)).toBe(0);

      const remaining = await prisma.notification.findMany({
        where: { userId: primaryUser.id },
      });
      expect(remaining.map((r) => r.id)).toEqual([exactCutoffId]);
      expect(await prisma.auditLog.count()).toBe(auditBefore);
    });
  });
});

