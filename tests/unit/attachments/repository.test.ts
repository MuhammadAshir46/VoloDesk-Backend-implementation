/**
 * @file tests/unit/attachments/repository.test.ts
 * @description Integration-backed unit tests for attachments.repository.ts
 * against real PostgreSQL via Prisma.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import { attachmentsRepository } from '../../../src/modules/attachments/index.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  addProjectMember,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments Repository (Real PostgreSQL)', () => {
  let uploader: TempUser;
  let otherUser: TempUser;
  let teamId: string;
  let projectId: string;
  let taskId: string;
  let commentId: string;

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    otherUser = await seedTempUser({ globalRole: 'Team Member' });

    const team = await seedTempTeam(uploader.id);
    teamId = team.id;

    const project = await seedTempProject(teamId, uploader.id);
    projectId = project.id;
    await addProjectMember(projectId, otherUser.id, 'Contributor');

    const task = await seedTempTask(projectId, uploader.id);
    taskId = task.id;

    const comment = await prisma.comment.create({
      data: {
        taskId,
        authorId: uploader.id,
        body: 'Comment fixture for attachment repository tests',
      },
    });
    commentId = comment.id;
  });

  beforeEach(async () => {
    await prisma.attachment.deleteMany({
      where: { OR: [{ taskId }, { commentId }] },
    });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({
      where: { OR: [{ taskId }, { commentId }] },
    });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
    await deleteTempUser(otherUser.id);
  });

  it('createAttachment inserts row inside transaction and returns generated id', async () => {
    const created = await prisma.$transaction((tx) =>
      attachmentsRepository.createAttachment(tx, {
        taskId,
        commentId: null,
        storageKey: `attachments/2026/12/${randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSize: 2048n,
        originalFilename: 'spec.pdf',
        uploadedBy: uploader.id,
      }),
    );

    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.taskId).toBe(taskId);
    expect(created.fileSize).toBe(2048n);
    expect(created.deletedAt).toBeNull();
    expect(created.deletedBy).toBeNull();
  });

  it('createAttachment inside aborted transaction rolls back (verify atomicity)', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await attachmentsRepository.createAttachment(tx, {
          taskId,
          commentId: null,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 512n,
          originalFilename: 'aborted.txt',
          uploadedBy: uploader.id,
        });
        throw new Error('Abort for atomicity test');
      }),
    ).rejects.toThrow('Abort for atomicity test');

    const count = await prisma.attachment.count({ where: { taskId } });
    expect(count).toBe(0);
  });

  it('findByIdNotDeleted returns row when active', async () => {
    const row = await prisma.$transaction((tx) =>
      attachmentsRepository.createAttachment(tx, {
        taskId,
        commentId: null,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 100n,
        originalFilename: 'active.txt',
        uploadedBy: uploader.id,
      }),
    );

    const found = await attachmentsRepository.findByIdNotDeleted(row.id);
    expect(found?.id).toBe(row.id);
  });

  it('findByIdNotDeleted returns null when soft-deleted', async () => {
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 100n,
        originalFilename: 'deleted.txt',
        uploadedBy: uploader.id,
        deletedAt: new Date(),
        deletedBy: uploader.id,
      },
    });

    const found = await attachmentsRepository.findByIdNotDeleted(row.id);
    expect(found).toBeNull();
  });

  it('findByIdNotDeleted returns null when id does not exist', async () => {
    const found = await attachmentsRepository.findByIdNotDeleted(randomUUID());
    expect(found).toBeNull();
  });

  it('findByIdIncludingDeleted returns soft-deleted row', async () => {
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 100n,
        originalFilename: 'restorable.txt',
        uploadedBy: uploader.id,
        deletedAt: new Date(),
        deletedBy: uploader.id,
      },
    });

    const found = await attachmentsRepository.findByIdIncludingDeleted(row.id);
    expect(found?.id).toBe(row.id);
    expect(found?.deletedAt).not.toBeNull();
  });

  it('listByParent returns non-deleted rows only when includeDeleted is false', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'active.txt',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'deleted.txt',
          uploadedBy: uploader.id,
          deletedAt: new Date(),
          deletedBy: uploader.id,
        },
      ],
    });

    const res = await attachmentsRepository.listByParent(
      { taskId },
      { page: 1, limit: 20, includeDeleted: false },
      { viewerUserId: uploader.id, canSeeAllDeleted: true },
    );

    expect(res.total).toBe(1);
    expect(res.rows.map((r) => r.originalFilename)).toEqual(['active.txt']);
  });

  it('listByParent with includeDeleted=true and canSeeAllDeleted=true returns all rows', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'active.txt',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'other-deleted.txt',
          uploadedBy: otherUser.id,
          deletedAt: new Date(),
          deletedBy: otherUser.id,
        },
      ],
    });

    const res = await attachmentsRepository.listByParent(
      { taskId },
      { page: 1, limit: 20, includeDeleted: true },
      { viewerUserId: uploader.id, canSeeAllDeleted: true },
    );

    expect(res.total).toBe(2);
  });

  it('listByParent with includeDeleted=true and canSeeAllDeleted=false shows uploader own deleted + all active', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'other-active.txt',
          uploadedBy: otherUser.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'own-deleted.txt',
          uploadedBy: uploader.id,
          deletedAt: new Date(),
          deletedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'other-deleted.txt',
          uploadedBy: otherUser.id,
          deletedAt: new Date(),
          deletedBy: otherUser.id,
        },
      ],
    });

    const res = await attachmentsRepository.listByParent(
      { taskId },
      { page: 1, limit: 20, includeDeleted: true },
      { viewerUserId: uploader.id, canSeeAllDeleted: false },
    );

    const names = res.rows.map((r) => r.originalFilename).sort();
    expect(names).toEqual(['other-active.txt', 'own-deleted.txt']);
  });

  it('listByParent with includeDeleted=true and canSeeAllDeleted=false excludes others deleted for non-uploader', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'active-1.txt',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'uploader-deleted.txt',
          uploadedBy: uploader.id,
          deletedAt: new Date(),
          deletedBy: uploader.id,
        },
      ],
    });

    const res = await attachmentsRepository.listByParent(
      { taskId },
      { page: 1, limit: 20, includeDeleted: true },
      { viewerUserId: otherUser.id, canSeeAllDeleted: false },
    );

    expect(res.total).toBe(1);
    expect(res.rows[0]?.originalFilename).toBe('active-1.txt');
  });

  it('listByParent q="invoice" matches invoice-2026.pdf case-insensitively and excludes unrelated files', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.pdf`,
          mimeType: 'application/pdf',
          fileSize: 10n,
          originalFilename: 'INVOICE-2026.pdf',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.pdf`,
          mimeType: 'application/pdf',
          fileSize: 10n,
          originalFilename: 'roadmap.pdf',
          uploadedBy: uploader.id,
        },
      ],
    });

    const res = await attachmentsRepository.listByParent(
      { taskId },
      { page: 1, limit: 20, q: 'invoice' },
      { viewerUserId: uploader.id, canSeeAllDeleted: false },
    );

    expect(res.total).toBe(1);
    expect(res.rows[0]?.originalFilename).toBe('INVOICE-2026.pdf');
  });

  it('listByParent q="50%off" escapes LIKE metacharacters so it does not match "50Xoff.pdf"', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.pdf`,
          mimeType: 'application/pdf',
          fileSize: 10n,
          originalFilename: '50%off-promo.pdf',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.pdf`,
          mimeType: 'application/pdf',
          fileSize: 10n,
          originalFilename: '50Xoff-promo.pdf',
          uploadedBy: uploader.id,
        },
      ],
    });

    const res = await attachmentsRepository.listByParent(
      { taskId },
      { page: 1, limit: 20, q: '50%off' },
      { viewerUserId: uploader.id, canSeeAllDeleted: false },
    );

    expect(res.total).toBe(1);
    expect(res.rows[0]?.originalFilename).toBe('50%off-promo.pdf');
  });

  it('countByParent counts non-deleted rows only', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'a.txt',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'b.txt',
          uploadedBy: uploader.id,
          deletedAt: new Date(),
          deletedBy: uploader.id,
        },
        {
          commentId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'c.txt',
          uploadedBy: uploader.id,
        },
      ],
    });

    expect(await attachmentsRepository.countByParent({ taskId })).toBe(1);
    expect(await attachmentsRepository.countByParent({ commentId })).toBe(1);
  });

  it('sumBytesByProject sums non-deleted task + comment attachments across project', async () => {
    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 1000n,
          originalFilename: 'task-active.txt',
          uploadedBy: uploader.id,
        },
        {
          commentId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 500n,
          originalFilename: 'comment-active.txt',
          uploadedBy: uploader.id,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 9999n,
          originalFilename: 'task-deleted.txt',
          uploadedBy: uploader.id,
          deletedAt: new Date(),
          deletedBy: uploader.id,
        },
      ],
    });

    const totalBytes = await attachmentsRepository.sumBytesByProject(projectId);
    expect(totalBytes).toBe(1500n);
  });

  it('countUploadsByUserSince filters by createdAt >= since (including soft-deleted)', async () => {
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    await prisma.attachment.createMany({
      data: [
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'old.txt',
          uploadedBy: uploader.id,
          createdAt: twoDaysAgo,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'recent-active.txt',
          uploadedBy: uploader.id,
          createdAt: now,
        },
        {
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'recent-deleted.txt',
          uploadedBy: uploader.id,
          createdAt: now,
          deletedAt: now,
          deletedBy: uploader.id,
        },
      ],
    });

    expect(await attachmentsRepository.countUploadsByUserSince(uploader.id, oneDayAgo)).toBe(2);
  });

  it('softDelete sets deletedAt and deletedBy', async () => {
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 10n,
        originalFilename: 'to-delete.txt',
        uploadedBy: uploader.id,
      },
    });

    const updated = await prisma.$transaction((tx) =>
      attachmentsRepository.softDelete(row.id, otherUser.id, tx),
    );
    expect(updated.deletedAt).not.toBeNull();
    expect(updated.deletedBy).toBe(otherUser.id);
  });

  it('restore clears deletedAt and deletedBy', async () => {
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: `attachments/2026/12/${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 10n,
        originalFilename: 'to-restore.txt',
        uploadedBy: uploader.id,
        deletedAt: new Date(),
        deletedBy: otherUser.id,
      },
    });

    const restored = await prisma.$transaction((tx) =>
      attachmentsRepository.restore(row.id, tx),
    );
    expect(restored.deletedAt).toBeNull();
    expect(restored.deletedBy).toBeNull();
  });

  it('escapeLikeQuery escapes %, _, and \\ characters literally', () => {
    expect(attachmentsRepository.escapeLikeQuery('50%_off\\report')).toBe(
      '50\\%\\_off\\\\report',
    );
    expect(attachmentsRepository.escapeLikeQuery('normal-file.pdf')).toBe('normal-file.pdf');
  });

  it('findParentProject resolves projectId for taskId, commentId, and returns null when missing', async () => {
    expect(await attachmentsRepository.findParentProject({ taskId })).toBe(projectId);
    expect(await attachmentsRepository.findParentProject({ commentId })).toBe(projectId);
    expect(await attachmentsRepository.findParentProject({ taskId: randomUUID() })).toBeNull();
  });
});
