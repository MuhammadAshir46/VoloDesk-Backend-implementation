/**
 * @file src/modules/attachments/attachments.service.ts
 * @description Business logic for attachments (Phase 9 Package C).
 * Orchestrates storage + DB + audit + rollback. ZERO HTTP.
 *
 * All 19 review & A0 fixes integrated (Fixes 1–17 + A0.6 + A0.7).
 */

import type { Readable } from 'node:stream';
import type { Attachment } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';
import { auditWriter } from '../../core/audit/audit-writer.js';
import {
  AppError,
  NotFoundError,
  ConflictError,
  ForbiddenError,
} from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import { logger } from '../../core/logger/index.js';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_PARENT,
  ATTACHMENT_DAILY_CAP_PER_USER,
  PROJECT_STORAGE_QUOTA_BYTES,
  PREVIEWABLE_MIME_TYPES,
  ALLOWED_MIME_TYPES,
  SOFT_DELETE_RESTORE_WINDOW_DAYS,
  toAttachmentDTO,
  toAttachmentListDTO,
  type AttachmentDTO,
  type AttachmentListDTO,
  type ListAttachmentsFilters,
  type RestoreAttachmentResult,
  type AllowedMimeType,
} from './index.js';
import { getStorageAdapter, generateStorageKey, StorageError } from './storage/index.js';
import * as repo from './attachments.repository.js';
import type { GlobalRole } from '../../core/middleware/authorize.js';
import type { ProjectRole } from '../projects/index.js';

/** Fix 3: NO module-level `getStorageAdapter()`. Called inside each function. */

/** Fix 7: Use Set for O(1) MIME check. */
const PREVIEWABLE_MIME_SET = new Set<string>(PREVIEWABLE_MIME_TYPES);
const ALLOWED_MIME_SET = new Set<string>(ALLOWED_MIME_TYPES);

/** Fix 13: Test-only DB-fail hook INSIDE tx (NOT exported from barrel). */
let __forceDbFailInTx: (() => void) | null = null;
export function __setForceDbFailInTx(fn: (() => void) | null): void {
  __forceDbFailInTx = fn;
}

/**
 * Map StorageError to AppError with proper HTTP codes.
 * NEVER expose storage path details to client.
 */
function mapStorageError(err: StorageError): AppError {
  if (err.code === 'INSUFFICIENT_STORAGE') {
    return new AppError(
      'Insufficient storage space',
      507,
      ERROR_CODES.ATTACHMENT_INSUFFICIENT_STORAGE,
    );
  }
  if (err.code === 'INVALID_STORAGE_KEY') {
    logger.error({ err }, 'Storage key rejected — possible path traversal');
    return new AppError('Storage error', 500, ERROR_CODES.ATTACHMENT_STORAGE_ERROR);
  }
  if (err.code === 'NOT_FOUND') {
    return new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }
  return new AppError('Storage error', 500, ERROR_CODES.ATTACHMENT_STORAGE_ERROR);
}

/**
 * Fetch project membership. Admin bypass returns synthetic Manager role.
 */
async function getProjectAccess(
  projectId: string,
  userId: string,
  globalRole: GlobalRole,
): Promise<{ role: ProjectRole } | null> {
  if (globalRole === 'Administrator') {
    // Fix 9: as const for TS strict-mode safety
    return { role: 'Manager' as const };
  }
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  return member ? { role: member.role as ProjectRole } : null;
}

/**
 * Verify attachment's parent project + user read access.
 * Throws 404 (not 403) on cross-project — anti-enumeration (DEC-905).
 */
async function assertReadAccess(
  attachment: Attachment,
  userId: string,
  globalRole: GlobalRole,
): Promise<{ projectId: string; role: ProjectRole }> {
  let parent: { taskId: string } | { commentId: string };
  if (attachment.taskId) {
    parent = { taskId: attachment.taskId };
  } else if (attachment.commentId) {
    parent = { commentId: attachment.commentId };
  } else {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  const projectId = await repo.findParentProject(parent);
  if (!projectId) {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  const access = await getProjectAccess(projectId, userId, globalRole);
  if (!access) {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }
  return { projectId, role: access.role };
}

/**
 * Delete/restore authz: uploader OR project Manager OR global Admin
 * (DEC-904, DEC-923).
 */
function assertDeleteOrRestoreAuthz(
  attachment: Attachment,
  userId: string,
  globalRole: GlobalRole,
  projectRole: ProjectRole,
): void {
  const isUploader = attachment.uploadedBy === userId;
  const isProjectManager = projectRole === 'Manager';
  const isGlobalAdmin = globalRole === 'Administrator';
  if (!isUploader && !isProjectManager && !isGlobalAdmin) {
    throw new ForbiddenError(
      'Not authorized to delete or restore this attachment',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }
}

/**
 * Upload attachment (DEC-921 rollback pattern).
 *
 * Package D handles multer + magic-byte validation BEFORE calling this.
 * Package C assumes `mimeType` is validated by magic-byte, but does defensive
 * whitelist check (Fix 8).
 */
export async function uploadAttachment(input: {
  parent: { taskId: string } | { commentId: string };
  originalFilename: string;
  mimeType: AllowedMimeType;
  fileSize: bigint;
  source: Readable;
  actorId: string;
  actorGlobalRole: GlobalRole;
  correlationId: string;
}): Promise<AttachmentDTO> {
  // Fix 8 + A0.7: Defense-in-depth MIME whitelist
  if (!ALLOWED_MIME_SET.has(input.mimeType)) {
    throw new AppError('File type not allowed', 422, ERROR_CODES.ATTACHMENT_INVALID_TYPE);
  }

  // Fix 1 + A0.7: Reject zero AND negative fileSize
  if (input.fileSize < 1n) {
    throw new AppError('Empty or invalid file size', 422, ERROR_CODES.ATTACHMENT_EMPTY);
  }

  // A0.7: Reject oversized fileSize
  if (input.fileSize > BigInt(ATTACHMENT_MAX_BYTES)) {
    throw new AppError(
      `File exceeds maximum size of ${ATTACHMENT_MAX_BYTES} bytes`,
      422,
      ERROR_CODES.ATTACHMENT_TOO_LARGE,
    );
  }

  // Parent + access
  const projectId = await repo.findParentProject(input.parent);
  if (!projectId) {
    throw new NotFoundError('Parent not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }
  const access = await getProjectAccess(projectId, input.actorId, input.actorGlobalRole);
  if (!access) {
    throw new ForbiddenError(
      'You are not a member of this project',
      ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
    );
  }

  // NOTE (Fix 10 — parent-race limitation): Non-atomic count-then-insert is
  // best-effort; under concurrent upload bursts at FYP scale this race is
  // acceptable. Serializable locking / DB trigger deferred if ever needed.
  const parentCount = await repo.countByParent(input.parent);
  if (parentCount >= ATTACHMENT_MAX_PER_PARENT) {
    throw new ConflictError(
      `Maximum ${ATTACHMENT_MAX_PER_PARENT} attachments per parent`,
      ERROR_CODES.ATTACHMENT_PARENT_LIMIT_EXCEEDED,
    );
  }

  // Project quota
  const projectBytes = await repo.sumBytesByProject(projectId);
  if (projectBytes + input.fileSize > BigInt(PROJECT_STORAGE_QUOTA_BYTES)) {
    throw new ConflictError(
      'Project storage quota exceeded',
      ERROR_CODES.PROJECT_STORAGE_QUOTA_EXCEEDED,
    );
  }

  // NOTE (Fix 10 — daily cap policy): Counts ALL user uploads in rolling 24h
  // window (including soft-deleted) to prevent upload-delete-upload bypass.
  // Fix 5: Uses ERROR_CODES.RATE_LIMIT_EXCEEDED with HTTP 429.
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const userDailyCount = await repo.countUploadsByUserSince(input.actorId, dayAgo);
  if (userDailyCount >= ATTACHMENT_DAILY_CAP_PER_USER) {
    throw new AppError(
      `Daily upload limit reached (${ATTACHMENT_DAILY_CAP_PER_USER} per 24h)`,
      429,
      ERROR_CODES.RATE_LIMIT_EXCEEDED,
    );
  }

  // Storage write (Fix 3: getStorageAdapter inside function)
  const storage = getStorageAdapter();
  const storageKey = generateStorageKey(input.mimeType);
  let writeSucceeded = false;
  try {
    await storage.write(storageKey, input.source);
    writeSucceeded = true;
  } catch (err) {
    if (err instanceof StorageError) throw mapStorageError(err);
    throw err;
  }

  // DB insert + audit in transaction (DEC-921 rollback on DB fail)
  try {
    const created = await prisma.$transaction(async (tx) => {
      const row = await repo.createAttachment(tx, {
        taskId: 'taskId' in input.parent ? input.parent.taskId : null,
        commentId: 'commentId' in input.parent ? input.parent.commentId : null,
        storageKey,
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        originalFilename: input.originalFilename,
        uploadedBy: input.actorId,
      });

      // Fix 13: Test-only hook INSIDE tx AFTER insert, BEFORE audit —
      // exercises real production catch-block storage.delete() rollback path.
      if (__forceDbFailInTx) {
        __forceDbFailInTx();
        throw new Error('Forced DB failure for DEC-921 testing');
      }

      await auditWriter.record(tx, {
        actorId: input.actorId,
        action: 'CREATE',
        entityType: 'Attachment',
        entityId: row.id,
        correlationId: input.correlationId,
        oldValues: null,
        newValues: {
          taskId: row.taskId,
          commentId: row.commentId,
          mimeType: row.mimeType,
          fileSize: row.fileSize.toString(),
          originalFilename: row.originalFilename,
        },
        projectId,
      });

      return row;
    });

    return toAttachmentDTO(created);
  } catch (err) {
    if (writeSucceeded) {
      try {
        await storage.delete(storageKey);
      } catch (cleanupErr) {
        logger.error(
          { cleanupErr, storageKey },
          'Rollback cleanup failed — orphan may exist until F2 scan',
        );
      }
    }
    throw err;
  }
}

/**
 * Get attachment for download (streaming handoff to Package D).
 * Package D does pipeline() + req.on('close').
 */
export async function getAttachmentForDownload(input: {
  id: string;
  actorId: string;
  actorGlobalRole: GlobalRole;
}): Promise<{ attachment: AttachmentDTO; readStream: Readable }> {
  const attachment = await repo.findByIdNotDeleted(input.id);
  if (!attachment) {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  await assertReadAccess(attachment, input.actorId, input.actorGlobalRole);

  const storage = getStorageAdapter();
  try {
    const readStream = storage.read(attachment.storageKey);
    return { attachment: toAttachmentDTO(attachment), readStream };
  } catch (err) {
    if (err instanceof StorageError) throw mapStorageError(err);
    throw err;
  }
}

/**
 * Get attachment for preview (DEC-920 — safe MIME types only).
 */
export async function getAttachmentForPreview(input: {
  id: string;
  actorId: string;
  actorGlobalRole: GlobalRole;
}): Promise<{ attachment: AttachmentDTO; readStream: Readable }> {
  const attachment = await repo.findByIdNotDeleted(input.id);
  if (!attachment) {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  // Fix 7 + A0.7: Set.has() instead of as never cast + AppError(422, code)
  if (!PREVIEWABLE_MIME_SET.has(attachment.mimeType)) {
    throw new AppError(
      'Preview not supported for this file type',
      422,
      ERROR_CODES.ATTACHMENT_PREVIEW_NOT_SUPPORTED,
    );
  }

  await assertReadAccess(attachment, input.actorId, input.actorGlobalRole);

  const storage = getStorageAdapter();
  try {
    const readStream = storage.read(attachment.storageKey);
    return { attachment: toAttachmentDTO(attachment), readStream };
  } catch (err) {
    if (err instanceof StorageError) throw mapStorageError(err);
    throw err;
  }
}

/**
 * List attachments with per-row uploader filter (DEC-924 / Fix 2).
 */
export async function listAttachments(input: {
  parent: { taskId: string } | { commentId: string };
  filters: ListAttachmentsFilters;
  actorId: string;
  actorGlobalRole: GlobalRole;
}): Promise<AttachmentListDTO> {
  const projectId = await repo.findParentProject(input.parent);
  if (!projectId) {
    throw new NotFoundError('Parent not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  const access = await getProjectAccess(projectId, input.actorId, input.actorGlobalRole);
  if (!access) {
    throw new ForbiddenError(
      'You are not a member of this project',
      ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
    );
  }

  // Fix 2: Manager/Admin see ALL deleted; others see only own deleted
  const canSeeAllDeleted = input.actorGlobalRole === 'Administrator' || access.role === 'Manager';

  const { rows, total } = await repo.listByParent(input.parent, input.filters, {
    viewerUserId: input.actorId,
    canSeeAllDeleted,
  });

  return toAttachmentListDTO(rows, total, input.filters.page, input.filters.limit);
}

/**
 * Soft-delete attachment (DEC-922 + DEC-904).
 *
 * NOTE (Fix 10 — uploader-left-project authz): Uploader who has been REMOVED
 * from project cannot delete their own attachment (assertReadAccess fails
 * first with 404). Intentional — project state should not be mutated by
 * non-members. GDPR "right to erasure" handled via admin support ticket.
 */
export async function deleteAttachment(input: {
  id: string;
  actorId: string;
  actorGlobalRole: GlobalRole;
  correlationId: string;
}): Promise<void> {
  // Fix 15: Look up including deleted so already-deleted can return 409 AFTER authz
  const attachment = await repo.findByIdIncludingDeleted(input.id);
  if (!attachment) {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  // Authz checks FIRST — prevents attacker from distinguishing missing vs
  // unauthorized vs already-deleted (anti-enumeration preserved)
  const { projectId, role } = await assertReadAccess(
    attachment,
    input.actorId,
    input.actorGlobalRole,
  );
  assertDeleteOrRestoreAuthz(attachment, input.actorId, input.actorGlobalRole, role);

  if (attachment.deletedAt) {
    throw new ConflictError(
      'Attachment is already deleted',
      ERROR_CODES.ATTACHMENT_ALREADY_DELETED,
    );
  }

  await prisma.$transaction(async (tx) => {
    const updated = await repo.softDelete(input.id, input.actorId, tx);
    await auditWriter.record(tx, {
      actorId: input.actorId,
      action: 'DELETE',
      entityType: 'Attachment',
      entityId: updated.id,
      correlationId: input.correlationId,
      oldValues: { deletedAt: null, deletedBy: null },
      newValues: {
        deletedAt: updated.deletedAt?.toISOString() ?? null,
        deletedBy: updated.deletedBy,
      },
      projectId,
    });
  });
}

/**
 * Restore soft-deleted attachment (DEC-922 + DEC-923).
 * Fix 4: enforces 30-day restore window.
 * A0.6: audits with action='UPDATE' and newValues.restored=true to satisfy
 * PostgreSQL audit_logs_action_check ('CREATE' | 'UPDATE' | 'DELETE').
 */
export async function restoreAttachment(input: {
  id: string;
  actorId: string;
  actorGlobalRole: GlobalRole;
  correlationId: string;
}): Promise<RestoreAttachmentResult> {
  const attachment = await repo.findByIdIncludingDeleted(input.id);
  if (!attachment) {
    throw new NotFoundError('Attachment not found', ERROR_CODES.ATTACHMENT_NOT_FOUND);
  }

  const { projectId, role } = await assertReadAccess(
    attachment,
    input.actorId,
    input.actorGlobalRole,
  );

  assertDeleteOrRestoreAuthz(attachment, input.actorId, input.actorGlobalRole, role);

  if (!attachment.deletedAt) {
    throw new ConflictError('Attachment is not soft-deleted', ERROR_CODES.ATTACHMENT_NOT_DELETED);
  }

  // Fix 4: 30-day restore window enforcement
  const cutoff = new Date(Date.now() - SOFT_DELETE_RESTORE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  if (attachment.deletedAt < cutoff) {
    throw new ConflictError(
      `Restore window expired (${SOFT_DELETE_RESTORE_WINDOW_DAYS} days)`,
      ERROR_CODES.ATTACHMENT_NOT_DELETED,
    );
  }

  const restored = await prisma.$transaction(async (tx) => {
    const row = await repo.restore(input.id, tx);
    await auditWriter.record(tx, {
      actorId: input.actorId,
      action: 'UPDATE', // A0.6: satisfies audit_logs_action_check
      entityType: 'Attachment',
      entityId: row.id,
      correlationId: input.correlationId,
      oldValues: {
        deletedAt: attachment.deletedAt?.toISOString() ?? null,
        deletedBy: attachment.deletedBy,
      },
      newValues: {
        deletedAt: null,
        deletedBy: null,
        restored: true, // Distinguishes restore from generic update
      },
      projectId,
    });
    return row;
  });

  return { restored: true, attachment: toAttachmentDTO(restored) };
}
