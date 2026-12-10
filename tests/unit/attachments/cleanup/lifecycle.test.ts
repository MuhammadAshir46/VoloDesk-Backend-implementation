/**
 * @file tests/unit/attachments/cleanup/lifecycle.test.ts
 * @description Lifecycle tests for attachments cleanup BullMQ workers (Phase 9 Package F).
 */

import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { Queue } from 'bullmq';
import { logger } from '../../../../src/core/logger/index.js';
import { closeBullmqConnection } from '../../../../src/infra/redis/bullmq.js';
import {
  startAttachmentsCleanupWorker,
  stopAttachmentsCleanupWorker,
  __setCleanupWorkersForceStartForTest,
} from '../../../../src/modules/attachments/cleanup/index.js';

describe('Attachments Cleanup Lifecycle', () => {
  afterEach(async () => {
    __setCleanupWorkersForceStartForTest(null);
    await stopAttachmentsCleanupWorker();
  });

  afterAll(async () => {
    await closeBullmqConnection();
  });

  it('does not start with NODE_ENV=test (default guard) — spy verification (Fix F-B)', () => {
    const debugSpy = vi.spyOn(logger, 'debug');
    const queueAddSpy = vi.spyOn(Queue.prototype, 'add');

    startAttachmentsCleanupWorker();

    expect(debugSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipped'),
    );
    expect(queueAddSpy).not.toHaveBeenCalled();

    debugSpy.mockRestore();
    queueAddSpy.mockRestore();
  });

  it('force-starts with hook (bypasses NODE_ENV guard) — Fix 5', async () => {
    __setCleanupWorkersForceStartForTest(true);
    startAttachmentsCleanupWorker();
    await stopAttachmentsCleanupWorker();
  });

  it('second start call warns "already started"', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    try {
      __setCleanupWorkersForceStartForTest(true);
      startAttachmentsCleanupWorker();
      startAttachmentsCleanupWorker();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('already started'),
      );
    } finally {
      warnSpy.mockRestore();
      await stopAttachmentsCleanupWorker();
    }
  });

  it('stop is idempotent when never started', async () => {
    await stopAttachmentsCleanupWorker();
    await stopAttachmentsCleanupWorker();
  });

  it('graceful stop closes queues and workers so subsequent start succeeds', async () => {
    __setCleanupWorkersForceStartForTest(true);
    startAttachmentsCleanupWorker();
    await stopAttachmentsCleanupWorker();
    startAttachmentsCleanupWorker();
    await stopAttachmentsCleanupWorker();
  });
});
