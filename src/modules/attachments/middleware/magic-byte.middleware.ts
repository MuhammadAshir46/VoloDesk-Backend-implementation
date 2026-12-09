/**
 * @file src/modules/attachments/middleware/magic-byte.middleware.ts
 * @description Magic-byte MIME verification middleware (Phase 9 Package D).
 */

import type { Request, Response, NextFunction } from 'express';
import { promises as fs } from 'node:fs';
import { fileTypeFromBuffer } from 'file-type';
import { ALLOWED_MIME_TYPES } from '../attachments.constants.js';
import { AppError } from '../../../core/errors/AppError.js';
import { ERROR_CODES } from '../../../core/errors/codes.js';

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_MIME_TYPES);

/**
 * Reads first 4KB from multer temp file, detects actual MIME via file-type,
 * validates declared matches detected AND both are whitelisted.
 *
 * D3 fix: MIME types are case-insensitive per RFC 7231. Some clients send
 * `Application/PDF` — normalize both declared and detected to lowercase.
 *
 * Special case: file-type can't detect text/plain (returns undefined). Accept
 * declared text/plain when detection returns undefined (FYP limitation).
 *
 * OOXML defensive: file-type@19 should detect DOCX/XLSX exactly; application/zip
 * fallback retained if file-type ever regresses (older versions did).
 */
export async function validateMagicByte(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) return next();

  // D3 fix: normalize declared MIME
  const declaredMime = file.mimetype.toLowerCase().trim();

  try {
    const handle = await fs.open(file.path, 'r');
    try {
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(buffer, 0, 4096, 0);
      const detected = await fileTypeFromBuffer(buffer.subarray(0, bytesRead));

      if (!detected) {
        if (declaredMime === 'text/plain') {
          return next();
        }
        await fs.unlink(file.path).catch(() => {});
        return next(
          new AppError(
            'Could not detect file type from content',
            422,
            ERROR_CODES.ATTACHMENT_INVALID_TYPE,
          ),
        );
      }

      // D3 fix: normalize detected MIME
      const detectedMime = detected.mime.toLowerCase();

      if (!ALLOWED_MIME_SET.has(detectedMime)) {
        await fs.unlink(file.path).catch(() => {});
        return next(
          new AppError(
            `Detected file type (${detectedMime}) is not allowed`,
            422,
            ERROR_CODES.ATTACHMENT_INVALID_TYPE,
          ),
        );
      }

      const isOoxmlZipMatch =
        detectedMime === 'application/zip' &&
        (declaredMime ===
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          declaredMime ===
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

      if (!isOoxmlZipMatch && detectedMime !== declaredMime) {
        await fs.unlink(file.path).catch(() => {});
        return next(
          new AppError(
            `File content does not match declared type (declared: ${declaredMime}, detected: ${detectedMime})`,
            422,
            ERROR_CODES.ATTACHMENT_MIME_MISMATCH,
          ),
        );
      }

      next();
    } finally {
      await handle.close();
    }
  } catch (err) {
    await fs.unlink(file.path).catch(() => {});
    next(err);
  }
}
