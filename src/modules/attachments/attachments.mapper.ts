/**
 * @file src/modules/attachments/attachments.mapper.ts
 * @description Pure DTO mappers (Phase 9). No Prisma writes.
 */

import type { Attachment } from '@prisma/client';
import type { AttachmentDTO, AttachmentListDTO } from './attachments.types.js';

export function toAttachmentDTO(row: Attachment): AttachmentDTO {
  return {
    id: row.id,
    taskId: row.taskId,
    commentId: row.commentId,
    mimeType: row.mimeType,
    fileSize: row.fileSize.toString(),
    originalFilename: row.originalFilename,
    uploadedBy: row.uploadedBy, // non-null per Issue 1
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    deletedBy: row.deletedBy,
  };
}

export function toAttachmentListDTO(
  rows: Attachment[],
  total: number,
  page: number,
  limit: number,
): AttachmentListDTO {
  return {
    rows: rows.map(toAttachmentDTO),
    meta: {
      page,
      limit,
      total,
      totalPages: total === 0 || limit <= 0 ? 0 : Math.ceil(total / limit),
    },
  };
}
