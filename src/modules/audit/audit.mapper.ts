/**
 * @file src/modules/audit/audit.mapper.ts
 * @description Pure synchronous transformation helpers for Phase 11 Audit module.
 *
 * Transforms `AuditLogWithRelations` (Chunk 11-B repository output) into the
 * public `AuditLogDTO`. Applies read-time sanitization (D4) to protect against
 * the 21 legacy direct `tx.auditLog.create` write sites that bypass writer-level
 * sanitization.
 *
 * Mirrors `analytics.mapper.ts` structure. Zero DB, zero HTTP, zero services.
 */

import { sanitizeAuditValue } from '../../core/audit/sanitize.js';
import type {
  AuditAction,
  AuditLogDTO,
  AuditLogWithRelations,
} from './audit.types.js';

/**
 * FR-AUD-01 / Decision N2 — Narrows a raw action string to the frozen union.
 * Defensive fallback: 'CREATE' on unexpected value (unreachable via CHECK constraint
 * on audit_logs.action, but kept for defense-in-depth — mirrors `toTaskStatus`
 * pattern in analytics.mapper.ts).
 */
export function toAuditAction(value: string): AuditAction {
  if (value === 'CREATE' || value === 'UPDATE' || value === 'DELETE') {
    return value;
  }
  return 'CREATE'; // defensive fallback — CHECK constraint prevents invalid values in DB
}

/**
 * D4 — Sanitizes a JSONB value from the audit log using read-time
 * `sanitizeAuditValue` (recursively redacts 16 sensitive key names to '[REDACTED]').
 *
 * Returns null if input is null/undefined OR not a plain object (defensive
 * against legacy malformed JSONB rows).
 *
 * Idempotent — safe if write-time already sanitized (auditWriter callers).
 * Protects against the 21 direct `tx.auditLog.create` write sites.
 */
function toSanitizedRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const sanitized = sanitizeAuditValue(value);
  if (
    typeof sanitized !== 'object' ||
    sanitized === null ||
    Array.isArray(sanitized)
  ) {
    return null;
  }
  return sanitized as Record<string, unknown>;
}

/**
 * FR-AUD-01..06 — Maps `AuditLogWithRelations` to public `AuditLogDTO`.
 *
 * - D4: oldValues / newValues sanitized via read-time sanitizeAuditValue
 * - D6: ipAddress / userAgent omitted (columns don't exist in audit_logs)
 * - D1 amendment: projectTitle resolved from `row.project?.title` (manual join
 *   constructed by Chunk 11-B repository — no Prisma @relation)
 * - Actor fields narrowed from Prisma include
 * - timestamp serialized to ISO-8601 UTC string
 */
export function toAuditLogDTO(row: AuditLogWithRelations): AuditLogDTO {
  return {
    id: row.id,
    actorId: row.actorId,
    actor: row.actor
      ? {
          id: row.actor.id,
          fullName: row.actor.fullName,
          email: row.actor.email,
          globalRole: row.actor.globalRole,
        }
      : null,
    action: toAuditAction(row.action),
    entityType: row.entityType,
    entityId: row.entityId,
    oldValues: toSanitizedRecord(row.oldValues),
    newValues: toSanitizedRecord(row.newValues),
    correlationId: row.correlationId,
    projectId: row.projectId,
    projectTitle: row.project?.title ?? null,
    timestamp: row.timestamp.toISOString(),
  };
}
