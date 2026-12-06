/**
 * @file tests/realtime/contracts.test.ts
 * @description Contract tests for publishRealtime validation, subscriber payload enforcement,
 * and standard SRS §7.1 envelope JSON structure preservation.
 */

import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { publishRealtime } from '../../../src/infra/redis/publisher.js';
import { handleBusMessage, type TypedSocketServer } from '../../../src/infra/redis/subscriber.js';
import {
  projectRoom,
  userRoom,
  REALTIME_EVENTS,
  REDIS_REALTIME_BUS_CHANNEL,
} from '../../../shared/socket.contract.js';

function createSpyPublisher() {
  const publish = vi.fn(async () => 1);
  const client = { publish } as unknown as Redis;
  return { client, publish };
}

function createSpySocketServer() {
  const emit = vi.fn(() => true);
  const to = vi.fn(() => ({ emit }));
  const io = { to } as unknown as TypedSocketServer;
  return { io, to, emit };
}

describe('Realtime Publisher & Subscriber Contracts (Package D)', () => {
  it('publishRealtime with valid payload publishes to all targetRooms and preserves envelope key order', async () => {
    const { client, publish } = createSpyPublisher();
    const projectId = randomUUID();
    const actorId = randomUUID();
    const taskId = randomUUID();
    const userId = randomUUID();
    const rooms = [projectRoom(projectId), userRoom(userId)];

    const ok = await publishRealtime(
      REALTIME_EVENTS.TASK_CREATED,
      projectId,
      actorId,
      {
        taskId,
        title: 'Validated task',
        status: 'TODO',
        priority: 'HIGH',
      },
      rooms,
      client,
    );

    expect(ok).toBe(true);
    expect(publish).toHaveBeenCalledTimes(2);

    const [channel0, raw0] = publish.mock.calls[0] as unknown as [string, string];
    const [channel1, raw1] = publish.mock.calls[1] as unknown as [string, string];
    expect(channel0).toBe(REDIS_REALTIME_BUS_CHANNEL);
    expect(channel1).toBe(REDIS_REALTIME_BUS_CHANNEL);

    const msg0 = JSON.parse(raw0) as { targetRoom: string; envelope: Record<string, unknown> };
    const msg1 = JSON.parse(raw1) as { targetRoom: string; envelope: Record<string, unknown> };
    expect(msg0.targetRoom).toBe(projectRoom(projectId));
    expect(msg1.targetRoom).toBe(userRoom(userId));

    expect(Object.keys(msg0.envelope)).toEqual([
      'eventId',
      'event',
      'timestamp',
      'actorId',
      'projectId',
      'data',
    ]);
    expect(msg0.envelope.event).toBe(REALTIME_EVENTS.TASK_CREATED);
    expect(msg0.envelope.actorId).toBe(actorId);
    expect(msg0.envelope.projectId).toBe(projectId);
    expect(msg0.envelope.data).toEqual({
      taskId,
      title: 'Validated task',
      status: 'TODO',
      priority: 'HIGH',
    });
  });

  it('publishRealtime preserves notification.created envelope structure without projectId', async () => {
    const { client, publish } = createSpyPublisher();
    const userId = randomUUID();
    const notificationId = randomUUID();

    const ok = await publishRealtime(
      REALTIME_EVENTS.NOTIFICATION_CREATED,
      undefined,
      userId,
      {
        notificationId,
        type: 'TASK_ASSIGNED',
        payload: { taskId: randomUUID() },
      },
      [userRoom(userId)],
      client,
    );

    expect(ok).toBe(true);
    expect(publish).toHaveBeenCalledTimes(1);

    const [, raw] = publish.mock.calls[0] as unknown as [string, string];
    const msg = JSON.parse(raw) as { envelope: Record<string, unknown> };
    expect(Object.keys(msg.envelope)).toEqual(['eventId', 'event', 'timestamp', 'actorId', 'data']);
  });

  it('publishRealtime with invalid payload returns false and does NOT call Redis publish', async () => {
    const { client, publish } = createSpyPublisher();
    const projectId = randomUUID();
    const actorId = randomUUID();

    const ok = await publishRealtime(
      REALTIME_EVENTS.TASK_CREATED,
      projectId,
      actorId,
      {
        taskId: 'not-a-uuid',
        title: 'Bad task',
        status: 'INVALID_STATUS',
        priority: 'HIGH',
      },
      [projectRoom(projectId)],
      client,
    );

    expect(ok).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  });

  it('subscriber forwards valid event envelope to the target Socket.IO room', () => {
    const { io, to, emit } = createSpySocketServer();
    const projectId = randomUUID();
    const targetRoom = projectRoom(projectId);
    const envelope = {
      eventId: randomUUID(),
      event: REALTIME_EVENTS.COMMENT_CREATED,
      timestamp: new Date().toISOString(),
      actorId: randomUUID(),
      projectId,
      data: {
        commentId: randomUUID(),
        taskId: randomUUID(),
        body: 'Valid comment payload',
      },
    };

    handleBusMessage(JSON.stringify({ targetRoom, envelope }), io);

    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith(targetRoom);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(REALTIME_EVENTS.COMMENT_CREATED, envelope);
  });

  it('subscriber drops invalid envelope.data without emitting or crashing', () => {
    const { io, to, emit } = createSpySocketServer();
    const projectId = randomUUID();
    const targetRoom = projectRoom(projectId);
    const invalidEnvelope = {
      eventId: randomUUID(),
      event: REALTIME_EVENTS.TASK_STATUS_CHANGED,
      timestamp: new Date().toISOString(),
      actorId: randomUUID(),
      projectId,
      data: {
        taskId: 'not-a-uuid',
        oldStatus: 'TODO',
        newStatus: 'UNKNOWN_STATUS',
      },
    };

    expect(() =>
      handleBusMessage(JSON.stringify({ targetRoom, envelope: invalidEnvelope }), io),
    ).not.toThrow();
    expect(to).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});
