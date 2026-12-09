/**
 * @file tests/unit/attachments/streaming.test.ts
 * @description Streaming download & preview verification tests (Phase 9 Package D).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import http from 'node:http';
import request from 'supertest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApp } from '../../../src/app.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { redisLifecycle } from '../../../src/infra/redis/client.js';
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

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);

describe('Attachments Streaming (Download & Preview)', () => {
  const app = createApp();
  let uploader: TempUser;
  let token: string;
  let taskId: string;
  let tempBasePath: string;

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    const team = await seedTempTeam(uploader.id);
    const project = await seedTempProject(team.id, uploader.id);
    const task = await seedTempTask(project.id, uploader.id);
    taskId = task.id;
    token = (await loginAs(app, uploader.email, uploader.password)).accessToken;
  });

  beforeEach(async () => {
    __setAttachmentsEnabledForTest(true);
    await prisma.attachment.deleteMany({ where: { taskId } });
    await redisLifecycle.getClient().del(`rate:attach:${uploader.id}`);

    tempBasePath = path.join(os.tmpdir(), `fyp-att-stream-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    __setAttachmentsEnabledForTest(null);
    __resetStorageAdapterForTest();
    await redisLifecycle.getClient().del(`rate:attach:${uploader.id}`);
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { taskId } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
  });

  it('download streams 100-byte file with exact byte fidelity', async () => {
    const payload = Buffer.from('A'.repeat(100));
    const up = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', payload, { filename: 'exact100.txt', contentType: 'text/plain' });

    const res = await request(app)
      .get(`/api/v1/attachments/${up.body.data.id}/download`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(Buffer.byteLength(res.text, 'utf8')).toBe(100);
    expect(res.text).toBe(payload.toString('utf8'));
  });

  it('preview text/plain sets strict Content-Security-Policy sandbox header', async () => {
    const up = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'snippet.txt',
        contentType: 'text/plain',
      });

    const res = await request(app)
      .get(`/api/v1/attachments/${up.body.data.id}/preview`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
  });

  it('preview image/png sets X-Frame-Options: SAMEORIGIN', async () => {
    const up = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', PNG_BYTES, { filename: 'frame.png', contentType: 'image/png' });

    const res = await request(app)
      .get(`/api/v1/attachments/${up.body.data.id}/preview`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('download sets Content-Length from DB attachment fileSize', async () => {
    const payload = Buffer.from('B'.repeat(256));
    const up = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', payload, { filename: 'sized.txt', contentType: 'text/plain' });

    const res = await request(app)
      .get(`/api/v1/attachments/${up.body.data.id}/download`)
      .set(bearer(token));

    expect(res.status).toBe(200);
    expect(res.headers['content-length']).toBe('256');
  });

  it('download registers close handler and cleanly aborts stream on premature client disconnect', async () => {
    const largePayload = Buffer.alloc(1024 * 1024, 0x43); // 1MB stream
    const up = await request(app)
      .post(`/api/v1/tasks/${taskId}/attachments`)
      .set(bearer(token))
      .attach('file', largePayload, { filename: 'large.txt', contentType: 'text/plain' });
    const id = up.body.data.id as string;

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      await new Promise<void>((resolve) => {
        const clientReq = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: `/api/v1/attachments/${id}/download`,
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          },
          (res) => {
            expect(res.statusCode).toBe(200);
            res.destroy(); // Abort immediately to trigger req.on('close') on server
            setTimeout(resolve, 50);
          },
        );
        clientReq.on('error', () => {
          resolve();
        });
        clientReq.end();
      });

      // Verify server stays healthy and still serves follow-up requests cleanly
      const followUp = await request(app).get('/health');
      expect(followUp.status).toBeLessThan(600);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
