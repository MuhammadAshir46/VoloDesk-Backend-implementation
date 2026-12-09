/**
 * @file tests/unit/attachments/magic-byte.test.ts
 * @description Tests for magic-byte MIME validation middleware using real file-type@19
 * against temporary files on disk (Phase 9 Package D).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { validateMagicByte } from '../../../src/modules/attachments/middleware/index.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);

describe('Magic-Byte Middleware (validateMagicByte)', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `fyp-magic-${randomUUID()}`);
    await fs.mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  async function runMiddleware(
    bytes: Buffer,
    declaredMime: string,
  ): Promise<{ err: unknown; fileExistsAfter: boolean }> {
    const filePath = path.join(tempDir, `${randomUUID()}.tmp`);
    await fs.writeFile(filePath, bytes);

    const req = {
      file: {
        path: filePath,
        mimetype: declaredMime,
        originalname: 'test-file',
        size: bytes.length,
      } as Express.Multer.File,
    } as unknown as Request;

    let capturedErr: unknown = undefined;
    await validateMagicByte(req, {} as Response, (err?: unknown) => {
      capturedErr = err;
    });

    const fileExistsAfter = await fs
      .access(filePath)
      .then(() => true)
      .catch(() => false);

    return { err: capturedErr, fileExistsAfter };
  }

  it('allows valid PDF (%PDF header) and keeps temp file', async () => {
    const { err, fileExistsAfter } = await runMiddleware(PDF_BYTES, 'application/pdf');
    expect(err).toBeUndefined();
    expect(fileExistsAfter).toBe(true);
  });

  it('allows valid PNG (\\x89PNG header)', async () => {
    const { err, fileExistsAfter } = await runMiddleware(PNG_BYTES, 'image/png');
    expect(err).toBeUndefined();
    expect(fileExistsAfter).toBe(true);
  });

  it('normalizes uppercase declared Application/PDF (D3 fix) and allows valid PDF bytes', async () => {
    const { err, fileExistsAfter } = await runMiddleware(PDF_BYTES, 'Application/PDF');
    expect(err).toBeUndefined();
    expect(fileExistsAfter).toBe(true);
  });

  it('rejects fake PNG (declared image/png, real PDF bytes) with 422 ATTACHMENT_MIME_MISMATCH and deletes temp file', async () => {
    const { err, fileExistsAfter } = await runMiddleware(PDF_BYTES, 'image/png');
    expect(err).toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ATTACHMENT_MIME_MISMATCH,
    });
    expect(fileExistsAfter).toBe(false);
  });

  it('rejects fake PDF (declared application/pdf, real PNG bytes) with 422 ATTACHMENT_MIME_MISMATCH and deletes temp file', async () => {
    const { err, fileExistsAfter } = await runMiddleware(PNG_BYTES, 'application/pdf');
    expect(err).toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ATTACHMENT_MIME_MISMATCH,
    });
    expect(fileExistsAfter).toBe(false);
  });

  it('allows text/plain when file-type returns undefined (FYP limitation)', async () => {
    const { err, fileExistsAfter } = await runMiddleware(
      Buffer.from('plain meeting notes\nline 2\n'),
      'text/plain',
    );
    expect(err).toBeUndefined();
    expect(fileExistsAfter).toBe(true);
  });

  it('rejects unknown binary bytes declared as application/pdf with 422 ATTACHMENT_INVALID_TYPE', async () => {
    const { err, fileExistsAfter } = await runMiddleware(
      Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]),
      'application/pdf',
    );
    expect(err).toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ATTACHMENT_INVALID_TYPE,
    });
    expect(fileExistsAfter).toBe(false);
  });

  it('rejects SVG content declared as image/svg+xml with 422 ATTACHMENT_INVALID_TYPE', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const { err, fileExistsAfter } = await runMiddleware(svg, 'image/svg+xml');
    expect(err).toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ATTACHMENT_INVALID_TYPE,
    });
    expect(fileExistsAfter).toBe(false);
  });

  it('rejects HTML content declared as text/html with 422 ATTACHMENT_INVALID_TYPE', async () => {
    const html = Buffer.from('<!DOCTYPE html><html><body>xss</body></html>');
    const { err, fileExistsAfter } = await runMiddleware(html, 'text/html');
    expect(err).toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ATTACHMENT_INVALID_TYPE,
    });
    expect(fileExistsAfter).toBe(false);
  });

  it('rejects corrupt non-detectable bytes declared as image/jpeg with 422 ATTACHMENT_INVALID_TYPE', async () => {
    const corrupt = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0xca, 0xfe]);
    const { err, fileExistsAfter } = await runMiddleware(corrupt, 'image/jpeg');
    expect(err).toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.ATTACHMENT_INVALID_TYPE,
    });
    expect(fileExistsAfter).toBe(false);
  });
});
