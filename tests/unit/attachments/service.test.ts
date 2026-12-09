/**
 * @file tests/unit/attachments/service.test.ts
 * @description Integration-backed tests for attachments.service.ts using real
 * PostgreSQL + real local storage in os.tmpdir().
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { prisma } from '../../../src/core/db/prisma.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import {
  StorageError,
  type AllowedMimeType,
} from '../../../src/modules/attachments/index.js';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_PARENT,
  ATTACHMENT_DAILY_CAP_PER_USER,
  PROJECT_STORAGE_QUOTA_BYTES,
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
  uploadAttachment,
  getAttachmentForDownload,
  getAttachmentForPreview,
  listAttachments,
  deleteAttachment,
  restoreAttachment,
} from '../../../src/modules/attachments/index.js';
// NOTE (Fix 17): __resetStorageAdapterForTest is NOT exported from
// attachments/index.ts barrel (internal-only). Import from factory directly.
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import { __setForceDbFailInTx } from '../../../src/modules/attachments/attachments.service.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  addProjectMember,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

async function streamToString(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

describe('Attachments Service (Real PostgreSQL + Real Filesystem)', () => {
  let uploader: TempUser;
  let manager: TempUser;
  let contributor: TempUser;
  let admin: TempUser;
  let outsider: TempUser;
  let projectId: string;
  let taskId: string;
  let commentId: string;
  let tempBasePath: string;

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    manager = await seedTempUser({ globalRole: 'Project Manager' });
    contributor = await seedTempUser({ globalRole: 'Team Member' });
    admin = await seedTempUser({ globalRole: 'Administrator' });
    outsider = await seedTempUser({ globalRole: 'Team Member' });

    const team = await seedTempTeam(manager.id);
    const project = await seedTempProject(team.id, manager.id);
    projectId = project.id;

    await addProjectMember(projectId, uploader.id, 'Contributor');
    await addProjectMember(projectId, contributor.id, 'Contributor');

    const task = await seedTempTask(projectId, manager.id);
    taskId = task.id;

    const comment = await prisma.comment.create({
      data: {
        taskId,
        authorId: uploader.id,
        body: 'Comment fixture for service tests',
      },
    });
    commentId = comment.id;
  });

  beforeEach(async () => {
    await prisma.attachment.deleteMany({
      where: { OR: [{ taskId }, { commentId }] },
    });
    __setForceDbFailInTx(null);
    tempBasePath = path.join(os.tmpdir(), `fyp-att-c-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    __setForceDbFailInTx(null);
    __resetStorageAdapterForTest();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({
      where: { OR: [{ taskId }, { commentId }] },
    });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
    await deleteTempUser(manager.id);
    await deleteTempUser(contributor.id);
    await deleteTempUser(admin.id);
    await deleteTempUser(outsider.id);
  });

  describe('uploadAttachment — validation', () => {
    it('uploads file to storage, inserts DB row, and writes CREATE audit row', async () => {
      const correlationId = randomUUID();
      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'design.pdf',
        mimeType: 'application/pdf',
        fileSize: 12n,
        source: Readable.from([Buffer.from('%PDF-1.4 ok!')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId,
      });

      expect(dto.taskId).toBe(taskId);
      expect(dto.commentId).toBeNull();
      expect(dto.fileSize).toBe('12');
      expect(dto.uploadedBy).toBe(uploader.id);
      expect('storageKey' in dto).toBe(false);

      const dbRow = await prisma.attachment.findUniqueOrThrow({ where: { id: dto.id } });
      expect(await getStorageAdapter().exists(dbRow.storageKey)).toBe(true);

      const audit = await prisma.auditLog.findFirst({
        where: { entityType: 'Attachment', entityId: dto.id, correlationId },
      });
      expect(audit?.action).toBe('CREATE');
      expect(audit?.actorId).toBe(uploader.id);
    });

    it('supports attaching to a comment parent', async () => {
      const dto = await uploadAttachment({
        parent: { commentId },
        originalFilename: 'note.txt',
        mimeType: 'text/plain',
        fileSize: 5n,
        source: Readable.from([Buffer.from('hello')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      expect(dto.taskId).toBeNull();
      expect(dto.commentId).toBe(commentId);
    });

    it('rejects zero-byte fileSize (0n) with 422 ATTACHMENT_EMPTY', async () => {
      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'empty.txt',
          mimeType: 'text/plain',
          fileSize: 0n,
          source: Readable.from([]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.ATTACHMENT_EMPTY,
      });
    });

    it('rejects negative fileSize (-1n) with 422 ATTACHMENT_EMPTY (Fix 1)', async () => {
      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'neg.txt',
          mimeType: 'text/plain',
          fileSize: -1n,
          source: Readable.from([Buffer.from('x')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.ATTACHMENT_EMPTY,
      });
    });

    it('accepts exact ATTACHMENT_MAX_BYTES fileSize boundary', async () => {
      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'max.txt',
        mimeType: 'text/plain',
        fileSize: BigInt(ATTACHMENT_MAX_BYTES),
        source: Readable.from([Buffer.from('boundary')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      expect(dto.fileSize).toBe(String(ATTACHMENT_MAX_BYTES));
    });

    it('rejects fileSize exceeding ATTACHMENT_MAX_BYTES with 422 ATTACHMENT_TOO_LARGE', async () => {
      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'too-big.pdf',
          mimeType: 'application/pdf',
          fileSize: BigInt(ATTACHMENT_MAX_BYTES) + 1n,
          source: Readable.from([Buffer.from('x')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.ATTACHMENT_TOO_LARGE,
      });
    });

    it('rejects disallowed MIME type (image/svg+xml) with 422 ATTACHMENT_INVALID_TYPE (Fix 8)', async () => {
      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'xss.svg',
          mimeType: 'image/svg+xml' as AllowedMimeType,
          fileSize: 0n, // Fix 8 runs before zero-byte check
          source: Readable.from([]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.ATTACHMENT_INVALID_TYPE,
      });
    });
  });

  describe('uploadAttachment — access & quota limits', () => {
    it('rejects missing parent with 404 ATTACHMENT_NOT_FOUND', async () => {
      await expect(
        uploadAttachment({
          parent: { taskId: randomUUID() },
          originalFilename: 'a.txt',
          mimeType: 'text/plain',
          fileSize: 4n,
          source: Readable.from([Buffer.from('test')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.ATTACHMENT_NOT_FOUND,
      });
    });

    it('rejects non-member with 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'a.txt',
          mimeType: 'text/plain',
          fileSize: 4n,
          source: Readable.from([Buffer.from('test')]),
          actorId: outsider.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
      });
    });

    it('allows 20th attachment when parent has ATTACHMENT_MAX_PER_PARENT - 1', async () => {
      await prisma.attachment.createMany({
        data: Array.from({ length: ATTACHMENT_MAX_PER_PARENT - 1 }, (_, i) => ({
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: `existing-${i}.txt`,
          uploadedBy: uploader.id,
        })),
      });

      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'twentieth.txt',
        mimeType: 'text/plain',
        fileSize: 4n,
        source: Readable.from([Buffer.from('20th')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      expect(dto.originalFilename).toBe('twentieth.txt');
    });

    it('rejects 21st attachment with 409 ATTACHMENT_PARENT_LIMIT_EXCEEDED', async () => {
      await prisma.attachment.createMany({
        data: Array.from({ length: ATTACHMENT_MAX_PER_PARENT }, (_, i) => ({
          taskId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: `existing-${i}.txt`,
          uploadedBy: uploader.id,
        })),
      });

      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'twenty-first.txt',
          mimeType: 'text/plain',
          fileSize: 4n,
          source: Readable.from([Buffer.from('21st')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.ATTACHMENT_PARENT_LIMIT_EXCEEDED,
      });
    });

    it('rejects upload exceeding PROJECT_STORAGE_QUOTA_BYTES with 409 PROJECT_STORAGE_QUOTA_EXCEEDED', async () => {
      await prisma.attachment.create({
        data: {
          commentId,
          storageKey: `attachments/2026/12/${randomUUID()}.pdf`,
          mimeType: 'application/pdf',
          fileSize: BigInt(PROJECT_STORAGE_QUOTA_BYTES) - 50n,
          originalFilename: 'almost-full.pdf',
          uploadedBy: uploader.id,
        },
      });

      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'overflow.txt',
          mimeType: 'text/plain',
          fileSize: 100n,
          source: Readable.from([Buffer.from('x'.repeat(100))]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.PROJECT_STORAGE_QUOTA_EXCEEDED,
      });
    });

    it('rejects upload exceeding ATTACHMENT_DAILY_CAP_PER_USER with 429 RATE_LIMIT_EXCEEDED (Fix 5)', async () => {
      await prisma.attachment.createMany({
        data: Array.from({ length: ATTACHMENT_DAILY_CAP_PER_USER }, (_, i) => ({
          commentId,
          storageKey: `attachments/2026/12/${randomUUID()}.txt`,
          mimeType: 'text/plain',
          fileSize: 1n,
          originalFilename: `cap-${i}.txt`,
          uploadedBy: uploader.id,
        })),
      });

      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'over-daily-cap.txt',
          mimeType: 'text/plain',
          fileSize: 4n,
          source: Readable.from([Buffer.from('cap!')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      });
    });
  });

  describe('uploadAttachment — DEC-921 rollback & ENOSPC', () => {
    it('uploadAttachment rolls back storage on DB failure inside tx (DEC-921)', async () => {
      // Fix 13: hook fires INSIDE tx AFTER insert, exercising real catch-block rollback
      let hookRan = false;
      __setForceDbFailInTx(() => {
        hookRan = true;
      });

      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'rollback.txt',
          mimeType: 'text/plain',
          fileSize: 8n,
          source: Readable.from([Buffer.from('rollback')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toThrow('Forced DB failure');

      expect(hookRan).toBe(true);
      expect(await prisma.attachment.count({ where: { taskId } })).toBe(0);

      // Verify production catch-block deleted written object from storage
      const attachmentsDir = path.join(tempBasePath, 'attachments');
      const remaining = await fs.readdir(attachmentsDir, { recursive: true }).catch(() => []);
      const filesOnly = remaining.filter((entry) => entry.endsWith('.txt'));
      expect(filesOnly).toHaveLength(0);

      __setForceDbFailInTx(null);
    });

    it('uploadAttachment rolls back when audit fails inside tx', async () => {
      __setForceDbFailInTx(() => {
        throw new Error('audit writer failure');
      });

      await expect(
        uploadAttachment({
          parent: { taskId },
          originalFilename: 'audit-fail.txt',
          mimeType: 'text/plain',
          fileSize: 5n,
          source: Readable.from([Buffer.from('audit')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toThrow('audit writer failure');

      expect(await prisma.attachment.count({ where: { taskId } })).toBe(0);
      __setForceDbFailInTx(null);
    });

    it('maps storage INSUFFICIENT_STORAGE (ENOSPC) to 507 ATTACHMENT_INSUFFICIENT_STORAGE', async () => {
      const writeSpy = vi
        .spyOn(getStorageAdapter(), 'write')
        .mockRejectedValueOnce(
          new StorageError('Insufficient storage space', 'INSUFFICIENT_STORAGE'),
        );

      try {
        await expect(
          uploadAttachment({
            parent: { taskId },
            originalFilename: 'enospc.txt',
            mimeType: 'text/plain',
            fileSize: 10n,
            source: Readable.from([Buffer.from('1234567890')]),
            actorId: uploader.id,
            actorGlobalRole: 'Team Member',
            correlationId: randomUUID(),
          }),
        ).rejects.toMatchObject({
          statusCode: 507,
          code: ERROR_CODES.ATTACHMENT_INSUFFICIENT_STORAGE,
        });
      } finally {
        writeSpy.mockRestore();
      }
    });
  });

  describe('getAttachmentForDownload', () => {
    it('returns DTO (without storageKey) and readable stream with exact bytes', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'hello.txt',
        mimeType: 'text/plain',
        fileSize: 11n,
        source: Readable.from([Buffer.from('hello world')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const res = await getAttachmentForDownload({
        id: created.id,
        actorId: contributor.id,
        actorGlobalRole: 'Team Member',
      });

      expect('storageKey' in res.attachment).toBe(false);
      expect(await streamToString(res.readStream)).toBe('hello world');
    });

    it('rejects non-member with 404 ATTACHMENT_NOT_FOUND (DEC-905 anti-enumeration)', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'secret.txt',
        mimeType: 'text/plain',
        fileSize: 6n,
        source: Readable.from([Buffer.from('secret')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await expect(
        getAttachmentForDownload({
          id: created.id,
          actorId: outsider.id,
          actorGlobalRole: 'Team Member',
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.ATTACHMENT_NOT_FOUND,
      });
    });

    it('rejects soft-deleted attachment with 404 ATTACHMENT_NOT_FOUND', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'deleted.txt',
        mimeType: 'text/plain',
        fileSize: 4n,
        source: Readable.from([Buffer.from('gone')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      await deleteAttachment({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await expect(
        getAttachmentForDownload({
          id: created.id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
        code: ERROR_CODES.ATTACHMENT_NOT_FOUND,
      });
    });

    it('allows global Administrator bypass without project membership', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'admin.txt',
        mimeType: 'text/plain',
        fileSize: 5n,
        source: Readable.from([Buffer.from('admin')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const res = await getAttachmentForDownload({
        id: created.id,
        actorId: admin.id,
        actorGlobalRole: 'Administrator',
      });
      expect(await streamToString(res.readStream)).toBe('admin');
    });
  });

  describe('getAttachmentForPreview', () => {
    it('allows preview for image/png', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'shot.png',
        mimeType: 'image/png',
        fileSize: 4n,
        source: Readable.from([Buffer.from('png!')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const res = await getAttachmentForPreview({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
      });
      expect(res.attachment.mimeType).toBe('image/png');
      expect(await streamToString(res.readStream)).toBe('png!');
    });

    it('rejects non-previewable DOCX with 422 ATTACHMENT_PREVIEW_NOT_SUPPORTED (Fix 7)', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'doc.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileSize: 4n,
        source: Readable.from([Buffer.from('docx')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await expect(
        getAttachmentForPreview({
          id: created.id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.ATTACHMENT_PREVIEW_NOT_SUPPORTED,
      });
    });

    it('getAttachmentForPreview with corrupt DB MIME (text/html) -> ATTACHMENT_PREVIEW_NOT_SUPPORTED', async () => {
      // NOTE (Fix 16): DIRECT Prisma insert bypassing service layer simulates
      // DB corruption / out-of-band tampering because uploadAttachment rejects text/html.
      const attachment = await prisma.attachment.create({
        data: {
          taskId,
          storageKey: 'attachments/2026/12/test-corrupt.txt',
          mimeType: 'text/html',
          fileSize: BigInt(100),
          originalFilename: 'corrupt.html',
          uploadedBy: uploader.id,
        },
      });

      const storage = getStorageAdapter();
      await storage.write(attachment.storageKey, Readable.from([Buffer.from('x')]));

      await expect(
        getAttachmentForPreview({
          id: attachment.id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        code: ERROR_CODES.ATTACHMENT_PREVIEW_NOT_SUPPORTED,
      });
    });
  });

  describe('listAttachments (DEC-924 / Fix 2)', () => {
    it('rejects non-member with 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
      await expect(
        listAttachments({
          parent: { taskId },
          filters: { page: 1, limit: 20 },
          actorId: outsider.id,
          actorGlobalRole: 'Team Member',
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
      });
    });

    it('filters by q filename search cleanly', async () => {
      await uploadAttachment({
        parent: { taskId },
        originalFilename: 'alpha-spec.txt',
        mimeType: 'text/plain',
        fileSize: 5n,
        source: Readable.from([Buffer.from('alpha')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      await uploadAttachment({
        parent: { taskId },
        originalFilename: 'beta-spec.txt',
        mimeType: 'text/plain',
        fileSize: 4n,
        source: Readable.from([Buffer.from('beta')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const list = await listAttachments({
        parent: { taskId },
        filters: { page: 1, limit: 20, q: 'ALPHA' },
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
      });

      expect(list.meta.total).toBe(1);
      expect(list.rows[0]?.originalFilename).toBe('alpha-spec.txt');
    });

    it('includeDeleted=true reveals ALL deleted + active to Manager, own deleted + active to uploader, and active only to non-uploader Contributor', async () => {
      const uploaderActive = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'uploader-active.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('111')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      const uploaderDeleted = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'uploader-deleted.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('222')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      const managerDeleted = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'manager-deleted.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('333')]),
        actorId: manager.id,
        actorGlobalRole: 'Project Manager',
        correlationId: randomUUID(),
      });

      await deleteAttachment({
        id: uploaderDeleted.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      await deleteAttachment({
        id: managerDeleted.id,
        actorId: manager.id,
        actorGlobalRole: 'Project Manager',
        correlationId: randomUUID(),
      });

      // Manager sees ALL 3
      const mgrView = await listAttachments({
        parent: { taskId },
        filters: { page: 1, limit: 20, includeDeleted: true },
        actorId: manager.id,
        actorGlobalRole: 'Project Manager',
      });
      expect(mgrView.rows.map((r) => r.id).sort()).toEqual(
        [uploaderActive.id, uploaderDeleted.id, managerDeleted.id].sort(),
      );

      // Uploader sees active + OWN deleted (2, NOT managerDeleted)
      const uploaderView = await listAttachments({
        parent: { taskId },
        filters: { page: 1, limit: 20, includeDeleted: true },
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
      });
      expect(uploaderView.rows.map((r) => r.id).sort()).toEqual(
        [uploaderActive.id, uploaderDeleted.id].sort(),
      );

      // Other Contributor sees active only (1) without 403 (DEC-924)
      const contributorView = await listAttachments({
        parent: { taskId },
        filters: { page: 1, limit: 20, includeDeleted: true },
        actorId: contributor.id,
        actorGlobalRole: 'Team Member',
      });
      expect(contributorView.rows.map((r) => r.id)).toEqual([uploaderActive.id]);
    });
  });

  describe('deleteAttachment & restoreAttachment', () => {
    it('uploader soft-deletes attachment and writes DELETE audit row', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'del.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('del')]),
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

      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.deletedAt).not.toBeNull();
      expect(row.deletedBy).toBe(uploader.id);

      const audit = await prisma.auditLog.findFirst({
        where: { entityType: 'Attachment', entityId: created.id, correlationId: delCorr },
      });
      expect(audit?.action).toBe('DELETE');
    });

    it('deleteAttachment on already-deleted -> ATTACHMENT_ALREADY_DELETED (409) (Fix 15)', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'double-del.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('dbl')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await deleteAttachment({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await expect(
        deleteAttachment({
          id: created.id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.ATTACHMENT_ALREADY_DELETED,
      });
    });

    it('deleteAttachment on already-deleted by non-authorized user -> AUTHZ_FORBIDDEN (not 409) (Fix 15)', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'authz-first.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('xyz')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await deleteAttachment({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await expect(
        deleteAttachment({
          id: created.id,
          actorId: contributor.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        code: ERROR_CODES.AUTHZ_FORBIDDEN,
      });
    });

    it('restoreAttachment restores row and records audit with action="UPDATE" and newValues.restored=true (A0.6)', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'restore-me.txt',
        mimeType: 'text/plain',
        fileSize: 7n,
        source: Readable.from([Buffer.from('restore')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await deleteAttachment({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const restoreCorr = randomUUID();
      const res = await restoreAttachment({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: restoreCorr,
      });

      expect(res.restored).toBe(true);
      expect(res.attachment.deletedAt).toBeNull();
      expect(res.attachment.deletedBy).toBeNull();

      const audit = await prisma.auditLog.findFirst({
        where: { entityType: 'Attachment', entityId: created.id, correlationId: restoreCorr },
      });
      expect(audit?.action).toBe('UPDATE');
      expect(audit?.newValues).toMatchObject({
        deletedAt: null,
        deletedBy: null,
        restored: true,
      });
    });

    it('restoreAttachment on active (not deleted) attachment throws 409 ATTACHMENT_NOT_DELETED', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'active-only.txt',
        mimeType: 'text/plain',
        fileSize: 6n,
        source: Readable.from([Buffer.from('active')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await expect(
        restoreAttachment({
          id: created.id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.ATTACHMENT_NOT_DELETED,
      });
    });

    it('restoreAttachment rejects attachment soft-deleted 31 days ago (Fix 4 30-day window)', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'expired-restore.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('old')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const expiredDate = new Date(
        Date.now() - (SOFT_DELETE_RESTORE_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000,
      );
      await prisma.attachment.update({
        where: { id: created.id },
        data: { deletedAt: expiredDate, deletedBy: uploader.id },
      });

      await expect(
        restoreAttachment({
          id: created.id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        code: ERROR_CODES.ATTACHMENT_NOT_DELETED,
      });
    });

    it('restoreAttachment allows Manager to restore another user attachment', async () => {
      const created = await uploadAttachment({
        parent: { taskId },
        originalFilename: 'mgr-restore.txt',
        mimeType: 'text/plain',
        fileSize: 3n,
        source: Readable.from([Buffer.from('mgr')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      await deleteAttachment({
        id: created.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const res = await restoreAttachment({
        id: created.id,
        actorId: manager.id,
        actorGlobalRole: 'Project Manager',
        correlationId: randomUUID(),
      });
      expect(res.restored).toBe(true);
    });
  });
});
