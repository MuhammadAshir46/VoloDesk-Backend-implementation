export type DependencyStatus = 'up' | 'down';

export type DependencyName =
  | 'pg'
  | 'redis_main'
  | 'redis_pub'
  | 'redis_sub'
  | 'redis_jti'
  | 'socket_io';

export type RedisDependencyMap = Record<
  'redis_main' | 'redis_pub' | 'redis_sub' | 'redis_jti',
  DependencyStatus
>;

export type DependencyMap = Record<DependencyName, DependencyStatus>;

export interface HealthRegistryStatus {
  ready: boolean;
  deps: DependencyMap;
}

export interface ReadinessCheckResult {
  ready: boolean;
  dependencies: DependencyMap;
}

export const HEALTH_CHECK_TIMEOUT_MS = 3000;

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

type PgProbe = () => Promise<DependencyStatus>;
type RedisProbe = () => Promise<RedisDependencyMap>;

class HealthRegistry {
  private ready = false;
  private deps: DependencyMap = {
    pg: 'down',
    redis_main: 'down',
    redis_pub: 'down',
    redis_sub: 'down',
    redis_jti: 'down',
    socket_io: 'down',
  };

  private pgProbe: PgProbe | null = null;
  private redisProbe: RedisProbe | null = null;

  public registerPgProbe(probe: PgProbe): void {
    this.pgProbe = probe;
  }

  public registerRedisProbe(probe: RedisProbe): void {
    this.redisProbe = probe;
  }

  public setReady(value: boolean): void {
    this.ready = value;
  }

  public isReady(): boolean {
    return (
      this.ready &&
      this.deps.pg === 'up' &&
      this.deps.redis_main === 'up' &&
      this.deps.redis_pub === 'up' &&
      this.deps.redis_sub === 'up' &&
      this.deps.redis_jti === 'up'
    );
  }

  public setDependency(name: DependencyName, status: DependencyStatus): void {
    this.deps[name] = status;
  }

  public getStatus(): HealthRegistryStatus {
    return {
      ready: this.isReady(),
      deps: { ...this.deps },
    };
  }

  public reset(): void {
    this.ready = false;
    this.deps = {
      pg: 'down',
      redis_main: 'down',
      redis_pub: 'down',
      redis_sub: 'down',
      redis_jti: 'down',
      socket_io: 'down',
    };
  }

  private async runPgProbe(): Promise<DependencyStatus> {
    if (this.pgProbe) {
      try {
        return await withTimeout(
          this.pgProbe(),
          HEALTH_CHECK_TIMEOUT_MS,
          'PostgreSQL health check timed out',
        );
      } catch {
        return 'down';
      }
    }

    try {
      const { prisma } = await import('../db/prisma.js');
      await withTimeout(
        prisma.$queryRaw`SELECT 1`,
        HEALTH_CHECK_TIMEOUT_MS,
        'PostgreSQL health check timed out',
      );
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async runRedisProbe(): Promise<RedisDependencyMap> {
    if (this.redisProbe) {
      try {
        return await withTimeout(
          this.redisProbe(),
          HEALTH_CHECK_TIMEOUT_MS,
          'Redis health check timed out',
        );
      } catch {
        return {
          redis_main: 'down',
          redis_pub: 'down',
          redis_sub: 'down',
          redis_jti: 'down',
        };
      }
    }

    try {
      const { redisLifecycle } = await import('../../infra/redis/client.js');
      const status = await withTimeout(
        redisLifecycle.verifyReady(),
        HEALTH_CHECK_TIMEOUT_MS,
        'Redis health check timed out',
      );
      return {
        redis_main: status.clients.main,
        redis_pub: status.clients.publisher,
        redis_sub: status.clients.subscriber,
        redis_jti: status.clients.jti,
      };
    } catch {
      return {
        redis_main: 'down',
        redis_pub: 'down',
        redis_sub: 'down',
        redis_jti: 'down',
      };
    }
  }

  public async checkReadiness(): Promise<ReadinessCheckResult> {
    const [pgStatus, redisStatus] = await Promise.all([
      this.runPgProbe(),
      this.runRedisProbe(),
    ]);

    this.deps.pg = pgStatus;
    this.deps.redis_main = redisStatus.redis_main;
    this.deps.redis_pub = redisStatus.redis_pub;
    this.deps.redis_sub = redisStatus.redis_sub;
    this.deps.redis_jti = redisStatus.redis_jti;

    const allDepsUp =
      pgStatus === 'up' &&
      redisStatus.redis_main === 'up' &&
      redisStatus.redis_pub === 'up' &&
      redisStatus.redis_sub === 'up' &&
      redisStatus.redis_jti === 'up';

    return {
      ready: this.ready && allDepsUp,
      dependencies: { ...this.deps },
    };
  }
}

export const healthRegistry = new HealthRegistry();
