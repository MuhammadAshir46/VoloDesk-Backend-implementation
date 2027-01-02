/**
 * @file tests/setup/infra-readiness.ts
 * @description Vitest worker-side setupFile managing per-file Redis lifecycle
 * readiness for infra-dependent suites (api, e2e, integration, realtime).
 *
 * Uses lazy dynamic import inside beforeAll so unit/mocked test suites never
 * eagerly instantiate RedisInfrastructure. Disconnects redisLifecycle in afterAll
 * (verified LIFO in Vitest 2.1.9 — runs after test file's own afterAll).
 *
 * Does NOT call prisma.$disconnect() — globalThis.prisma remains warm across
 * sequential files inside singleFork: true.
 */

import { beforeAll, afterAll, expect } from 'vitest';

const INFRA_SUITE_PATTERN = /(?:^|\/)tests\/(?:api|e2e|integration|realtime)\//;

/**
 * Returns true when the test file path belongs to an infra-dependent suite
 * (tests/api, tests/e2e, tests/integration, or tests/realtime).
 */
export function shouldManageWorkerRedis(testPath: string): boolean {
  const normalized = testPath.replace(/\\/g, '/');
  return INFRA_SUITE_PATTERN.test(normalized);
}

const currentTestPath =
  expect.getState().testPath ??
  (globalThis as { __vitest_worker__?: { filepath?: string } }).__vitest_worker__?.filepath ??
  '';

if (shouldManageWorkerRedis(currentTestPath)) {
  let activeLifecycle: { disconnectAll: () => Promise<void> } | null = null;

  beforeAll(async () => {
    const { redisLifecycle } = await import('../../src/infra/redis/client.js');
    activeLifecycle = redisLifecycle;
    await redisLifecycle.connectAll();
  });

  afterAll(async () => {
    if (activeLifecycle) {
      await activeLifecycle.disconnectAll();
      activeLifecycle = null;
    }
  });
}
