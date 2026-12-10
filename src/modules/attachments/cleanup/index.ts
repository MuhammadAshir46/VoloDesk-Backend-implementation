/**
 * @file src/modules/attachments/cleanup/index.ts
 * @description Cleanup module exports (Phase 9 Package F).
 */

export {
  processOrphanScan,
  processTempCleanup,
  processSoftDeletePurge,
  startAttachmentsCleanupWorker,
  stopAttachmentsCleanupWorker,
  __setCleanupWorkersForceStartForTest,
} from './attachments.cleanup.js';
