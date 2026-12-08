import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  LocalStorageAdapter,
  isEnospc,
} from '../../../../src/modules/attachments/storage/index.js';
import { StorageError } from '../../../../src/modules/attachments/storage/storage.adapter.js';

describe('LocalStorageAdapter', () => {
  let adapter: LocalStorageAdapter;
  let basePath: string;

  beforeEach(async () => {
    basePath = path.join(os.tmpdir(), `fyp-attach-test-${randomUUID()}`);
    adapter = new LocalStorageAdapter(basePath);
  });

  afterEach(async () => {
    await fs.rm(basePath, { recursive: true, force: true });
  });

  describe('write() — happy path', () => {
    it('writes Buffer source, returns bytesWritten', async () => {
      const result = await adapter.write(
        'attachments/2026/12/test.txt',
        Readable.from([Buffer.from('hello')]),
      );
      expect(result.bytesWritten).toBe(5);
    });

    it('creates parent directories recursively', async () => {
      await adapter.write(
        'attachments/2026/12/uuid.pdf',
        Readable.from([Buffer.from('x')]),
      );
      const stat = await fs.stat(path.join(basePath, 'attachments/2026/12'));
      expect(stat.isDirectory()).toBe(true);
    });

    it('atomic write — no .part files remain after success', async () => {
      await adapter.write(
        'attachments/2026/12/test.txt',
        Readable.from([Buffer.from('data')]),
      );
      const incomingFiles = await fs.readdir(
        path.join(basePath, '.incoming'),
      ).catch(() => []);
      expect(incomingFiles).toHaveLength(0);
    });

    it('content matches input', async () => {
      const key = 'attachments/2026/12/test.txt';
      await adapter.write(key, Readable.from([Buffer.from('hello world')]));
      const content = await fs.readFile(path.join(basePath, key), 'utf-8');
      expect(content).toBe('hello world');
    });
  });

  describe('write() — UTF-8 byte counting (review Issue 2)', () => {
    it('counts UTF-8 bytes correctly for non-ASCII Buffer source', async () => {
      // 'नमस्ते' = 6 chars, 18 bytes UTF-8
      const buf = Buffer.from('नमस्ते', 'utf-8');
      expect(buf.length).toBe(18);
      const result = await adapter.write(
        'attachments/test.txt',
        Readable.from([buf]),
      );
      expect(result.bytesWritten).toBe(18);
    });

    it('counts UTF-8 bytes correctly for string chunks', async () => {
      // Readable.from(['नमस्ते']) yields string chunks
      const result = await adapter.write(
        'attachments/test.txt',
        Readable.from(['नमस्ते']),
      );
      expect(result.bytesWritten).toBe(18); // NOT 6
    });
  });

  describe('write() — empty stream (review Issue 7)', () => {
    it('accepts empty stream, creates zero-byte file, returns bytesWritten=0', async () => {
      const result = await adapter.write(
        'attachments/empty.txt',
        Readable.from([]),
      );
      expect(result.bytesWritten).toBe(0);
      const stat = await fs.stat(path.join(basePath, 'attachments/empty.txt'));
      expect(stat.size).toBe(0);
    });
  });

  describe('write() — erroring source stream (review Issue 6)', () => {
    it('cleans up temp file, no final file, throws StorageError', async () => {
      const erroringSource = new Readable({
        read() {
          this.destroy(new Error('source stream failure'));
        },
      });

      await expect(
        adapter.write('attachments/test.txt', erroringSource),
      ).rejects.toThrow(StorageError);

      // No .part files remain
      const incomingFiles = await fs.readdir(
        path.join(basePath, '.incoming'),
      ).catch(() => []);
      expect(incomingFiles).toHaveLength(0);

      // No final file created
      expect(await adapter.exists('attachments/test.txt')).toBe(false);
    });
  });

  describe('write() — path traversal (DEC-901c)', () => {
    it('rejects key with ../ traversal', async () => {
      await expect(
        adapter.write('../etc/passwd', Readable.from([Buffer.from('x')])),
      ).rejects.toMatchObject({ code: 'INVALID_STORAGE_KEY' });
    });

    it('rejects absolute path key', async () => {
      await expect(
        adapter.write('/etc/passwd', Readable.from([Buffer.from('x')])),
      ).rejects.toMatchObject({ code: 'INVALID_STORAGE_KEY' });
    });

    it('rejects deep traversal', async () => {
      await expect(
        adapter.write(
          'attachments/2026/12/../../../../etc/passwd',
          Readable.from([Buffer.from('x')]),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_STORAGE_KEY' });
    });

    it('rejects sibling-directory prefix trick (DEC-901c basePath + sep)', async () => {
      const siblingName = path.basename(basePath) + '-evil';
      await expect(
        adapter.write(
          `../${siblingName}/secret.txt`,
          Readable.from([Buffer.from('x')]),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_STORAGE_KEY' });
    });
  });

  describe('read() — happy path', () => {
    it('returns full content after write', async () => {
      const key = 'attachments/test.txt';
      await adapter.write(key, Readable.from([Buffer.from('hello')]));
      const chunks: Buffer[] = [];
      for await (const chunk of adapter.read(key)) {
        chunks.push(chunk as Buffer);
      }
      expect(Buffer.concat(chunks).toString()).toBe('hello');
    });

    it('missing file — stream emits error (not sync throw)', async () => {
      const stream = adapter.read('attachments/missing.txt');
      const sink = new Writable({
        write(_chunk, _enc, cb) {
          cb();
        },
      });
      await expect(pipeline(stream, sink)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });
  });

  describe('read() — path traversal', () => {
    it('rejects ../ traversal synchronously', () => {
      expect(() => adapter.read('../etc/passwd')).toThrow(
        expect.objectContaining({ code: 'INVALID_STORAGE_KEY' }),
      );
    });
  });

  describe('delete() — happy path + idempotent', () => {
    it('deletes existing file', async () => {
      await adapter.write('attachments/a.txt', Readable.from([Buffer.from('x')]));
      await adapter.delete('attachments/a.txt');
      expect(await adapter.exists('attachments/a.txt')).toBe(false);
    });

    it('idempotent on missing key (no throw)', async () => {
      await expect(adapter.delete('attachments/missing.txt')).resolves.toBeUndefined();
    });
  });

  describe('delete() — path traversal', () => {
    it('rejects ../ traversal', async () => {
      await expect(adapter.delete('../secret')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });
  });

  describe('exists()', () => {
    it('returns true for existing file', async () => {
      await adapter.write('attachments/a.txt', Readable.from([Buffer.from('x')]));
      expect(await adapter.exists('attachments/a.txt')).toBe(true);
    });

    it('returns false for missing file', async () => {
      expect(await adapter.exists('attachments/missing.txt')).toBe(false);
    });

    it('returns false for directory (review Issue 11)', async () => {
      await fs.mkdir(path.join(basePath, 'attachments/dir'), { recursive: true });
      expect(await adapter.exists('attachments/dir')).toBe(false);
    });

    it('rejects ../ traversal', async () => {
      await expect(adapter.exists('../x')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });
  });

  describe('getSignedUrl()', () => {
    it('returns null for local adapter', async () => {
      expect(await adapter.getSignedUrl('attachments/a.txt')).toBeNull();
    });
  });
});

describe('isEnospc (DEC-916 — review Issue 3)', () => {
  it('detects ENOSPC error code', () => {
    const err = new Error('disk full') as NodeJS.ErrnoException;
    err.code = 'ENOSPC';
    expect(isEnospc(err)).toBe(true);
  });

  it('returns false for other error codes', () => {
    const err = new Error('permission denied') as NodeJS.ErrnoException;
    err.code = 'EACCES';
    expect(isEnospc(err)).toBe(false);
  });

  it('returns false for plain Error without code', () => {
    expect(isEnospc(new Error('x'))).toBe(false);
  });

  it('returns false for null and non-Error', () => {
    expect(isEnospc(null)).toBe(false);
    expect(isEnospc('string')).toBe(false);
    expect(isEnospc(undefined)).toBe(false);
  });
});
