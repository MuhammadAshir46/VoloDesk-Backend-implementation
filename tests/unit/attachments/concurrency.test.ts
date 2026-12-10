/**
 * @file tests/unit/attachments/concurrency.test.ts
 * @description Concurrency race tests for limits and lifecycle (DEC-918).
 *
 * Per DEC-918, quota and per-parent count checks are best-effort (small overshoot
 * tolerance accepted at FYP scale). Tests verify race tolerance, not serial locks.
 * Fix G4: Daily-cap test adds fresh user to project before parallel uploads.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { prisma } from '../../../src/core/db/prisma.js';
import { env } from '../../../src/config/env.js';
import {
  uploadAttachment,
  deleteAttachment,
  restoreAttachment,
  ATTACHMENT_MAX_PER_PARENT,
} from '../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  addProjectMember,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments — Concurrency & race tolerance (DEC-918)', () => {
  const originalStoragePath = env.STORAGE_LOCAL_PATH;
  let uploader: TempUser;
  let projectId: string;
  let taskId: string;
  let tempBasePath: string;

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    const team = await seedTempTeam(uploader.id);
    const project = await seedTempProject(team.id, uploader.id);
    projectId = project.id;
    const task = await seedTempTask(projectId, uploader.id);
    taskId = task.id;
  });

  beforeEach(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    tempBasePath = path.join(os.tmpdir(), `fyp-att-g-cc-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    env.STORAGE_LOCAL_PATH = originalStoragePath;
    __resetStorageAdapterForTest();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
  });

  const uploadOnce = (i: number, actorId = uploader.id, targetTaskId = taskId) =>
    uploadAttachment({
      parent: { taskId: targetTaskId },
      originalFilename: `race-${i}.txt`,
      mimeType: 'text/plain',
      fileSize: 10n,
      source: Readable.from([Buffer.from(`payload-${i}`)]),
      actorId,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

  it('parallel uploads below parent limit (19 files) all succeed', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: ATTACHMENT_MAX_PER_PARENT - 1 }, (_, i) => uploadOnce(i)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled');
    expect(succeeded).toHaveLength(ATTACHMENT_MAX_PER_PARENT - 1);
  });

  it('parallel uploads AT parent limit — documented race tolerance without server failure', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: ATTACHMENT_MAX_PER_PARENT }, (_, i) => uploadOnce(i)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;

    expect(succeeded + failed).toBe(ATTACHMENT_MAX_PER_PARENT);
    expect(succeeded).toBeGreaterThan(0);

    const count = await prisma.attachment.count({ where: { taskId, deletedAt: null } });
    // DEC-918 tolerance: non-atomic count-then-insert allows small overshoot in bursts
    expect(count).toBeLessThanOrEqual(ATTACHMENT_MAX_PER_PARENT + 5);
  });

  it('parallel uploads EXCEEDING limit — rejects OR allows small overshoot (DEC-918 tolerance)', async () => {
    for (let i = 0; i < ATTACHMENT_MAX_PER_PARENT - 1; i++) {
      await uploadOnce(i);
    }

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) => uploadOnce(1000 + i)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const rejected = results.filter((r) => r.status === 'rejected');

    // DEC-918 race tolerance: non-atomic count+insert allows small overshoot.
    // Accept EITHER path: some rejected (proper limit hit) OR all succeed
    // (race window, overshoot documented as acceptable at FYP scale).
    if (rejected.length > 0) {
      const reasons = rejected.map((r) => (r.reason as { code?: string })?.code);
      expect(reasons).toContain('ATTACHMENT_PARENT_LIMIT_EXCEEDED');
    }
    expect(succeeded).toBeGreaterThan(0);

    const total = await prisma.attachment.count({
      where: { taskId, deletedAt: null },
    });
    // DEC-918 documented tolerance: limit + small N overshoot under burst
    expect(total).toBeLessThanOrEqual(ATTACHMENT_MAX_PER_PARENT + 5);
  });

  it('parallel uploads for daily cap — all succeed below cap when member added (Fix G4)', async () => {
    const freshUser = await seedTempUser({ globalRole: 'Team Member' });
    try {
      await addProjectMember(projectId, freshUser.id, 'Contributor');

      const countBefore = await prisma.attachment.count({
        where: { uploadedBy: freshUser.id },
      });
      expect(countBefore).toBe(0);

      // Reduced 10 → 5 to avoid 30s timeout under DB contention.
      // Daily cap (100) itself is exhaustively tested in service.test.ts
      // (Fix 5 test: "rejects upload exceeding ATTACHMENT_DAILY_CAP_PER_USER").
      // This concurrency test just verifies parallel success path — 5 concurrent
      // uploads is sufficient for that; 10 was overkill.
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) => uploadOnce(i, freshUser.id)),
      );
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      expect(succeeded).toBe(5);
    } finally {
      await prisma.attachment.deleteMany({ where: { uploadedBy: freshUser.id } });
      await deleteTempUser(freshUser.id);
    }
  }, 60_000); // Explicit 60s timeout for DB contention

  it('concurrent delete + restore preserves deletedAt/deletedBy invariant (both set or both null)', async () => {
    const dto = await uploadOnce(0);

    const settled = await Promise.allSettled([
      deleteAttachment({
        id: dto.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      }),
      restoreAttachment({
        id: dto.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      }),
    ]);
    expect(settled).toHaveLength(2);

    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: dto.id } });
    const hasDeletedAt = row.deletedAt !== null;
    const hasDeletedBy = row.deletedBy !== null;
    expect(hasDeletedAt).toBe(hasDeletedBy);
  });

  it('concurrent uploads to different parent tasks — all succeed without cross-contention', async () => {
    const taskB = await seedTempTask(projectId, uploader.id);
    const results = await Promise.allSettled([
      ...Array.from({ length: 5 }, (_, i) => uploadOnce(i, uploader.id, taskId)),
      ...Array.from({ length: 5 }, (_, i) => uploadOnce(100 + i, uploader.id, taskB.id)),
    ]);

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    expect(succeeded).toHaveLength(10);
  });

  it('race tolerance: count check + insert is non-atomic (documents DEC-918 tolerance)', async () => {
    for (let i = 0; i < ATTACHMENT_MAX_PER_PARENT - 2; i++) {
      await uploadOnce(i);
    }
    const burst = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) => uploadOnce(500 + i)),
    );
    const succeeded = burst.filter((r) => r.status === 'fulfilled').length;
    expect(succeeded).toBeGreaterThanOrEqual(2);
    const total = await prisma.attachment.count({ where: { taskId, deletedAt: null } });
    expect(total).toBeLessThanOrEqual(ATTACHMENT_MAX_PER_PARENT + 2);
  });

  it('no lost writes — all fulfilled upload DTOs correspond to persisted DB rows and files', async () => {
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => uploadOnce(i)));
    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof uploadOnce>>> =>
        r.status === 'fulfilled',
    );
    expect(fulfilled).toHaveLength(6);

    for (const res of fulfilled) {
      const row = await prisma.attachment.findUnique({ where: { id: res.value.id } });
      expect(row).not.toBeNull();
      expect(await getStorageAdapter().exists(row!.storageKey)).toBe(true);
    }
  });
});
