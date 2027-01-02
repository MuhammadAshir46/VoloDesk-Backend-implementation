import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Redis from 'ioredis';
import { RedisInfrastructure } from '../../../src/infra/redis/lifecycle.js';
import { logger } from '../../../src/core/logger/index.js';
import { healthRegistry } from '../../../src/core/health/registry.js';

function createRealTestRedisClient(): Redis {
  return new Redis({
    host: '127.0.0.1',
    port: 1,
    lazyConnect: false,
    maxRetriesPerRequest: 0,
    enableReadyCheck: false,
    retryStrategy: () => null,
  });
}

function createMockedReadyClients(): {
  main: Redis;
  publisher: Redis;
  subscriber: Redis;
  jti: Redis;
} {
  const clients = {
    main: createRealTestRedisClient(),
    publisher: createRealTestRedisClient(),
    subscriber: createRealTestRedisClient(),
    jti: createRealTestRedisClient(),
  };

  for (const client of Object.values(clients)) {
    // Silence initial connection refusal before lifecycle listeners attach,
    // and stub status/ping/quit/disconnect cleanly on real ioredis instances.
    Object.defineProperty(client, 'status', {
      value: 'ready',
      writable: true,
      configurable: true,
    });
    vi.spyOn(client, 'ping').mockResolvedValue('PONG');
    vi.spyOn(client, 'quit').mockImplementation(async () => {
      Object.defineProperty(client, 'status', {
        value: 'end',
        writable: true,
        configurable: true,
      });
      return 'OK';
    });
    vi.spyOn(client, 'disconnect').mockImplementation(() => {
      Object.defineProperty(client, 'status', {
        value: 'end',
        writable: true,
        configurable: true,
      });
    });
  }

  return clients;
}

describe('Package B — RedisInfrastructure lifecycle', () => {
  const createdInfras: RedisInfrastructure[] = [];

  beforeEach(() => {
    healthRegistry.reset();
  });

  afterEach(async () => {
    while (createdInfras.length > 0) {
      const infra = createdInfras.pop();
      if (infra) {
        await infra.disconnectAll();
      }
    }
    vi.restoreAllMocks();
  });

  it('returns the exact same instance across repeated getter calls', () => {
    const clients = createMockedReadyClients();
    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);

    expect(infra.getClient()).toBe(infra.getClient());
    expect(infra.getPublisher()).toBe(infra.getPublisher());
    expect(infra.getSubscriber()).toBe(infra.getSubscriber());
    expect(infra.getJtiClient()).toBe(infra.getJtiClient());

    expect(infra.getClient()).toBe(clients.main);
    expect(infra.getPublisher()).toBe(clients.publisher);
    expect(infra.getSubscriber()).toBe(clients.subscriber);
    expect(infra.getJtiClient()).toBe(clients.jti);
  });

  it('connectAll() is idempotent when called multiple times', async () => {
    const clients = createMockedReadyClients();
    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);

    await expect(infra.connectAll()).resolves.toBeUndefined();
    await expect(infra.connectAll()).resolves.toBeUndefined();

    const status = healthRegistry.getStatus();
    expect(status.deps.redis_main).toBe('up');
    expect(status.deps.redis_pub).toBe('up');
    expect(status.deps.redis_sub).toBe('up');
    expect(status.deps.redis_jti).toBe('up');
  });

  it('disconnectAll() closes clients in order: subscriber -> publisher -> jti -> main', async () => {
    const clients = createMockedReadyClients();
    const closeOrder: string[] = [];

    vi.spyOn(clients.subscriber, 'quit').mockImplementation(async () => {
      closeOrder.push('subscriber');
      Object.defineProperty(clients.subscriber, 'status', { value: 'end', configurable: true });
      return 'OK';
    });
    vi.spyOn(clients.publisher, 'quit').mockImplementation(async () => {
      closeOrder.push('publisher');
      Object.defineProperty(clients.publisher, 'status', { value: 'end', configurable: true });
      return 'OK';
    });
    vi.spyOn(clients.jti, 'quit').mockImplementation(async () => {
      closeOrder.push('jti');
      Object.defineProperty(clients.jti, 'status', { value: 'end', configurable: true });
      return 'OK';
    });
    vi.spyOn(clients.main, 'quit').mockImplementation(async () => {
      closeOrder.push('main');
      Object.defineProperty(clients.main, 'status', { value: 'end', configurable: true });
      return 'OK';
    });

    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);
    await infra.connectAll();
    await infra.disconnectAll();

    expect(closeOrder).toEqual(['subscriber', 'publisher', 'jti', 'main']);
  });

  it('disconnectAll() is idempotent when called twice', async () => {
    const clients = createMockedReadyClients();
    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);

    await infra.connectAll();
    await infra.disconnectAll();
    await expect(infra.disconnectAll()).resolves.toBeUndefined();

    expect(clients.subscriber.quit).toHaveBeenCalledTimes(1);
    expect(clients.publisher.quit).toHaveBeenCalledTimes(1);
    expect(clients.jti.quit).toHaveBeenCalledTimes(1);
    expect(clients.main.quit).toHaveBeenCalledTimes(1);
  });

  it('connection failure throws loudly instead of falling back to memory', async () => {
    const infra = new RedisInfrastructure({
      url: 'redis://127.0.0.1:1',
      connectTimeoutMs: 400,
      maxRetries: 1,
    });
    createdInfras.push(infra);

    await expect(infra.connectAll()).rejects.toThrow(/Redis client/);
  });

  it('logs sanitized error via Pino logger.warn on client error event', () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const clients = createMockedReadyClients();
    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);

    clients.main.emit(
      'error',
      new Error('Connection failed for rediss://user:secretpass@redis.internal:6379'),
    );

    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        client: 'main',
        err: expect.objectContaining({
          message: expect.stringContaining('[REDACTED_URL]'),
        }),
      }),
      'Redis error',
    );
    const loggedArg = warnSpy.mock.calls.find((c) => c[1] === 'Redis error')?.[0] as {
      err?: { message?: string };
    };
    expect(loggedArg?.err?.message).not.toContain('secretpass');
  });

  it('updates healthRegistry ready transitions when a client emits close/ready', () => {
    const clients = createMockedReadyClients();
    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);

    expect(healthRegistry.getStatus().deps.redis_main).toBe('up');

    clients.main.emit('close');
    expect(healthRegistry.getStatus().deps.redis_main).toBe('down');

    clients.main.emit('ready');
    expect(healthRegistry.getStatus().deps.redis_main).toBe('up');
  });

  it('verifyReady() reports per-client readiness accurately', async () => {
    const clients = createMockedReadyClients();
    const infra = new RedisInfrastructure({ clients });
    createdInfras.push(infra);

    const healthy = await infra.verifyReady();
    expect(healthy.ready).toBe(true);
    expect(healthy.clients).toEqual({
      main: 'up',
      publisher: 'up',
      subscriber: 'up',
      jti: 'up',
    });

    Object.defineProperty(clients.jti, 'status', { value: 'reconnecting', configurable: true });
    const degraded = await infra.verifyReady();
    expect(degraded.ready).toBe(false);
    expect(degraded.clients.jti).toBe('down');
    expect(degraded.clients.main).toBe('up');
  });

  it('T1: retryStrategy retries indefinitely with 2000 ms cap after client was ready once', () => {
    const infra = new RedisInfrastructure({
      url: 'redis://127.0.0.1:1',
      connectTimeoutMs: 400,
      maxRetries: 2,
    });
    createdInfras.push(infra);

    const jti = infra.getJtiClient();
    const retryStrategy = jti.options.retryStrategy as (times: number) => number | null;
    expect(typeof retryStrategy).toBe('function');

    jti.emit('ready');

    expect(retryStrategy(10)).toBe(2000);
    expect(retryStrategy(100)).toBe(2000);
    expect(retryStrategy(1000)).toBe(2000);
  });

  it('T2: retryStrategy stops after maxRetries before client was ever ready', () => {
    const maxRetries = 2;
    const infra = new RedisInfrastructure({
      url: 'redis://127.0.0.1:1',
      connectTimeoutMs: 400,
      maxRetries,
    });
    createdInfras.push(infra);

    const jti = infra.getJtiClient();
    const retryStrategy = jti.options.retryStrategy as (times: number) => number | null;

    const withinLimit = retryStrategy(maxRetries);
    expect(typeof withinLimit).toBe('number');
    expect(withinLimit).toBeLessThanOrEqual(2000);
    expect(retryStrategy(maxRetries + 1)).toBeNull();
  });

  it.each([
    'WRONGPASS invalid username-password pair',
    'NOAUTH Authentication required.',
    'ERR AUTH called without any password',
  ])('T3: fatal auth error (%s) at runtime stops reconnection immediately', (errMsg) => {
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const infra = new RedisInfrastructure({
      url: 'redis://127.0.0.1:1',
      connectTimeoutMs: 400,
      maxRetries: 2,
    });
    createdInfras.push(infra);

    const jti = infra.getJtiClient();
    const retryStrategy = jti.options.retryStrategy as (times: number) => number | null;
    const disconnectSpy = vi.spyOn(jti, 'disconnect').mockImplementation(() => {});

    try {
      jti.emit('ready');
      jti.emit('error', new Error(errMsg));

      expect(disconnectSpy).toHaveBeenCalledWith(false);
      expect(retryStrategy(1)).toBeNull();
    } finally {
      disconnectSpy.mockRestore();
    }
  });

  it('T4: disconnectAll() prevents further retries via shuttingDown guard', async () => {
    const infra = new RedisInfrastructure({
      url: 'redis://127.0.0.1:1',
      connectTimeoutMs: 400,
      maxRetries: 2,
    });
    createdInfras.push(infra);

    const jti = infra.getJtiClient();
    const retryStrategy = jti.options.retryStrategy as (times: number) => number | null;

    jti.emit('ready');
    expect(retryStrategy(10)).toBe(2000);

    await infra.disconnectAll();

    expect(retryStrategy(1)).toBeNull();
    expect(retryStrategy(10)).toBeNull();
  });

  it('T5: exponent overflow safety — retryStrategy(1024) and retryStrategy(2000) return 2000', () => {
    const infra = new RedisInfrastructure({
      url: 'redis://127.0.0.1:1',
      connectTimeoutMs: 400,
      maxRetries: 2,
    });
    createdInfras.push(infra);

    const jti = infra.getJtiClient();
    const retryStrategy = jti.options.retryStrategy as (times: number) => number | null;

    jti.emit('ready');

    expect(retryStrategy(1024)).toBe(2000);
    expect(retryStrategy(2000)).toBe(2000);
  });
});
