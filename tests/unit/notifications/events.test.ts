/**
 * @file tests/unit/notifications/events.test.ts
 * @description Pure unit tests for `emitNotificationCreated` real-time notification emitter (Phase 8 Package G).
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as publisherModule from '../../../src/infra/redis/publisher.js';
import { logger } from '../../../src/core/logger/index.js';
import { emitNotificationCreated } from '../../../src/modules/notifications/index.js';
import { REALTIME_EVENTS, userRoom } from '../../../shared/socket.contract.js';

describe('Notifications Events — emitNotificationCreated', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls publishRealtime with exact 5 arguments and returns true on success', async () => {
    const spy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);
    const notificationId = randomUUID();
    const userId = randomUUID();
    const actorId = randomUUID();
    const projectId = randomUUID();
    const payload = { taskId: randomUUID(), projectId, title: 'Fix API' };

    const ok = await emitNotificationCreated({
      notificationId,
      userId,
      type: 'TASK_ASSIGNED',
      payload,
      projectId,
      actorId,
    });

    expect(ok).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      projectId,
      actorId,
      {
        notificationId,
        type: 'TASK_ASSIGNED',
        payload,
      },
      [userRoom(userId)],
    );
  });

  it('forwards projectId as undefined when omitted and returns true', async () => {
    const spy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);
    const notificationId = randomUUID();
    const userId = randomUUID();
    const actorId = randomUUID();
    const payload = { taskId: randomUUID() };

    const ok = await emitNotificationCreated({
      notificationId,
      userId,
      type: 'TASK_UNASSIGNED',
      payload,
      actorId,
    });

    expect(ok).toBe(true);
    expect(spy).toHaveBeenCalledWith(
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      undefined,
      actorId,
      {
        notificationId,
        type: 'TASK_UNASSIGNED',
        payload,
      },
      [userRoom(userId)],
    );
  });

  it('returns false and logs warning when publishRealtime returns false', async () => {
    vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(false);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const notificationId = randomUUID();
    const userId = randomUUID();

    const ok = await emitNotificationCreated({
      notificationId,
      userId,
      type: 'COMMENT_MENTION',
      payload: { commentId: randomUUID() },
      projectId: randomUUID(),
      actorId: randomUUID(),
    });

    expect(ok).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      { notificationId, userId },
      'notification.created publish returned false',
    );
  });

  it('catches rejected errors from publishRealtime, logs warning, and returns false without throwing', async () => {
    const boom = new Error('Redis bus unavailable');
    vi.spyOn(publisherModule, 'publishRealtime').mockRejectedValue(boom);
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    const notificationId = randomUUID();

    const ok = await emitNotificationCreated({
      notificationId,
      userId: randomUUID(),
      type: 'PROJECT_ARCHIVED',
      payload: { projectId: randomUUID() },
      actorId: randomUUID(),
    });

    expect(ok).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      { err: boom, notificationId },
      'notification.created emit threw unexpectedly',
    );
  });

  it('preserves nested payload object verbatim through publishRealtime', async () => {
    const spy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);
    const nestedPayload = {
      projectId: randomUUID(),
      taskId: randomUUID(),
      meta: { tags: ['urgent', 'backend'], count: 3, active: true },
    };

    await emitNotificationCreated({
      notificationId: randomUUID(),
      userId: randomUUID(),
      type: 'TASK_STATUS_CHANGED',
      payload: nestedPayload,
      projectId: nestedPayload.projectId,
      actorId: randomUUID(),
    });

    const dataArg = spy.mock.calls[0]?.[3] as { payload: Record<string, unknown> };
    expect(dataArg.payload).toEqual(nestedPayload);
    expect(dataArg.payload).toBe(nestedPayload);
  });

  it('targets exclusively the single personal room user:${userId}', async () => {
    const spy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);
    const userId = randomUUID();
    const projectId = randomUUID();

    await emitNotificationCreated({
      notificationId: randomUUID(),
      userId,
      type: 'PROJECT_MEMBER_ADDED',
      payload: { projectId, role: 'Contributor' },
      projectId,
      actorId: randomUUID(),
    });

    const targetRooms = spy.mock.calls[0]?.[4];
    expect(Array.isArray(targetRooms)).toBe(true);
    expect(targetRooms).toHaveLength(1);
    expect(targetRooms).toEqual([`user:${userId}`]);
  });

  it('always emits the frozen Event #10 name "notification.created"', async () => {
    const spy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);

    await emitNotificationCreated({
      notificationId: randomUUID(),
      userId: randomUUID(),
      type: 'PROJECT_MEMBER_ROLE_UPDATED',
      payload: { projectId: randomUUID(), oldRole: 'Viewer', newRole: 'Contributor' },
      actorId: randomUUID(),
    });

    expect(spy.mock.calls[0]?.[0]).toBe('notification.created');
  });

  it('shapes event data with exact 3 keys { notificationId, type, payload } and excludes top-level actorId', async () => {
    const spy = vi.spyOn(publisherModule, 'publishRealtime').mockResolvedValue(true);
    const notificationId = randomUUID();
    const payload = { projectId: randomUUID() };

    await emitNotificationCreated({
      notificationId,
      userId: randomUUID(),
      type: 'PROJECT_MEMBER_REMOVED',
      payload,
      projectId: payload.projectId,
      actorId: randomUUID(),
    });

    const dataArg = spy.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(Object.keys(dataArg).sort()).toEqual(['notificationId', 'payload', 'type']);
    expect(dataArg).not.toHaveProperty('actorId');
    expect(dataArg).not.toHaveProperty('userId');
  });
});
