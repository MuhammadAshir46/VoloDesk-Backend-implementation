/**
 * @file src/modules/attachments/middleware/multer.config.ts
 * @description Multer multipart single-file upload middleware (Phase 9 Package D).
 */

import multer from 'multer';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import type { Request, Response, NextFunction } from 'express';
import { ATTACHMENT_MAX_BYTES } from '../attachments.constants.js';
import { AppError } from '../../../core/errors/AppError.js';
import { ERROR_CODES } from '../../../core/errors/codes.js';
import { logger } from '../../../core/logger/index.js';

export const MULTER_TEMP_DIR = path.join(os.tmpdir(), 'fyp-attachments-multer');

// D9 fix: log temp dir creation failure (was silent catch)
fs.mkdir(MULTER_TEMP_DIR, { recursive: true }).catch((err) => {
  logger.error(
    { err, dir: MULTER_TEMP_DIR },
    'Failed to create multer temp dir — uploads will fail',
  );
});

const multerInstance = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, MULTER_TEMP_DIR),
    filename: (_req, _file, cb) => cb(null, `${randomUUID()}-${Date.now()}.tmp`),
  }),
  limits: {
    fileSize: ATTACHMENT_MAX_BYTES + 1024, // +1KB buffer; service enforces exact
    files: 1,
  },
  fileFilter: (_req, _file, cb) => cb(null, true),
});

const multerSingle = multerInstance.single('file');

export function uploadSingleFile(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  multerSingle(req, res, async (err: unknown) => {
    if (err) {
      const file = (req as Request & { file?: Express.Multer.File }).file;
      if (file?.path) {
        await fs.unlink(file.path).catch(() => {});
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            new AppError(
              `File exceeds maximum size of ${ATTACHMENT_MAX_BYTES} bytes`,
              413,
              ERROR_CODES.ATTACHMENT_TOO_LARGE,
            ),
          );
        }
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          return next(new AppError(err.message, 400, ERROR_CODES.VALIDATION_ERROR));
        }
        return next(new AppError(err.message, 400, ERROR_CODES.VALIDATION_ERROR));
      }
      return next(err);
    }
    next();
  });
}

export const MULTER_FIELD_NAME = 'file';
