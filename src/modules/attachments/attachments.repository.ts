/**
 * @file src/modules/attachments/attachments.repository.ts
 * @description Data access for attachments (Phase 9 Package C).
 * ZERO business logic — service layer owns orchestration.
 */

import type { Prisma, Attachment } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';
import type { AllowedMimeType, ListAttachmentsFilters } from './index.js';

type DbClient = Prisma.TransactionClient | typeof prisma;
const client = (tx?: Prisma.TransactionClient): DbClient => tx ?? prisma;

/**
 * Prisma LIKE escape for `contains` search (DEC-919).
 * Escapes `%`, `_`, `\` so user query is treated literally.
 */
export function escapeLikeQuery(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}

export interface CreateAttachmentRow {
  taskId: string | null;
  commentId: string | null;
  storageKey: string;
  mimeType: AllowedMimeType;
  fileSize: bigint;
  originalFilename: string;
  uploadedBy: string;
}

/**
 * Insert a new attachment row inside caller's transaction (CA-12).
 */
export async function createAttachment(
  tx: Prisma.TransactionClient,
  row: CreateAttachmentRow,
): Promise<Attachment> {
  return tx.attachment.create({ data: row });
}

/**
 * Find non-deleted attachment by id.
 * Returns null if row exists but is soft-deleted (DEC-922 default).
 */
export async function findByIdNotDeleted(
  id: string,
  tx?: Prisma.TransactionClient,
): Promise<Attachment | null> {
  return client(tx).attachment.findFirst({
    where: { id, deletedAt: null },
  });
}

/**
 * Find attachment by id INCLUDING soft-deleted (for delete/restore flows).
 */
export async function findByIdIncludingDeleted(
  id: string,
  tx?: Prisma.TransactionClient,
): Promise<Attachment | null> {
  return client(tx).attachment.findUnique({ where: { id } });
}

/**
 * List attachments for a parent with pagination + optional includeDeleted
 * (per-row uploader filter per DEC-924 / Fix 2) + optional search (DEC-919).
 *
 * @param opts.canSeeAllDeleted — Manager/Admin = true; others = false
 * @param opts.viewerUserId — used for per-row uploader filter when includeDeleted
 */
export async function listByParent(
  parent: { taskId: string } | { commentId: string },
  filters: ListAttachmentsFilters,
  opts: { viewerUserId: string; canSeeAllDeleted: boolean },
): Promise<{ rows: Attachment[]; total: number }> {
  const baseWhere: Prisma.AttachmentWhereInput =
    'taskId' in parent ? { taskId: parent.taskId } : { commentId: parent.commentId };

  let deletedFilter: Prisma.AttachmentWhereInput;
  if (!filters.includeDeleted) {
    deletedFilter = { deletedAt: null };
  } else if (opts.canSeeAllDeleted) {
    deletedFilter = {}; // Manager/Admin: all (active + deleted)
  } else {
    // Fix 2: uploader sees own deleted + all active (DEC-924)
    deletedFilter = {
      OR: [{ deletedAt: null }, { uploadedBy: opts.viewerUserId }],
    };
  }

  const where: Prisma.AttachmentWhereInput = {
    ...baseWhere,
    ...deletedFilter,
    ...(filters.q !== undefined
      ? {
          originalFilename: {
            contains: escapeLikeQuery(filters.q),
            mode: 'insensitive',
          },
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.attachment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
    }),
    prisma.attachment.count({ where }),
  ]);

  return { rows, total };
}

/**
 * Count non-deleted attachments for a parent (per-parent limit, DEC-918).
 */
export async function countByParent(
  parent: { taskId: string } | { commentId: string },
  tx?: Prisma.TransactionClient,
): Promise<number> {
  return client(tx).attachment.count({
    where: {
      ...('taskId' in parent ? { taskId: parent.taskId } : { commentId: parent.commentId }),
      deletedAt: null,
    },
  });
}

/**
 * Sum file sizes of non-deleted attachments for a project (quota, DEC-918).
 *
 * Join: attachments -> tasks OR (attachments -> comments -> tasks) -> projects.
 * Acceptable at FYP scale (<10k per project, ~10ms). Optimization
 * (denormalized project_id) tracked for Phase 13.
 */
export async function sumBytesByProject(
  projectId: string,
  tx?: Prisma.TransactionClient,
): Promise<bigint> {
  const db = client(tx);
  const [viaTask, viaComment] = await Promise.all([
    db.attachment.aggregate({
      where: { deletedAt: null, task: { projectId } },
      _sum: { fileSize: true },
    }),
    db.attachment.aggregate({
      where: { deletedAt: null, comment: { task: { projectId } } },
      _sum: { fileSize: true },
    }),
  ]);
  return (viaTask._sum.fileSize ?? 0n) + (viaComment._sum.fileSize ?? 0n);
}

/**
 * Count user's uploads since a given timestamp (daily cap, DEC-918).
 *
 * NOTE (DEC-918, Fix 10): Counts ALL uploads including soft-deleted within
 * 24h window. Rationale: prevents upload-delete-upload bypass. Restore does
 * NOT increment counter (createdAt is unchanged by soft-delete/restore).
 */
export async function countUploadsByUserSince(
  userId: string,
  since: Date,
  tx?: Prisma.TransactionClient,
): Promise<number> {
  return client(tx).attachment.count({
    where: { uploadedBy: userId, createdAt: { gte: since } },
  });
}

/**
 * Soft-delete: set deletedAt + deletedBy (DEC-922). Does NOT delete file.
 */
export async function softDelete(
  id: string,
  deletedBy: string,
  tx: Prisma.TransactionClient,
): Promise<Attachment> {
  return tx.attachment.update({
    where: { id },
    data: { deletedAt: new Date(), deletedBy },
  });
}

/**
 * Restore: clear deletedAt + deletedBy (DEC-922).
 */
export async function restore(
  id: string,
  tx: Prisma.TransactionClient,
): Promise<Attachment> {
  return tx.attachment.update({
    where: { id },
    data: { deletedAt: null, deletedBy: null },
  });
}

/**
 * Resolve projectId for a task OR comment parent (access check).
 * Returns null if parent missing.
 */
export async function findParentProject(
  parent: { taskId: string } | { commentId: string },
): Promise<string | null> {
  if ('taskId' in parent) {
    const task = await prisma.task.findUnique({
      where: { id: parent.taskId },
      select: { projectId: true },
    });
    return task?.projectId ?? null;
  }
  const comment = await prisma.comment.findUnique({
    where: { id: parent.commentId },
    select: { task: { select: { projectId: true } } },
  });
  return comment?.task.projectId ?? null;
}
