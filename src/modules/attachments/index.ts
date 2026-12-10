/**
 * @file src/modules/attachments/index.ts
 * @description Public surface (Package A — foundation only).
 */

export {
  ATTACHMENT_MAX_BYTES,
  ALLOWED_MIME_TYPES,
  PREVIEWABLE_MIME_TYPES,
  PROJECT_STORAGE_QUOTA_BYTES,
  ATTACHMENT_MAX_PER_PARENT,
  ATTACHMENT_RATE_LIMIT_PER_MIN,
  ATTACHMENT_DAILY_CAP_PER_USER,
  ORPHAN_GRACE_PERIOD_HOURS,
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
  TEMP_FILE_MAX_AGE_HOURS,
  type AllowedMimeType,
  type PreviewableMimeType,
} from './attachments.constants.js';

export type {
  AttachmentDTO,
  AttachmentListDTO,
  ListAttachmentsFilters,
  RestoreAttachmentResult,
  UploadAttachmentInput,
} from './attachments.types.js';

export {
  attachmentIdParamSchema,
  taskAttachmentsParentSchema,
  commentAttachmentsParentSchema,
  listAttachmentsQuerySchema,
  uploadMimeTypeSchema,
  sanitizeFilename,
} from './attachments.validation.js';

export { toAttachmentDTO, toAttachmentListDTO } from './attachments.mapper.js';

// Package B — storage abstraction
export { StorageError, type StorageAdapter } from './storage/storage.adapter.js';
export { LocalStorageAdapter, isEnospc } from './storage/local-storage.adapter.js';
export { generateStorageKey } from './storage/storage-key.js';
export { getStorageAdapter } from './storage/storage-factory.js';

// Package C — repository + service
export * as attachmentsRepository from './attachments.repository.js';
export {
  uploadAttachment,
  getAttachmentForDownload,
  getAttachmentForPreview,
  listAttachments,
  deleteAttachment,
  restoreAttachment,
} from './attachments.service.js';

// Package D — router (for v1.ts mount only)
export { attachmentsRouter } from './attachments.routes.js';

// Package F — cleanup workers
export {
  processOrphanScan,
  processTempCleanup,
  processSoftDeletePurge,
  startAttachmentsCleanupWorker,
  stopAttachmentsCleanupWorker,
} from './cleanup/index.js';
// NOTE: __setCleanupWorkersForceStartForTest NOT exported — internal test hook only
