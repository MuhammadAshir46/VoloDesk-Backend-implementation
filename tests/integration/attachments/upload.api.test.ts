/**
 * @file tests/integration/attachments/upload.api.test.ts
 * @description Full HTTP integration tests for attachment upload endpoints
 * (POST /api/v1/tasks/:taskId/attachments and POST /api/v1/comments/:commentId/attachments)
 * against real Express, PostgreSQL, Redis, and local filesystem storage.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../../src/app.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { env } from '../../../src/config/env.js';
import { redisLifecycle } from '../../../src/infra/redis/client.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_PARENT,
  ATTACHMENT_DAILY_CAP_PER_USER,
  PROJECT_STORAGE_QUOTA_BYTES,
  StorageError,
} from '../../../src/modules/attachments/index.js';
import { __setForceDbFailInTx } from '../../../src/modules/attachments/attachments.service.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import { __setAttachmentsEnabledForTest } from '../../../src/modules/attachments/middleware/feature-flag.middleware.js';
import {
  seedTempUser,
  deleteTempUser,
  loginAs,
  bearer,
  type TempUser,
} from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  addProjectMember,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');

describe('Attachments Upload API — integration', () => {
  const app = createApp();
  const originalStoragePath = env.STORAGE_LOCAL_PATH;

  let uploader: TempUser;
  let outsider: TempUser;
  let uploaderToken: string;
  let outsiderToken: string;
  let projectId: string;
  let taskId: string;
  let quotaTaskId: string;
  let commentId: string;
  let tempBasePath: string;

  async function clearRateLimit(): Promise<void> {
    await redisLifecycle.getClient().del(`rate:attach:${uploader.id}`, `rate:attach:${outsider.id}`);
  }

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    outsider = await seedTempUser({ globalRole: 'Team Member' });

    const team = await seedTempTeam(uploader.id);
    const project = await seedTempProject(team.id, uploader.id);
    projectId = project.id;
    await addProjectMember(projectId, uploader.id, 'Contributor').catch(() => {});

    const task = await seedTempTask(projectId, uploader.id);
    taskId = task.id;
    const quotaTask = await seedTempTask(projectId, uploader.id);
    quotaTaskId = quotaTask.id;

    const comment = await prisma.comment.create({
      data: {
        taskId,
        authorId: uploader.id,
        body: 'Upload API test comment',
      },
    });
    commentId = comment.id;

    uploaderToken = (await loginAs(app, uploader.email, uploader.password)).accessToken;
    outsiderToken = (await loginAs(app, outsider.email, outsider.password)).accessToken;
  });

  beforeEach(async () => {
    __setForceDbFailInTx(null);
    __setAttachmentsEnabledForTest(true);
    await prisma.attachment.deleteMany({
      where: { OR: [{ taskId }, { taskId: quotaTaskId }, { commentId }, { uploadedBy: uploader.id }] },
    });
    await clearRateLimit();

    tempBasePath = path.join(os.tmpdir(), `fyp-att-int-up-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    env.STORAGE_LOCAL_PATH = originalStoragePath;
    __setForceDbFailInTx(null);
    __setAttachmentsEnabledForTest(null);
    __resetStorageAdapterForTest();
    await clearRateLimit();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({
      where: { OR: [{ taskId }, { taskId: quotaTaskId }, { commentId }, { uploadedBy: uploader.id }] },
    });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
    await deleteTempUser(outsider.id);
  });

  it('201 Created — happy path PDF, response is AttachmentDTO', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.taskId).toBe(taskId);
    expect(res.body.data.commentId).toBeNull();
    expect(res.body.data.mimeType).toBe('application/pdf');
    expect(res.body.data.deletedAt).toBeNull();
  });

  it('201 Created — comment parent route works', async () => {
    const res = await request(app)
      .post(`/api/v1/comments/${commentId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('comment attachment'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.commentId).toBe(commentId);
    expect(res.body.data.taskId).toBeNull();
  });

  it('422 VALIDATION_ERROR — no file uploaded', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('400 VALIDATION_ERROR — wrong multipart field name (not file)', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('wrongField', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('401 UNAUTHORIZED — no auth header', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(401);
  });

  it('403 AUTHZ_NOT_PROJECT_MEMBER — non-member rejected', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(outsiderToken))
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
  });

  it('404 ATTACHMENT_NOT_FOUND — task does not exist', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${randomUUID()}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_NOT_FOUND);
  });

  it('409 ATTACHMENT_PARENT_LIMIT_EXCEEDED — at parent limit (20)', async () => {
    await prisma.attachment.createMany({
      data: Array.from({ length: ATTACHMENT_MAX_PER_PARENT }, (_, i) => ({
        taskId,
        storageKey: `attachments/2026/12/limit-${i}-${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 5n,
        originalFilename: `limit-${i}.txt`,
        uploadedBy: uploader.id,
      })),
    });

    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('over'), { filename: '21st.txt', contentType: 'text/plain' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_PARENT_LIMIT_EXCEEDED);
  });

  it('409 PROJECT_STORAGE_QUOTA_EXCEEDED — project quota exceeded', async () => {
    await prisma.attachment.create({
      data: {
        taskId: quotaTaskId,
        storageKey: `attachments/2026/12/quota-${randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSize: BigInt(PROJECT_STORAGE_QUOTA_BYTES) - 5n,
        originalFilename: 'big-existing.pdf',
        uploadedBy: uploader.id,
      },
    });

    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('exceeds-quota'), {
        filename: 'tip-over.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ERROR_CODES.PROJECT_STORAGE_QUOTA_EXCEEDED);
  });

  it('413 ATTACHMENT_TOO_LARGE — file > 10 MB', async () => {
    const oversized = Buffer.alloc(ATTACHMENT_MAX_BYTES + 1024 * 1024, 0x41);
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', oversized, { filename: 'too-big.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_TOO_LARGE);
  });

  it('422 ATTACHMENT_INVALID_TYPE — image/svg+xml rejected (not whitelisted)', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', svg, { filename: 'xss.svg', contentType: 'image/svg+xml' });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_INVALID_TYPE);
  });

  it('422 ATTACHMENT_EMPTY — zero-byte text/plain file rejected', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.alloc(0), { filename: 'empty.txt', contentType: 'text/plain' });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_EMPTY);
  });

  it('429 RATE_LIMIT_EXCEEDED — daily cap reached (100 uploads in 24h)', async () => {
    const extraTasks = await Promise.all(
      Array.from({ length: 5 }, () => seedTempTask(projectId, uploader.id)),
    );
    await prisma.attachment.createMany({
      data: Array.from({ length: ATTACHMENT_DAILY_CAP_PER_USER }, (_, i) => ({
        taskId: extraTasks[i % extraTasks.length]!.id,
        storageKey: `attachments/2026/12/daily-${i}-${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 5n,
        originalFilename: `daily-${i}.txt`,
        uploadedBy: uploader.id,
      })),
    });

    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('101st'), { filename: '101st.txt', contentType: 'text/plain' });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
  });

  it('507 ATTACHMENT_INSUFFICIENT_STORAGE — ENOSPC mapped cleanly', async () => {
    const writeSpy = vi
      .spyOn(getStorageAdapter(), 'write')
      .mockRejectedValueOnce(new StorageError('Insufficient storage space', 'INSUFFICIENT_STORAGE'));

    try {
      const res = await request(app)
        .post(`/api/v1/tasks/${taskId}/attachments`)
        .set(bearer(uploaderToken))
        .attach('file', PDF_BYTES, { filename: 'enospc.pdf', contentType: 'application/pdf' });

      expect(res.status).toBe(507);
      expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_INSUFFICIENT_STORAGE);
    } finally {
      writeSpy.mockRestore();
    }
  });

  it('503 SERVICE_UNAVAILABLE — feature flag disabled', async () => {
    __setAttachmentsEnabledForTest(false);
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'disabled.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('DTO response omits storageKey field (info disclosure prevention)', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'hidden-key.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect('storageKey' in res.body.data).toBe(false);
  });

  it('audit_logs row created with action = CREATE on upload', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'audit.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'Attachment', entityId: res.body.data.id, action: 'CREATE' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorId).toBe(uploader.id);
  });

  it('rollback — DB fail inside tx removes storage file (__setForceDbFailInTx)', async () => {
    try {
      __setForceDbFailInTx(() => {
        throw new Error('Forced');
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${taskId}/attachments`)
        .set(bearer(uploaderToken))
        .attach('file', PDF_BYTES, { filename: 'rollback.pdf', contentType: 'application/pdf' });

      expect(res.status).toBe(500);
    } finally {
      __setForceDbFailInTx(null);
    }

    expect(await prisma.attachment.count({ where: { taskId } })).toBe(0);
    const attDir = path.join(tempBasePath, 'attachments');
    const entries = await fs.readdir(attDir, { recursive: true }).catch(() => []);
    const remainingFiles: string[] = [];
    for (const rel of entries) {
      const stat = await fs.stat(path.join(attDir, String(rel))).catch(() => null);
      if (stat?.isFile()) remainingFiles.push(String(rel));
    }
    expect(remainingFiles).toHaveLength(0);
  });
});
