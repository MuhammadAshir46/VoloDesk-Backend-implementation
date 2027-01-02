import { describe, it, expect, afterEach } from 'vitest';
import { shouldSkipInfraPreflight } from '../../setup/global-setup.js';
import { shouldManageWorkerRedis } from '../../setup/infra-readiness.js';

describe('Chunk B — Test lifecycle readiness helpers', () => {
  const originalSkip = process.env.SKIP_INFRA_PREFLIGHT;

  afterEach(() => {
    if (originalSkip === undefined) {
      delete process.env.SKIP_INFRA_PREFLIGHT;
    } else {
      process.env.SKIP_INFRA_PREFLIGHT = originalSkip;
    }
  });

  it('T1: shouldSkipInfraPreflight returns true for tests/unit/config/ CLI args', () => {
    delete process.env.SKIP_INFRA_PREFLIGHT;
    expect(shouldSkipInfraPreflight(['node', 'vitest', 'run', 'tests/unit/config/'])).toBe(true);
  });

  it('T2: shouldSkipInfraPreflight returns true for tests/unit/infra/ CLI args', () => {
    delete process.env.SKIP_INFRA_PREFLIGHT;
    expect(shouldSkipInfraPreflight(['node', 'vitest', 'run', 'tests/unit/infra/'])).toBe(true);
  });

  it('T3: shouldSkipInfraPreflight returns false for tests/api/', () => {
    delete process.env.SKIP_INFRA_PREFLIGHT;
    expect(shouldSkipInfraPreflight(['node', 'vitest', 'run', 'tests/api/'])).toBe(false);
  });

  it('T4: shouldSkipInfraPreflight returns false when no path args (full suite)', () => {
    delete process.env.SKIP_INFRA_PREFLIGHT;
    expect(shouldSkipInfraPreflight(['node', 'vitest', 'run'])).toBe(false);
  });

  it('T5: shouldSkipInfraPreflight returns true for SKIP_INFRA_PREFLIGHT=1', () => {
    process.env.SKIP_INFRA_PREFLIGHT = '1';
    expect(shouldSkipInfraPreflight(['node', 'vitest', 'run', 'tests/'])).toBe(true);
  });

  it('T6: shouldManageWorkerRedis returns true for api/e2e/integration/realtime', () => {
    expect(shouldManageWorkerRedis('tests/api/auth.api.test.ts')).toBe(true);
    expect(shouldManageWorkerRedis('tests/e2e/attachments/full-flow.test.ts')).toBe(true);
    expect(shouldManageWorkerRedis('tests/integration/risks/producer-hooks.int.test.ts')).toBe(
      true,
    );
    expect(shouldManageWorkerRedis('tests/realtime/gateway.rt.test.ts')).toBe(true);
  });

  it('T7: shouldManageWorkerRedis returns false for unit/config and unit/infra', () => {
    expect(shouldManageWorkerRedis('tests/unit/config/env.test.ts')).toBe(false);
    expect(shouldManageWorkerRedis('tests/unit/infra/redis-lifecycle.test.ts')).toBe(false);
  });

  it('T8: shouldSkipInfraPreflight handles flags before paths', () => {
    delete process.env.SKIP_INFRA_PREFLIGHT;
    expect(
      shouldSkipInfraPreflight(['node', 'vitest', 'run', '--reporter=dot', 'tests/unit/config/']),
    ).toBe(true);
  });
});
