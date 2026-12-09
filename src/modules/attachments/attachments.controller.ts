/**
 * @file src/modules/attachments/attachments.controller.ts
 * @description HTTP request handlers for attachments (Phase 9 Package D).
 * ZERO business logic — delegates exclusively to Package C service layer.
 */

import { createReadStream, promises as fs } from 'node:fs';
import type { Request, Response, NextFunction } from 'express';
import { pipeline } from 'node:stream/promises';
import { logger } from '../../core/logger/index.js';
import { ValidationError } from '../../core/errors/AppError.js';
import { sendSuccess, sendPaginated } from '../../core/responses/index.js';
import {
  uploadAttachment,
  getAttachmentForDownload,
  getAttachmentForPreview,
  listAttachments,
  deleteAttachment,
  restoreAttachment,
  sanitizeFilename,
  type AllowedMimeType,
  type ListAttachmentsFilters,
} from './index.js';

type UploadFile = Express.Multer.File;

function getFile(req: Request): UploadFile {
  const file = (req as Request & { file?: UploadFile }).file;
  if (!file) throw new ValidationError('No file uploaded');
  return file;
}

// ─── UPLOAD: task-scoped ──────────────────────────────────────────────
export async function uploadTask(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  let file: UploadFile | undefined;
  try {
    file = getFile(req);
    const dto = await uploadAttachment({
      parent: { taskId: req.params.taskId as string },
      originalFilename: sanitizeFilename(file.originalname),
      // D3 fix: normalize MIME case
      mimeType: file.mimetype.toLowerCase().trim() as AllowedMimeType,
      fileSize: BigInt(file.size),
      source: createReadStream(file.path),
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
      correlationId: req.correlationId,
    });
    sendSuccess(res, dto, 201);
  } catch (err) {
    next(err);
  } finally {
    if (file?.path) {
      await fs.unlink(file.path).catch(() => {});
    }
  }
}

// ─── UPLOAD: comment-scoped ───────────────────────────────────────────
export async function uploadComment(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  let file: UploadFile | undefined;
  try {
    file = getFile(req);
    const dto = await uploadAttachment({
      parent: { commentId: req.params.commentId as string },
      originalFilename: sanitizeFilename(file.originalname),
      // D3 fix: normalize MIME case
      mimeType: file.mimetype.toLowerCase().trim() as AllowedMimeType,
      fileSize: BigInt(file.size),
      source: createReadStream(file.path),
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
      correlationId: req.correlationId,
    });
    sendSuccess(res, dto, 201);
  } catch (err) {
    next(err);
  } finally {
    if (file?.path) {
      await fs.unlink(file.path).catch(() => {});
    }
  }
}

// ─── LIST: task-scoped (D11 TRANSFORMS) ───────────────────────────────
export async function listTask(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // D11 (A0.13 = TRANSFORMS): validate middleware assigns parsed output to req.query
    const filters = req.query as unknown as ListAttachmentsFilters;
    const result = await listAttachments({
      parent: { taskId: req.params.taskId as string },
      filters,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
    });
    sendPaginated(res, result.rows, result.meta);
  } catch (err) {
    next(err);
  }
}

// ─── LIST: comment-scoped (D11 TRANSFORMS) ────────────────────────────
export async function listComment(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // D11 (A0.13 = TRANSFORMS): validate middleware assigns parsed output to req.query
    const filters = req.query as unknown as ListAttachmentsFilters;
    const result = await listAttachments({
      parent: { commentId: req.params.commentId as string },
      filters,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
    });
    sendPaginated(res, result.rows, result.meta);
  } catch (err) {
    next(err);
  }
}

// ─── DOWNLOAD (streaming, D4 + D8 fixes) ─────────────────────────────
export async function download(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { attachment, readStream } = await getAttachmentForDownload({
      id: req.params.id as string,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
    });

    // D4 fix: pre-check disconnect race — client may have closed during service call
    if (req.destroyed || res.writableEnded) {
      readStream.destroy();
      return;
    }

    const encoded = encodeURIComponent(attachment.originalFilename);
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encoded}"; filename*=UTF-8''${encoded}`,
    );
    /**
     * KNOWN LIMITATION (D8 fix):
     * Content-Length is from DB (attachment.fileSize), not actual file size on disk.
     * If storage file is corrupted/truncated/oversized, browser may hang or error
     * mid-download. Mitigation: F2 orphan scan + F4 purge maintain DB-storage
     * consistency. Phase 13: add StorageAdapter.stat() for pre-stream validation.
     */
    res.setHeader('Content-Length', attachment.fileSize);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'none');
    res.setHeader('Cache-Control', 'no-store');

    let clientClosed = false;
    req.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        readStream.destroy();
      }
    });

    try {
      await pipeline(readStream, res);
    } catch (err) {
      if (clientClosed) {
        logger.info({ attachmentId: attachment.id }, 'Download interrupted by client');
        return;
      }
      logger.error({ err, attachmentId: attachment.id }, 'Download stream failed');
      if (!res.headersSent) next(err);
    }
  } catch (err) {
    next(err);
  }
}

// ─── PREVIEW (streaming, D4 + D7 + D8 fixes) ─────────────────────────
export async function preview(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { attachment, readStream } = await getAttachmentForPreview({
      id: req.params.id as string,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
    });

    // D4 fix: pre-check disconnect
    if (req.destroyed || res.writableEnded) {
      readStream.destroy();
      return;
    }

    const encoded = encodeURIComponent(attachment.originalFilename);
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encoded}"; filename*=UTF-8''${encoded}`,
    );
    // D8 fix: Content-Length documented limitation (same as download)
    res.setHeader('Content-Length', attachment.fileSize);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    // D7 fix: reduced cache from 300s to 60s (minimize info leak after delete)
    res.setHeader('Cache-Control', 'private, max-age=60');

    if (attachment.mimeType === 'text/plain') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    }

    let clientClosed = false;
    req.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        readStream.destroy();
      }
    });

    try {
      await pipeline(readStream, res);
    } catch (err) {
      if (clientClosed) {
        logger.info({ attachmentId: attachment.id }, 'Preview interrupted by client');
        return;
      }
      logger.error({ err, attachmentId: attachment.id }, 'Preview stream failed');
      if (!res.headersSent) next(err);
    }
  } catch (err) {
    next(err);
  }
}

// ─── DELETE (D5 fix: 204) ────────────────────────────────────────────
export async function remove(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    await deleteAttachment({
      id: req.params.id as string,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
      correlationId: req.correlationId,
    });
    // D5 fix: 204 No Content (was 200)
    sendSuccess(res, null, 204);
  } catch (err) {
    next(err);
  }
}

// ─── RESTORE ─────────────────────────────────────────────────────────
export async function restore(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const result = await restoreAttachment({
      id: req.params.id as string,
      actorId: req.user!.id,
      actorGlobalRole: req.user!.globalRole,
      correlationId: req.correlationId,
    });
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
}
