/**
 * @file tests/unit/attachments/error-codes.test.ts
 * @description Unit tests verifying all 13 Phase 9 attachment error codes
 * (4 reused Phase 0 codes + 9 net-new codes) and preservation of existing codes.
 */

import { describe, it, expect } from 'vitest';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';

describe('Attachment Error Codes', () => {
  const activeAttachmentCodes = [
    // 4 existing Phase 0 codes (reused, including 2 semantic aliases)
    'ATTACHMENT_NOT_FOUND',
    'ATTACHMENT_TOO_LARGE',
    'ATTACHMENT_INVALID_TYPE',
    'ATTACHMENT_PARENT_REQUIRED',
    // 9 net-new Phase 9 codes
    'ATTACHMENT_MIME_MISMATCH',
    'ATTACHMENT_EMPTY',
    'ATTACHMENT_PARENT_LIMIT_EXCEEDED',
    'PROJECT_STORAGE_QUOTA_EXCEEDED',
    'ATTACHMENT_STORAGE_ERROR',
    'ATTACHMENT_INSUFFICIENT_STORAGE',
    'ATTACHMENT_PREVIEW_NOT_SUPPORTED',
    'ATTACHMENT_ALREADY_DELETED',
    'ATTACHMENT_NOT_DELETED',
  ] as const;

  it.each(activeAttachmentCodes)('defines ERROR_CODES.%s with matching string value', (code) => {
    expect(ERROR_CODES[code]).toBe(code);
  });

  it('does not add semantic duplicate aliases ATTACHMENT_MIME_NOT_ALLOWED or ATTACHMENT_INVALID_PARENT', () => {
    expect('ATTACHMENT_MIME_NOT_ALLOWED' in ERROR_CODES).toBe(false);
    expect('ATTACHMENT_INVALID_PARENT' in ERROR_CODES).toBe(false);
  });

  it('preserves existing NOTIFICATION_NOT_FOUND error code', () => {
    expect(ERROR_CODES.NOTIFICATION_NOT_FOUND).toBe('NOTIFICATION_NOT_FOUND');
  });

  it('preserves existing TASK_NOT_FOUND error code', () => {
    expect(ERROR_CODES.TASK_NOT_FOUND).toBe('TASK_NOT_FOUND');
  });

  it('preserves existing PROJECT_NOT_FOUND error code', () => {
    expect(ERROR_CODES.PROJECT_NOT_FOUND).toBe('PROJECT_NOT_FOUND');
  });
});
