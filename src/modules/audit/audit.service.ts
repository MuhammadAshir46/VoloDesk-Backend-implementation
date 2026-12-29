/**
 * @file src/modules/audit/audit.service.ts
 * @description Business logic for Phase 11 Audit read endpoints.
 *
 * E-028 scope resolution:
 *  - Administrator → global (all rows, filters narrow freely)
 *  - Project Manager + ?projectId=X → project scope (after 404/403 gate)
 *  - Project Manager without ?projectId → self scope (actorId = self)
 *  - Team Member / Viewer → defensive 403 (middleware blocks first)
 *
 * DETAIL (GET /audit/:auditId) uses 404 AUDIT_NOT_FOUND for all cross-scope
 * access — INFO_LEAK mitigation (per Sprint 12 TS-AUD-14). LIST uses 403
 * AUTHZ_NOT_PROJECT_MEMBER (per Sprint 12 TS-AUD-11) because ?projectId
 * explicitly names the resource.
 *
 * READ-ONLY. No writes, no audit rows created by this module.
 */

import { NotFoundError, ForbiddenError } from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import type { GlobalRole } from '../../core/middleware/authorize.js';
import type { PaginationMeta } from '../../core/responses/index.js';
import { projectsRepository } from '../projects/index.js';
import { auditRepository } from './audit.repository.js';
import { toAuditLogDTO } from './audit.mapper.js';
import type { AuditScope, AuditLogDTO } from './audit.types.js';
import type { ListAuditQuery } from './audit.validation.js';

/**
 * Request-scoped context — populated from req.user by the controller.
 * Local to audit module (no shared core ServiceContext exists in codebase;
 * each module defines its own per projects.service.ts:45, teams.service.ts:38).
 */
export interface ServiceContext {
  actorId: string;
  actorGlobalRole: GlobalRole;
  correlationId?: string;
}

/**
 * E-028 LIST scope resolution. Sequential fail-fast:
 *  1. findById → 404 PROJECT_NOT_FOUND if missing (avoids wasted membership query)
 *  2. findMember → 403 AUTHZ_NOT_PROJECT_MEMBER if not a member
 *  3. → { kind: 'project', projectId }
 *
 * Admin → global (no per-project gate).
 * PM without ?projectId → self (only rows where actor_id = self).
 * Defensive: other roles → 403 AUTHZ_FORBIDDEN (middleware blocks Team Member / Viewer first).
 */
async function resolveListScope(
  ctx: ServiceContext,
  requestedProjectId: string | undefined,
): Promise<AuditScope> {
  if (ctx.actorGlobalRole === 'Administrator') {
    return { kind: 'global' };
  }

  if (ctx.actorGlobalRole === 'Project Manager') {
    if (requestedProjectId) {
      const project = await projectsRepository.findById(requestedProjectId);
      if (!project) {
        throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
      }
      const membership = await projectsRepository.findMember(
        requestedProjectId,
        ctx.actorId,
      );
      if (!membership) {
        throw new ForbiddenError(
          'You are not a member of this project',
          ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
        );
      }
      return { kind: 'project', projectId: requestedProjectId };
    }
    return { kind: 'self', actorId: ctx.actorId };
  }

  // Defensive — unreachable via HTTP (authorize middleware blocks first).
  // Present for defense-in-depth: direct service callers cannot bypass role gate.
  throw new ForbiddenError(
    'Insufficient permissions to access audit logs',
    ERROR_CODES.AUTHZ_FORBIDDEN,
  );
}

/**
 * FR-AUD-01..06 — Paginated list with E-028 scope resolution.
 *
 * @param ctx - Service context (actorId, actorGlobalRole from req.user)
 * @param query - Validated query params (10 filters + page + limit; query.projectId drives scope)
 * @returns DTO array + pagination meta (totalPages = Math.ceil(total/limit); 0 on empty)
 */
async function list(
  ctx: ServiceContext,
  query: ListAuditQuery,
): Promise<{ rows: AuditLogDTO[]; meta: PaginationMeta }> {
  const scope = await resolveListScope(ctx, query.projectId);
  const { rows, total } = await auditRepository.list(scope, query);
  const dtos = rows.map(toAuditLogDTO);
  const totalPages = Math.ceil(total / query.limit);

  return {
    rows: dtos,
    meta: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
    },
  };
}

/**
 * FR-AUD-02..06 — Single audit row with E-028 scope enforcement.
 *
 * INFO_LEAK mitigation: every cross-scope path returns 404 AUDIT_NOT_FOUND —
 * never 403. Preserves existence opacity for out-of-scope rows (Sprint 12 TS-AUD-14).
 *
 * @param ctx - Service context
 * @param auditId - Validated UUID (from auditIdParamSchema)
 * @returns AuditLogDTO
 * @throws NotFoundError(AUDIT_NOT_FOUND) — row missing OR cross-scope (INFO_LEAK)
 * @throws ForbiddenError(AUTHZ_FORBIDDEN) — defensive, non-Admin/PM roles
 */
async function getById(
  ctx: ServiceContext,
  auditId: string,
): Promise<AuditLogDTO> {
  if (
    ctx.actorGlobalRole !== 'Administrator' &&
    ctx.actorGlobalRole !== 'Project Manager'
  ) {
    // Defensive — unreachable via HTTP. Fails closed before querying the DB.
    throw new ForbiddenError(
      'Insufficient permissions to access audit logs',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }

  const row = await auditRepository.findById(auditId);
  if (!row) {
    throw new NotFoundError(
      'Audit record not found',
      ERROR_CODES.AUDIT_NOT_FOUND,
    );
  }

  if (ctx.actorGlobalRole === 'Administrator') {
    return toAuditLogDTO(row);
  }

  if (row.projectId !== null) {
    // Project-scoped row — PM must be a member of that project.
    const membership = await projectsRepository.findMember(
      row.projectId,
      ctx.actorId,
    );
    if (!membership) {
      throw new NotFoundError(
        'Audit record not found',
        ERROR_CODES.AUDIT_NOT_FOUND,
      );
    }
    return toAuditLogDTO(row);
  }

  // Historical / non-project row — PM sees only own actions.
  if (row.actorId === ctx.actorId) {
    return toAuditLogDTO(row);
  }
  throw new NotFoundError(
    'Audit record not found',
    ERROR_CODES.AUDIT_NOT_FOUND,
  );
}

export const auditService = {
  list,
  getById,
} as const;

export type AuditService = typeof auditService;
