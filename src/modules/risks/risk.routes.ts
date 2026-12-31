/**
 * @file src/modules/risks/risk.routes.ts
 * @description Express routes for Phase 12 PIRAE Risk endpoints (Chunk 12-C).
 *
 * Mounted at /risks by src/routes/v1.ts → final URLs:
 *  - GET   /api/v1/risks
 *  - GET   /api/v1/risks/projects/:projectId/trends
 *  - GET   /api/v1/risks/projects/:projectId
 *  - GET   /api/v1/risks/users/:userId/workload-global
 *  - GET   /api/v1/risks/:riskId
 *  - PATCH /api/v1/risks/:riskId/resolve
 *
 * Frozen decisions:
 *  - 12C-D2: Service-level checks for /:riskId and /:riskId/resolve;
 *            reuse requireProjectMember on /projects/:projectId*.
 *  - 12C-D4: /users/:userId/workload-global is Administrator-only (INFO_LEAK prevention).
 *  - 12C-D5: authorize BEFORE validate on all 6 routes; static sub-routes mounted
 *            BEFORE /:riskId to prevent route shadowing.
 */

import { Router } from 'express';
import { authenticate } from '../../core/middleware/authenticate.js';
import { authorize } from '../../core/middleware/authorize.js';
import { requireProjectMember } from '../../core/middleware/requireProjectMember.js';
import { validate } from '../../core/middleware/validate.js';
import { riskController } from './risk.controller.js';
import {
  listRisksQuerySchema,
  projectIdParamSchema,
  riskIdParamSchema,
  trendsQuerySchema,
  userIdParamSchema,
} from './risk.validation.js';

export const risksRouter = Router();

risksRouter.use(authenticate);

// 1. Paginated risk list (E-028 scope)
risksRouter.get(
  '/',
  authorize('Administrator', 'Project Manager'),
  validate({ query: listRisksQuerySchema }),
  riskController.list,
);

// 2. Option B Enhancement — Daily UTC trend buckets (must precede /:riskId)
risksRouter.get(
  '/projects/:projectId/trends',
  authorize('Administrator', 'Project Manager'),
  validate({ params: projectIdParamSchema, query: trendsQuerySchema }),
  requireProjectMember,
  riskController.getTrends,
);

// 3. Latest snapshot for a project (must precede /:riskId)
risksRouter.get(
  '/projects/:projectId',
  authorize('Administrator', 'Project Manager'),
  validate({ params: projectIdParamSchema }),
  requireProjectMember,
  riskController.latestForProject,
);

// 4. Option B Enhancement — Cross-project user workload (Admin-only, must precede /:riskId)
risksRouter.get(
  '/users/:userId/workload-global',
  authorize('Administrator'),
  validate({ params: userIdParamSchema }),
  riskController.getCrossProjectWorkload,
);

// 5. Single risk assessment detail (404 INFO_LEAK for cross-scope PM)
risksRouter.get(
  '/:riskId',
  authorize('Administrator', 'Project Manager'),
  validate({ params: riskIdParamSchema }),
  riskController.getById,
);

// 6. Manual resolve (E-035; 404 INFO_LEAK for cross-scope PM, 409 if already resolved)
risksRouter.patch(
  '/:riskId/resolve',
  authorize('Administrator', 'Project Manager'),
  validate({ params: riskIdParamSchema }),
  riskController.resolve,
);
