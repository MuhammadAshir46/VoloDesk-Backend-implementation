/**
 * @file tests/unit/attachments/validation.test.ts
 * @description Unit tests for Phase 9 attachment Zod validation schemas.
 */

import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  ALLOWED_MIME_TYPES,
  attachmentIdParamSchema,
  taskAttachmentsParentSchema,
  commentAttachmentsParentSchema,
  listAttachmentsQuerySchema,
  uploadMimeTypeSchema,
} from '../../../src/modules/attachments/index.js';

describe('Attachments Validation Schemas', () => {
  describe('attachmentIdParamSchema', () => {
    it('accepts a valid UUID', () => {
      const id = randomUUID();
      expect(attachmentIdParamSchema.parse({ id })).toEqual({ id });
    });

    it('rejects a non-UUID string', () => {
      expect(attachmentIdParamSchema.safeParse({ id: 'not-a-uuid' }).success).toBe(false);
    });

    it('rejects missing id', () => {
      expect(attachmentIdParamSchema.safeParse({}).success).toBe(false);
    });

    it('rejects numeric id', () => {
      expect(attachmentIdParamSchema.safeParse({ id: 12345 }).success).toBe(false);
    });

    it('rejects extra keys via .strict()', () => {
      const id = randomUUID();
      expect(attachmentIdParamSchema.safeParse({ id, extra: 'nope' }).success).toBe(false);
    });
  });

  describe('taskAttachmentsParentSchema', () => {
    it('accepts a valid taskId UUID', () => {
      const taskId = randomUUID();
      expect(taskAttachmentsParentSchema.parse({ taskId })).toEqual({ taskId });
    });

    it('rejects an invalid taskId', () => {
      expect(taskAttachmentsParentSchema.safeParse({ taskId: 'bad-id' }).success).toBe(false);
    });

    it('rejects extra keys via .strict()', () => {
      const taskId = randomUUID();
      expect(taskAttachmentsParentSchema.safeParse({ taskId, commentId: randomUUID() }).success).toBe(
        false,
      );
    });
  });

  describe('commentAttachmentsParentSchema', () => {
    it('accepts a valid commentId UUID', () => {
      const commentId = randomUUID();
      expect(commentAttachmentsParentSchema.parse({ commentId })).toEqual({ commentId });
    });

    it('rejects an invalid commentId', () => {
      expect(commentAttachmentsParentSchema.safeParse({ commentId: 'bad-id' }).success).toBe(
        false,
      );
    });

    it('rejects extra keys via .strict()', () => {
      const commentId = randomUUID();
      expect(
        commentAttachmentsParentSchema.safeParse({ commentId, taskId: randomUUID() }).success,
      ).toBe(false);
    });
  });

  describe('listAttachmentsQuerySchema', () => {
    it('applies defaults { page: 1, limit: 20, includeDeleted: false } on empty query', () => {
      const parsed = listAttachmentsQuerySchema.parse({});
      expect(parsed).toEqual({
        page: 1,
        limit: 20,
        q: undefined,
        includeDeleted: false,
      });
    });

    it('parses includeDeleted="true" to boolean true', () => {
      const parsed = listAttachmentsQuerySchema.parse({ includeDeleted: 'true' });
      expect(parsed.includeDeleted).toBe(true);
    });

    it('parses includeDeleted="false" to boolean false (regression guard vs z.coerce.boolean)', () => {
      const parsed = listAttachmentsQuerySchema.parse({ includeDeleted: 'false' });
      expect(parsed.includeDeleted).toBe(false);
    });

    it('rejects includeDeleted="1"', () => {
      expect(listAttachmentsQuerySchema.safeParse({ includeDeleted: '1' }).success).toBe(false);
    });

    it('rejects includeDeleted="TRUE"', () => {
      expect(listAttachmentsQuerySchema.safeParse({ includeDeleted: 'TRUE' }).success).toBe(false);
    });

    it('accepts and preserves valid search query q', () => {
      const parsed = listAttachmentsQuerySchema.parse({ q: 'document' });
      expect(parsed.q).toBe('document');
    });

    it('transforms empty string q="" to undefined', () => {
      const parsed = listAttachmentsQuerySchema.parse({ q: '' });
      expect(parsed.q).toBeUndefined();
    });

    it('trims whitespace-only q="   " to undefined', () => {
      const parsed = listAttachmentsQuerySchema.parse({ q: '   ' });
      expect(parsed.q).toBeUndefined();
    });

    it('rejects q exceeding 255 characters', () => {
      expect(listAttachmentsQuerySchema.safeParse({ q: 'a'.repeat(256) }).success).toBe(false);
    });

    it('rejects q containing null byte', () => {
      expect(listAttachmentsQuerySchema.safeParse({ q: 'file\0name' }).success).toBe(false);
    });

    it('allows LIKE metacharacters in q (Package C escapes)', () => {
      const parsed = listAttachmentsQuerySchema.parse({ q: '50%_off\\invoice' });
      expect(parsed.q).toBe('50%_off\\invoice');
    });

    it('rejects page="0"', () => {
      expect(listAttachmentsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    });

    it('rejects fractional page="1.5"', () => {
      expect(listAttachmentsQuerySchema.safeParse({ page: '1.5' }).success).toBe(false);
    });

    it('rejects limit="101"', () => {
      expect(listAttachmentsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    });

    it('accepts limit="100"', () => {
      const parsed = listAttachmentsQuerySchema.parse({ limit: '100' });
      expect(parsed.limit).toBe(100);
    });

    it('rejects unknown query parameters via .strict()', () => {
      expect(listAttachmentsQuerySchema.safeParse({ page: '1', sort: 'asc' }).success).toBe(false);
    });
  });

  describe('uploadMimeTypeSchema', () => {
    it('accepts all 6 allowed MIME types', () => {
      for (const mime of ALLOWED_MIME_TYPES) {
        expect(uploadMimeTypeSchema.parse(mime)).toBe(mime);
      }
    });

    it('rejects disallowed MIME types such as image/svg+xml and text/html', () => {
      expect(uploadMimeTypeSchema.safeParse('image/svg+xml').success).toBe(false);
      expect(uploadMimeTypeSchema.safeParse('text/html').success).toBe(false);
    });
  });
});
