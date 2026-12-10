/**
 * @file tests/unit/attachments/cleanup/temp-cleanup.test.ts
 * @description Tests for F3 temp file cleanup processor (Phase 9 Package F).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { env } from '../../../../src/config/env.js';
import {
  TEMP_FILE_MAX_AGE_HOURS,
  processTempCleanup,
} from '../../../../src/modules/attachments/index.js';
import { MULTER_TEMP_DIR } from '../../../../src/modules/attachments/middleware/multer.config.js';
import { __resetStorageAdapterForTest } from '../../../../src/modules/attachments/storage/storage-factory.js';

describe('Attachments F3 — Temp Cleanup (Real Filesystem)', () => {
  const originalStoragePath = env.STORAGE_LOCAL_PATH;
  let tempBasePath: string;
  let createdMulterFiles: string[] = [];

  const oldMtime = () =>
    new Date(Date.now() - (TEMP_FILE_MAX_AGE_HOURS + 1) * 60 * 60 * 1000);

  beforeEach(async () => {
    createdMulterFiles = [];
    tempBasePath = path.join(os.tmpdir(), `fyp-att-f3-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    await fs.mkdir(MULTER_TEMP_DIR, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
  });

  afterEach(async () => {
    env.STORAGE_LOCAL_PATH = originalStoragePath; // Restore BEFORE any await
    __resetStorageAdapterForTest();
    for (const filePath of createdMulterFiles) {
      await fs.unlink(filePath).catch(() => {});
    }
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  it('deletes multer temp file older than 1 hour', async () => {
    const oldFile = path.join(MULTER_TEMP_DIR, `stale-${randomUUID()}.tmp`);
    createdMulterFiles.push(oldFile);
    await fs.writeFile(oldFile, 'aborted-upload');
    const oldDate = oldMtime();
    await fs.utimes(oldFile, oldDate, oldDate);

    const res = await processTempCleanup();
    expect(res.multerDeleted).toBeGreaterThanOrEqual(1);
    await expect(fs.stat(oldFile)).rejects.toThrow();
  });

  it('keeps fresh multer temp file younger than 1 hour', async () => {
    const freshFile = path.join(MULTER_TEMP_DIR, `fresh-${randomUUID()}.tmp`);
    createdMulterFiles.push(freshFile);
    await fs.writeFile(freshFile, 'in-flight-upload');

    await processTempCleanup();
    const stat = await fs.stat(freshFile);
    expect(stat.isFile()).toBe(true);
  });

  it('deletes storage .incoming/*.part file older than 1 hour', async () => {
    const incomingDir = path.join(tempBasePath, '.incoming');
    await fs.mkdir(incomingDir, { recursive: true });
    const oldPart = path.join(incomingDir, `${randomUUID()}.part`);
    await fs.writeFile(oldPart, 'partial-stream');
    const oldDate = oldMtime();
    await fs.utimes(oldPart, oldDate, oldDate);

    const res = await processTempCleanup();
    expect(res.incomingDeleted).toBe(1);
    await expect(fs.stat(oldPart)).rejects.toThrow();
  });

  it('skips files inside .incoming/ not ending in .part', async () => {
    const incomingDir = path.join(tempBasePath, '.incoming');
    await fs.mkdir(incomingDir, { recursive: true });
    const otherFile = path.join(incomingDir, 'marker.txt');
    await fs.writeFile(otherFile, 'marker');
    const oldDate = oldMtime();
    await fs.utimes(otherFile, oldDate, oldDate);

    const res = await processTempCleanup();
    expect(res.incomingDeleted).toBe(0);
    const stat = await fs.stat(otherFile);
    expect(stat.isFile()).toBe(true);
  });

  it('returns zero counts when temp directories are empty of stale files', async () => {
    const incomingDir = path.join(tempBasePath, '.incoming');
    await fs.mkdir(incomingDir, { recursive: true });

    const res = await processTempCleanup();
    expect(res.incomingDeleted).toBe(0);
    expect(res.multerDeleted).toBeGreaterThanOrEqual(0);
  });

  it('tolerates missing .incoming/ directory without throwing', async () => {
    const res = await processTempCleanup();
    expect(res.incomingDeleted).toBe(0);
  });
});
