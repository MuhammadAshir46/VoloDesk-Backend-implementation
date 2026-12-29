/**
 * @file src/modules/audit/audit.repository.ts
 * @description Data-access layer for Phase 11 Audit read endpoints.
 *
 * READ-ONLY: no writes, no audit rows created.
 *
 * DESIGN (frozen decisions verified via pre-exec):
 * - D1 amendment: audit_logs.project_id is FK-less — no Prisma @relation.
 *   projectTitle resolved via manual batch query (no N+1).
 * - D3: tasks.repository.listHistory untouched (Phase 5-9 frozen).
 * - D6: ipAddress/userAgent omitted.
 * - D7: AuditAction as TS union (no Prisma enum).
 *
 * SCOPE AUTHORITY: buildWhere applies scope first, filters second.
 * filters.projectId only applied in 'global' scope; filters.actorId ignored in
 * 'self' scope — prevents E-028 override.
 *
 * SORT: deterministic `timestamp DESC, id DESC` per repo convention.
 *
 * MEMBERSHIP & PROJECT EXISTENCE: NOT checked here — Chunk 11-C service
 * delegates to projectsRepository.findMember / projectsRepository.findById.
 */

import type { Prisma } from '@prisma/client';
import { prisma } from '../../core/db/prisma.js';
import type {
  AuditLogWithRelations,
  AuditScope,
} from './audit.types.js';
import type { ListAuditQuery } from './audit.validation.js';

/**
 * Prisma select for actor relation — matches AuditLogWithRelations.actor shape.
 */
const AUDIT_ACTOR_SELECT = {
  id: true,
  fullName: true,
  email: true,
  globalRole: true,
} as const;

/**
 * Builds Prisma where-input from scope + filters.
 *
 * Scope is authoritative; filters narrow but never override:
 *  - global: no scope filter; filters.projectId and filters.actorId allowed
 *  - project: where.projectId = scope.projectId (filters.projectId IGNORED)
 *  - self: where.actorId = scope.actorId (filters.projectId + filters.actorId IGNORED)
 *
 * All 10 filters combine via AND. from/to are inclusive (gte/lte) per validation refine.
 */
function buildWhere(
  scope: AuditScope,
  filters: ListAuditQuery,
): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};

  switch (scope.kind) {
    case 'global':
      break;
    case 'project':
      where.projectId = scope.projectId;
      break;
    case 'self':
      where.actorId = scope.actorId;
      break;
  }

  // actorId filter ignored in 'self' scope — prevents PM scope override (E-028).
  if (filters.actorId && scope.kind !== 'self') {
    where.actorId = filters.actorId;
  }

  if (filters.action) where.action = filters.action;
  if (filters.entityType) where.entityType = filters.entityType;
  if (filters.entityId) where.entityId = filters.entityId;
  if (filters.correlationId) where.correlationId = filters.correlationId;

  // projectId filter ONLY applied to global scope — prevents PM scope override (E-028).
  if (filters.projectId && scope.kind === 'global') {
    where.projectId = filters.projectId;
  }

  if (filters.from || filters.to) {
    where.timestamp = {
      ...(filters.from ? { gte: filters.from } : {}),
      ...(filters.to ? { lte: filters.to } : {}),
    };
  }

  return where;
}

/**
 * Batch resolves project titles for a set of audit rows (D1 amendment — manual
 * join since project_id has NO FK / @relation).
 *
 * Batch pattern (avoids N+1):
 *  1. Collect distinct non-null projectIds from all rows
 *  2. Single prisma.project.findMany({ where: { id: { in: [...] } } })
 *  3. Build id → title Map
 *  4. Attach { title } | null per row
 *
 * Null handling:
 *  - row.projectId === null → project: null
 *  - row.projectId set but project deleted → project: null (no row in Map)
 *  - row.projectId set + project exists → project: { title: '...' }
 */
async function attachProjects(
  rows: Omit<AuditLogWithRelations, 'project'>[],
): Promise<AuditLogWithRelations[]> {
  const projectIds = Array.from(
    new Set(
      rows
        .map((r) => r.projectId)
        .filter((id): id is string => id !== null),
    ),
  );

  if (projectIds.length === 0) {
    return rows.map((row) => ({ ...row, project: null }));
  }

  const projects = await prisma.project.findMany({
    where: { id: { in: projectIds } },
    select: { id: true, title: true },
  });
  const titleMap = new Map(projects.map((p) => [p.id, p.title]));

  return rows.map((row) => {
    const title = row.projectId ? titleMap.get(row.projectId) : undefined;
    return {
      ...row,
      project: title !== undefined ? { title } : null,
    };
  });
}

/**
 * FR-AUD-01..06 — Lists audit logs matching scope + filters.
 * Paginated via offset (skip/take). Sort: timestamp DESC, id DESC.
 *
 * @param scope - E-028 scope (global | project | self)
 * @param filters - Validated query params (10 filters + page + limit)
 * @returns Paginated rows with actor + project relations resolved
 */
async function list(
  scope: AuditScope,
  filters: ListAuditQuery,
): Promise<{ rows: AuditLogWithRelations[]; total: number }> {
  const where = buildWhere(scope, filters);

  const [rawRows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
      include: {
        actor: { select: AUDIT_ACTOR_SELECT },
      },
    }),
    prisma.auditLog.count({ where }),
  ]);

  const rows = await attachProjects(
    rawRows as Omit<AuditLogWithRelations, 'project'>[],
  );
  return { rows, total };
}

/**
 * FR-AUD-01..06 — Fetches a single audit row by ID with actor + project resolved.
 *
 * Returns null if row missing. Does NOT check scope — Chunk 11-C service
 * performs scope check and throws 404 AUDIT_NOT_FOUND for cross-scope access.
 *
 * @param id - Audit row UUID
 * @returns Row with relations, or null
 */
async function findById(id: string): Promise<AuditLogWithRelations | null> {
  const row = await prisma.auditLog.findUnique({
    where: { id },
    include: {
      actor: { select: AUDIT_ACTOR_SELECT },
    },
  });

  if (!row) return null;

  const rows = await attachProjects([row as Omit<AuditLogWithRelations, 'project'>]);
  return rows[0] ?? null;
}

export const auditRepository = {
  list,
  findById,
} as const;

export type AuditRepository = typeof auditRepository;
