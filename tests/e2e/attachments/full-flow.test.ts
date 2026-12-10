/**
 * @file tests/e2e/attachments/full-flow.test.ts
 * @description End-to-end attachment lifecycle, cascade/rollback cleanup,
 * quota enforcement, and concurrent upload tolerance tests (Phase 9 Package G).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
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
  ATTACHMENT_MAX_PER_PARENT,
  ORPHAN_GRACE_PERIOD_HOURS,
  PROJECT_STORAGE_QUOTA_BYTES,
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
  processOrphanScan,
  processSoftDeletePurge,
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
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments E2E — Full Lifecycle & Failure Recovery', () => {
  const app = createApp();
  const originalStoragePath = env.STORAGE_LOCAL_PATH;

  let uploader: TempUser;
  let token: string;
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
    token = (await loginAs(app, uploader.email, uploader.password)).accessToken;
  });

  beforeEach(async () => {
    __setForceDbFailInTx(null);
    __setAttachmentsEnabledForTest(true);
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    await redisLifecycle.getClient().del(`rate:attach:${uploader.id}`);

    tempBasePath = path.join(os.tmpdir(), `fyp-att-e2e-${randomUUID()}`);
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
    await redisLifecycle.getClient().del(`rate:attach:${uploader.id}`);
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
  });

  it('Full lifecycle: upload -> list -> download -> delete -> list(hidden) -> restore -> download -> delete -> 31d -> purge', async () => {
    // 1. Upload
    const up = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', Buffer.from('lifecycle-data'), {
        filename: 'lifecycle.txt',
        contentType: 'text/plain',
      });
    expect(up.status).toBe(201);
    const id = up.body.data.id as string;
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id } });

    // 2. List & Download
    const list1 = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token));
    expect(list1.body.data).toHaveLength(1);

    const dl1 = await request(app)
      .get(`/api/v1/attachments/${id}/download`)
      .set(bearer(token));
    expect(dl1.status).toBe(200);
    expect(dl1.text).toBe('lifecycle-data');

    // 3. Soft-delete -> hidden from default list
    const del1 = await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(token));
    expect(del1.status).toBe(204);

    const listHidden = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token));
    expect(listHidden.body.data).toHaveLength(0);

    // 4. Restore -> downloadable again
    const restore = await request(app)
      .post(`/api/v1/attachments/${id}/restore`)
      .set(bearer(token));
    expect(restore.status).toBe(200);

    const dl2 = await request(app)
      .get(`/api/v1/attachments/${id}/download`)
      .set(bearer(token));
    expect(dl2.status).toBe(200);

    // 5. Delete again, age > 30 days, run F4 purge
    await request(app).delete(`/api/v1/attachments/${id}`).set(bearer(token));
    const agedDate = new Date(
      Date.now() - (SOFT_DELETE_RESTORE_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000,
    );
    await prisma.attachment.update({ where: { id }, data: { deletedAt: agedDate } });

    const purge = await processSoftDeletePurge();
    expect(purge).toEqual({ purged: 1, errors: 0 });
    expect(await prisma.attachment.findUnique({ where: { id } })).toBeNull();
    expect(await getStorageAdapter().exists(row.storageKey)).toBe(false);
  });

  it('Task cascade delete -> F2 orphan scan cleans orphaned file on disk (Fix F-D)', async () => {
    const tempTask = await seedTempTask(projectId, uploader.id);
    const up = await request(app)
      .post(`/api/v1/tasks/${tempTask.id}/attachments`)
      .set(bearer(token))
      .attach('file', Buffer.from('cascade-body'), {
        filename: 'cascade.txt',
        contentType: 'text/plain',
      });
    expect(up.status).toBe(201);
    const id = up.body.data.id as string;
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id } });

    const oldDate = new Date(Date.now() - (ORPHAN_GRACE_PERIOD_HOURS + 1) * 60 * 60 * 1000);
    await fs.utimes(path.join(tempBasePath, row.storageKey), oldDate, oldDate);

    await prisma.task.delete({ where: { id: tempTask.id } });
    expect(await prisma.attachment.findUnique({ where: { id } })).toBeNull();

    const scan = await processOrphanScan();
    expect(scan).toEqual({ scanned: 1, orphaned: 1, deleted: 1 });
    expect(await getStorageAdapter().exists(row.storageKey)).toBe(false);
  });

  it('Upload fails mid-DB tx -> __setForceDbFailInTx rollback removes file -> F2 sees 0 orphans', async () => {
    try {
      __setForceDbFailInTx(() => {
        throw new Error('Forced mid-tx failure');
      });

      const res = await request(app)
        .post(`/api/v1/tasks/${taskId}/attachments`)
        .set(bearer(token))
        .attach('file', Buffer.from('rollback-e2e'), {
          filename: 'rollback-e2e.txt',
          contentType: 'text/plain',
        });
      expect(res.status).toBe(500);
    } finally {
      __setForceDbFailInTx(null);
    }

    const scan = await processOrphanScan();
    expect(scan).toEqual({ scanned: 0, orphaned: 0, deleted: 0 });
  });

  it('Project storage quota enforcement: fills near 1 GB limit, rejects overflow', async () => {
    const quotaTask = await seedTempTask(projectId, uploader.id);
    await prisma.attachment.create({
      data: {
        taskId: quotaTask.id,
        storageKey: `attachments/2026/12/near-quota-${randomUUID()}.pdf`,
        mimeType: 'application/pdf',
        fileSize: BigInt(PROJECT_STORAGE_QUOTA_BYTES) - 20n,
        originalFilename: '99pct.pdf',
        uploadedBy: uploader.id,
      },
    });

    const fitsRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', Buffer.from('1234567890'), {
        filename: 'fits.txt',
        contentType: 'text/plain',
      });
    expect(fitsRes.status).toBe(201);

    const overflowRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', Buffer.from('this-exceeds-remaining-quota'), {
        filename: 'overflow.txt',
        contentType: 'text/plain',
      });
    expect(overflowRes.status).toBe(409);
    expect(overflowRes.body.error.code).toBe(ERROR_CODES.PROJECT_STORAGE_QUOTA_EXCEEDED);
  });

  it('Concurrent HTTP uploads near parent limit preserve data integrity without lost writes (DEC-918 tolerance)', async () => {
    await prisma.attachment.createMany({
      data: Array.from({ length: ATTACHMENT_MAX_PER_PARENT - 2 }, (_, i) => ({
        taskId,
        storageKey: `attachments/2026/12/pre-${i}-${randomUUID()}.txt`,
        mimeType: 'text/plain',
        fileSize: 4n,
        originalFilename: `pre-${i}.txt`,
        uploadedBy: uploader.id,
      })),
    });

    const responses = await Promise.allSettled(
      Array.from({ length: 4 }, (_, i) =>
        request(app)
          .post(`/api/v1/tasks/${taskId}/attachments`)
          .set(bearer(token))
          .attach('file', Buffer.from(`cc-${i}`), {
            filename: `cc-${i}.txt`,
            contentType: 'text/plain',
          }),
      ),
    );

    const createdIds = responses
      .filter((r): r is PromiseFulfilledResult<request.Response> => r.status === 'fulfilled')
      .map((r) => r.value)
      .filter((res) => res.status === 201)
      .map((res) => res.body.data.id as string);

    expect(createdIds.length).toBeGreaterThanOrEqual(2);
    for (const id of createdIds) {
      const row = await prisma.attachment.findUnique({ where: { id } });
      expect(row).not.toBeNull();
    }

    const total = await prisma.attachment.count({ where: { taskId, deletedAt: null } });
    // DEC-918 tolerance: non-atomic check may allow small overshoot under concurrent burst
    expect(total).toBeLessThanOrEqual(ATTACHMENT_MAX_PER_PARENT + 2);
  });
});
