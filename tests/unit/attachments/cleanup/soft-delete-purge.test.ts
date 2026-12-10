/**
 * @file tests/unit/attachments/cleanup/soft-delete-purge.test.ts
 * @description Tests for F4 soft-delete purge processor (Phase 9 Package F).
 *
 * Fix 9 (v2): The "DB delete failure" test mocks the DI seam
 * `__setDbDeleteImplForTest(...)` instead of `vi.spyOn(prisma.attachment, 'delete')`.
 * Prisma's model accessor is a Proxy — `mockRestore()` corrupts it, causing
 * "prisma.attachment.delete is not a function" in every subsequent test in
 * the same Vitest worker. DI avoids the Proxy entirely.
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
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
  uploadAttachment,
  deleteAttachment,
  processSoftDeletePurge,
} from '../../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../../src/modules/attachments/storage/storage-factory.js';
// Fix 9: internal test-only DI seam — NOT on the public surface (index.ts).
import { __setDbDeleteImplForTest } from '../../../../src/modules/attachments/cleanup/attachments.cleanup.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  cleanupTeams,
  cleanupProjects,
} from '../../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../../helpers/task-test-helpers.js';

describe('Attachments F4 — Soft-Delete Purge (Real PG + Real Filesystem)', () => {
  const originalStoragePath = env.STORAGE_LOCAL_PATH;
  let uploader: TempUser;
  let projectId: string;
  let taskId: string;
  let tempBasePath: string;

  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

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
    tempBasePath = path.join(os.tmpdir(), `fyp-att-f4-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    // Fix 9: safety net — guarantee DI seam is reset even if a test throws
    // between setDbDeleteImplForTest() and its finally block.
    __setDbDeleteImplForTest(null);
    env.STORAGE_LOCAL_PATH = originalStoragePath; // Restore BEFORE any await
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

  it('purges attachment and file soft-deleted 31 days ago', async () => {
    const key = `attachments/2026/12/${randomUUID()}.txt`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('expired')]));
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: key,
        mimeType: 'text/plain',
        fileSize: 7n,
        originalFilename: 'old.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(SOFT_DELETE_RESTORE_WINDOW_DAYS + 1),
        deletedBy: uploader.id,
      },
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 1, errors: 0 });
    expect(await prisma.attachment.findUnique({ where: { id: row.id } })).toBeNull();
    expect(await getStorageAdapter().exists(key)).toBe(false);
  });

  it('keeps attachment soft-deleted 29 days ago (within restore window)', async () => {
    const key = `attachments/2026/12/${randomUUID()}.txt`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('recent')]));
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: key,
        mimeType: 'text/plain',
        fileSize: 6n,
        originalFilename: 'recent.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(SOFT_DELETE_RESTORE_WINDOW_DAYS - 1),
        deletedBy: uploader.id,
      },
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 0, errors: 0 });
    expect(await prisma.attachment.findUnique({ where: { id: row.id } })).not.toBeNull();
    expect(await getStorageAdapter().exists(key)).toBe(true);
  });

  it('never purges active attachment with deletedAt = null', async () => {
    const key = `attachments/2026/12/${randomUUID()}.txt`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('active')]));
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: key,
        mimeType: 'text/plain',
        fileSize: 6n,
        originalFilename: 'active.txt',
        uploadedBy: uploader.id,
      },
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 0, errors: 0 });
    expect(await prisma.attachment.findUnique({ where: { id: row.id } })).not.toBeNull();
  });

  it('purges DB row even when storage file is already missing (idempotent ENOENT delete)', async () => {
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 5n,
        originalFilename: 'missing-file.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(31),
        deletedBy: uploader.id,
      },
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 1, errors: 0 });
    expect(await prisma.attachment.findUnique({ where: { id: row.id } })).toBeNull();
  });

  it('purges only expired rows from mixed active, recent-deleted, and expired rows', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 1n,
          originalFilename: 'active.txt',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 1n,
          originalFilename: 'recent.txt',
          uploadedBy: uploader.id,
          deletedAt: daysAgo(10),
          deletedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 1n,
          originalFilename: 'expired-1.txt',
          uploadedBy: uploader.id,
          deletedAt: daysAgo(35),
          deletedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 1n,
          originalFilename: 'expired-2.txt',
          uploadedBy: uploader.id,
          deletedAt: daysAgo(45),
          deletedBy: uploader.id,
        },
      ],
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 2, errors: 0 });
    expect(await prisma.attachment.count({ where: { taskId } })).toBe(2);
  });

  it('Fix 3 verification: cursor pagination purges 250 expired rows across 3 batches cleanly', async () => {
    const expiredDate = daysAgo(31);
    await prisma.attachment.createMany({
      data: Array.from({ length: 250 }, (_, i) => ({
        taskId,
        storageKey: `attachments/2026/12/bulk-${i}-${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 10n,
        originalFilename: `bulk-${i}.txt`,
        uploadedBy: uploader.id,
        deletedAt: expiredDate,
        deletedBy: uploader.id,
      })),
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 250, errors: 0 });
    expect(await prisma.attachment.count({ where: { taskId } })).toBe(0);
  });

  it('Fix 8 verification: file delete failure skips DB delete and counts error', async () => {
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 5n,
        originalFilename: 'io-err.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(31),
        deletedBy: uploader.id,
      },
    });

    const deleteSpy = vi
      .spyOn(getStorageAdapter(), 'delete')
      .mockRejectedValueOnce(new Error('Disk I/O error'));

    try {
      const res = await processSoftDeletePurge();
      expect(res).toEqual({ purged: 0, errors: 1 });
      expect(await prisma.attachment.findUnique({ where: { id: row.id } })).not.toBeNull();
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it('Fix 8 verification: DB delete failure after file removal counts error and leaves row in DB', async () => {
    const key = `attachments/2026/12/${randomUUID()}.txt`;
    await getStorageAdapter().write(key, Readable.from([Buffer.from('db-fail')]));
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: key,
        mimeType: 'text/plain',
        fileSize: 7n,
        originalFilename: 'db-err.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(31),
        deletedBy: uploader.id,
      },
    });

    // Fix 9: inject failure via DI seam — do NOT spy on prisma.attachment.delete
    // (Prisma's model is a Proxy; mockRestore() corrupts it for the whole worker).
    const mockDelete = vi.fn().mockRejectedValueOnce(new Error('DB deadlock'));
    __setDbDeleteImplForTest(mockDelete);

    try {
      const res = await processSoftDeletePurge();
      expect(res).toEqual({ purged: 0, errors: 1 });
      expect(mockDelete).toHaveBeenCalledTimes(1);
      expect(await getStorageAdapter().exists(key)).toBe(false);
      expect(await prisma.attachment.findUnique({ where: { id: row.id } })).not.toBeNull();
    } finally {
      __setDbDeleteImplForTest(null); // restore real impl — Proxy never touched
    }
  });

  it('is idempotent when invoked consecutively', async () => {
    await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 5n,
        originalFilename: 'once.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(31),
        deletedBy: uploader.id,
      },
    });

    const first = await processSoftDeletePurge();
    const second = await processSoftDeletePurge();
    expect(first).toEqual({ purged: 1, errors: 0 });
    expect(second).toEqual({ purged: 0, errors: 0 });
  });

  it('preserves append-only audit_logs rows after attachment purge', async () => {
    const created = await uploadAttachment({
      parent: { taskId },
      originalFilename: 'audited.txt',
      mimeType: 'text/plain',
      fileSize: 5n,
      source: Readable.from([Buffer.from('audit')]),
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    const delCorr = randomUUID();
    await deleteAttachment({
      id: created.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: delCorr,
    });

    await prisma.attachment.update({
      where: { id: created.id },
      data: { deletedAt: daysAgo(31) },
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 1, errors: 0 });

    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'Attachment', entityId: created.id, correlationId: delCorr },
    });
    expect(audit?.action).toBe('DELETE');
  });

  it('does not delete parent Task or Comment rows when purging attachments', async () => {
    const comment = await prisma.comment.create({
      data: {
        taskId,
        authorId: uploader.id,
        body: 'Keep parent comment',
      },
    });
    await prisma.attachment.create({
      data: {
        commentId: comment.id,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 3n,
        originalFilename: 'comment-att.txt',
        uploadedBy: uploader.id,
        deletedAt: daysAgo(31),
        deletedBy: uploader.id,
      },
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 1, errors: 0 });
    expect(await prisma.task.findUnique({ where: { id: taskId } })).not.toBeNull();
    expect(await prisma.comment.findUnique({ where: { id: comment.id } })).not.toBeNull();
  });

  it('purges exact batch size of 100 expired rows in a single batch', async () => {
    const expiredDate = daysAgo(31);
    await prisma.attachment.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({
        taskId,
        storageKey: `attachments/2026/12/exact100-${i}-${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 10n,
        originalFilename: `exact-${i}.txt`,
        uploadedBy: uploader.id,
        deletedAt: expiredDate,
        deletedBy: uploader.id,
      })),
    });

    const res = await processSoftDeletePurge();
    expect(res).toEqual({ purged: 100, errors: 0 });
    expect(await prisma.attachment.count({ where: { taskId } })).toBe(0);
  });
});
