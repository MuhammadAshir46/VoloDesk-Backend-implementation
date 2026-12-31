/**
 * @file src/modules/risks/risk.service.ts
 * @description Business logic and E-028 scope enforcement for Phase 12 PIRAE HTTP endpoints.
 *
 * Frozen decisions:
 *  - 12C-D1: Consumes frozen 12-A ServiceContext ({ userId, globalRole, correlationId }),
 *            RiskScope, RiskTrendDTO (days), and CrossProjectWorkloadDTO verbatim.
 *  - 12C-D2: Service-level checks for GET /:riskId and PATCH /:riskId/resolve.
 *  - 12C-D3: Non-member PM gets 404 RISK_NOT_FOUND (INFO_LEAK); membership checked BEFORE
 *            status check; race-safe updateMany + auditWriter.record inside $transaction;
 *            strict 3-key risk.updated emitted post-commit best-effort.
 *  - 12C-D4: Cross-project workload is Admin-only (route gate) and returns 404 USER_NOT_FOUND
 *            ("User not found or inactive") for missing/inactive users.
 */

import { prisma } from '../../core/db/prisma.js';
import { auditWriter } from '../../core/audit/audit-writer.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import type { PaginationMeta } from '../../core/responses/index.js';
import { projectsRepository } from '../projects/index.js';
import { riskConfig } from './risk.config.js';
import {
  toCrossProjectWorkloadDTO,
  toRiskAssessmentDTO,
  toRiskTrendDTO,
} from './risk.mapper.js';
import { publishRiskUpdated } from './risk.publisher.js';
import { riskRepository } from './risk.repository.js';
import type {
  CrossProjectWorkloadDTO,
  RiskAssessmentDTO,
  RiskScope,
  RiskTrendDTO,
  ServiceContext,
} from './risk.types.js';
import type { ListRisksQuery } from './risk.validation.js';

/**
 * E-028 LIST scope resolution:
 *  - Administrator → global
 *  - Project Manager + ?projectId=X → 404 PROJECT_NOT_FOUND / 403 AUTHZ_NOT_PROJECT_MEMBER / project
 *  - Project Manager without ?projectId → projects (all member project IDs)
 *  - Other roles → defensive 403 AUTHZ_FORBIDDEN
 */
async function resolveListScope(
  ctx: ServiceContext,
  requestedProjectId: string | undefined,
): Promise<RiskScope> {
  if (ctx.globalRole === 'Administrator') {
    return { kind: 'global' };
  }

  if (ctx.globalRole === 'Project Manager') {
    if (requestedProjectId) {
      const project = await projectsRepository.findById(requestedProjectId);
      if (!project) {
        throw new NotFoundError('Project not found', ERROR_CODES.PROJECT_NOT_FOUND);
      }
      const membership = await projectsRepository.findMember(
        requestedProjectId,
        ctx.userId,
      );
      if (!membership) {
        throw new ForbiddenError(
          'You are not a member of this project',
          ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER,
        );
      }
      return { kind: 'project', projectId: requestedProjectId };
    }

    const projectIds = await riskRepository.listMemberProjectIds(ctx.userId);
    return { kind: 'projects', projectIds };
  }

  throw new ForbiddenError(
    'Insufficient permissions to access risk assessments',
    ERROR_CODES.AUTHZ_FORBIDDEN,
  );
}

/**
 * Paginated list of risk assessments with E-028 scope enforcement.
 */
async function list(
  ctx: ServiceContext,
  query: ListRisksQuery,
): Promise<{ rows: RiskAssessmentDTO[]; meta: PaginationMeta }> {
  const scope = await resolveListScope(ctx, query.projectId);

  let allowedProjectIds: string[] | undefined;
  if (scope.kind === 'project') {
    allowedProjectIds = [scope.projectId];
  } else if (scope.kind === 'projects') {
    allowedProjectIds = scope.projectIds;
  }

  const { rows, total } = await riskRepository.list(query, allowedProjectIds);
  const dtos = rows.map(toRiskAssessmentDTO);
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
 * Latest risk snapshot for one project (Open before Resolved, max 200).
 * Project existence & membership enforced by `requireProjectMember` middleware.
 */
async function latestForProject(
  ctx: ServiceContext,
  projectId: string,
): Promise<RiskAssessmentDTO[]> {
  if (ctx.globalRole !== 'Administrator' && ctx.globalRole !== 'Project Manager') {
    throw new ForbiddenError(
      'Insufficient permissions to access risk assessments',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }
  const rows = await riskRepository.latestForProject(projectId);
  return rows.map(toRiskAssessmentDTO);
}

/**
 * Single risk assessment detail with INFO_LEAK mitigation (404 for cross-scope PM).
 */
async function getById(
  ctx: ServiceContext,
  riskId: string,
): Promise<RiskAssessmentDTO> {
  if (ctx.globalRole !== 'Administrator' && ctx.globalRole !== 'Project Manager') {
    throw new ForbiddenError(
      'Insufficient permissions to access risk assessments',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }

  const row = await riskRepository.findById(riskId);
  if (!row) {
    throw new NotFoundError('Risk assessment not found', ERROR_CODES.RISK_NOT_FOUND);
  }

  if (ctx.globalRole !== 'Administrator') {
    const membership = await projectsRepository.findMember(row.projectId, ctx.userId);
    if (!membership) {
      throw new NotFoundError('Risk assessment not found', ERROR_CODES.RISK_NOT_FOUND);
    }
  }

  return toRiskAssessmentDTO(row);
}

/**
 * Manual resolve (E-035): membership BEFORE status check (INFO_LEAK),
 * race-safe transactional update + audit row, best-effort post-commit socket emit.
 */
async function resolve(
  ctx: ServiceContext,
  riskId: string,
): Promise<RiskAssessmentDTO> {
  if (ctx.globalRole !== 'Administrator' && ctx.globalRole !== 'Project Manager') {
    throw new ForbiddenError(
      'Insufficient permissions to resolve risk assessments',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }

  const row = await riskRepository.findById(riskId);
  if (!row) {
    throw new NotFoundError('Risk assessment not found', ERROR_CODES.RISK_NOT_FOUND);
  }

  if (ctx.globalRole !== 'Administrator') {
    const membership = await projectsRepository.findMember(row.projectId, ctx.userId);
    if (!membership) {
      throw new NotFoundError('Risk assessment not found', ERROR_CODES.RISK_NOT_FOUND);
    }
  }

  if (row.status === 'Resolved') {
    throw new ConflictError(
      'Risk assessment is already resolved',
      ERROR_CODES.RISK_ALREADY_RESOLVED,
    );
  }

  const now = new Date();
  const updatedRow = await prisma.$transaction(async (tx) => {
    const resolved = await riskRepository.resolveOpenById(tx, riskId, now);
    if (!resolved) {
      throw new ConflictError(
        'Risk assessment is already resolved',
        ERROR_CODES.RISK_ALREADY_RESOLVED,
      );
    }

    await auditWriter.record(tx, {
      actorId: ctx.userId,
      action: 'UPDATE',
      entityType: 'RiskAssessment',
      entityId: riskId,
      correlationId: ctx.correlationId,
      oldValues: {
        status: row.status,
        resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      },
      newValues: {
        status: 'Resolved',
        resolvedAt: now.toISOString(),
      },
      projectId: row.projectId,
    });

    return resolved;
  });

  await publishRiskUpdated(row.projectId, {
    riskId,
    status: 'Resolved',
    resolvedAt: now.toISOString(),
  }).catch(() => undefined);

  return toRiskAssessmentDTO(updatedRow);
}

/**
 * Daily UTC risk trend buckets for a project (Option B enhancement).
 * Project existence & membership enforced by `requireProjectMember` middleware.
 */
async function getTrends(
  ctx: ServiceContext,
  projectId: string,
  days: number,
): Promise<RiskTrendDTO> {
  if (ctx.globalRole !== 'Administrator' && ctx.globalRole !== 'Project Manager') {
    throw new ForbiddenError(
      'Insufficient permissions to access risk trends',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }
  const buckets = await riskRepository.getDailyTrendsByProject(
    projectId,
    days,
    new Date(),
  );
  return toRiskTrendDTO(projectId, days, buckets);
}

/**
 * Admin-only cross-project active workload view (Option B enhancement, 12C-D4 / E-036).
 */
async function getCrossProjectWorkload(
  ctx: ServiceContext,
  userId: string,
): Promise<CrossProjectWorkloadDTO> {
  if (ctx.globalRole !== 'Administrator') {
    throw new ForbiddenError(
      'Administrator access required for cross-project workload',
      ERROR_CODES.AUTHZ_FORBIDDEN,
    );
  }

  const source = await riskRepository.getCrossProjectWorkloadSource(userId);
  if (!source) {
    throw new NotFoundError(
      'User not found or inactive',
      ERROR_CODES.USER_NOT_FOUND,
    );
  }

  return toCrossProjectWorkloadDTO(source, riskConfig);
}

export const riskService = {
  list,
  latestForProject,
  getById,
  resolve,
  getTrends,
  getCrossProjectWorkload,
} as const;

export type RiskService = typeof riskService;
