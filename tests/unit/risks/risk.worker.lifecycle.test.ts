/**
 * @file tests/unit/risks/risk.worker.lifecycle.test.ts
 * @description Lifecycle tests for PIRAE BullMQ worker (Phase 12 Chunk 12-B).
 *
 * Mirrors tests/unit/attachments/cleanup/lifecycle.test.ts and verifies D12:
 * stopPiraeWorker() NEVER calls closeBullmqConnection().
 */

import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { Queue } from 'bullmq';
import { logger } from '../../../src/core/logger/index.js';
import * as bullmqModule from '../../../src/infra/redis/bullmq.js';
import {
  startPiraeWorker,
  stopPiraeWorker,
  __setPiraeWorkerForceStartForTest,
} from '../../../src/modules/risks/risk.worker.js';

describe('PIRAE Worker Lifecycle', () => {
  afterEach(async () => {
    __setPiraeWorkerForceStartForTest(null);
    await stopPiraeWorker();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await bullmqModule.closeBullmqConnection();
  });

  it('does not start under default NODE_ENV=test guard', async () => {
    const debugSpy = vi.spyOn(logger, 'debug');
    const queueAddSpy = vi.spyOn(Queue.prototype, 'add');

    await startPiraeWorker();

    expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('skipped'));
    expect(queueAddSpy).not.toHaveBeenCalled();
  });

  it('skips start when __setPiraeWorkerForceStartForTest(false)', async () => {
    const debugSpy = vi.spyOn(logger, 'debug');
    const queueAddSpy = vi.spyOn(Queue.prototype, 'add');

    __setPiraeWorkerForceStartForTest(false);
    await startPiraeWorker();

    expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('skipped'));
    expect(queueAddSpy).not.toHaveBeenCalled();
  });

  it('force-starts queue, worker, and daily cron when __setPiraeWorkerForceStartForTest(true)', async () => {
    __setPiraeWorkerForceStartForTest(true);
    await startPiraeWorker();
    await stopPiraeWorker();
  });

  it('second start call is idempotent and warns "already started"', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');

    __setPiraeWorkerForceStartForTest(true);
    await startPiraeWorker();
    await startPiraeWorker();

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('already started'),
    );
  });

  it('D12: stopPiraeWorker never calls closeBullmqConnection', async () => {
    const closeSpy = vi.spyOn(bullmqModule, 'closeBullmqConnection');

    __setPiraeWorkerForceStartForTest(true);
    await startPiraeWorker();
    await stopPiraeWorker();

    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('stopPiraeWorker is idempotent when never started', async () => {
    await stopPiraeWorker();
    await stopPiraeWorker();
  });
});
