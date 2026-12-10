/**
 * @file tests/integration/attachments/list-delete-restore.api.test.ts
 * @description HTTP integration tests for attachment list, delete, restore, and preview endpoints
 * (DEC-919, DEC-920, DEC-922, DEC-924).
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
import { SOFT_DELETE_RESTORE_WINDOW_DAYS } from '../../../src/modules/attachments/index.js';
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

describe('Attachments List, Delete, Restore, Preview API — integration', () => {
  const app = createApp();
  const originalStoragePath = env.STORAGE_LOCAL_PATH;

  let manager: TempUser;
  let uploader: TempUser;
  let contributor: TempUser;
  let outsider: TempUser;
  let admin: TempUser;

  let managerToken: string;
  let uploaderToken: string;
  let contributorToken: string;
  let outsiderToken: string;
  let adminToken: string;

  let taskId: string;
  let tempBasePath: string;

  beforeAll(async () => {
    manager = await seedTempUser({ globalRole: 'Project Manager' });
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    contributor = await seedTempUser({ globalRole: 'Team Member' });
    outsider = await seedTempUser({ globalRole: 'Team Member' });
    admin = await seedTempUser({ globalRole: 'Administrator' });

    const team = await seedTempTeam(manager.id);
    const project = await seedTempProject(team.id, manager.id);
    await addProjectMember(project.id, uploader.id, 'Contributor');
    await addProjectMember(project.id, contributor.id, 'Contributor');

    const task = await seedTempTask(project.id, manager.id);
    taskId = task.id;

    managerToken = (await loginAs(app, manager.email, manager.password)).accessToken;
    uploaderToken = (await loginAs(app, uploader.email, uploader.password)).accessToken;
    contributorToken = (await loginAs(app, contributor.email, contributor.password)).accessToken;
    outsiderToken = (await loginAs(app, outsider.email, outsider.password)).accessToken;
    adminToken = (await loginAs(app, admin.email, admin.password)).accessToken;
  });

  beforeEach(async () => {
    __setAttachmentsEnabledForTest(true);
    await prisma.attachment.deleteMany({ where: { taskId } });
    await redisLifecycle.getClient().del(
      `rate:attach:${manager.id}`,
      `rate:attach:${uploader.id}`,
      `rate:attach:${contributor.id}`,
    );

    tempBasePath = path.join(os.tmpdir(), `fyp-att-int-ldr-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    env.STORAGE_LOCAL_PATH = originalStoragePath;
    __setAttachmentsEnabledForTest(null);
    __resetStorageAdapterForTest();
    await redisLifecycle.getClient().del(
      `rate:attach:${manager.id}`,
      `rate:attach:${uploader.id}`,
      `rate:attach:${contributor.id}`,
    );
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { taskId } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(manager.id);
    await deleteTempUser(uploader.id);
    await deleteTempUser(contributor.id);
    await deleteTempUser(outsider.id);
    await deleteTempUser(admin.id);
  });

  async function uploadText(token: string, filename: string, content = 'text-body'): Promise<string> {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', Buffer.from(content, 'utf8'), { filename, contentType: 'text/plain' });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  // ── LIST API ───────────────────────────────────────────────────────────
  it('GET /tasks/:taskId/attachments — 200 paginated list excludes soft-deleted by default', async () => {
    const activeId = await uploadText(uploaderToken, 'active.txt');
    const deletedId = await uploadText(uploaderToken, 'deleted.txt');
    await request(app).delete(`/api/v1/attachments/${deletedId}`).set(bearer(uploaderToken));

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(activeId);
    expect(res.body.meta.total).toBe(1);
  });

  it('GET — includeDeleted=true as Manager shows all deleted attachments', async () => {
    const upDelId = await uploadText(uploaderToken, 'up-del.txt');
    const mgrDelId = await uploadText(managerToken, 'mgr-del.txt');
    await request(app).delete(`/api/v1/attachments/${upDelId}`).set(bearer(uploaderToken));
    await request(app).delete(`/api/v1/attachments/${mgrDelId}`).set(bearer(managerToken));

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?includeDeleted=true`)
      .set(bearer(managerToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  it('GET — includeDeleted=true as uploader shows own deleted but hides others deleted (DEC-924 Fix 2)', async () => {
    const ownDelId = await uploadText(uploaderToken, 'own-del.txt');
    const otherDelId = await uploadText(managerToken, 'other-del.txt');
    await request(app).delete(`/api/v1/attachments/${ownDelId}`).set(bearer(uploaderToken));
    await request(app).delete(`/api/v1/attachments/${otherDelId}`).set(bearer(managerToken));

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?includeDeleted=true`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(ownDelId);
  });

  it('GET — includeDeleted=true as non-uploader Contributor shows active only (silent filter, no 403)', async () => {
    await uploadText(uploaderToken, 'visible.txt');
    const deletedId = await uploadText(uploaderToken, 'hidden.txt');
    await request(app).delete(`/api/v1/attachments/${deletedId}`).set(bearer(uploaderToken));

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?includeDeleted=true`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].originalFilename).toBe('visible.txt');
  });

  it('GET — q= search filters by filename', async () => {
    await uploadText(uploaderToken, 'release-notes.txt');
    await uploadText(uploaderToken, 'budget.txt');

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?q=Release`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].originalFilename).toBe('release-notes.txt');
  });

  it('GET — q=50%off does NOT match 50Xoff (LIKE metacharacter escape per DEC-919)', async () => {
    await uploadText(uploaderToken, '50%off.txt');
    await uploadText(uploaderToken, '50Xoff.txt');

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .query({ q: '50%off' })
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].originalFilename).toBe('50%off.txt');
  });

  it('GET — pagination page=1 limit=5 returns 5 rows and accurate total', async () => {
    for (let i = 0; i < 7; i++) {
      await uploadText(uploaderToken, `page-item-${i}.txt`);
    }

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?page=1&limit=5`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(5);
    expect(res.body.meta.total).toBe(7);
    expect(res.body.meta.totalPages).toBe(2);
  });

  it('GET — invalid pagination (?page=0) returns 422 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?page=0`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('GET — non-member returns 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(outsiderToken));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
  });

  // ── DELETE API ─────────────────────────────────────────────────────────
  it('DELETE /attachments/:id — 204 uploader soft-deletes own', async () => {
    const id = await uploadText(uploaderToken, 'del-own.txt');
    const res = await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(204);
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();
  });

  it('DELETE — 204 Manager soft-deletes Contributor attachment', async () => {
    const id = await uploadText(uploaderToken, 'mgr-del.txt');
    const res = await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(managerToken));

    expect(res.status).toBe(204);
  });

  it('DELETE — 204 Admin bypasses project membership', async () => {
    const id = await uploadText(uploaderToken, 'admin-del.txt');
    const res = await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(adminToken));

    expect(res.status).toBe(204);
  });

  it('DELETE — 403 non-uploader Contributor rejected', async () => {
    const id = await uploadText(uploaderToken, 'contrib-forbidden.txt');
    const res = await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
  });

  it('DELETE — 409 ATTACHMENT_ALREADY_DELETED when already soft-deleted', async () => {
    const id = await uploadText(uploaderToken, 'twice.txt');
    await request(app).delete(`/api/v1/attachments/${id}`).set(bearer(uploaderToken));

    const res = await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_ALREADY_DELETED);
  });

  it('DELETE — audit_logs DELETE row created', async () => {
    const id = await uploadText(uploaderToken, 'del-audit.txt');
    await request(app).delete(`/api/v1/attachments/${id}`).set(bearer(uploaderToken));

    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'Attachment', entityId: id, action: 'DELETE' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorId).toBe(uploader.id);
  });

  // ── RESTORE API ────────────────────────────────────────────────────────
  it('POST /attachments/:id/restore — 200 uploader restores within 30 days', async () => {
    const id = await uploadText(uploaderToken, 'restore-ok.txt');
    await request(app).delete(`/api/v1/attachments/${id}`).set(bearer(uploaderToken));

    const res = await request(app)
      .post(`/api/v1/attachments/${id}/restore`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.body.data.restored).toBe(true);
    expect(res.body.data.attachment.deletedAt).toBeNull();
  });

  it('POST restore — 409 ATTACHMENT_NOT_DELETED when attachment is not deleted', async () => {
    const id = await uploadText(uploaderToken, 'not-deleted.txt');
    const res = await request(app)
      .post(`/api/v1/attachments/${id}/restore`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_NOT_DELETED);
  });

  it('POST restore — 409 ATTACHMENT_NOT_DELETED when deleted > 30 days ago (Fix 4 window)', async () => {
    const id = await uploadText(uploaderToken, 'expired-restore.txt');
    await request(app).delete(`/api/v1/attachments/${id}`).set(bearer(uploaderToken));

    const expiredDate = new Date(
      Date.now() - (SOFT_DELETE_RESTORE_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000,
    );
    await prisma.attachment.update({
      where: { id },
      data: { deletedAt: expiredDate },
    });

    const res = await request(app)
      .post(`/api/v1/attachments/${id}/restore`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_NOT_DELETED);
  });

  it('POST restore — audit_logs UPDATE row with newValues.restored = true created', async () => {
    const id = await uploadText(uploaderToken, 'restore-audit.txt');
    await request(app).delete(`/api/v1/attachments/${id}`).set(bearer(uploaderToken));
    await request(app).post(`/api/v1/attachments/${id}/restore`).set(bearer(uploaderToken));

    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'Attachment', entityId: id, action: 'UPDATE' },
    });
    expect(audit).not.toBeNull();
    expect((audit?.newValues as { restored?: boolean } | null)?.restored).toBe(true);
  });

  // ── PREVIEW API ────────────────────────────────────────────────────────
  it('GET /attachments/:id/preview — text/plain enforces nosniff + CSP default-src none sandbox (DEC-920)', async () => {
    const id = await uploadText(uploaderToken, 'xss-guard.txt', '<script>alert(1)</script>');
    const res = await request(app)
      .get(`/api/v1/attachments/${id}/preview`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('inline;');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
  });
});
