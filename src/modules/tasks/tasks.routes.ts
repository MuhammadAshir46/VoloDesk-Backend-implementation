/**
 * @file src/modules/tasks/tasks.routes.ts
 * @description Express routes for the Tasks module.
 *
 * Mounted at `/api/v1` (NOT `/tasks`) — the router serves both
 * `/projects/:projectId/tasks` (project-scoped collection) and
 * `/tasks/:taskId` (task-scoped resources).
 *
 * Authorization chain (matches `projects.routes.ts` pattern):
 *   - Global role gate: `authorize(...roles)`
 *   - Membership:       `requireProjectMember` (attaches `req.projectContext`)
 *   - Project-role:     `requireProjectContributor` (Manager OR Contributor)
 *                       or `requireProjectManager` (Manager only)
 *   - Project resolution for `/tasks/:taskId` routes: `resolveTaskProject`
 *     (loads task, shadows `req.params.projectId`)
 *   - Input validation: `validate({ body/query/params })`
 *
 * Ordering on `/tasks/:taskId` routes:
 *   `validate(params)` → `authorize` → `resolveTaskProject` → `requireProjectMember`
 *   → `requireProjectContributor|Manager` → `validate(body)` → controller
 *
 * `validate(params)` and `authorize` run BEFORE `resolveTaskProject` to
 * fail-fast on malformed UUIDs or wrong global roles without a DB hit.
 *
 * Mounted without prefix in `v1.ts`: `v1Router.use(tasksRouter);`
 *
 * `DELETE /tasks/:taskId` authorization (design decision):
 *   `authorize("Administrator", "Project Manager")` — `Team Member` is
 *   intentionally excluded even when holding the `Manager` project role.
 *   Phase 3 (`DELETE /projects/:projectId`) uses the same pattern. This
 *   enforces SRS §4.2's "refines, never expands" rule.
 */

import { Router } from 'express';
import { authenticate } from '../../core/middleware/authenticate.js';
import { authorize } from '../../core/middleware/authorize.js';
import { requireProjectMember } from '../../core/middleware/requireProjectMember.js';
import { requireProjectContributor } from '../../core/middleware/requireProjectContributor.js';
import { requireProjectManager } from '../../core/middleware/requireProjectManager.js';
import { validate } from '../../core/middleware/validate.js';
import { resolveTaskProject } from './middleware/resolveTaskProject.js';
import { tasksController } from './tasks.controller.js';
import { dependenciesRouter } from './dependencies/dependency.routes.js';
import {
  addSubtaskRequestSchema,
  assignTaskRequestSchema,
  createTaskRequestSchema,
  listTasksQuerySchema,
  projectIdParamSchema,
  taskAssigneeParamSchema,
  taskIdParamSchema,
  updateSubtaskRequestSchema,
  updateTaskRequestSchema,
  updateTaskStatusRequestSchema,
} from './tasks.validation.js';

export const tasksRouter = Router();
tasksRouter.use(authenticate);

/* ============================================================== */
/* Project-scoped collection                                      */
/* ============================================================== */

// GET /projects/:projectId/tasks — list (any project member)
tasksRouter.get(
  '/projects/:projectId/tasks',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  requireProjectMember,
  validate({ query: listTasksQuerySchema }),
  tasksController.list,
);

// POST /projects/:projectId/tasks — create (Manager or Contributor)
tasksRouter.post(
  '/projects/:projectId/tasks',
  validate({ params: projectIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  requireProjectMember,
  requireProjectContributor,
  validate({ body: createTaskRequestSchema }),
  tasksController.create,
);

/* ============================================================== */
/* Task-scoped single resource                                    */
/* ============================================================== */

// GET /tasks/:taskId — read (any project member)
tasksRouter.get(
  '/tasks/:taskId',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  resolveTaskProject,
  requireProjectMember,
  tasksController.getById,
);

// PATCH /tasks/:taskId — update (Manager or Contributor)
tasksRouter.patch(
  '/tasks/:taskId',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: updateTaskRequestSchema }),
  tasksController.update,
);

// DELETE /tasks/:taskId — hard delete (Manager only; PM global requires Manager project role)
// See top-of-file JSDoc — Team Member intentionally excluded.
tasksRouter.delete(
  '/tasks/:taskId',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectManager,
  tasksController.remove,
);

/* ============================================================== */
/* Kanban status transition                                       */
/* ============================================================== */

// PATCH /tasks/:taskId/status — change status (Manager or Contributor)
tasksRouter.patch(
  '/tasks/:taskId/status',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: updateTaskStatusRequestSchema }),
  tasksController.updateStatus,
);

/* ============================================================== */
/* Assignees                                                      */
/* ============================================================== */

// POST /tasks/:taskId/assignees — assign (Manager or Contributor)
tasksRouter.post(
  '/tasks/:taskId/assignees',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: assignTaskRequestSchema }),
  tasksController.assign,
);

// DELETE /tasks/:taskId/assignees/:userId — unassign (Manager or Contributor)
tasksRouter.delete(
  '/tasks/:taskId/assignees/:userId',
  validate({ params: taskAssigneeParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  tasksController.unassign,
);

/* ============================================================== */
/* Subtasks                                                       */
/* ============================================================== */

// POST /tasks/:taskId/subtasks — add subtask (Manager or Contributor)
tasksRouter.post(
  '/tasks/:taskId/subtasks',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: addSubtaskRequestSchema }),
  tasksController.addSubtask,
);

// PATCH /tasks/:taskId/subtasks — update subtask (Manager or Contributor)
// D2 additive endpoint — not in original OpenAPI; documentation patch lands
// in docs/api/openapi-tasks-patch.json (same chunk).
tasksRouter.patch(
  '/tasks/:taskId/subtasks',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member'),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: updateSubtaskRequestSchema }),
  tasksController.updateSubtask,
);

/* ============================================================== */
/* History                                                        */
/* ============================================================== */

// GET /tasks/:taskId/history — audit history (any project member)
tasksRouter.get(
  '/tasks/:taskId/history',
  validate({ params: taskIdParamSchema }),
  authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'),
  resolveTaskProject,
  requireProjectMember,
  tasksController.getHistory,
);

// Dependencies — mounted as a sub-router. Auth applied at tasksRouter level.
tasksRouter.use('/tasks/:taskId/dependencies', dependenciesRouter);
