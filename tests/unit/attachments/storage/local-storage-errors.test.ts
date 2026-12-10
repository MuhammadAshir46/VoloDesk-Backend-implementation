/**
 * @file tests/unit/attachments/storage/local-storage-errors.test.ts
 * @description Targeted branch coverage tests for LocalStorageAdapter error paths
 * (ENOSPC, non-ENOENT delete/exists errors) to satisfy >=95% line and >=90% branch thresholds.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { LocalStorageAdapter } from '../../../../src/modules/attachments/storage/local-storage.adapter.js';
import { StorageError } from '../../../../src/modules/attachments/storage/storage.adapter.js';

describe('LocalStorageAdapter — Error branch coverage', () => {
  let adapter: LocalStorageAdapter;
  let basePath: string;

  beforeEach(async () => {
    basePath = path.join(os.tmpdir(), `fyp-attach-err-${randomUUID()}`);
    await fs.mkdir(basePath, { recursive: true });
    adapter = new LocalStorageAdapter(basePath);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(basePath, { recursive: true, force: true });
  });

  it('write() maps ENOSPC during rename to StorageError INSUFFICIENT_STORAGE and cleans up temp file', async () => {
    const enospcErr = Object.assign(new Error('No space left on device'), { code: 'ENOSPC' });
    const renameSpy = vi.spyOn(fs, 'rename').mockRejectedValueOnce(enospcErr);

    try {
      await expect(
        adapter.write('attachments/2026/12/full.txt', Readable.from([Buffer.from('data')])),
      ).rejects.toMatchObject({
        name: 'StorageError',
        code: 'INSUFFICIENT_STORAGE',
      });

      const incoming = await fs.readdir(path.join(basePath, '.incoming')).catch(() => []);
      expect(incoming).toHaveLength(0);
    } finally {
      renameSpy.mockRestore();
    }
  });

  it('delete() wraps non-ENOENT error (e.g., EISDIR on directory target) as StorageError STORAGE_ERROR', async () => {
    await fs.mkdir(path.join(basePath, 'attachments/not-a-file'), { recursive: true });

    let caught: unknown = null;
    try {
      await adapter.delete('attachments/not-a-file');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(StorageError);
    expect((caught as StorageError).code).toBe('STORAGE_ERROR');
  });

  it('exists() wraps non-ENOENT error (e.g., EACCES) as StorageError STORAGE_ERROR', async () => {
    // Package B Review Issue 11 changed exists() to use fs.stat (not fs.access)
    // to reject directories (stat.isFile() === false). Mock fs.stat accordingly.
    const statSpy = vi
      .spyOn(fs, 'stat')
      .mockRejectedValueOnce(
        Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
      );

    try {
      let caught: unknown = null;
      try {
        await adapter.exists('attachments/any-file.txt');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(StorageError);
      expect((caught as StorageError).code).toBe('STORAGE_ERROR');
    } finally {
      statSpy.mockRestore();
    }
  });
});
