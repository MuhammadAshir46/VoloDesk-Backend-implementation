/**
 * @file src/modules/attachments/attachments.validation.ts
 * @description Zod validation + filename sanitizer (Phase 9 Package A).
 * All schemas use .strict() to match Phase 8 convention.
 *
 * NOTE (review Issue 13): Phase 8 uses .strict() for query schemas. Kept
 * consistent here. If real clients fail on cache-buster params, backport
 * .passthrough() Phase 13.
 */

import { z } from 'zod';
import { ALLOWED_MIME_TYPES } from './attachments.constants.js';

export const attachmentIdParamSchema = z
  .object({ id: z.string().uuid('Invalid attachment ID format') })
  .strict();

export const taskAttachmentsParentSchema = z
  .object({ taskId: z.string().uuid('Invalid task ID format') })
  .strict();

export const commentAttachmentsParentSchema = z
  .object({ commentId: z.string().uuid('Invalid comment ID format') })
  .strict();

/**
 * List filters (DEC-919 search + DEC-922 includeDeleted).
 *
 * NOTE (review Issue 7): `q` allows `%`, `_`, `\` at validation layer.
 * Package C service MUST escape LIKE metacharacters before Prisma `contains`
 * query to prevent SQL wildcard injection (e.g., user searching for
 * "invoice%2024.pdf" should match literally, not as wildcard).
 */
export const listAttachmentsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    q: z
      .string()
      .trim()
      .max(255)
      .optional()
      .transform((v) => (v === '' ? undefined : v))
      .refine((v) => v === undefined || !v.includes('\0'), 'Invalid search query'),
    includeDeleted: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
  })
  .strict();

/**
 * MIME whitelist check (post-Multer). Forward-looking for Package C/D.
 * Package A does not have any endpoint using it yet.
 * Downstream MIME whitelist violations throw `ERROR_CODES.ATTACHMENT_INVALID_TYPE`.
 */
export const uploadMimeTypeSchema = z.enum(ALLOWED_MIME_TYPES, {
  errorMap: () => ({
    message: 'File type not allowed. Allowed: PDF, PNG, JPEG, DOCX, XLSX, TXT',
  }),
});

/**
 * Filename sanitizer (review Issue 8). Strips control chars, enforces 255 limit.
 *
 * Behavior:
 * - Removes `\r`, `\n`, `\t`, `\0` (header injection prevention)
 * - Trims whitespace
 * - Truncates to 255 chars (matches VARCHAR(255) schema — no 500 error
 *   on oversized input; truncation is UX-friendly per review Issue 20)
 * - Throws if result is empty after sanitization
 *
 * Reused by Package C (service) and Package D (multer filter).
 */
export function sanitizeFilename(raw: string): string {
  const stripped = raw.replace(/[\r\n\t\0]/g, '').trim();
  if (stripped.length === 0) {
    throw new Error('Filename empty after sanitization');
  }
  return stripped.slice(0, 255);
}
