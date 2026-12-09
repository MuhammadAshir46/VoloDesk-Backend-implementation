/**
 * @file tests/unit/attachments/multer.test.ts
 * @description Tests for multer multipart upload middleware (Phase 9 Package D).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { promises as fs } from 'node:fs';
import {
  uploadSingleFile,
  MULTER_TEMP_DIR,
} from '../../../src/modules/attachments/middleware/index.js';
import { ATTACHMENT_MAX_BYTES } from '../../../src/modules/attachments/index.js';
import { errorHandler } from '../../../src/core/middleware/errorHandler.js';

function createMulterTestApp() {
  const app = express();
  app.post('/upload', uploadSingleFile, (req, res) => {
    const file = (req as express.Request & { file?: Express.Multer.File }).file;
    res.status(200).json({
      hasFile: Boolean(file),
      filename: file?.originalname ?? null,
      size: file?.size ?? null,
      path: file?.path ?? null,
    });
  });
  app.use(errorHandler);
  return app;
}

describe('Multer Middleware (uploadSingleFile)', () => {
  let baselineFiles: string[] = [];

  beforeEach(async () => {
    await fs.mkdir(MULTER_TEMP_DIR, { recursive: true });
    baselineFiles = await fs.readdir(MULTER_TEMP_DIR);
  });

  afterEach(async () => {
    const current = await fs.readdir(MULTER_TEMP_DIR).catch(() => []);
    for (const entry of current) {
      if (!baselineFiles.includes(entry)) {
        await fs.unlink(`${MULTER_TEMP_DIR}/${entry}`).catch(() => {});
      }
    }
  });

  it('writes valid small file to MULTER_TEMP_DIR and populates req.file', async () => {
    const app = createMulterTestApp();
    const res = await request(app)
      .post('/upload')
      .attach('file', Buffer.from('%PDF-1.4 hello'), {
        filename: 'small.pdf',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(200);
    expect(res.body.hasFile).toBe(true);
    expect(res.body.filename).toBe('small.pdf');
    expect(res.body.path).toContain('fyp-attachments-multer');

    const stat = await fs.stat(res.body.path);
    expect(stat.isFile()).toBe(true);
    await fs.unlink(res.body.path).catch(() => {});
  });

  it('rejects oversized file (> ATTACHMENT_MAX_BYTES + 1KB) with 413 ATTACHMENT_TOO_LARGE and leaves no temp file', async () => {
    const app = createMulterTestApp();
    const oversized = Buffer.alloc(ATTACHMENT_MAX_BYTES + 2048, 0x41);

    const res = await request(app)
      .post('/upload')
      .attach('file', oversized, {
        filename: 'huge.bin',
        contentType: 'application/pdf',
      });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('ATTACHMENT_TOO_LARGE');

    const after = await fs.readdir(MULTER_TEMP_DIR);
    expect(after).toEqual(baselineFiles);
  });

  it('passes non-multipart request through with req.file undefined and writes no temp file', async () => {
    const app = createMulterTestApp();
    const res = await request(app)
      .post('/upload')
      .set('Content-Type', 'application/json')
      .send({ hello: 'world' });

    expect(res.status).toBe(200);
    expect(res.body.hasFile).toBe(false);

    const after = await fs.readdir(MULTER_TEMP_DIR);
    expect(after).toEqual(baselineFiles);
  });

  it('rejects wrong multipart field name with 400 VALIDATION_ERROR', async () => {
    const app = createMulterTestApp();
    const res = await request(app)
      .post('/upload')
      .attach('wrongField', Buffer.from('hello'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('cleans up temp files on multer LIMIT_FILE_COUNT error', async () => {
    const app = createMulterTestApp();
    const res = await request(app)
      .post('/upload')
      .attach('file', Buffer.from('first'), {
        filename: 'a.txt',
        contentType: 'text/plain',
      })
      .attach('file', Buffer.from('second'), {
        filename: 'b.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');

    const after = await fs.readdir(MULTER_TEMP_DIR);
    expect(after).toEqual(baselineFiles);
  });
});
