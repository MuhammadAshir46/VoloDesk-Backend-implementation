/**
 * @file src/modules/attachments/attachments.routes.ts
 * @description Express routes for attachments (Phase 9 Package D).
 */

import { Router } from 'express';
import { authenticate } from '../../core/middleware/authenticate.js';
import { authorize } from '../../core/middleware/authorize.js';
import { validate } from '../../core/middleware/validate.js';
import {
  attachmentIdParamSchema,
  taskAttachmentsParentSchema,
  commentAttachmentsParentSchema,
  listAttachmentsQuerySchema,
} from './attachments.validation.js';
import {
  requireAttachmentsEnabled,
  attachmentRateLimit,
  uploadSingleFile,
  validateMagicByte,
} from './middleware/index.js';
import {
  uploadTask,
  uploadComment,
  listTask,
  listComment,
  download,
  preview,
  remove,
  restore,
} from './attachments.controller.js';

/**
 * KNOWN GAP (D10 fix — tracked for Package H):
 * DEC-912 lists `GET /attachments/:id` (metadata-only) as a frozen endpoint.
 * Package C does not expose `getAttachmentMetadata()` — only
 * `getAttachmentForDownload()` which returns { attachment, readStream }.
 * Adding metadata-only would require leaking an fd OR reopening frozen Package C.
 * Clients use list endpoints for metadata; single-attachment metadata via
 * download/preview response headers if needed.
 * Package H will amend DEC-912 to remove this endpoint.
 *
 * IMPLEMENTED: 8 of 9 DEC-912 endpoints.
 * DEFERRED: GET /attachments/:id (metadata-only).
 *
 * KNOWN LIMITATION (A0.8 — Phase 13 fix):
 * src/core/middleware/errorHandler.ts does NOT check res.headersSent before
 * attempting to write an error response. Streaming endpoints must guard with
 * `if (!res.headersSent) next(err)` at the controller level (see download/preview).
 * Phase 13 will add defensive res.headersSent check to errorHandler.
 */
export const attachmentsRouter = Router();

attachmentsRouter.use(authenticate);
attachmentsRouter.use(
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
);
attachmentsRouter.use(requireAttachmentsEnabled);

// UPLOAD: task-scoped
attachmentsRouter.post(
  '/tasks/:taskId/attachments',
  validate({ params: taskAttachmentsParentSchema }),
  attachmentRateLimit,
  uploadSingleFile,
  validateMagicByte,
  uploadTask,
);

// UPLOAD: comment-scoped
attachmentsRouter.post(
  '/comments/:commentId/attachments',
  validate({ params: commentAttachmentsParentSchema }),
  attachmentRateLimit,
  uploadSingleFile,
  validateMagicByte,
  uploadComment,
);

// LIST: task-scoped
attachmentsRouter.get(
  '/tasks/:taskId/attachments',
  validate({ params: taskAttachmentsParentSchema, query: listAttachmentsQuerySchema }),
  listTask,
);

// LIST: comment-scoped
attachmentsRouter.get(
  '/comments/:commentId/attachments',
  validate({ params: commentAttachmentsParentSchema, query: listAttachmentsQuerySchema }),
  listComment,
);

// DOWNLOAD (static sub-path)
attachmentsRouter.get(
  '/attachments/:id/download',
  validate({ params: attachmentIdParamSchema }),
  download,
);

// PREVIEW (static sub-path)
attachmentsRouter.get(
  '/attachments/:id/preview',
  validate({ params: attachmentIdParamSchema }),
  preview,
);

// RESTORE (static sub-path)
attachmentsRouter.post(
  '/attachments/:id/restore',
  validate({ params: attachmentIdParamSchema }),
  restore,
);

// DELETE (param-only, registered last)
attachmentsRouter.delete(
  '/attachments/:id',
  validate({ params: attachmentIdParamSchema }),
  remove,
);
