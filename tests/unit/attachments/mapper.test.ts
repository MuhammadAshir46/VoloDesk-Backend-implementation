/**
 * @file tests/unit/attachments/mapper.test.ts
 * @description Unit tests for pure attachment DTO and list mapper functions.
 */

import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Attachment } from '@prisma/client';
import { toAttachmentDTO, toAttachmentListDTO } from '../../../src/modules/attachments/index.js';

function makeAttachmentRow(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: randomUUID(),
    taskId: randomUUID(),
    commentId: null,
    storageKey: 'projects/proj-1/attachments/uuid-report.pdf',
    mimeType: 'application/pdf',
    fileSize: BigInt(2048),
    originalFilename: 'report.pdf',
    uploadedBy: randomUUID(),
    createdAt: new Date('2026-12-08T10:00:00.000Z'),
    deletedAt: null,
    deletedBy: null,
    ...overrides,
  };
}

describe('Attachments Pure Mappers', () => {
  describe('toAttachmentDTO', () => {
    it('maps all 10 public DTO fields accurately', () => {
      const id = randomUUID();
      const taskId = randomUUID();
      const uploadedBy = randomUUID();
      const deletedBy = randomUUID();
      const createdAt = new Date('2026-12-08T08:00:00.000Z');
      const deletedAt = new Date('2026-12-08T09:30:00.000Z');

      const row = makeAttachmentRow({
        id,
        taskId,
        commentId: null,
        mimeType: 'image/png',
        fileSize: BigInt(4096),
        originalFilename: 'diagram.png',
        uploadedBy,
        createdAt,
        deletedAt,
        deletedBy,
      });

      const dto = toAttachmentDTO(row);

      expect(dto).toEqual({
        id,
        taskId,
        commentId: null,
        mimeType: 'image/png',
        fileSize: '4096',
        originalFilename: 'diagram.png',
        uploadedBy,
        createdAt: '2026-12-08T08:00:00.000Z',
        deletedAt: '2026-12-08T09:30:00.000Z',
        deletedBy,
      });
    });

    it('serializes BigInt(1024) fileSize to decimal string "1024"', () => {
      const dto = toAttachmentDTO(makeAttachmentRow({ fileSize: BigInt(1024) }));
      expect(dto.fileSize).toBe('1024');
      expect(typeof dto.fileSize).toBe('string');
    });

    it('serializes BigInt(10485760) fileSize to decimal string "10485760"', () => {
      const dto = toAttachmentDTO(makeAttachmentRow({ fileSize: BigInt(10_485_760) }));
      expect(dto.fileSize).toBe('10485760');
    });

    it('preserves taskId: null for comment attachments', () => {
      const commentId = randomUUID();
      const dto = toAttachmentDTO(makeAttachmentRow({ taskId: null, commentId }));
      expect(dto.taskId).toBeNull();
      expect(dto.commentId).toBe(commentId);
    });

    it('preserves commentId: null for task attachments', () => {
      const taskId = randomUUID();
      const dto = toAttachmentDTO(makeAttachmentRow({ taskId, commentId: null }));
      expect(dto.taskId).toBe(taskId);
      expect(dto.commentId).toBeNull();
    });

    it('preserves uploadedBy UUID as non-null string', () => {
      const uploadedBy = randomUUID();
      const dto = toAttachmentDTO(makeAttachmentRow({ uploadedBy }));
      expect(dto.uploadedBy).toBe(uploadedBy);
      expect(dto.uploadedBy).not.toBeNull();
    });

    it('maps deletedAt: null as null', () => {
      const dto = toAttachmentDTO(makeAttachmentRow({ deletedAt: null }));
      expect(dto.deletedAt).toBeNull();
    });

    it('serializes deletedAt Date to ISO-8601 string', () => {
      const deletedAt = new Date('2026-12-08T11:22:33.444Z');
      const dto = toAttachmentDTO(makeAttachmentRow({ deletedAt }));
      expect(dto.deletedAt).toBe('2026-12-08T11:22:33.444Z');
    });

    it('maps deletedBy: null as null', () => {
      const dto = toAttachmentDTO(makeAttachmentRow({ deletedBy: null }));
      expect(dto.deletedBy).toBeNull();
    });

    it('preserves deletedBy UUID when present', () => {
      const deletedBy = randomUUID();
      const dto = toAttachmentDTO(makeAttachmentRow({ deletedBy }));
      expect(dto.deletedBy).toBe(deletedBy);
    });

    it('omits internal storageKey from DTO', () => {
      const dto = toAttachmentDTO(makeAttachmentRow());
      expect('storageKey' in dto).toBe(false);
    });
  });

  describe('toAttachmentListDTO', () => {
    it('returns empty rows and totalPages: 0 when total is 0', () => {
      const result = toAttachmentListDTO([], 0, 1, 20);
      expect(result).toEqual({
        rows: [],
        meta: {
          page: 1,
          limit: 20,
          total: 0,
          totalPages: 0,
        },
      });
    });

    it('computes totalPages: 1 when total is 1', () => {
      const result = toAttachmentListDTO([makeAttachmentRow()], 1, 1, 20);
      expect(result.meta.totalPages).toBe(1);
    });

    it('computes totalPages: 2 when total is 21 and limit is 20', () => {
      const result = toAttachmentListDTO([], 21, 1, 20);
      expect(result.meta.totalPages).toBe(2);
    });

    it('computes totalPages: 10 when total is 100, limit is 10, page is 5', () => {
      const result = toAttachmentListDTO([], 100, 5, 10);
      expect(result.meta).toEqual({
        page: 5,
        limit: 10,
        total: 100,
        totalPages: 10,
      });
    });

    it('maps multiple attachment rows in order without leaking storageKey', () => {
      const rows = [
        makeAttachmentRow({ originalFilename: 'first.pdf', fileSize: BigInt(100) }),
        makeAttachmentRow({ originalFilename: 'second.txt', fileSize: BigInt(200) }),
      ];

      const result = toAttachmentListDTO(rows, 2, 1, 20);
      expect(result.rows).toHaveLength(2);
      expect(result.rows[0]?.originalFilename).toBe('first.pdf');
      expect(result.rows[1]?.originalFilename).toBe('second.txt');
      expect('storageKey' in (result.rows[0] ?? {})).toBe(false);
      expect('storageKey' in (result.rows[1] ?? {})).toBe(false);
    });
  });
});
