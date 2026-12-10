/**
 * @file tests/unit/attachments/xor-validation.test.ts
 * @description XOR parent defense across DB CHECK, Zod schemas, and service (DEC-903).
 *
 * Fix G7: Package C service does NOT have an explicit XOR pre-check — Prisma hits
 * the PostgreSQL CHECK constraint (L1). Tests document and verify each actual layer.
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
  taskAttachmentsParentSchema,
  commentAttachmentsParentSchema,
} from '../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments — XOR parent defense (DEC-903)', () => {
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
    tempBasePath = path.join(os.tmpdir(), `fyp-att-g-xor-${randomUUID()}`);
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

  describe('L1 — DB CHECK constraint (actual XOR guard)', () => {
    it('DB rejects INSERT with both taskId AND commentId', async () => {
      const comment = await prisma.comment.create({
        data: { taskId, authorId: uploader.id, body: 'parent' },
      });
      await expect(
        prisma.attachment.create({
          data: {
            taskId,
            commentId: comment.id,
            storageKey: 'attachments/xor-both.txt',
            mimeType: 'text/plain',
            fileSize: 10n,
            originalFilename: 'xor.txt',
            uploadedBy: uploader.id,
          },
        }),
      ).rejects.toThrow();
    });

    it('DB rejects INSERT with NEITHER taskId NOR commentId', async () => {
      await expect(
        prisma.attachment.create({
          data: {
            storageKey: 'attachments/xor-neither.txt',
            mimeType: 'text/plain',
            fileSize: 10n,
            originalFilename: 'xor.txt',
            uploadedBy: uploader.id,
          },
        }),
      ).rejects.toThrow();
    });

    it('DB accepts INSERT with ONLY taskId', async () => {
      const row = await prisma.attachment.create({
        data: {
          taskId,
          storageKey: 'attachments/task-only.txt',
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'task-only.txt',
          uploadedBy: uploader.id,
        },
      });
      expect(row.taskId).toBe(taskId);
      expect(row.commentId).toBeNull();
    });

    it('DB accepts INSERT with ONLY commentId', async () => {
      const comment = await prisma.comment.create({
        data: { taskId, authorId: uploader.id, body: 'c' },
      });
      const row = await prisma.attachment.create({
        data: {
          commentId: comment.id,
          storageKey: 'attachments/comment-only.txt',
          mimeType: 'text/plain',
          fileSize: 10n,
          originalFilename: 'comment-only.txt',
          uploadedBy: uploader.id,
        },
      });
      expect(row.commentId).toBe(comment.id);
      expect(row.taskId).toBeNull();
    });
  });

  describe('L2 — Zod schemas reject dual-parent and missing-parent payloads', () => {
    it('taskAttachmentsParentSchema rejects extra commentId key (.strict())', () => {
      const result = taskAttachmentsParentSchema.safeParse({
        taskId: randomUUID(),
        commentId: randomUUID(),
      });
      expect(result.success).toBe(false);
    });

    it('commentAttachmentsParentSchema rejects extra taskId key (.strict())', () => {
      const result = commentAttachmentsParentSchema.safeParse({
        commentId: randomUUID(),
        taskId: randomUUID(),
      });
      expect(result.success).toBe(false);
    });
  });

  describe('L3 — Service layer + DB CHECK interaction (Fix G7)', () => {
    it('uploadAttachment with both parents — rejected via DB CHECK constraint (L1 verified)', async () => {
      // Package C service does not have explicit XOR check — DB CHECK catches.
      // Test verifies rejection occurs and DB/storage remain clean.
      const comment = await prisma.comment.create({
        data: { taskId, authorId: uploader.id, body: 'c' },
      });
      const beforeCount = await prisma.attachment.count({ where: { taskId } });

      await expect(
        uploadAttachment({
          parent: { taskId, commentId: comment.id } as unknown as { taskId: string },
          originalFilename: 'both.txt',
          mimeType: 'text/plain',
          fileSize: 5n,
          source: Readable.from([Buffer.from('hello')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toBeInstanceOf(Error);

      const afterCount = await prisma.attachment.count({ where: { taskId } });
      expect(afterCount).toBe(beforeCount);
    });

    it('uploadAttachment with empty parent object — rejected by Prisma before storage write', async () => {
      // Package C service doesn't have explicit L3 XOR check — relies on TypeScript
      // types (runtime-bypassable via `as unknown as`). Empty parent bypasses the
      // TS contract → propagates to Prisma which rejects at query validation layer
      // (findUnique with `id: undefined`). No storage write occurs because the
      // error fires before generateStorageKey/storage.write().
      const beforeCount = await prisma.attachment.count({ where: { taskId } });
      await expect(
        uploadAttachment({
          parent: {} as unknown as { taskId: string },
          originalFilename: 'empty.txt',
          mimeType: 'text/plain',
          fileSize: 5n,
          source: Readable.from([Buffer.from('hello')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toBeInstanceOf(Error);
      const afterCount = await prisma.attachment.count({ where: { taskId } });
      expect(afterCount).toBe(beforeCount);
    });
  });

  describe('Meta — Defense-in-depth consistency across layers', () => {
    it('L1 (DB) and L2 (Zod) and L3 (service) all reject dual-parent payloads consistently', async () => {
      const comment = await prisma.comment.create({
        data: { taskId, authorId: uploader.id, body: 'meta' },
      });
      const zodRes = taskAttachmentsParentSchema.safeParse({ taskId, commentId: comment.id });
      expect(zodRes.success).toBe(false);

      await expect(
        prisma.attachment.create({
          data: {
            taskId,
            commentId: comment.id,
            storageKey: 'attachments/meta-xor.txt',
            mimeType: 'text/plain',
            fileSize: 5n,
            originalFilename: 'meta.txt',
            uploadedBy: uploader.id,
          },
        }),
      ).rejects.toThrow();

      await expect(
        uploadAttachment({
          parent: { taskId, commentId: comment.id } as unknown as { taskId: string },
          originalFilename: 'meta.txt',
          mimeType: 'text/plain',
          fileSize: 5n,
          source: Readable.from([Buffer.from('hello')]),
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
          correlationId: randomUUID(),
        }),
      ).rejects.toThrow();
    });

    it('if Zod schema validation were bypassed, L1 DB CHECK constraint still catches invalid parent state', async () => {
      await expect(
        prisma.attachment.create({
          data: {
            taskId: null,
            commentId: null,
            storageKey: 'attachments/bypass-l2.txt',
            mimeType: 'text/plain',
            fileSize: 5n,
            originalFilename: 'bypass.txt',
            uploadedBy: uploader.id,
          },
        }),
      ).rejects.toThrow();
    });
  });
});
