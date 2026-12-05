/**
 * @file src/modules/comments/comments.routes.ts
 * @description Express sub-router for the Comments module (Phase 7C).
 *
 * Mounted at `/tasks/:taskId/comments` in `src/routes/v1.ts`.
 * Uses `Router({ mergeParams: true })` so `:taskId` from the parent mount is
 * available on `req.params` (matching Phase 5 `dependency.routes.ts`).
 *
 * Reuses `resolveTaskProject` from `../tasks/index.js` (no redundant
 * `resolveCommentProject` middleware). Param validation runs BEFORE
 * `authorize` and `resolveTaskProject` so malformed UUIDs fail fast with 422
 * before `resolveTaskProject` shadows `req.params.projectId`.
 *
 * Authorization aligns with SRS 3.0 Appendix A & `tasks.routes.ts`:
 * - GET routes: `authorize("Administrator", "Project Manager", "Team Member", "Viewer")`
 *   + `requireProjectMember`
 * - POST / PATCH / DELETE routes: `authorize("Administrator", "Project Manager", "Team Member")`
 *   + `requireProjectMember` + `requireProjectContributor`
 */

import { Router } from "express";
import { authenticate } from "../../core/middleware/authenticate.js";
import { authorize } from "../../core/middleware/authorize.js";
import { requireProjectContributor } from "../../core/middleware/requireProjectContributor.js";
import { requireProjectMember } from "../../core/middleware/requireProjectMember.js";
import { validate } from "../../core/middleware/validate.js";
import { resolveTaskProject } from "../tasks/index.js";
import {
  createComment,
  deleteComment,
  getComment,
  listComments,
  updateComment,
} from "./comments.controller.js";
import {
  commentIdParamSchema,
  createCommentSchema,
  listCommentsQuerySchema,
  taskIdParamSchema,
  updateCommentSchema,
} from "./comments.validation.js";

export const commentsRouter = Router({ mergeParams: true });

commentsRouter.use(authenticate);

// POST /api/v1/tasks/:taskId/comments — add comment (Manager or Contributor)
commentsRouter.post(
  "/",
  validate({ params: taskIdParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member"),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: createCommentSchema }),
  createComment,
);

// GET /api/v1/tasks/:taskId/comments — list comments (any project member)
commentsRouter.get(
  "/",
  validate({ params: taskIdParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member", "Viewer"),
  resolveTaskProject,
  requireProjectMember,
  validate({ query: listCommentsQuerySchema }),
  listComments,
);

// GET /api/v1/tasks/:taskId/comments/:commentId — get single comment (any project member)
commentsRouter.get(
  "/:commentId",
  validate({ params: commentIdParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member", "Viewer"),
  resolveTaskProject,
  requireProjectMember,
  getComment,
);

// PATCH /api/v1/tasks/:taskId/comments/:commentId — edit own comment <= 15 min
commentsRouter.patch(
  "/:commentId",
  validate({ params: commentIdParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member"),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  validate({ body: updateCommentSchema }),
  updateComment,
);

// DELETE /api/v1/tasks/:taskId/comments/:commentId — delete comment (Option A in service)
commentsRouter.delete(
  "/:commentId",
  validate({ params: commentIdParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member"),
  resolveTaskProject,
  requireProjectMember,
  requireProjectContributor,
  deleteComment,
);
