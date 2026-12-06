/**
 * @file tests/unit/notifications/retention.test.ts
 * @description Real-PostgreSQL unit tests for `processRetentionBatch` (Phase 8 Package F — DEC-809).
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import {
  processRetentionBatch,
  startRetentionWorker,
  stopRetentionWorker,
} from '../../../src/modules/notifications/index.js';

describe('Notifications Retention — processRetentionBatch (Real PostgreSQL)', () => {
  const testUserIds: string[] = [];
  let userId: string;

  const DAY_MS = 86_400_000;
  const RETENTION_MS = 180 * DAY_MS;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `retention-${randomUUID()}@test.local`,
        passwordHash: 'x',
        fullName: 'Retention Test User',
        globalRole: 'Team Member',
      },
    });
    userId = user.id;
    testUserIds.push(user.id);
  });

  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: testUserIds } },
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: testUserIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: testUserIds } },
    });
  });

  it('deletes rows strictly older than 180-day cutoff while preserving newer rows', async () => {
    const now = Date.now();
    const cutoff = new Date(now - RETENTION_MS);

    const old1Id = randomUUID();
    const old2Id = randomUUID();
    const freshId = randomUUID();

    await prisma.notification.createMany({
      data: [
        {
          id: old1Id,
          userId,
          type: 'TASK_ASSIGNED',
          payload: { age: 200 },
          createdAt: new Date(now - 200 * DAY_MS),
        },
        {
          id: old2Id,
          userId,
          type: 'COMMENT_MENTION',
          payload: { age: 190 },
          createdAt: new Date(now - 190 * DAY_MS),
        },
        {
          id: freshId,
          userId,
          type: 'PROJECT_ARCHIVED',
          payload: { age: 100 },
          createdAt: new Date(now - 100 * DAY_MS),
        },
      ],
    });

    const deleted = await processRetentionBatch(cutoff);
    expect(deleted).toBe(2);

    const remaining = await prisma.notification.findMany({
      where: { userId },
    });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe(freshId);
  });

  it('preserves all rows newer than cutoff and returns 0', async () => {
    const now = Date.now();
    const cutoff = new Date(now - RETENTION_MS);

    await prisma.notification.createMany({
      data: [
        {
          id: randomUUID(),
          userId,
          type: 'TASK_ASSIGNED',
          payload: { age: 100 },
          createdAt: new Date(now - 100 * DAY_MS),
        },
        {
          id: randomUUID(),
          userId,
          type: 'TASK_STATUS_CHANGED',
          payload: { age: 1 },
          createdAt: new Date(now - 1 * DAY_MS),
        },
      ],
    });

    const deleted = await processRetentionBatch(cutoff);
    expect(deleted).toBe(0);

    const remainingCount = await prisma.notification.count({
      where: { userId },
    });
    expect(remainingCount).toBe(2);
  });

  it('returns 0 gracefully when no eligible rows exist', async () => {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    const deleted = await processRetentionBatch(cutoff);
    expect(deleted).toBe(0);
  });

  it('handles batch boundary and terminates loop cleanly after partial batch', async () => {
    const now = Date.now();
    const cutoff = new Date(now - RETENTION_MS);

    await prisma.notification.createMany({
      data: Array.from({ length: 5 }, (_, idx) => ({
        id: randomUUID(),
        userId,
        type: 'TASK_ASSIGNED',
        payload: { idx },
        createdAt: new Date(now - (185 + idx) * DAY_MS),
      })),
    });

    const deleted = await processRetentionBatch(cutoff);
    expect(deleted).toBe(5);

    const remainingCount = await prisma.notification.count({
      where: { userId },
    });
    expect(remainingCount).toBe(0);
  });

  it('preserves notification created exactly at cutoff timestamp (strict lt boundary)', async () => {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    const boundaryId = randomUUID();

    await prisma.notification.create({
      data: {
        id: boundaryId,
        userId,
        type: 'PROJECT_MEMBER_ADDED',
        payload: { boundary: true },
        createdAt: cutoff,
      },
    });

    const deleted = await processRetentionBatch(cutoff);
    expect(deleted).toBe(0);

    const remaining = await prisma.notification.findUnique({
      where: { id: boundaryId },
    });
    expect(remaining).not.toBeNull();
    expect(remaining?.id).toBe(boundaryId);
  });

  it('deletes cutoff - 1ms while preserving cutoff and cutoff + 1ms', async () => {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    const beforeId = randomUUID();
    const exactId = randomUUID();
    const afterId = randomUUID();

    await prisma.notification.createMany({
      data: [
        {
          id: beforeId,
          userId,
          type: 'TASK_ASSIGNED',
          payload: {},
          createdAt: new Date(cutoff.getTime() - 1),
        },
        {
          id: exactId,
          userId,
          type: 'TASK_ASSIGNED',
          payload: {},
          createdAt: cutoff,
        },
        {
          id: afterId,
          userId,
          type: 'TASK_ASSIGNED',
          payload: {},
          createdAt: new Date(cutoff.getTime() + 1),
        },
      ],
    });

    const deleted = await processRetentionBatch(cutoff);
    expect(deleted).toBe(1);

    const remaining = await prisma.notification.findMany({
      where: { userId },
    });
    expect(remaining.map((r) => r.id).sort()).toEqual([exactId, afterId].sort());
  });

  it('deletes old notifications across all mixed types and returns 0 on idempotent second call', async () => {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    const oldTime = new Date(cutoff.getTime() - DAY_MS);

    await prisma.notification.createMany({
      data: [
        { id: randomUUID(), userId, type: 'TASK_ASSIGNED', payload: {}, createdAt: oldTime },
        { id: randomUUID(), userId, type: 'TASK_UNASSIGNED', payload: {}, createdAt: oldTime },
        { id: randomUUID(), userId, type: 'COMMENT_MENTION', payload: {}, createdAt: oldTime },
        { id: randomUUID(), userId, type: 'PROJECT_ARCHIVED', payload: {}, createdAt: oldTime },
      ],
    });

    expect(await processRetentionBatch(cutoff)).toBe(4);
    expect(await processRetentionBatch(cutoff)).toBe(0);
  });

  it('leaves audit_logs completely untouched when purging notifications', async () => {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    await prisma.notification.create({
      data: {
        id: randomUUID(),
        userId,
        type: 'TASK_ASSIGNED',
        payload: {},
        createdAt: new Date(cutoff.getTime() - DAY_MS),
      },
    });

    const auditBefore = await prisma.auditLog.count();
    const deleted = await processRetentionBatch(cutoff);
    const auditAfter = await prisma.auditLog.count();

    expect(deleted).toBe(1);
    expect(auditAfter).toBe(auditBefore);
  });

  it('startRetentionWorker is a safe no-op in NODE_ENV=test and stopRetentionWorker resolves cleanly', async () => {
    expect(() => startRetentionWorker()).not.toThrow();
    await expect(stopRetentionWorker()).resolves.toBeUndefined();
  });
});

