/**
 * @file tests/unit/attachments/magic-byte-security.test.ts
 * @description Verify Package D's validateMagicByte middleware prevents
 * MIME spoofing (DEC-902, Fix G1). Tests the ACTUAL layer where magic-byte
 * sniffing occurs — Package C's uploadAttachment() only checks whitelist strings.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { validateMagicByte } from '../../../src/modules/attachments/middleware/magic-byte.middleware.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';

const MAGIC = {
  pdf: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),
  png: Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xde,
  ]),
  jpeg: Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
    0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
  ]),
  html: Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>', 'utf-8'),
  svg: Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf-8'),
  plain: Buffer.from('Hello, this is plain text.', 'utf-8'),
};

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

describe('Attachments — validateMagicByte middleware security (DEC-902, Fix G1)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = path.join(os.tmpdir(), `fyp-att-g-mb-${randomUUID()}`);
    await fs.mkdir(tmpDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function runMagicByteCheck(
    fileBuffer: Buffer,
    declaredMime: string,
    originalName: string,
  ): Promise<{ err: unknown; tmpFile: string; fileExistsAfter: boolean }> {
    const tmpFile = path.join(tmpDir, `${randomUUID()}-${originalName.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
    await fs.writeFile(tmpFile, fileBuffer);

    const req = {
      file: {
        path: tmpFile,
        mimetype: declaredMime,
        originalname: originalName,
        size: fileBuffer.length,
      } as Express.Multer.File,
    } as unknown as Request;

    let err: unknown = null;
    const next = ((e?: unknown) => {
      if (e) err = e;
    }) as NextFunction;

    await validateMagicByte(req, {} as Response, next);
    const fileExistsAfter = await fs
      .access(tmpFile)
      .then(() => true)
      .catch(() => false);

    return { err, tmpFile, fileExistsAfter };
  }

  it('accepts PDF with correct magic bytes (%PDF-)', async () => {
    const { err } = await runMagicByteCheck(MAGIC.pdf, 'application/pdf', 'ok.pdf');
    expect(err).toBeNull();
  });

  it('accepts PNG with correct magic bytes (\\x89PNG)', async () => {
    const { err } = await runMagicByteCheck(MAGIC.png, 'image/png', 'ok.png');
    expect(err).toBeNull();
  });

  it('accepts JPEG with correct magic bytes (\\xFF\\xD8\\xFF\\xE0)', async () => {
    const { err } = await runMagicByteCheck(MAGIC.jpeg, 'image/jpeg', 'ok.jpg');
    expect(err).toBeNull();
  });

  it('accepts text/plain (no magic bytes -> falls through)', async () => {
    const { err } = await runMagicByteCheck(MAGIC.plain, 'text/plain', 'notes.txt');
    expect(err).toBeNull();
  });

  it('rejects HTML payload declared as image/png (spoofing attack)', async () => {
    const { err } = await runMagicByteCheck(
      Buffer.concat([MAGIC.html, Buffer.alloc(100)]),
      'image/png',
      'evil.png',
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toMatch(
      /ATTACHMENT_MIME_MISMATCH|ATTACHMENT_INVALID_TYPE/,
    );
  });

  it('rejects SVG payload declared as image/png (XSS vector)', async () => {
    const { err } = await runMagicByteCheck(
      Buffer.concat([MAGIC.svg, Buffer.alloc(100)]),
      'image/png',
      'evil.png',
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toMatch(
      /ATTACHMENT_MIME_MISMATCH|ATTACHMENT_INVALID_TYPE/,
    );
  });

  it('rejects PNG payload declared as application/pdf (wrong pairing)', async () => {
    const { err } = await runMagicByteCheck(MAGIC.png, 'application/pdf', 'evil.pdf');
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe(ERROR_CODES.ATTACHMENT_MIME_MISMATCH);
  });

  it('rejects DOCX zip container declared as application/pdf', async () => {
    const docxZip = makeMinimalOoxmlZip('word/document.xml');
    const { err } = await runMagicByteCheck(docxZip, 'application/pdf', 'evil.pdf');
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe(ERROR_CODES.ATTACHMENT_MIME_MISMATCH);
  });

  it('rejects short file (<4 bytes, cannot sniff)', async () => {
    const { err } = await runMagicByteCheck(
      Buffer.from([0x00, 0x01, 0x02]),
      'image/png',
      'tiny.png',
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe(ERROR_CODES.ATTACHMENT_INVALID_TYPE);
  });

  it('rejects corrupted file bytes', async () => {
    const { err } = await runMagicByteCheck(
      Buffer.from([0xde, 0xad, 0xbe, 0xef, 0xca, 0xfe, 0xba, 0xbe]),
      'image/jpeg',
      'corrupt.jpg',
    );
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe(ERROR_CODES.ATTACHMENT_INVALID_TYPE);
  });

  it('accepts OOXML DOCX (PK zip + word/document.xml entry)', async () => {
    const docx = makeMinimalOoxmlZip('word/document.xml');
    const { err } = await runMagicByteCheck(
      docx,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'report.docx',
    );
    expect(err).toBeNull();
  });

  it('accepts OOXML XLSX (PK zip + xl/workbook.xml entry)', async () => {
    const xlsx = makeMinimalOoxmlZip('xl/workbook.xml');
    const { err } = await runMagicByteCheck(
      xlsx,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'budget.xlsx',
    );
    expect(err).toBeNull();
  });

  it('rejects with ATTACHMENT_INVALID_TYPE when detected MIME (ZIP) not in whitelist and declared unsupported', async () => {
    const rawZip = makeMinimalOoxmlZip('payload.exe');
    const { err } = await runMagicByteCheck(rawZip, 'application/zip', 'archive.zip');
    expect(err).toBeInstanceOf(Error);
    expect((err as { code?: string }).code).toBe(ERROR_CODES.ATTACHMENT_INVALID_TYPE);
  });

  it('does not modify original file bytes (sniffing is read-only)', async () => {
    const payload = Buffer.concat([MAGIC.pdf, Buffer.from('immutable body content')]);
    const beforeHash = crypto.createHash('sha256').update(payload).digest('hex');

    const { err, tmpFile } = await runMagicByteCheck(payload, 'application/pdf', 'ro.pdf');
    expect(err).toBeNull();

    const afterContent = await fs.readFile(tmpFile);
    const afterHash = crypto.createHash('sha256').update(afterContent).digest('hex');
    expect(afterHash).toBe(beforeHash);
  });

  it('unlinks temp file immediately on rejection (no temp file leak)', async () => {
    const { err, fileExistsAfter } = await runMagicByteCheck(
      MAGIC.png,
      'application/pdf',
      'leak-check.pdf',
    );
    expect(err).toBeInstanceOf(Error);
    expect(fileExistsAfter).toBe(false);
  });
});
