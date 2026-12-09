/**
 * @file tests/unit/attachments/routes.test.ts
 * @description Supertest integration tests for /api/v1 attachments HTTP routes
 * against real PostgreSQL, real Redis, and real local filesystem storage.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import request from 'supertest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../../src/app.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { redisLifecycle } from '../../../src/infra/redis/client.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_RATE_LIMIT_PER_MIN } from '../../../src/modules/attachments/index.js';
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
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);

function makeMinimalOoxmlZip(entryName: string): Buffer {
  const nameBuf = Buffer.from(entryName, 'utf8');
  const header = Buffer.alloc(30 + nameBuf.length);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt16LE(0, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt32LE(0, 14);
  header.writeUInt32LE(0, 18);
  header.writeUInt32LE(0, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  nameBuf.copy(header, 30);
  return header;
}

describe('Attachments HTTP Routes (Supertest + Real PG + Real Redis + Real Storage)', () => {
  const app = createApp();
  let uploader: TempUser;
  let contributor: TempUser;
  let outsider: TempUser;
  let uploaderToken: string;
  let contributorToken: string;
  let outsiderToken: string;
  let taskId: string;
  let commentId: string;
  let tempBasePath: string;

  async function clearRateLimits(): Promise<void> {
    const client = redisLifecycle.getClient();
    await client.del(
      `rate:attach:${uploader.id}`,
      `rate:attach:${contributor.id}`,
      `rate:attach:${outsider.id}`,
    );
  }

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    contributor = await seedTempUser({ globalRole: 'Team Member' });
    outsider = await seedTempUser({ globalRole: 'Team Member' });

    const team = await seedTempTeam(uploader.id);
    const project = await seedTempProject(team.id, uploader.id);
    await addProjectMember(project.id, contributor.id, 'Contributor');

    const task = await seedTempTask(project.id, uploader.id);
    taskId = task.id;

    const comment = await prisma.comment.create({
      data: {
        taskId,
        authorId: uploader.id,
        body: 'Comment fixture for HTTP route tests',
      },
    });
    commentId = comment.id;

    uploaderToken = (await loginAs(app, uploader.email, uploader.password)).accessToken;
    contributorToken = (await loginAs(app, contributor.email, contributor.password)).accessToken;
    outsiderToken = (await loginAs(app, outsider.email, outsider.password)).accessToken;
  });

  beforeEach(async () => {
    __setAttachmentsEnabledForTest(true);
    await prisma.attachment.deleteMany({ where: { OR: [{ taskId }, { commentId }] } });
    await clearRateLimits();

    tempBasePath = path.join(os.tmpdir(), `fyp-att-d-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    __setAttachmentsEnabledForTest(null);
    __resetStorageAdapterForTest();
    await clearRateLimits();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { OR: [{ taskId }, { commentId }] } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
    await deleteTempUser(contributor.id);
    await deleteTempUser(outsider.id);
  });

  it('POST /tasks/:taskId/attachments uploads valid PDF -> 201', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.originalFilename).toBe('spec.pdf');
    expect(res.body.data.mimeType).toBe('application/pdf');
    expect('storageKey' in res.body.data).toBe(false);
  });

  it('POST /tasks/:taskId/attachments uploads valid PNG -> 201', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PNG_BYTES, { filename: 'shot.png', contentType: 'image/png' });

    expect(res.status).toBe(201);
    expect(res.body.data.mimeType).toBe('image/png');
  });

  it('POST /tasks/:taskId/attachments normalizes uppercase Content-Type Application/PDF -> 201 (D3)', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'upper.pdf', contentType: 'Application/PDF' });

    expect(res.status).toBe(201);
    expect(res.body.data.mimeType).toBe('application/pdf');
  });

  it('POST /tasks/:taskId/attachments rejects MIME spoof (PNG bytes declared PDF) -> 422 ATTACHMENT_MIME_MISMATCH', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PNG_BYTES, { filename: 'spoof.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_MIME_MISMATCH);
  });

  it('POST /tasks/:taskId/attachments rejects oversized 11MB upload -> 413 ATTACHMENT_TOO_LARGE', async () => {
    const oversized = Buffer.alloc(ATTACHMENT_MAX_BYTES + 1024 * 1024, 0x41);
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', oversized, { filename: 'big.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_TOO_LARGE);
  });

  it('POST /tasks/:taskId/attachments with no file -> 422 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it('POST /tasks/:taskId/attachments unauthenticated -> 401', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(401);
  });

  it('POST /tasks/:taskId/attachments non-member -> 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(outsiderToken))
      .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
  });

  it('POST /tasks/:taskId/attachments with feature flag disabled -> 503 SERVICE_UNAVAILABLE (D1)', async () => {
    __setAttachmentsEnabledForTest(false);
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'disabled.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(res.headers['retry-after']).toBe('3600');
  });

  it('POST /tasks/:taskId/attachments rate limit exceeded on 31st request -> 429 RATE_LIMIT_EXCEEDED (D2)', async () => {
    await redisLifecycle
      .getClient()
      .set(`rate:attach:${uploader.id}`, String(ATTACHMENT_RATE_LIMIT_PER_MIN), 'EX', 60);

    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: '31st.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(res.headers['x-ratelimit-limit']).toBe(String(ATTACHMENT_RATE_LIMIT_PER_MIN));
    expect(res.headers['x-ratelimit-remaining']).toBe('0');
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('POST /comments/:commentId/attachments uploads valid file -> 201', async () => {
    const res = await request(app)
      .post(`/api/v1/comments/${commentId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('comment text'), {
        filename: 'comment.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.commentId).toBe(commentId);
    expect(res.body.data.taskId).toBeNull();
  });

  it('GET /tasks/:taskId/attachments returns paginated list -> 200', async () => {
    await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('item 1'), { filename: 'item1.txt', contentType: 'text/plain' });

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta.total).toBe(1);
  });

  it('GET /tasks/:taskId/attachments?q=search filters by filename', async () => {
    await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('a'), { filename: 'search-match.txt', contentType: 'text/plain' });
    await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('b'), { filename: 'unrelated.txt', contentType: 'text/plain' });

    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments?q=search`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].originalFilename).toBe('search-match.txt');
  });

  it('GET /tasks/:taskId/attachments non-member -> 403 AUTHZ_NOT_PROJECT_MEMBER', async () => {
    const res = await request(app)
      .get(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(outsiderToken));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER);
  });

  it('GET /attachments/:id/download returns 200 with attachment headers', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('download body'), {
        filename: 'report.txt',
        contentType: 'text/plain',
      });

    const id = uploadRes.body.data.id as string;
    const res = await request(app)
      .get(`/api/v1/attachments/${id}/download`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment;');
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''report.txt");
    expect(res.text).toBe('download body');
  });

  it('GET /attachments/:id/download sets Accept-Ranges: none, X-Content-Type-Options: nosniff, Cache-Control: no-store', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PDF_BYTES, { filename: 'hdr.pdf', contentType: 'application/pdf' });

    const res = await request(app)
      .get(`/api/v1/attachments/${uploadRes.body.data.id}/download`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.headers['accept-ranges']).toBe('none');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET /attachments/:id/download cross-user non-member -> 404 ATTACHMENT_NOT_FOUND', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('private'), { filename: 'priv.txt', contentType: 'text/plain' });

    const res = await request(app)
      .get(`/api/v1/attachments/${uploadRes.body.data.id}/download`)
      .set(bearer(outsiderToken));

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_NOT_FOUND);
  });

  it('GET /attachments/:id/preview image/png -> 200 inline + nosniff + X-Frame-Options + max-age=60 (D7)', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', PNG_BYTES, { filename: 'img.png', contentType: 'image/png' });

    const res = await request(app)
      .get(`/api/v1/attachments/${uploadRes.body.data.id}/preview`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('inline;');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['cache-control']).toBe('private, max-age=60');
  });

  it('GET /attachments/:id/preview text/plain -> 200 inline + CSP sandbox', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('safe text'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      });

    const res = await request(app)
      .get(`/api/v1/attachments/${uploadRes.body.data.id}/preview`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('inline;');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
  });

  it('GET /attachments/:id/preview docx -> 422 ATTACHMENT_PREVIEW_NOT_SUPPORTED', async () => {
    const docx = makeMinimalOoxmlZip('word/document.xml');
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', docx, {
        filename: 'doc.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

    const res = await request(app)
      .get(`/api/v1/attachments/${uploadRes.body.data.id}/preview`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(ERROR_CODES.ATTACHMENT_PREVIEW_NOT_SUPPORTED);
  });

  it('DELETE /attachments/:id -> 204 with empty body (D5)', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('bye'), { filename: 'del.txt', contentType: 'text/plain' });

    const res = await request(app)
      .delete(`/api/v1/attachments/${uploadRes.body.data.id}`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
  });

  it('DELETE /attachments/:id non-authorized Contributor -> 403 AUTHZ_FORBIDDEN', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('keep'), { filename: 'keep.txt', contentType: 'text/plain' });

    const res = await request(app)
      .delete(`/api/v1/attachments/${uploadRes.body.data.id}`)
      .set(bearer(contributorToken));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(ERROR_CODES.AUTHZ_FORBIDDEN);
  });

  it('POST /attachments/:id/restore restores deleted attachment -> 200 restored: true', async () => {
    const uploadRes = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', Buffer.from('revive'), { filename: 'revive.txt', contentType: 'text/plain' });
    const id = uploadRes.body.data.id as string;

    await request(app)
      .delete(`/api/v1/attachments/${id}`)
      .set(bearer(uploaderToken));

    const res = await request(app)
      .post(`/api/v1/attachments/${id}/restore`)
      .set(bearer(uploaderToken));

    expect(res.status).toBe(200);
    expect(res.body.data.restored).toBe(true);
    expect(res.body.data.attachment.deletedAt).toBeNull();
  });

  it('POST /tasks/:taskId/attachments uploads real DOCX OOXML -> 201', async () => {
    const docx = makeMinimalOoxmlZip('word/document.xml');
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', docx, {
        filename: 'architecture.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('POST /tasks/:taskId/attachments uploads real XLSX OOXML -> 201', async () => {
    const xlsx = makeMinimalOoxmlZip('xl/workbook.xml');
    const res = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(uploaderToken))
      .attach('file', xlsx, {
        filename: 'budget.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});
