/**
 * @file src/modules/attachments/attachments.constants.ts
 * @description Attachment-module-specific constants (Phase 9 Package A).
 * NOT in config/policy.ts (frozen from Phase 0). Module-local.
 *
 * Values mirror APP_CONSTANTS from src/config/policy.ts (Phase 0).
 * Module-scoped exports for attachments use-case; single source of truth
 * remains policy.ts. If Phase 0 values change, this file must be updated too.
 */

/** Maximum size per file (10 MB per SRS CA-10). */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Allowed MIME whitelist (SRS CA-10).
 * SVG, HTML, script-executable types EXCLUDED (XSS prevention).
 */
export const ALLOWED_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
] as const);

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

/**
 * MIME types safe for inline preview (DEC-920). Subset of ALLOWED_MIME_TYPES.
 *
 * WARNING (review Issue 3): `text/plain` inline preview requires strict
 * `X-Content-Type-Options: nosniff` + `Content-Security-Policy: default-src
 * 'none'; sandbox` headers — enforced in Package D per DEC-910. Failure to
 * enforce -> XSS via content sniffing (browser misidentifies text as HTML).
 */
export const PREVIEWABLE_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
] as const);

export type PreviewableMimeType = (typeof PREVIEWABLE_MIME_TYPES)[number];

/**
 * Per-project storage quota (DEC-918). 1 GB.
 *
 * NOTE (review Issue 2): Enforcement in Package C requires join
 * (attachments -> tasks/comments -> projects). SUM(file_size) at FYP scale
 * (<10k attachments/project) is acceptable (~10ms). Optimization tracked
 * for Phase 13 (denormalized project_id or cached aggregate).
 */
export const PROJECT_STORAGE_QUOTA_BYTES = 1_073_741_824;

/**
 * Maximum attachments per parent (task OR comment). Issue 9: renamed from
 * ATTACHMENT_MAX_PER_TASK for consistency (unified parent limit).
 */
export const ATTACHMENT_MAX_PER_PARENT = 20;

/** Per-minute upload rate limit per user (DEC-918 burst). Package D enforces. */
export const ATTACHMENT_RATE_LIMIT_PER_MIN = 30;

/** Daily upload cap per user (DEC-918 sustained). Package C service enforces. */
export const ATTACHMENT_DAILY_CAP_PER_USER = 100;

/** Orphan scan grace period (hours). Package F F2 enforces. */
export const ORPHAN_GRACE_PERIOD_HOURS = 24;

/** Soft-delete restore window (days). Package F F4 purge job. */
export const SOFT_DELETE_RESTORE_WINDOW_DAYS = 30;

/** Temp file max age (hours). Package F F3 cleanup job. */
export const TEMP_FILE_MAX_AGE_HOURS = 1;
