/**
 * @file src/modules/audit/audit.controller.ts
 * @description HTTP handlers for Phase 11 Audit read endpoints.
 *
 * Thin layer — no business logic, no direct repository access.
 * All scope resolution + membership checks are delegated to auditService.
 * Request bodies/query/params are pre-validated by validate() middleware.
 */

import type { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendPaginated } from '../../core/responses/index.js';
import { auditService } from './audit.service.js';
import type { ListAuditQuery } from './audit.validation.js';

export const auditController = {
  /**
   * GET /api/v1/audit — paginated list with E-028 scope resolution.
   * Query is pre-validated + coerced by listAuditQuerySchema.
   */
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = {
        actorId: req.user!.id,
        actorGlobalRole: req.user!.globalRole,
      };
      const query = req.query as unknown as ListAuditQuery;
      const result = await auditService.list(ctx, query);
      sendPaginated(res, result.rows, result.meta);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/audit/:auditId — single audit row with E-028 scope check.
   * Params are pre-validated by auditIdParamSchema (UUID).
   */
  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = {
        actorId: req.user!.id,
        actorGlobalRole: req.user!.globalRole,
      };
      const auditId = req.params.auditId!;
      const dto = await auditService.getById(ctx, auditId);
      sendSuccess(res, dto);
    } catch (err: unknown) {
      next(err);
    }
  },
} as const;
