/**
 * @file src/infra/redis/subscriber.ts
 * @description Listens on the Redis bus channel `rt:events` and forwards incoming
 * envelopes to the appropriate Socket.IO room.
 */

import type { Server } from 'socket.io';
import type Redis from 'ioredis';
import { redisLifecycle } from './client.js';
import { logger } from '../../core/logger/index.js';
import {
  REDIS_REALTIME_BUS_CHANNEL,
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../../shared/socket.contract.js';
import { RedisBusMessageSchema } from '../../realtime/bus-message.schema.js';
import { EVENT_SCHEMAS, type EventName } from '../../../shared/event-schemas.js';

export type TypedSocketServer = Server<ClientToServerEvents, ServerToClientEvents>;

let activeIo: TypedSocketServer | null = null;
const boundSubscribers = new WeakSet<Redis>();

/**
 * Handle one message from the rt:events channel. Pure function —
 * testable without Redis or Socket.IO mocks (pass a real io instance).
 *
 * Runtime validation: external Redis messages are Zod-validated.
 * Malformed messages are logged + dropped — the subscriber MUST NOT
 * crash on them (defense-in-depth for realtime reliability).
 */
export function handleBusMessage(raw: string, io: TypedSocketServer): void {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    logger.warn({ rawSnippet: raw.slice(0, 200) }, 'Invalid JSON on rt:events — dropped');
    return;
  }

  const result = RedisBusMessageSchema.safeParse(parsedJson);
  if (!result.success) {
    logger.warn(
      { issues: result.error.issues, rawSnippet: raw.slice(0, 200) },
      'Invalid bus message shape on rt:events — dropped',
    );
    return;
  }

  const { targetRoom, envelope } = result.data;

  const eventSchema = EVENT_SCHEMAS[envelope.event as EventName];
  if (!eventSchema) {
    logger.warn({ event: envelope.event, targetRoom }, 'Unknown event name on rt:events — dropped');
    return;
  }

  const payloadResult = eventSchema.safeParse(envelope.data);
  if (!payloadResult.success) {
    logger.warn(
      { event: envelope.event, issues: payloadResult.error.issues, targetRoom },
      'Invalid event payload on rt:events — dropped',
    );
    return;
  }

  // Forward to the specific room (project or user) via Socket.IO
  (io.to(targetRoom).emit as unknown as (event: string, payload: unknown) => boolean)(
    envelope.event,
    envelope,
  );

  logger.trace(
    {
      targetRoom,
      event: envelope.event,
      eventId: envelope.eventId,
    },
    'Forwarded Redis bus event to Socket.IO room',
  );
}

/**
 * Initializes Redis Pub/Sub subscription and wires incoming messages to Socket.IO rooms.
 * Throws on failure so startup orchestrator can fail fast.
 */
export async function startRealtimeSubscriber(io?: TypedSocketServer): Promise<void> {
  if (io) {
    activeIo = io;
  }

  const subscriber = redisLifecycle.getSubscriber();

  try {
    await subscriber.subscribe(REDIS_REALTIME_BUS_CHANNEL);

    if (!boundSubscribers.has(subscriber)) {
      subscriber.on('message', (channel: string, message: string) => {
        if (channel === REDIS_REALTIME_BUS_CHANNEL && activeIo) {
          handleBusMessage(message, activeIo);
        }
      });
      boundSubscribers.add(subscriber);
    }

    logger.info(
      { channel: REDIS_REALTIME_BUS_CHANNEL },
      'Realtime Redis subscriber started successfully',
    );
  } catch (err: unknown) {
    logger.error(
      { err, channel: REDIS_REALTIME_BUS_CHANNEL },
      'Realtime Redis subscriber failed to connect at startup',
    );
    throw err;
  }
}

export async function startRealtimeSubscriberOrFail(io?: TypedSocketServer): Promise<void> {
  return startRealtimeSubscriber(io);
}
