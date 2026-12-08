/**
 * @file tests/unit/attachments/constants.test.ts
 * @description Unit tests for Phase 9 attachments module constants and policy parity.
 */

import { describe, it, expect } from 'vitest';
import { APP_CONSTANTS } from '../../../src/config/policy.js';
import {
  ATTACHMENT_MAX_BYTES,
  ALLOWED_MIME_TYPES,
  PREVIEWABLE_MIME_TYPES,
  PROJECT_STORAGE_QUOTA_BYTES,
  ATTACHMENT_MAX_PER_PARENT,
  ATTACHMENT_RATE_LIMIT_PER_MIN,
  ATTACHMENT_DAILY_CAP_PER_USER,
  ORPHAN_GRACE_PERIOD_HOURS,
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
  TEMP_FILE_MAX_AGE_HOURS,
} from '../../../src/modules/attachments/index.js';

describe('Attachments Constants', () => {
  it('sets ATTACHMENT_MAX_BYTES to 10 MB matching APP_CONSTANTS', () => {
    expect(ATTACHMENT_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(ATTACHMENT_MAX_BYTES).toBe(APP_CONSTANTS.ATTACHMENT_MAX_BYTES);
  });

  it('defines ALLOWED_MIME_TYPES with exactly 6 entries', () => {
    expect(Array.isArray(ALLOWED_MIME_TYPES)).toBe(true);
    expect(ALLOWED_MIME_TYPES).toHaveLength(6);
  });

  it('includes PDF, PNG, JPEG, TXT, DOCX, and XLSX in ALLOWED_MIME_TYPES', () => {
    expect(ALLOWED_MIME_TYPES).toContain('application/pdf');
    expect(ALLOWED_MIME_TYPES).toContain('image/png');
    expect(ALLOWED_MIME_TYPES).toContain('image/jpeg');
    expect(ALLOWED_MIME_TYPES).toContain('text/plain');
    expect(ALLOWED_MIME_TYPES).toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(ALLOWED_MIME_TYPES).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  it('mirrors APP_CONSTANTS.ALLOWED_MIME_TYPES exactly', () => {
    expect([...ALLOWED_MIME_TYPES]).toEqual([...APP_CONSTANTS.ALLOWED_MIME_TYPES]);
  });

  it('excludes image/svg+xml from ALLOWED_MIME_TYPES (XSS prevention)', () => {
    expect(ALLOWED_MIME_TYPES).not.toContain('image/svg+xml');
  });

  it('excludes text/html from ALLOWED_MIME_TYPES (XSS prevention)', () => {
    expect(ALLOWED_MIME_TYPES).not.toContain('text/html');
  });

  it('defines PREVIEWABLE_MIME_TYPES with exactly 4 entries', () => {
    expect(PREVIEWABLE_MIME_TYPES).toHaveLength(4);
    expect(PREVIEWABLE_MIME_TYPES).toContain('application/pdf');
    expect(PREVIEWABLE_MIME_TYPES).toContain('image/png');
    expect(PREVIEWABLE_MIME_TYPES).toContain('image/jpeg');
    expect(PREVIEWABLE_MIME_TYPES).toContain('text/plain');
  });

  it('ensures every PREVIEWABLE_MIME_TYPES entry is in ALLOWED_MIME_TYPES', () => {
    for (const mime of PREVIEWABLE_MIME_TYPES) {
      expect(ALLOWED_MIME_TYPES).toContain(mime);
    }
  });

  it('excludes DOCX and XLSX from PREVIEWABLE_MIME_TYPES', () => {
    expect(PREVIEWABLE_MIME_TYPES).not.toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(PREVIEWABLE_MIME_TYPES).not.toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  it('sets PROJECT_STORAGE_QUOTA_BYTES to 1 GB (1_073_741_824)', () => {
    expect(PROJECT_STORAGE_QUOTA_BYTES).toBe(1_073_741_824);
  });

  it('sets ATTACHMENT_MAX_PER_PARENT to 20', () => {
    expect(ATTACHMENT_MAX_PER_PARENT).toBe(20);
  });

  it('sets SOFT_DELETE_RESTORE_WINDOW_DAYS to 30', () => {
    expect(SOFT_DELETE_RESTORE_WINDOW_DAYS).toBe(30);
  });

  it('sets ATTACHMENT_RATE_LIMIT_PER_MIN to 30', () => {
    expect(ATTACHMENT_RATE_LIMIT_PER_MIN).toBe(30);
  });

  it('sets ATTACHMENT_DAILY_CAP_PER_USER to 100', () => {
    expect(ATTACHMENT_DAILY_CAP_PER_USER).toBe(100);
  });

  it('sets ORPHAN_GRACE_PERIOD_HOURS to 24', () => {
    expect(ORPHAN_GRACE_PERIOD_HOURS).toBe(24);
  });

  it('sets TEMP_FILE_MAX_AGE_HOURS to 1', () => {
    expect(TEMP_FILE_MAX_AGE_HOURS).toBe(1);
  });

  it('freezes ALLOWED_MIME_TYPES and PREVIEWABLE_MIME_TYPES against runtime mutation', () => {
    expect(Object.isFrozen(ALLOWED_MIME_TYPES)).toBe(true);
    expect(Object.isFrozen(PREVIEWABLE_MIME_TYPES)).toBe(true);
    expect(() => {
      (ALLOWED_MIME_TYPES as unknown as string[]).push('image/svg+xml');
    }).toThrow(TypeError);
  });
});
