/**
 * @file src/modules/attachments/middleware/index.ts
 * @description Attachments middleware barrel exports (Phase 9 Package D).
 */

export {
  uploadSingleFile,
  MULTER_FIELD_NAME,
  MULTER_TEMP_DIR,
} from './multer.config.js';
export { validateMagicByte } from './magic-byte.middleware.js';
export {
  requireAttachmentsEnabled,
  __setAttachmentsEnabledForTest,
} from './feature-flag.middleware.js';
export { attachmentRateLimit } from './rate-limit.middleware.js';
