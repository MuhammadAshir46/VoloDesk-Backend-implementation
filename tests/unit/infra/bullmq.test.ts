import { describe, it, expect, vi, afterEach } from 'vitest';

interface MockRedisInstance {
  url: string;
  options: Record<string, unknown>;
  status: string;
  on: ReturnType<typeof vi.fn>;
  quit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

describe('Chunk A — BullMQ Redis connection helper', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  function setupMockedBullmqModule(options?: {
    quitImpl?: () => Promise<string>;
    status?: string;
    redisDb?: number;
  }) {
    const instances: MockRedisInstance[] = [];
    const warnMock = vi.fn();

    class MockIORedis implements MockRedisInstance {
      public readonly url: string;
      public readonly options: Record<string, unknown>;
      public status: string;
      public on = vi.fn();
      public quit = vi.fn(options?.quitImpl ?? (async () => 'OK'));
      public disconnect = vi.fn();

      constructor(url: string, opts: Record<string, unknown>) {
        this.url = url;
        this.options = opts;
        this.status = options?.status ?? 'ready';
        instances.push(this);
      }
    }

    vi.doMock('ioredis', () => ({
      default: MockIORedis,
    }));
    vi.doMock('../../../src/config/env.js', () => ({
      env: {
        REDIS_URL: 'redis://localhost:6379',
        REDIS_DB: options?.redisDb ?? 0,
      },
    }));
    vi.doMock('../../../src/core/logger/index.js', () => ({
      logger: { warn: warnMock, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    }));

    return { instances, warnMock };
  }

  it('T8: getBullmqConnection passes db: env.REDIS_DB and maxRetriesPerRequest: null', async () => {
    const { instances } = setupMockedBullmqModule({ redisDb: 0 });
    const { getBullmqConnection, closeBullmqConnection } = await import(
      '../../../src/infra/redis/bullmq.js'
    );

    const conn = getBullmqConnection();
    expect(instances).toHaveLength(1);
    expect(conn.options.db).toBe(0);
    expect(conn.options.maxRetriesPerRequest).toBeNull();
    expect(conn.options.enableReadyCheck).toBe(false);

    await closeBullmqConnection();
  });

  it('T9: getBullmqConnection preserves lazy singleton across repeated calls', async () => {
    const { instances } = setupMockedBullmqModule();
    const { getBullmqConnection, closeBullmqConnection } = await import(
      '../../../src/infra/redis/bullmq.js'
    );

    expect(instances).toHaveLength(0);
    const first = getBullmqConnection();
    const second = getBullmqConnection();

    expect(first).toBe(second);
    expect(instances).toHaveLength(1);

    await closeBullmqConnection();
  });

  it('T10: closeBullmqConnection is idempotent when connection is null', async () => {
    const { warnMock } = setupMockedBullmqModule();
    const { closeBullmqConnection } = await import('../../../src/infra/redis/bullmq.js');

    await expect(closeBullmqConnection()).resolves.toBeUndefined();
    await expect(closeBullmqConnection()).resolves.toBeUndefined();
    expect(warnMock).not.toHaveBeenCalled();
  });

  it('T11: closeBullmqConnection times out after 2000 ms and forces disconnect(false)', async () => {
    vi.useFakeTimers();
    const { instances, warnMock } = setupMockedBullmqModule({
      status: 'ready',
      quitImpl: () => new Promise<string>(() => {}),
    });
    const { getBullmqConnection, closeBullmqConnection } = await import(
      '../../../src/infra/redis/bullmq.js'
    );

    getBullmqConnection();
    const instance = instances[0]!;

    const closePromise = closeBullmqConnection();
    await vi.advanceTimersByTimeAsync(2000);
    await closePromise;

    expect(instance.quit).toHaveBeenCalledTimes(1);
    expect(instance.disconnect).toHaveBeenCalledWith(false);
    expect(warnMock).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      'Error while closing BullMQ connection',
    );
  });
});
