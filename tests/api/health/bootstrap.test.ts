import { describe, it, expect, vi, afterEach } from 'vitest';

describe('Package A — server bootstrap PORT and HOST consumption', () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('calls server.listen with mocked env.PORT (4567)', async () => {
    const listenMock = vi.fn((_port: number, _host: string, cb?: () => void) => {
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
      env: { PORT: 4567, HOST: '0.0.0.0' },
    }));
    vi.doMock('../../../src/app.js', () => ({
      createApp: vi.fn(() => ({})),
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      connectDatabase: vi.fn(async () => true),
      connectDatabaseOrFail: vi.fn(async () => {}),
      disconnectDatabase: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        connectAll: vi.fn(async () => {}),
        disconnectAll: vi.fn(async () => {}),
      },
    }));
    vi.doMock('../../../src/infra/redis/subscriber.js', () => ({
      startRealtimeSubscriberOrFail: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/realtime/gateway.js', () => ({
      initSocketGateway: vi.fn(async () => ({ close: vi.fn() })),
    }));

    await import('../../../src/server.js');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(listenMock).toHaveBeenCalledTimes(1);
    expect(listenMock.mock.calls[0]?.[0]).toBe(4567);
  });

  it('calls server.listen with mocked env.HOST ("127.0.0.1")', async () => {
    const listenMock = vi.fn((_port: number, _host: string, cb?: () => void) => {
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
      env: { PORT: 3000, HOST: '127.0.0.1' },
    }));
    vi.doMock('../../../src/app.js', () => ({
      createApp: vi.fn(() => ({})),
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { info: vi.fn(), fatal: vi.fn(), warn: vi.fn(), error: vi.fn() },
    }));
    vi.doMock('../../../src/core/db/prisma.js', () => ({
      prisma: {},
      connectDatabase: vi.fn(async () => true),
      connectDatabaseOrFail: vi.fn(async () => {}),
      disconnectDatabase: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/infra/redis/client.js', () => ({
      redisLifecycle: {
        connectAll: vi.fn(async () => {}),
        disconnectAll: vi.fn(async () => {}),
      },
    }));
    vi.doMock('../../../src/infra/redis/subscriber.js', () => ({
      startRealtimeSubscriberOrFail: vi.fn(async () => {}),
    }));
    vi.doMock('../../../src/realtime/gateway.js', () => ({
      initSocketGateway: vi.fn(async () => ({ close: vi.fn() })),
    }));

    await import('../../../src/server.js');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(listenMock).toHaveBeenCalledTimes(1);
    expect(listenMock.mock.calls[0]?.[1]).toBe('127.0.0.1');
  });
});
