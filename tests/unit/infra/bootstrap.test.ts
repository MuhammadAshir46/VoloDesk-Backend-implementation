import { describe, it, expect, vi, afterEach } from 'vitest';

describe('Package B — startup & shutdown orchestration', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('startup throws if PostgreSQL is unavailable and never starts HTTP listen', async () => {
    const listenMock = vi.fn();
    const connectAllMock = vi.fn(async () => {});

    vi.doMock('http', () => ({
      default: {
        createServer: vi.fn(() => ({
          listen: listenMock,
          once: vi.fn(),
          off: vi.fn(),
          close: vi.fn(),
        })),
      },
    }));
    vi.doMock('../../../src/config/env.js', () => ({
      env: { PORT: 3000, HOST: '0.0.0.0', LOG_LEVEL: 'info', CORS_ORIGIN: '*', NODE_ENV: 'test' },
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/app.js', () => ({
      createApp: vi.fn(() => ({})),
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      connectDatabaseOrFail: vi.fn(async () => {
        throw new Error('PG unreachable');
      }),
      disconnectDatabase: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        connectAll: connectAllMock,
        disconnectAll: vi.fn(async () => {}),
      },
    }));
    vi.doMock('../../../src/infra/redis/subscriber.js', () => ({
      startRealtimeSubscriberOrFail: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/realtime/gateway.js', () => ({
      initSocketGateway: vi.fn(async () => ({ close: vi.fn() })),
    }));

    const { bootstrap } = await import('../../../src/bootstrap/startup.js');

    await expect(bootstrap()).rejects.toThrow('PG unreachable');
    expect(connectAllMock).not.toHaveBeenCalled();
    expect(listenMock).not.toHaveBeenCalled();
  });

  it('startup throws if Redis is unavailable and cleans up PG connection', async () => {
    const listenMock = vi.fn();
    const disconnectDbMock = vi.fn(async () => {});

    vi.doMock('http', () => ({
      default: {
        createServer: vi.fn(() => ({
          listen: listenMock,
          once: vi.fn(),
          off: vi.fn(),
          close: vi.fn(),
        })),
      },
    }));
    vi.doMock('../../../src/config/env.js', () => ({
      env: { PORT: 3000, HOST: '0.0.0.0', LOG_LEVEL: 'info', CORS_ORIGIN: '*', NODE_ENV: 'test' },
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/app.js', () => ({
      createApp: vi.fn(() => ({})),
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      connectDatabaseOrFail: vi.fn(async () => {}),
      disconnectDatabase: disconnectDbMock,
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        connectAll: vi.fn(async () => {
          throw new Error('Redis unreachable');
        }),
        disconnectAll: vi.fn(async () => {}),
      },
    }));
    vi.doMock('../../../src/infra/redis/subscriber.js', () => ({
      startRealtimeSubscriberOrFail: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/realtime/gateway.js', () => ({
      initSocketGateway: vi.fn(async () => ({ close: vi.fn() })),
    }));

    const { bootstrap } = await import('../../../src/bootstrap/startup.js');

    await expect(bootstrap()).rejects.toThrow('Redis unreachable');
    expect(disconnectDbMock).toHaveBeenCalledTimes(1);
    expect(listenMock).not.toHaveBeenCalled();
  });

  it('startup executes PG -> Redis -> Subscriber -> Socket.IO -> HTTP listen in strict order', async () => {
    const callOrder: string[] = [];
    const listenMock = vi.fn((_port: number, _host: string, cb?: () => void) => {
      callOrder.push('http.listen');
      cb?.();
    });

    vi.doMock('http', () => ({
      default: {
        createServer: vi.fn(() => ({
          listen: listenMock,
          once: vi.fn(),
          off: vi.fn(),
          close: vi.fn((cb?: () => void) => cb?.()),
        })),
      },
    }));
    vi.doMock('../../../src/config/env.js', () => ({
      env: { PORT: 3000, HOST: '0.0.0.0', LOG_LEVEL: 'info', CORS_ORIGIN: '*', NODE_ENV: 'test' },
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/app.js', () => ({
      createApp: vi.fn(() => ({})),
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      connectDatabaseOrFail: vi.fn(async () => {
        callOrder.push('pg.connect');
      }),
      disconnectDatabase: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        connectAll: vi.fn(async () => {
          callOrder.push('redis.connectAll');
        }),
        disconnectAll: vi.fn(async () => {}),
      },
    }));
    vi.doMock('../../../src/infra/redis/subscriber.js', () => ({
      startRealtimeSubscriberOrFail: vi.fn(async () => {
        callOrder.push('realtime.subscriber');
      }),
    }));
    vi.doMock('../../../src/realtime/gateway.js', () => ({
      initSocketGateway: vi.fn(async () => {
        callOrder.push('socket.init');
        return { close: vi.fn() };
      }),
    }));

    const { bootstrap } = await import('../../../src/bootstrap/startup.js');
    await bootstrap();

    expect(callOrder).toEqual([
      'pg.connect',
      'redis.connectAll',
      'realtime.subscriber',
      'socket.init',
      'http.listen',
    ]);
  });

  it('startup throws if realtime subscriber fails and cleans up Redis & PG', async () => {
    const listenMock = vi.fn();
    const disconnectRedisMock = vi.fn(async () => {});
    const disconnectDbMock = vi.fn(async () => {});

    vi.doMock('http', () => ({
      default: {
        createServer: vi.fn(() => ({
          listen: listenMock,
          once: vi.fn(),
          off: vi.fn(),
          close: vi.fn(),
        })),
      },
    }));
    vi.doMock('../../../src/config/env.js', () => ({
      env: { PORT: 3000, HOST: '0.0.0.0', LOG_LEVEL: 'info', CORS_ORIGIN: '*', NODE_ENV: 'test' },
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/app.js', () => ({
      createApp: vi.fn(() => ({})),
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      connectDatabaseOrFail: vi.fn(async () => {}),
      disconnectDatabase: disconnectDbMock,
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        connectAll: vi.fn(async () => {}),
        disconnectAll: disconnectRedisMock,
      },
    }));
    vi.doMock('../../../src/infra/redis/subscriber.js', () => ({
      startRealtimeSubscriberOrFail: vi.fn(async () => {
        throw new Error('Subscribe failed');
      }),
    }));
    vi.doMock('../../../src/realtime/gateway.js', () => ({
      initSocketGateway: vi.fn(async () => ({ close: vi.fn() })),
    }));

    const { bootstrap } = await import('../../../src/bootstrap/startup.js');

    await expect(bootstrap()).rejects.toThrow('Subscribe failed');
    expect(disconnectRedisMock).toHaveBeenCalledTimes(1);
    expect(disconnectDbMock).toHaveBeenCalledTimes(1);
    expect(listenMock).not.toHaveBeenCalled();
  });

  it('graceful shutdown drains HTTP, closes Socket.IO, disconnects all Redis clients, disconnects Prisma, and is idempotent', async () => {
    vi.doMock('../../../src/config/env.js', () => ({
      env: { PORT: 3000, HOST: '0.0.0.0', LOG_LEVEL: 'info', CORS_ORIGIN: '*', NODE_ENV: 'test' },
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      disconnectDatabase: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        disconnectAll: vi.fn(async () => {}),
      },
    }));

    const { shutdown, resetShutdownForTest } = await import('../../../src/bootstrap/shutdown.js');
    const { healthRegistry } = await import('../../../src/core/health/registry.js');

    resetShutdownForTest();
    healthRegistry.reset();
    healthRegistry.setReady(true);

    const sequence: string[] = [];
    const mockServer = {
      close: vi.fn((cb?: () => void) => {
        sequence.push('http.close');
        cb?.();
      }),
      closeIdleConnections: vi.fn(),
    } as unknown as import('http').Server;

    const mockIo = {
      close: vi.fn(() => {
        sequence.push('io.close');
      }),
    };

    const mockRedis = {
      disconnectAll: vi.fn(async () => {
        sequence.push('redis.disconnectAll');
      }),
    };

    const mockDisconnectDb = vi.fn(async () => {
      sequence.push('prisma.disconnect');
    });

    const mockExit = vi.fn((code: number) => {
      sequence.push(`exit(${code})`);
    });

    const ctx = {
      server: mockServer,
      io: mockIo,
      redis: mockRedis,
      disconnectDb: mockDisconnectDb,
      exit: mockExit,
      drainTimeoutMs: 100,
    };

    await Promise.all([shutdown('SIGTERM', ctx), shutdown('SIGINT', ctx)]);

    expect(healthRegistry.isReady()).toBe(false);
    expect(sequence).toEqual([
      'http.close',
      'io.close',
      'redis.disconnectAll',
      'prisma.disconnect',
      'exit(0)',
    ]);
    expect(mockRedis.disconnectAll).toHaveBeenCalledTimes(1);
    expect(mockDisconnectDb).toHaveBeenCalledTimes(1);
    expect(mockExit).toHaveBeenCalledTimes(1);
  });
});
