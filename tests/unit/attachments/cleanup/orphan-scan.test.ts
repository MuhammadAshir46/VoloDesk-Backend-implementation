/**
 * @file tests/unit/attachments/cleanup/orphan-scan.test.ts
 * @description Tests for F2 orphan scan processor (Phase 9 Package F).
 *
 * Robustness notes:
 * - Hooks touching Prisma are wrapped in `safeCleanup()` so a corrupted
 *   Prisma proxy (caused by vi.spyOn + mockRestore in a sibling test file
 *   running in the same worker) cannot hang afterAll for 30s.
 * - Explicit hookTimeout on beforeAll/beforeEach/afterAll makes failures
 *   fail fast instead of waiting full 30s.
 * - env.STORAGE_LOCAL_PATH is restored both in afterEach AND afterAll so
 *   global env never leaks into other suites even if a test body is skipped.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { prisma } from '../../../../src/core/db/prisma.js';
import { env } from '../../../../src/config/env.js';
import {
  ORPHAN_GRACE_PERIOD_HOURS,
  uploadAttachment,
  processOrphanScan,
} from '../../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../../src/modules/attachments/storage/storage-factory.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  cleanupTeams,
  cleanupProjects,
} from '../../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../../helpers/task-test-helpers.js';
import { logger } from '../../../../src/core/logger/index.js';

/**
 * Best-effort cleanup wrapper.
 *
 * A `vi.spyOn(prisma.attachment, 'delete').mockRestore()` in ANY test file
 * running in the same Vitest worker corrupts the Prisma Proxy property —
 * subsequent `prisma.attachment.*` calls return `undefined` / throw
 * `not a function`. We swallow those here so a corrupted proxy doesn't
 * cascade into a Hook timeout that fails the whole suite.
 */
async function safeCleanup(label: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[F2 afterAll] ${label} failed (non-fatal):`, (err as Error)?.message);
  }
}

describe('Attachments F2 — Orphan Scan (Real PG + Real Filesystem)', () => {
  const originalStoragePath = env.STORAGE_LOCAL_PATH;
  let uploader: TempUser;
  let projectId: string;
  let taskId: string;
  let tempBasePath: string;

  const oldMtime = () => new Date(Date.now() - (ORPHAN_GRACE_PERIOD_HOURS + 1) * 60 * 60 * 1000);

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    const team = await seedTempTeam(uploader.id);
    const project = await seedTempProject(team.id, uploader.id);
    projectId = project.id;
    const task = await seedTempTask(projectId, uploader.id);
    taskId = task.id;
  }, 30_000);

  beforeEach(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    tempBasePath = path.join(os.tmpdir(), `fyp-att-f2-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  }, 10_000);

  afterEach(async () => {
    // Restore env synchronously BEFORE any await, so even a hung fs.rm
    // can't leak tempBasePath into the next test.
    env.STORAGE_LOCAL_PATH = originalStoragePath;
    __resetStorageAdapterForTest();
    await safeCleanup('fs.rm tempBasePath', () =>
      fs.rm(tempBasePath, { recursive: true, force: true }),
    );
  }, 10_000);

  afterAll(
    async () => {
      // Extra-defensive restore in case last test's afterEach didn't run.
      env.STORAGE_LOCAL_PATH = originalStoragePath;
      __resetStorageAdapterForTest();

      // Best-effort cleanup — corrupted Prisma Proxy from sibling file
      // (soft-delete-purge.test.ts) MUST NOT hang this hook.
      await safeCleanup('deleteMany attachments', () =>
        prisma.attachment.deleteMany({ where: { task: { projectId } } }),
      );
      await safeCleanup('cleanupTasks', () => cleanupTasks());
      await safeCleanup('cleanupProjects', () => cleanupProjects());
      await safeCleanup('cleanupTeams', () => cleanupTeams());
      await safeCleanup('deleteTempUser', () => deleteTempUser(uploader.id));
    },
    20_000, // fail fast (default is 30s) if something hangs regardless
  );

  it('returns zero counts on empty storage and empty DB', async () => {
    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 0, orphaned: 0, deleted: 0 });
  });

  it('keeps old file that has matching DB row', async () => {
    const key = `attachments/2026/12/${randomUUID()}.pdf`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('%PDF-1.4')]));
    const oldDate = oldMtime();
    await fs.utimes(path.join(tempBasePath, key), oldDate, oldDate);

    await prisma.attachment.create({
      data: {
        taskId,
        storageKey: key,
        mimeType: 'application/pdf',
        fileSize: 8n,
        originalFilename: 'tracked.pdf',
        uploadedBy: uploader.id,
      },
    });

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 1, orphaned: 0, deleted: 0 });
    expect(await getStorageAdapter().exists(key)).toBe(true);
  });

  it('deletes orphan file older than 24h grace period', async () => {
    const key = `attachments/2026/12/${randomUUID()}.pdf`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('orphan')]));
    const oldDate = oldMtime();
    await fs.utimes(path.join(tempBasePath, key), oldDate, oldDate);

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 1, orphaned: 1, deleted: 1 });
    expect(await getStorageAdapter().exists(key)).toBe(false);
  });

  it('keeps orphan file within 24h grace period', async () => {
    const key = `attachments/2026/12/${randomUUID()}.pdf`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('fresh')]));

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 1, orphaned: 0, deleted: 0 });
    expect(await getStorageAdapter().exists(key)).toBe(true);
  });

  it('handles mix of tracked, fresh orphan, and expired orphan files', async () => {
    const oldDate = oldMtime();
    const trackedKey = `attachments/2026/12/${randomUUID()}.txt`;
    const freshKey = `attachments/2026/12/${randomUUID()}.txt`;
    const expiredKey = `attachments/2026/12/${randomUUID()}.txt`;

    await getStorageAdapter().write(trackedKey, Readable.from([Buffer.from('1')]));
    await fs.utimes(path.join(tempBasePath, trackedKey), oldDate, oldDate);
    await prisma.attachment.create({
      data: {
        taskId,
        storageKey: trackedKey,
        mimeType: 'text/plain',
        fileSize: 1n,
        originalFilename: 'tracked.txt',
        uploadedBy: uploader.id,
      },
    });

    await getStorageAdapter().write(freshKey, Readable.from([Buffer.from('2')]));
    await getStorageAdapter().write(expiredKey, Readable.from([Buffer.from('3')]));
    await fs.utimes(path.join(tempBasePath, expiredKey), oldDate, oldDate);

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 3, orphaned: 1, deleted: 1 });
    expect(await getStorageAdapter().exists(trackedKey)).toBe(true);
    expect(await getStorageAdapter().exists(freshKey)).toBe(true);
    expect(await getStorageAdapter().exists(expiredKey)).toBe(false);
  });

  it('Fix 2 verification: loads DB storageKeys ONCE (no per-file query)', async () => {
    // NOTE: We spy on logger (plain object) — NEVER on prisma.attachment.*
    // Spying on the Prisma model + mockRestore() corrupts the model Proxy,
    // causing `prisma.attachment.delete is not a function` in every
    // subsequent test IN THIS FILE and in every other test file sharing
    // the same Vitest worker. That's the root cause of the F4 Hook timeout.
    const debugSpy = vi.spyOn(logger, 'debug');

    try {
      // 100 DB rows + 5 orphan files on disk
      for (let i = 0; i < 100; i++) {
        await prisma.attachment.create({
          data: {
            taskId,
            storageKey: `attachments/2026/12/real-${i}.pdf`,
            mimeType: 'application/pdf',
            fileSize: BigInt(100),
            originalFilename: `real-${i}.pdf`,
            uploadedBy: uploader.id,
          },
        });
      }
      const storage = getStorageAdapter();
      const oldDate = oldMtime();
      for (let i = 0; i < 5; i++) {
        const key = `attachments/2026/12/orphan-${i}.pdf`;
        await storage.write(key, Readable.from([Buffer.from('orphan')]));
        await fs.utimes(path.join(tempBasePath, key), oldDate, oldDate);
      }

      const result = await processOrphanScan();

      // Defensive filter: accept msg at any arg position so this test
      // survives future logger signature tweaks.
      const dbKeyLogs = debugSpy.mock.calls.filter((call) =>
        call.some((arg) => typeof arg === 'string' && arg.includes('loaded DB storage keys')),
      );
      expect(dbKeyLogs).toHaveLength(1); // 1 batch load, not per-file

      expect(result).toEqual({ scanned: 5, orphaned: 5, deleted: 5 });
    } finally {
      debugSpy.mockRestore(); // safe — logger is a plain object, not a Proxy
    }
  });

  it('Cascade simulation: deleting parent Task removes DB row via FK CASCADE and F2 deletes orphan file (Fix F-D)', async () => {
    const tempTask = await seedTempTask(projectId, uploader.id);
    const up = await uploadAttachment({
      parent: { taskId: tempTask.id },
      originalFilename: 'cascade.txt',
      mimeType: 'text/plain',
      fileSize: 7n,
      source: Readable.from([Buffer.from('cascade')]),
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: up.id } });
    const oldDate = oldMtime();
    await fs.utimes(path.join(tempBasePath, row.storageKey), oldDate, oldDate);

    await prisma.task.delete({ where: { id: tempTask.id } });
    // Fix F-D: verify FK CASCADE actually removed attachment row
    expect(await prisma.attachment.findUnique({ where: { id: up.id } })).toBeNull();

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 1, orphaned: 1, deleted: 1 });
    expect(await getStorageAdapter().exists(row.storageKey)).toBe(false);
  });

  it('tolerates storage.delete error / ENOENT and continues processing', async () => {
    const oldDate = oldMtime();
    const failKey = `attachments/2026/12/${randomUUID()}.txt`;
    const okKey = `attachments/2026/12/${randomUUID()}.txt`;
    await getStorageAdapter().write(failKey, Readable.from([Buffer.from('fail')]));
    await getStorageAdapter().write(okKey, Readable.from([Buffer.from('ok')]));
    await fs.utimes(path.join(tempBasePath, failKey), oldDate, oldDate);
    await fs.utimes(path.join(tempBasePath, okKey), oldDate, oldDate);

    const adapter = getStorageAdapter();
    const origDelete = adapter.delete.bind(adapter);
    const deleteSpy = vi.spyOn(adapter, 'delete').mockImplementation(async (k: string) => {
      if (k === failKey) {
        await origDelete(k); // unlink actual file, then simulate transient failure
        throw new Error('Transient delete error');
      }
      return origDelete(k);
    });

    try {
      const res = await processOrphanScan();
      expect(res).toEqual({ scanned: 2, orphaned: 2, deleted: 1 });
    } finally {
      deleteSpy.mockRestore(); // safe — storage adapter is a plain class instance
    }
  });

  it('handles missing attachments/ subdirectory gracefully with zero scanned', async () => {
    const emptyBase = path.join(os.tmpdir(), `fyp-att-missing-${randomUUID()}`);
    env.STORAGE_LOCAL_PATH = emptyBase;
    // Deliberately NOT creating the directory

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 0, orphaned: 0, deleted: 0 });
  });

  it('skips dotfiles inside attachments/ defensively (Fix 7)', async () => {
    const attachmentsDir = path.join(tempBasePath, 'attachments', '2026', '12');
    await fs.mkdir(attachmentsDir, { recursive: true });
    const dotfilePath = path.join(attachmentsDir, '.keep');
    await fs.writeFile(dotfilePath, 'keep');
    const oldDate = oldMtime();
    await fs.utimes(dotfilePath, oldDate, oldDate);

    const res = await processOrphanScan();
    expect(res).toEqual({ scanned: 0, orphaned: 0, deleted: 0 });
    expect(await fs.stat(dotfilePath).then((s) => s.isFile())).toBe(true);
  });
});
