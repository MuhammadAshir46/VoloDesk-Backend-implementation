/**
 * @file src/modules/kanban/kanban.routes.ts
 * @description Route registration for the Kanban board (read-only).
 *
 * Middleware chain mirrors `GET /projects/:projectId/tasks` in `tasks.routes.ts`:
 *   - authenticate — must be logged in
 *   - validate({ params }) — fail fast on malformed projectId UUID
 *   - authorize(...all 4 global roles) — Administrator, Project Manager, Team Member, Viewer
 *   - requireProjectMember — must be a member of `:projectId` (Administrators bypass)
 *   - validate({ query }) — validate & coerce `perColumnLimit` and `includeDone`
 *   - kanbanController.getBoard
 *
 * No contributor/manager restriction — board is read-only for any project member.
 */

import { Router } from "express";
import { authenticate } from "../../core/middleware/authenticate.js";
import { authorize } from "../../core/middleware/authorize.js";
import { requireProjectMember } from "../../core/middleware/requireProjectMember.js";
import { validate } from "../../core/middleware/validate.js";
import {
  kanbanProjectParamSchema,
  kanbanBoardQuerySchema,
} from "./kanban.validation.js";
import { kanbanController } from "./kanban.controller.js";

export const kanbanRouter = Router();

kanbanRouter.use(authenticate);

kanbanRouter.get(
  "/projects/:projectId/kanban",
  validate({ params: kanbanProjectParamSchema }),
  authorize("Administrator", "Project Manager", "Team Member", "Viewer"),
  requireProjectMember,
  validate({ query: kanbanBoardQuerySchema }),
  kanbanController.getBoard,
);
