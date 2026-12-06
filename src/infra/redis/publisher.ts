/**
 * @file src/infra/redis/publisher.ts
 * @description Real-time event publisher broadcasting to Redis Pub/Sub bus.
 *
 * ARCHITECTURAL DECISION:
 * A single global bus channel (`rt:events`) is used for all real-time events.
 * The message payload contains { targetRoom, envelope }.
 * This keeps subscriber count to exactly one per application instance, avoiding
 * channel explosion (which would scale with project count), and guarantees
 * identical behavior in single-instance and multi-instance deployments.
 * Events are NOT emitted locally here; they are published to Redis and forwarded
 * by the local subscriber, preserving a single authoritative event flow.
 */

import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { redisLifecycle } from './client.js';
import { logger } from '../../core/logger/index.js';
import {
  REDIS_REALTIME_BUS_CHANNEL,
  ProjectRoomId,
  UserRoomId,
  RealtimeEventName,
  RealtimeEventEnvelope,
  RedisBusMessage,
} from '../../../shared/socket.contract.js';
import { EVENT_SCHEMAS } from '../../../shared/event-schemas.js';

type BuildEnvelopeResult =
  { ok: true; envelope: RealtimeEventEnvelope } | { ok: false; reason: string; issues?: unknown };

function buildValidatedEnvelope(
  eventId: string,
  event: RealtimeEventName,
  timestamp: string,
  actorId: string,
  projectId: string | undefined,
  data: unknown,
): BuildEnvelopeResult {
  if (!Object.prototype.hasOwnProperty.call(EVENT_SCHEMAS, event)) {
    return { ok: false, reason: 'Unknown event name — refusing to publish' };
  }

  if (event === 'notification.created') {
    const parsed = EVENT_SCHEMAS[event].safeParse(data);
    if (!parsed.success) {
      return {
        ok: false,
        reason: 'Realtime event payload failed schema validation — refusing to publish',
        issues: parsed.error.issues,
      };
    }
    return {
      ok: true,
      envelope: {
        eventId,
        event,
        timestamp,
        actorId,
        ...(projectId ? { projectId } : {}),
        data: parsed.data,
      },
    };
  }

  if (!projectId) {
    return {
      ok: false,
      reason: 'projectId is required for project-scoped realtime events — refusing to publish',
    };
  }

  switch (event) {
    case 'task.created': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'task.updated': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'task.status_changed': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'task.assigned': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'task.deleted': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'comment.created': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'comment.updated': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'comment.deleted': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'project.updated': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'risk.detected': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'risk.updated': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
    case 'membership.changed': {
      const parsed = EVENT_SCHEMAS[event].safeParse(data);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'Realtime event payload failed schema validation — refusing to publish',
          issues: parsed.error.issues,
        };
      }
      return {
        ok: true,
        envelope: { eventId, event, timestamp, actorId, projectId, data: parsed.data },
      };
    }
  }
}

/**
 * Builds the standard envelope (§7.1) and publishes a RedisBusMessage to Redis
 * for each targeted room.
 *
 * @param event Frozen event name (§7.2)
 * @param projectId Project UUID (required for 12 project events, optional for notification.created)
 * @param actorId UUID of the user/system initiating the mutation
 * @param data Event-specific payload data
 * @param targetRooms List of project (`project:${id}`) or user (`user:${id}`) rooms
 * @param clientOverride Optional Redis publisher client override (for testing/DI)
 * @returns boolean true if published successfully, false if validation or publishing failed
 */
export async function publishRealtime<T = unknown>(
  event: RealtimeEventName,
  projectId: string | undefined,
  actorId: string,
  data: T,
  targetRooms: (ProjectRoomId | UserRoomId)[],
  clientOverride?: Redis,
): Promise<boolean> {
  const client = clientOverride ?? redisLifecycle.getPublisher();
  const built = buildValidatedEnvelope(
    randomUUID(),
    event,
    new Date().toISOString(),
    actorId,
    projectId,
    data,
  );

  if (!built.ok) {
    logger.warn(
      { event, ...(built.issues !== undefined ? { issues: built.issues } : {}), targetRooms },
      built.reason,
    );
    return false;
  }

  const { envelope } = built;

  try {
    for (const targetRoom of targetRooms) {
      const busMessage: RedisBusMessage = {
        targetRoom,
        envelope,
      };

      await client.publish(REDIS_REALTIME_BUS_CHANNEL, JSON.stringify(busMessage));
    }

    logger.debug(
      {
        eventId: envelope.eventId,
        event: envelope.event,
        targetRooms,
      },
      'Realtime event published to Redis bus',
    );
    return true;
  } catch (err: unknown) {
    logger.warn(
      {
        err,
        event,
        targetRooms,
      },
      'Realtime publish failed (best-effort, non-throwing)',
    );
    return false;
  }
}
