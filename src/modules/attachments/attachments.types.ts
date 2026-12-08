/**
 * @file src/modules/attachments/attachments.types.ts
 * @description Public types and DTOs (Phase 9).
 */

import type { AllowedMimeType } from './attachments.constants.js';

/**
 * Public attachment DTO.
 * - storageKey deliberately omitted (internal path, info disclosure)
 * - uploadedBy NON-NULL (Issue 1 fix: schema is non-null + Cascade, so
 *   attachments never survive uploader deletion — row is removed)
 */
export interface AttachmentDTO {
  id: string;
  taskId: string | null;
  commentId: string | null;
  mimeType: string;
  fileSize: string; // BigInt -> decimal string (JSON-safe)
  originalFilename: string;
  uploadedBy: string; // NON-NULL (Issue 1)
  createdAt: string; // ISO-8601
  deletedAt: string | null; // ISO-8601 or null
  deletedBy: string | null; // NULL if not deleted, or if deleter was deleted
}

export interface AttachmentListDTO {
  rows: AttachmentDTO[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface ListAttachmentsFilters {
  page: number;
  limit: number;
  q?: string; // filename search (DEC-919)
  includeDeleted?: boolean; // DEC-924: requires uploader/Manager/Admin
}

export interface RestoreAttachmentResult {
  restored: boolean;
  attachment: AttachmentDTO;
}

/**
 * Upload input consumed by Package C service.
 * XOR: exactly one of taskId/commentId non-null.
 *
 * NOTE (review Issue 16): fileSize is `bigint`. Multer/busboy returns `number`
 * for files within limits. Package C service converts: `BigInt(multerFile.size)`.
 */
export interface UploadAttachmentInput {
  taskId?: string;
  commentId?: string;
  originalFilename: string;
  mimeType: AllowedMimeType;
  fileSize: bigint;
  storageKey: string;
  uploadedBy: string;
}
