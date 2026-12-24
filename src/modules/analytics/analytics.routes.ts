/**
 * @file src/modules/analytics/analytics.routes.ts
 * @description Express routes for Phase 10 Advanced Analytics (read-only).
 *
 * Mounted at `/api/v1/analytics` in `src/routes/v1.ts` — internal paths begin at
 * `/projects/:projectId`.
 *
 * RBAC MATRIX (SRS §4.2, FR-RBAC-01..05, Decision F, NFR-PRIV-01):
 *   - GET /projects/:projectId               → all 4 global roles + project member (Admin bypasses)
 *   - GET /projects/:projectId/workload      → Admin, PM, Team Member + project member + Contributor+
 *   - GET /projects/:projectId/overdue       → all 4 global roles + project member (Admin bypasses)
 *   - GET /projects/:projectId/trends        → all 4 global roles + project member (Admin bypasses)
 *   - GET /projects/:projectId/dependencies  → all 4 global roles + project member (Admin bypasses)
 *   - GET /projects/:projectId/risks         → all 4 global roles + project member (Admin bypasses)
 *
 * R-11 CORRECTION:
 * Sprint 11 references non-existent helpers (`ANALYTICS_VIEW_BASIC`, `requirePermission`,
 * `membershipService`). This router uses the actual repository middleware chain matching
 * `tasks.routes.ts`.
 *
 * DECISION F (Viewer privacy / NFR-PRIV-01):
 * `/workload` enforces belt-and-suspenders protection:
 *   1. `authorize('Administrator', 'Project Manager', 'Team Member')` blocks global Viewers.
 *   2. `requireProjectContributor` blocks project-level Viewers (Manager or Contributor pass).
 *   3. Administrators pass both gates (`requireProjectMember` assigns `projectRole: 'Manager'`).
 *
 * NOTE: No `requireProjectManager` is used anywhere — analytics is strictly read-only.
 * Ordering: `validate({ params })` → `authorize` → `requireProjectMember`
 *   → (`requireProjectContributor` on `/workload`) → (`validate({ query })` on 3 routes)
 *   → controller.
 */

import { Router } from 'express';
import { authenticate } from '../../core/middleware/authenticate.js';
import { authorize } from '../../core/middleware/authorize.js';
import { requireProjectMember } from '../../core/middleware/requireProjectMember.js';
import { requireProjectContributor } from '../../core/middleware/requireProjectContributor.js';
import { validate } from '../../core/middleware/validate.js';
import { analyticsController } from './analytics.controller.js';
import {
  projectIdParamSchema,
  overdueQuerySchema,
  weeksQuerySchema,
} from './analytics.validation.js';

export const analyticsRouter = Router();
analyticsRouter.use(authenticate);

// ---------------------------------------------------------------
// GET /api/v1/analytics/projects/:projectId — main summary
// RBAC: all 4 global roles + project member (Admin bypasses)
// ---------------------------------------------------------------
analyticsRouter.get(
  '/projects/:projectId',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  requireProjectMember,
  analyticsController.getProjectAnalytics,
);

// ---------------------------------------------------------------
// GET /api/v1/analytics/projects/:projectId/workload — per-member workload
// RBAC: Decision F — Viewer privacy — Contributor+ required (both gates):
//   - authorize gate: excludes global Viewer at role-check layer
//   - requireProjectContributor: excludes project Viewer at role refinement layer
//   - Admin passes both (authorize includes Admin + requireProjectMember sets
//     projectRole='Manager' for admin bypass, which satisfies Contributor check)
// ---------------------------------------------------------------
analyticsRouter.get(
  '/projects/:projectId/workload',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  requireProjectMember,
  requireProjectContributor,
  analyticsController.getWorkload,
);

// ---------------------------------------------------------------
// GET /api/v1/analytics/projects/:projectId/overdue — paginated overdue list
// RBAC: all 4 global roles + project member
// Query: page (default 1), limit (default 20, max 100) — validated by Chunk A Zod
// ---------------------------------------------------------------
analyticsRouter.get(
  '/projects/:projectId/overdue',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  requireProjectMember,
  validate({ query: overdueQuerySchema }),
  analyticsController.getOverdueTasks,
);

// ---------------------------------------------------------------
// GET /api/v1/analytics/projects/:projectId/trends — weekly completion trends
// RBAC: all 4 global roles + project member
// Query: weeks (default 8, 1..52) — validated by Chunk A Zod (Decision J)
// ---------------------------------------------------------------
analyticsRouter.get(
  '/projects/:projectId/trends',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  requireProjectMember,
  validate({ query: weeksQuerySchema }),
  analyticsController.getTrends,
);

// ---------------------------------------------------------------
// GET /api/v1/analytics/projects/:projectId/dependencies — dependency blocking
// RBAC: all 4 global roles + project member
// ---------------------------------------------------------------
analyticsRouter.get(
  '/projects/:projectId/dependencies',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  requireProjectMember,
  analyticsController.getDependencyAnalytics,
);

// ---------------------------------------------------------------
// GET /api/v1/analytics/projects/:projectId/risks — project risk trends
// RBAC: all 4 global roles + project member
// Query: weeks (default 8, 1..52) — validated by Chunk A Zod (Decision J)
// ---------------------------------------------------------------
analyticsRouter.get(
  '/projects/:projectId/risks',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  requireProjectMember,
  validate({ query: weeksQuerySchema }),
  analyticsController.getRiskTrends,
);
