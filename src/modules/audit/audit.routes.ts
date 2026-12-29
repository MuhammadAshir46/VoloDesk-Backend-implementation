/**
 * @file src/modules/audit/audit.routes.ts
 * @description Routes for Phase 11 Audit module.
 *
 * Mounted at /audit by src/routes/v1.ts → final URLs:
 *  - GET /api/v1/audit
 *  - GET /api/v1/audit/:auditId
 *
 * Middleware order (Sprint 12 §12, verified HIGH confidence):
 *   authenticate → authorize → validate → controller
 *
 * authorize BEFORE validate ensures Team Member / Viewer always get
 * 403 AUTHZ_FORBIDDEN (never 422 VALIDATION_ERROR from schema probing).
 */

import { Router } from 'express';
import { authenticate } from '../../core/middleware/authenticate.js';
import { authorize } from '../../core/middleware/authorize.js';
import { validate } from '../../core/middleware/validate.js';
import { auditController } from './audit.controller.js';
import {
  auditIdParamSchema,
  listAuditQuerySchema,
} from './audit.validation.js';

export const auditRouter = Router();

auditRouter.use(authenticate);

auditRouter.get(
  '/',
  authorize('Administrator', 'Project Manager'),
  validate({ query: listAuditQuerySchema }),
  auditController.list,
);

auditRouter.get(
  '/:auditId',
  authorize('Administrator', 'Project Manager'),
  validate({ params: auditIdParamSchema }),
  auditController.getById,
);
