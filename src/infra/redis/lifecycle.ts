import Redis from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/index.js';
import {
  healthRegistry,
  withTimeout,
  type DependencyName,
  type DependencyStatus,
} from '../../core/health/registry.js';

export type RedisClientName = 'main' | 'publisher' | 'subscriber' | 'jti';

export interface RedisReadyReport {
  ready: boolean;
  clients: Record<RedisClientName, DependencyStatus>;
}

export interface RedisInfrastructureOptions {
  url?: string;
  connectTimeoutMs?: number;
  maxRetries?: number;
  clients?: Record<RedisClientName, Redis>;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_RETRIES = 5;
const BACKOFF_CAP_MS = 2000;
const HEALTH_PING_TIMEOUT_MS = 3000;
const DISCONNECT_QUIT_TIMEOUT_MS = 2000;

const CLIENT_TO_DEP: Record<RedisClientName, DependencyName> = {
  main: 'redis_main',
  publisher: 'redis_pub',
  subscriber: 'redis_sub',
  jti: 'redis_jti',
};

const DISCONNECT_ORDER: readonly RedisClientName[] = ['subscriber', 'publisher', 'jti', 'main'];

export function sanitizeRedisError(err: unknown): { name: string; message: string; code?: string } {
  if (err instanceof Error) {
    const sanitizedMessage = err.message
      .replace(/\b(?:rediss?|https?):\/\/[^\s,'"]+/gi, '[REDACTED_URL]')
      .replace(/(password|token|secret)=([^\s&'"]+)/gi, '$1=[REDACTED]');
    const errWithCode = err as Error & { code?: unknown };
    return {
      name: err.name,
      message: sanitizedMessage,
      ...(typeof errWithCode.code === 'string' ? { code: errWithCode.code } : {}),
    };
  }

  return {
    name: 'Error',
    message: String(err).replace(/\b(?:rediss?|https?):\/\/[^\s,'"]+/gi, '[REDACTED_URL]'),
  };
}

function isFatalAuthError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toUpperCase();
  return msg.includes('WRONGPASS') || msg.includes('NOAUTH') || msg.includes('ERR AUTH');
}

export class RedisInfrastructure {
  private readonly url: string;
  private readonly connectTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly clients: Record<RedisClientName, Redis>;
  private connectPromise: Promise<void> | null = null;
  private disconnectPromise: Promise<void> | null = null;
  private connected = false;
  private shuttingDown = false;
  private readonly hasBeenReady = new Set<RedisClientName>();
  private readonly fatalAuthClients = new Set<RedisClientName>();

  constructor(options: RedisInfrastructureOptions = {}) {
    this.url = options.url ?? env.REDIS_URL;
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;

    if (options.clients) {
      this.clients = { ...options.clients };
      (Object.keys(this.clients) as RedisClientName[]).forEach((name) => {
        this.attachClientListeners(name, this.clients[name]);
      });
    } else {
      this.clients = {
        main: this.createClient('main'),
        publisher: this.createClient('publisher'),
        subscriber: this.createClient('subscriber'),
        jti: this.createClient('jti'),
      };
    }
  }

  private createClient(name: RedisClientName): Redis {
    const client = new Redis(this.url, {
      db: name === 'jti' ? env.REDIS_JTI_DB : env.REDIS_DB,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: false,
      connectTimeout: this.connectTimeoutMs,
      retryStrategy: (times: number) => {
        // Intentional shutdown: never reconnect.
        if (this.shuttingDown) {
          return null;
        }

        // Fatal auth error: never reconnect (loop hazard).
        if (this.fatalAuthClients.has(name)) {
          return null;
        }

        // Overflow-safe exponential backoff, capped at BACKOFF_CAP_MS.
        const cappedExp = Math.min(Math.max(times - 1, 0), 5);
        const backoff = Math.min(100 * Math.pow(2, cappedExp), BACKOFF_CAP_MS);

        // Startup phase (never reached ready): preserve fail-fast cap.
        if (!this.hasBeenReady.has(name)) {
          if (times > this.maxRetries) {
            return null;
          }
          return backoff;
        }

        // Runtime recovery: retry indefinitely with bounded backoff.
        return backoff;
      },
    });

    this.attachClientListeners(name, client);
    return client;
  }

  private attachClientListeners(name: RedisClientName, client: Redis): void {
    const depKey = CLIENT_TO_DEP[name];

    client.on('ready', () => {
      this.hasBeenReady.add(name);
      healthRegistry.setDependency(depKey, 'up');
    });

    client.on('close', () => {
      this.connected = false;
      healthRegistry.setDependency(depKey, 'down');
    });

    client.on('end', () => {
      this.connected = false;
      healthRegistry.setDependency(depKey, 'down');
    });

    client.on('error', (err: unknown) => {
      if (isFatalAuthError(err)) {
        this.fatalAuthClients.add(name);
        client.disconnect(false);
      }
      this.connected = false;
      healthRegistry.setDependency(depKey, 'down');
      logger.warn({ client: name, err: sanitizeRedisError(err) }, 'Redis error');
    });

    if (client.status === 'ready') {
      healthRegistry.setDependency(depKey, 'up');
    }
  }

  public getClient(): Redis {
    return this.clients.main;
  }

  public getPublisher(): Redis {
    return this.clients.publisher;
  }

  public getSubscriber(): Redis {
    return this.clients.subscriber;
  }

  public getJtiClient(): Redis {
    return this.clients.jti;
  }

  private isAllClientsReady(): boolean {
    return (Object.values(this.clients) as Redis[]).every((client) => client.status === 'ready');
  }

  private async waitForClientReady(name: RedisClientName, client: Redis): Promise<void> {
    if (client.status === 'ready') {
      healthRegistry.setDependency(CLIENT_TO_DEP[name], 'up');
      return;
    }

    if (client.status === 'end') {
      throw new Error(`Redis client "${name}" connection closed before becoming ready`);
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        client.off('ready', onReady);
        client.off('end', onEnd);
        client.off('error', onError);
      };

      const finishResolve = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        healthRegistry.setDependency(CLIENT_TO_DEP[name], 'up');
        resolve();
      };

      const finishReject = (err: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        healthRegistry.setDependency(CLIENT_TO_DEP[name], 'down');
        reject(err);
      };

      const onReady = (): void => {
        finishResolve();
      };

      const onEnd = (): void => {
        finishReject(new Error(`Redis client "${name}" failed to connect (connection ended)`));
      };

      const onError = (err: unknown): void => {
        if (isFatalAuthError(err)) {
          const sanitized = sanitizeRedisError(err);
          finishReject(
            new Error(`Redis client "${name}" authentication failed: ${sanitized.message}`),
          );
        }
      };

      client.on('ready', onReady);
      client.on('end', onEnd);
      client.on('error', onError);

      timer = setTimeout(() => {
        finishReject(
          new Error(`Redis client "${name}" connection timed out after ${this.connectTimeoutMs}ms`),
        );
      }, this.connectTimeoutMs);

      if (client.status === 'ready') {
        finishResolve();
      } else if (client.status === 'wait') {
        client.connect().catch((err: unknown) => {
          const sanitized = sanitizeRedisError(err);
          finishReject(new Error(`Redis client "${name}" failed to connect: ${sanitized.message}`));
        });
      }
    });
  }

  public async connectAll(): Promise<void> {
    if (this.connected && this.isAllClientsReady()) {
      return;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = (async () => {
      const entries: Array<[RedisClientName, Redis]> = [
        ['main', this.clients.main],
        ['publisher', this.clients.publisher],
        ['subscriber', this.clients.subscriber],
        ['jti', this.clients.jti],
      ];

      await Promise.all(entries.map(([name, client]) => this.waitForClientReady(name, client)));
      this.connected = true;
    })().finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  private async pingClient(client: Redis): Promise<DependencyStatus> {
    if (client.status !== 'ready') {
      return 'down';
    }

    try {
      const response = await withTimeout(
        client.ping(),
        HEALTH_PING_TIMEOUT_MS,
        'Redis PING timed out',
      );
      if (response === 'PONG' || (Array.isArray(response) && response[0] === 'pong')) {
        return 'up';
      }
      return 'down';
    } catch {
      return 'down';
    }
  }

  public async verifyReady(): Promise<RedisReadyReport> {
    const [main, publisher, subscriber, jti] = await Promise.all([
      this.pingClient(this.clients.main),
      this.pingClient(this.clients.publisher),
      this.pingClient(this.clients.subscriber),
      this.pingClient(this.clients.jti),
    ]);

    healthRegistry.setDependency('redis_main', main);
    healthRegistry.setDependency('redis_pub', publisher);
    healthRegistry.setDependency('redis_sub', subscriber);
    healthRegistry.setDependency('redis_jti', jti);

    const ready = main === 'up' && publisher === 'up' && subscriber === 'up' && jti === 'up';
    return {
      ready,
      clients: { main, publisher, subscriber, jti },
    };
  }

  private async closeSingleClient(name: RedisClientName): Promise<void> {
    const client = this.clients[name];
    const depKey = CLIENT_TO_DEP[name];

    if (client.status === 'end') {
      healthRegistry.setDependency(depKey, 'down');
      return;
    }

    try {
      if (client.status === 'ready') {
        await withTimeout(
          client.quit(),
          DISCONNECT_QUIT_TIMEOUT_MS,
          `Redis client "${name}" quit timed out`,
        );
      } else {
        client.disconnect(false);
      }
    } catch (err: unknown) {
      logger.warn(
        { client: name, err: sanitizeRedisError(err) },
        'Redis quit failed during disconnect; forcing socket close',
      );
      client.disconnect(false);
    } finally {
      healthRegistry.setDependency(depKey, 'down');
    }
  }

  public async disconnectAll(): Promise<void> {
    this.shuttingDown = true;

    if (this.disconnectPromise) {
      return this.disconnectPromise;
    }

    const allEnded = (Object.values(this.clients) as Redis[]).every(
      (client) => client.status === 'end',
    );
    if (!this.connected && allEnded) {
      return;
    }

    this.disconnectPromise = (async () => {
      for (const name of DISCONNECT_ORDER) {
        await this.closeSingleClient(name);
      }
      this.connected = false;
    })().finally(() => {
      this.disconnectPromise = null;
    });

    return this.disconnectPromise;
  }
}
