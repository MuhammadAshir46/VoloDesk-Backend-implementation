/**
 * @file src/modules/audit/index.ts
 * @description Barrel export for Phase 11 Audit module.
 *
 * Mirrors analytics/index.ts structure.
 */

// Routes
export { auditRouter } from './audit.routes.js';

// Controller
export { auditController } from './audit.controller.js';

// Service
export { auditService } from './audit.service.js';
export type { AuditService, ServiceContext } from './audit.service.js';

// Repository (11-B — re-exported for 11-C consumers + future phases)
export { auditRepository } from './audit.repository.js';
export type { AuditRepository } from './audit.repository.js';

// Types (11-A — re-exported for cross-module use)
export type {
  AuditAction,
  AuditLogActor,
  AuditLogDTO,
  AuditScope,
  AuditLogWithRelations,
} from './audit.types.js';

// Validation (11-A — re-exported for controller + future consumers)
export {
  auditActionSchema,
  auditIdParamSchema,
  listAuditQuerySchema,
} from './audit.validation.js';
export type { AuditIdParam, ListAuditQuery } from './audit.validation.js';

// Mapper (11-A — re-exported for 11-D API tests)
export { toAuditAction, toAuditLogDTO } from './audit.mapper.js';
