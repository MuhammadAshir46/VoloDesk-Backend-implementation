/**
 * @file src/modules/tasks/dependencies/dependency.routes.ts
 * @description Express sub-router for task dependency endpoints.
 *
 * Mounted inside `tasksRouter` at `/tasks/:taskId/dependencies`:
 *   tasksRouter.use("/tasks/:taskId/dependencies", dependenciesRouter);
 *
 * Full request path: `/api/v1/tasks/:taskId/dependencies[/:dependencyId]`
 *
 * Authorization (SRS 3.0 Appendix A + E-008):
 *   - GET    → any project member (Admin / PM / TM / Viewer globally)
 *   - POST   → Manager project role only (Admin / PM globally; TM excluded)
 *   - DELETE → Manager project role only (Admin / PM globally; TM excluded)
 *
 * NOTE: This is STRICTER than Phase 4's assignees/subtasks routes, which
 * allow `requireProjectContributor`. Dependencies require Manager project
 * role because SRS App A does not grant Team Member global role any
 * dependency authority (PM-01 / "refines, never expands").
 *
 * Middleware order per route (matches Phase 4 pattern):
 *   validate(params) → authorize(global roles) → resolveTaskProject →
 *   requireProjectMember → requireProjectManager → validate(body) → controller
 */

import { Router } from "express";
import { authorize } from "../../../core/middleware/authorize.js";
import { requireProjectMember } from "../../../core/middleware/requireProjectMember.js";
import { requireProjectManager } from "../../../core/middleware/requireProjectManager.js";
import { validate } from "../../../core/middleware/validate.js";
import { resolveTaskProject } from "../middleware/resolveTaskProject.js";
import { dependencyController } from "./dependency.controller.js";
import {
  addDependencyRequestSchema,
  dependencyIdParamSchema,
  taskIdParamSchema,
} from "./dependency.validation.js";

export const dependenciesRouter = Router({ mergeParams: true });

// GET /tasks/:taskId/dependencies — list both directions (any project member)
dependenciesRouter.get(
  "/",
  validate({ params: taskIdParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member", "Viewer"),
  resolveTaskProject,
  requireProjectMember,
  dependencyController.list,
);

// POST /tasks/:taskId/dependencies — add dependency (Manager project role only)
// Team Member excluded from global gate per SRS App A.
dependenciesRouter.post(
  "/",
  validate({ params: taskIdParamSchema }),
  authorize("Administrator", "Project Manager"),
  resolveTaskProject,
  requireProjectMember,
  requireProjectManager,
  validate({ body: addDependencyRequestSchema }),
  dependencyController.add,
);

// DELETE /tasks/:taskId/dependencies/:dependencyId — remove dependency
// (Manager project role only). Team Member excluded from global gate.
dependenciesRouter.delete(
  "/:dependencyId",
  validate({ params: dependencyIdParamSchema }),
  authorize("Administrator", "Project Manager"),
  resolveTaskProject,
  requireProjectMember,
  requireProjectManager,
  dependencyController.remove,
);
