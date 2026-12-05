/**
 * @file src/infra/redis/auth-channel.ts
 * @description Redis Pub/Sub channel for broadcasting user authentication revocation events
 * so active Socket.IO connections can be disconnected immediately across instances.
 */

import type Redis from 'ioredis';
import { z } from 'zod';
import { redisLifecycle } from './client.js';
import { logger } from '../../core/logger/index.js';

export const AUTH_REVOKE_CHANNEL = 'auth:revoke';

export type AuthRevocationReason =
  | 'logout'
  | 'password_changed'
  | 'account_deactivated'
  | 'role_changed'
  | 'session_revoked';

export interface AuthRevocationMessage {
  userId: string;
  reason: AuthRevocationReason | string;
  revokedAt: string;
}

const AuthRevocationMessageSchema = z.object({
  userId: z.string().min(1),
  reason: z.string().min(1),
  revokedAt: z.string().min(1),
});

let activeHandler: ((msg: AuthRevocationMessage) => void) | null = null;
const boundSubscribers = new WeakSet<Redis>();

/**
 * Parses and validates an incoming auth:revoke JSON payload, invoking onRevoke when valid.
 * Malformed messages are logged and dropped so subscriber loops never crash.
 */
export function handleAuthRevocationMessage(
  raw: string,
  onRevoke: (msg: AuthRevocationMessage) => void,
): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    logger.warn({ rawSnippet: raw.slice(0, 200) }, 'Invalid JSON on auth:revoke — dropped');
    return;
  }

  const result = AuthRevocationMessageSchema.safeParse(parsed);
  if (!result.success) {
    logger.warn(
      { issues: result.error.issues, rawSnippet: raw.slice(0, 200) },
      'Invalid message shape on auth:revoke — dropped',
    );
    return;
  }

  onRevoke(result.data);
}

/**
 * Publishes an auth revocation event to Redis auth:revoke channel.
 * Best-effort non-throwing (logs warning on Redis publish error).
 */
export async function publishAuthRevocation(
  userId: string,
  reason: AuthRevocationReason | string,
  clientOverride?: Redis,
): Promise<boolean> {
  const client = clientOverride ?? redisLifecycle.getPublisher();
  const payload: AuthRevocationMessage = {
    userId,
    reason,
    revokedAt: new Date().toISOString(),
  };

  try {
    await client.publish(AUTH_REVOKE_CHANNEL, JSON.stringify(payload));
    logger.debug({ userId, reason }, 'Published auth revocation message');
    return true;
  } catch (err: unknown) {
    logger.warn({ err, userId, reason }, 'Failed to publish auth revocation message');
    return false;
  }
}

/**
 * Subscribes to Redis auth:revoke channel and invokes onRevoke for valid events.
 * Uses a WeakSet guard so only one listener is bound per Redis subscriber client.
 */
export async function subscribeAuthRevocation(
  onRevoke: (msg: AuthRevocationMessage) => void,
  clientOverride?: Redis,
): Promise<void> {
  activeHandler = onRevoke;
  const subscriber = clientOverride ?? redisLifecycle.getSubscriber();

  try {
    await subscriber.subscribe(AUTH_REVOKE_CHANNEL);

    if (!boundSubscribers.has(subscriber)) {
      subscriber.on('message', (channel: string, raw: string) => {
        if (channel === AUTH_REVOKE_CHANNEL && activeHandler) {
          handleAuthRevocationMessage(raw, activeHandler);
        }
      });
      boundSubscribers.add(subscriber);
    }

    logger.info({ channel: AUTH_REVOKE_CHANNEL }, 'Auth revocation Redis subscriber started');
  } catch (err: unknown) {
    logger.error(
      { err, channel: AUTH_REVOKE_CHANNEL },
      'Auth revocation Redis subscriber failed to start',
    );
    throw err;
  }
}
