/**
 * @file src/modules/attachments/storage/storage.adapter.ts
 * @description Storage abstraction for Phase 9 (DEC-901 frozen interface).
 * HTTP-agnostic, DB-agnostic. Caller (Package C/D) handles backpressure and
 * disconnect cleanup.
 *
 * Sub-decisions (DEC-901a-e) documented in local-storage.adapter.ts and
 * storage-key.ts / storage-factory.ts.
 */

import type { Readable } from 'node:stream';

/**
 * Internal storage error. Package C/D catch this and map to HTTP AppError
 * with corresponding ERROR_CODES (ATTACHMENT_STORAGE_ERROR,
 * ATTACHMENT_INSUFFICIENT_STORAGE, etc.). Never exposed to HTTP clients.
 */
export class StorageError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'STORAGE_ERROR'
      | 'INSUFFICIENT_STORAGE'
      | 'INVALID_STORAGE_KEY'
      | 'NOT_FOUND', // Reserved for S3 adapter (Phase 13) — getObject throws NotFound
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'StorageError';
  }
}

/**
 * Storage adapter contract. Frozen by DEC-901.
 * S3StorageAdapter (Phase 13) MUST implement this same interface.
 */
export interface StorageAdapter {
  /**
   * Write bytes from `source` stream to storage at `key`.
   * Atomic — either fully succeeds or leaves no partial file (DEC-901b).
   *
   * @throws {StorageError} code='INSUFFICIENT_STORAGE' on ENOSPC (DEC-916)
   * @throws {StorageError} code='INVALID_STORAGE_KEY' on path traversal (DEC-901c)
   * @throws {StorageError} code='STORAGE_ERROR' on other I/O errors
   */
  write(key: string, source: Readable): Promise<{ bytesWritten: number }>;

  /**
   * Read file as a stream. Does NOT throw synchronously on missing file —
   * the returned stream emits 'error' event during consumption.
   *
   * Caller MUST use `stream/promises.pipeline()` and `req.on('close')`
   * to handle backpressure and client disconnects (DEC-910).
   *
   * @throws {StorageError} code='INVALID_STORAGE_KEY' synchronously on traversal
   */
  read(key: string): Readable;

  /**
   * Delete file at `key`. Idempotent — no error if file missing.
   *
   * @throws {StorageError} code='INVALID_STORAGE_KEY' on traversal
   * @throws {StorageError} code='STORAGE_ERROR' on I/O errors other than ENOENT
   */
  delete(key: string): Promise<void>;

  /**
   * Check if file exists. Returns `false` for directories (only regular files).
   *
   * @throws {StorageError} code='INVALID_STORAGE_KEY' on traversal
   */
  exists(key: string): Promise<boolean>;

  /**
   * Get a signed URL for direct access (S3) or `null` (local).
   * Package D uses null as signal to stream through backend.
   */
  getSignedUrl(key: string): Promise<string | null>;
}
