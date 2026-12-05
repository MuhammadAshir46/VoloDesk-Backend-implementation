
/**
 * @file tests/api/helpers/comments-events.helper.ts
 * @description Real Redis Pub/Sub `rt:events` collector helper for Comments
 * HTTP API integration tests (Phase 7E).
 *
 * Uses a real `ioredis` subscriber matching
 * `src/infra/redis/client.ts` connection parameters (REDIS_URL)
 * and runtime-validates incoming payloads via `RedisBusMessageSchema`.
 */

import Redis from "ioredis";
import { env } from "../../../src/config/env.js";
import { REDIS_REALTIME_BUS_CHANNEL } from "../../../shared/socket.contract.js";
import {
  RedisBusMessageSchema,
  type ValidatedRedisBusMessage,
} from "../../../src/realtime/bus-message.schema.js";

export type CollectedBusEvent = ValidatedRedisBusMessage;

interface PendingWaiter {
  predicate: (entry: CollectedBusEvent) => boolean;
  resolve: (entry: CollectedBusEvent) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface CommentEventCollector {
  waitFor(
    predicate: (entry: CollectedBusEvent) => boolean,
    timeoutMs?: number,
  ): Promise<CollectedBusEvent>;

  all(): ReadonlyArray<CollectedBusEvent>;

  clear(): void;

  close(): Promise<void>;
}

/**
 * Creates and connects a real Redis subscriber listening on `rt:events`.
 */
export async function createCommentEventCollector(): Promise<CommentEventCollector> {
  const subscriber = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  // Prevent unhandled socket error events during startup/teardown
  subscriber.on("error", () => {});

  const events: CollectedBusEvent[] = [];
  const waiters: Set<PendingWaiter> = new Set();

  const onMessage = (channel: string, raw: string): void => {
    if (channel !== REDIS_REALTIME_BUS_CHANNEL) {
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return;
    }

    const result = RedisBusMessageSchema.safeParse(parsedJson);
    if (!result.success) {
      return;
    }

    const entry = result.data;
    events.push(entry);

    for (const waiter of waiters) {
      if (waiter.predicate(entry)) {
        clearTimeout(waiter.timer);
        waiters.delete(waiter);
        waiter.resolve(entry);
      }
    }
  };

  subscriber.on("message", onMessage);
  await subscriber.subscribe(REDIS_REALTIME_BUS_CHANNEL);

  return {
    waitFor(
      predicate: (entry: CollectedBusEvent) => boolean,
      timeoutMs = 3000,
    ): Promise<CollectedBusEvent> {
      const existing = events.find(predicate);
      if (existing) {
        return Promise.resolve(existing);
      }

      return new Promise<CollectedBusEvent>((resolve, reject) => {
        const waiter: PendingWaiter = {
          predicate,
          resolve,
          reject,
          timer: setTimeout(() => {
            waiters.delete(waiter);
            reject(
              new Error(
                `Timed out after ${timeoutMs}ms waiting for rt:events message`,
              ),
            );
          }, timeoutMs),
        };
        waiters.add(waiter);
      });
    },

    all(): ReadonlyArray<CollectedBusEvent> {
      return [...events];
    },

    clear(): void {
      events.length = 0;
    },

    async close(): Promise<void> {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("CommentEventCollector closed before match"));
      }
      waiters.clear();

      subscriber.off("message", onMessage);
      try {
        await subscriber.unsubscribe(REDIS_REALTIME_BUS_CHANNEL);
      } catch {
        // Best-effort unsubscribe during teardown
      }
      try {
        await subscriber.quit();
      } catch {
        subscriber.disconnect();
      }
    },
  };
}
