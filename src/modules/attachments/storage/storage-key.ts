/**
 * @file src/modules/attachments/storage/storage-key.ts
 * @description Server-controlled storage key generator (DEC-901a).
 * Keys are NEVER derived from user filename — only from MIME + UUID.
 * This eliminates path traversal via uploaded filename.
 */

import { randomUUID } from 'node:crypto';
import type { AllowedMimeType } from '../attachments.constants.js';

/**
 * Safe extension mapping per MIME. Derived from MIME, NOT originalFilename.
 * Prevents user-controlled extension from affecting filesystem path.
 */
const MIME_TO_EXTENSION: Record<AllowedMimeType, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/plain': 'txt',
};

/**
 * Generate storage key: `attachments/YYYY/MM/<uuid>.<ext>` (DEC-901a)
 * - Year/month sharding keeps directories small
 * - UUID prevents collisions and guessing
 * - Extension derived from validated MIME, not user filename
 *
 * @throws {Error} if mimeType is not in the allowed whitelist
 */
export function generateStorageKey(mimeType: AllowedMimeType, now: Date = new Date()): string {
  const ext = MIME_TO_EXTENSION[mimeType];
  if (!ext) {
    throw new Error(`Cannot generate storage key for unsupported MIME: ${mimeType}`);
  }
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `attachments/${year}/${month}/${randomUUID()}.${ext}`;
}
