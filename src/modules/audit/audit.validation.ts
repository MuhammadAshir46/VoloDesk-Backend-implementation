/**
 * @file src/modules/audit/audit.validation.ts
 * @description Zod validation schemas for Phase 11 Audit endpoints.
 *
 * Mirrors Sprint 12 §7 (lines 1096-1166) exactly, except:
 *  - No ipAddress/userAgent query params (D6 — not in DTO either)
 *  - Uses actual repo conventions (from analytics.validation.ts pattern)
 */

import { z } from 'zod';

/**
 * FR-AUD-01 — Frozen action enum (mirrors CHECK constraint on audit_logs.action).
 * Values: CREATE | UPDATE | DELETE.
 */
export const auditActionSchema = z.enum(['CREATE', 'UPDATE', 'DELETE']);

/**
 * FR-AUD-01..06 — Validates `:auditId` route parameter as a UUID.
 */
export const auditIdParamSchema = z.object({
  auditId: z.string().uuid('Invalid audit ID'),
});

/**
 * FR-AUD-01..06 — Validates query parameters for GET /audit.
 *
 * Defaults: page = 1, limit = 20 (max 100).
 * All filters optional. Unknown keys stripped (matches analytics validation pattern).
 * `from` must be <= `to` when both provided (refine).
 *
 * Note: projectId filter triggers E-028 PM scope resolution in service
 * (project-scoped vs self view — see Chunk 11-C).
 */
export const listAuditQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    actorId: z.string().uuid().optional(),
    action: auditActionSchema.optional(),
    entityType: z.string().trim().min(1).max(100).optional(),
    entityId: z.string().uuid().optional(),
    correlationId: z.string().uuid().optional(),
    projectId: z.string().uuid().optional(),
    from: z
      .string()
      .datetime({ offset: true, message: 'Invalid ISO-8601 datetime for "from"' })
      .transform((v) => new Date(v))
      .optional(),
    to: z
      .string()
      .datetime({ offset: true, message: 'Invalid ISO-8601 datetime for "to"' })
      .transform((v) => new Date(v))
      .optional(),
  })
  .refine(
    (v) => !v.from || !v.to || v.from.getTime() <= v.to.getTime(),
    { message: '"from" must be before or equal to "to"' },
  );

/** Validated `:auditId` route parameter payload. */
export type AuditIdParam = z.infer<typeof auditIdParamSchema>;

/** Validated query parameters for listing audit logs. */
export type ListAuditQuery = z.infer<typeof listAuditQuerySchema>;
