/**
 * @file src/modules/audit/audit.types.ts
 * @description Public types for Phase 11 Audit module.
 *
 * Mirrors `analytics.types.ts` structure. Frozen decisions:
 *  - D6: ipAddress/userAgent omitted (columns don't exist in audit_logs schema)
 *  - D7: AuditAction as local TS union (no Prisma enum — mirrors analytics TaskStatus)
 *  - D1 amendment: projectId is FK-less nullable UUID; projectTitle resolved via
 *    manual join in Chunk 11-B repository (no Prisma @relation)
 */

/**
 * FR-AUD-01 — Frozen action enum matching `audit_logs.action` CHECK constraint.
 * Values: 'CREATE' | 'UPDATE' | 'DELETE' (per migration 20261104155425 CHECK).
 */
export type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE';

/**
 * FR-AUD-01 — Actor summary embedded in AuditLogDTO.
 * Populated via `actor` Prisma relation when actorId is not null.
 */
export interface AuditLogActor {
  id: string;
  fullName: string;
  email: string;
  globalRole: string;
}

/**
 * FR-AUD-01..06 — Public response DTO for GET /audit and GET /audit/:auditId.
 *
 * Fields match Sprint 12 §6 (lines 993-1091) EXCEPT ipAddress and userAgent
 * (omitted per D6 — columns don't exist in audit_logs schema).
 *
 * `projectTitle` resolved via manual join in Chunk 11-B repository (no Prisma
 * @relation on projectId — see D1 amendment in PHASE_11_DECISION_LOG.md).
 *
 * `oldValues` and `newValues` are read-time sanitized via `sanitizeAuditValue`
 * (D4) — protects against the 21 legacy direct `tx.auditLog.create` write sites.
 */
export interface AuditLogDTO {
  id: string;
  actorId: string | null;
  actor: AuditLogActor | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  correlationId: string;
  projectId: string | null;
  projectTitle: string | null;
  timestamp: string; // ISO-8601 UTC string
}

/**
 * E-028 — Scope resolution output from service layer.
 * Determines which audit rows a caller is authorized to read.
 *
 * - global: Administrator — unfiltered (all rows)
 * - project: Project Manager with projectId query + verified membership
 * - self: Project Manager without projectId — only rows where actor_id = self
 */
export type AuditScope =
  | { kind: 'global' }
  | { kind: 'project'; projectId: string }
  | { kind: 'self'; actorId: string };

/**
 * Repository-internal mapper input shape — NOT a public DTO.
 *
 * Constructed by Chunk 11-B repository via Prisma findMany with:
 * - Prisma include: { actor: { select: { id, fullName, email, globalRole } } }
 * - Manual project-title resolution (batch query projects for non-null projectIds)
 *
 * NOTE: `project` is nullable — manual join only populates when project_id is
 * non-null AND project row still exists.
 *
 * `action` is `string` from Prisma (VARCHAR(50)) — mapper narrows via
 * `toAuditAction` with defensive fallback.
 */
export interface AuditLogWithRelations {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValues: unknown;
  newValues: unknown;
  correlationId: string;
  projectId: string | null;
  timestamp: Date;
  actor: {
    id: string;
    fullName: string;
    email: string;
    globalRole: string;
  } | null;
  project: { title: string } | null;
}
