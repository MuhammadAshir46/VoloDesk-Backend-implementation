/**
 * @file src/modules/attachments/storage/local-storage.adapter.ts
 * @description Filesystem-backed StorageAdapter.
 *
 * Sub-decisions:
 * - DEC-901b: Atomic write via .incoming/ + fs.rename()
 * - DEC-901c: Path traversal = path.resolve + startsWith(basePath + sep)
 * - DEC-901d: Temp file cleanup on error via try/finally
 * - DEC-916: ENOSPC -> StorageError('INSUFFICIENT_STORAGE')
 */

import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StorageError, type StorageAdapter } from './storage.adapter.js';

const INCOMING_DIR = '.incoming';

/**
 * Detect ENOSPC (disk full) error (DEC-916). Exported for unit testing
 * (review Issue 3 — DEC-916 must be verifiable).
 */
export function isEnospc(err: unknown): boolean {
  return err instanceof Error && (err as NodeJS.ErrnoException).code === 'ENOSPC';
}

export class LocalStorageAdapter implements StorageAdapter {
  private readonly basePath: string;
  private readonly incomingPath: string;

  constructor(basePath: string) {
    this.basePath = path.resolve(basePath);
    this.incomingPath = path.join(this.basePath, INCOMING_DIR);
  }

  /**
   * Resolve full path from key, rejecting traversal attempts (DEC-901c).
   *
   * SECURITY NOTE: Symlink escape protection is NOT implemented.
   * Assumes storage directory is application-controlled and not
   * attacker-writable. For production hardening (Phase 13), add O_NOFOLLOW
   * or realpath post-check (review Issue 5).
   */
  private resolveSafe(key: string): string {
    // Reject absolute paths upfront
    if (path.isAbsolute(key)) {
      throw new StorageError(
        `Absolute storage keys not allowed: ${key}`,
        'INVALID_STORAGE_KEY',
      );
    }
    const full = path.resolve(this.basePath, key);
    // Must start with basePath + separator (rejects sibling-dir prefix match)
    if (full !== this.basePath && !full.startsWith(this.basePath + path.sep)) {
      throw new StorageError(
        `Storage key escapes base path: ${key}`,
        'INVALID_STORAGE_KEY',
      );
    }
    return full;
  }

  async write(key: string, source: Readable): Promise<{ bytesWritten: number }> {
    const finalPath = this.resolveSafe(key);
    const finalDir = path.dirname(finalPath);
    const tempPath = path.join(this.incomingPath, `${randomUUID()}.part`);

    // Ensure parent directories exist
    await fs.mkdir(finalDir, { recursive: true });
    await fs.mkdir(this.incomingPath, { recursive: true });

    let bytesWritten = 0;
    /**
     * Byte counter — MUST handle both Buffer and string chunks.
     * String chunks occur when caller uses `Readable.from(['text'])`.
     * `chunk.length` on a string counts CHARS, not bytes — wrong for UTF-8
     * multibyte (e.g., 'नमस्ते' = 6 chars, 18 bytes). Convert to Buffer first.
     */
    const counter = new Transform({
      transform(chunk: Buffer | string, enc, cb) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc);
        bytesWritten += buf.length;
        cb(null, buf); // always emit Buffer downstream
      },
    });

    try {
      await pipeline(source, counter, createWriteStream(tempPath, { flags: 'wx' }));
      await fs.rename(tempPath, finalPath);
      return { bytesWritten };
    } catch (err) {
      // DEC-901d: cleanup temp file on any failure (best-effort)
      try {
        await fs.unlink(tempPath);
      } catch {
        // ignore cleanup errors
      }
      if (isEnospc(err)) {
        throw new StorageError(
          'Insufficient storage space',
          'INSUFFICIENT_STORAGE',
          { cause: err },
        );
      }
      throw new StorageError(
        `Failed to write storage key ${key}`,
        'STORAGE_ERROR',
        { cause: err },
      );
    }
  }

  read(key: string): ReadStream {
    const fullPath = this.resolveSafe(key);
    return createReadStream(fullPath);
  }

  async delete(key: string): Promise<void> {
    const fullPath = this.resolveSafe(key);
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return; // idempotent
      throw new StorageError(
        `Failed to delete storage key ${key}`,
        'STORAGE_ERROR',
        { cause: err },
      );
    }
  }

  async exists(key: string): Promise<boolean> {
    const fullPath = this.resolveSafe(key);
    try {
      const stat = await fs.stat(fullPath);
      return stat.isFile(); // reject directories (review Issue 11)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return false;
      throw new StorageError(
        `Failed to check storage key ${key}`,
        'STORAGE_ERROR',
        { cause: err },
      );
    }
  }

  async getSignedUrl(_key: string): Promise<string | null> {
    // Local storage has no external URL — caller streams through backend
    return null;
  }
}
