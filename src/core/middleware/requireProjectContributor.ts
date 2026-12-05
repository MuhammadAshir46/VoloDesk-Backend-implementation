/**
 * @file src/core/middleware/requireProjectContributor.ts
 * @description Express middleware enforcing Manager-or-Contributor project-role refinement.
 *
 * SRS §4.2 authorization chain step 5 (Resource-Level Authorization).
 * Reads `req.projectContext.projectRole` — set by `requireProjectMember`.
 * Rejects Viewer project-role with 403 AUTHZ_FORBIDDEN.
 *
 * Administrator bypass is already handled by `requireProjectMember`
 * (sets projectRole="Manager" for admins). So this middleware does NOT
 * check global role.
 *
 * Must run AFTER `requireProjectMember`.
 *
 * Used by task mutations that allow Contributors (but not Viewers):
 *   POST   /projects/:projectId/tasks
 *   PATCH  /tasks/:taskId
 *   PATCH  /tasks/:taskId/status
 *   POST   /tasks/:taskId/assignees
 *   DELETE /tasks/:taskId/assignees/:userId
 *   POST   /tasks/:taskId/subtasks
 *   PATCH  /tasks/:taskId/subtasks
 */

import type { Request, Response, NextFunction } from "express";
import { AppError } from "../errors/AppError.js";
import { ERROR_CODES } from "../errors/codes.js";

/**
 * Express middleware checking that the caller holds the Manager or Contributor role on the project.
 */
export async function requireProjectContributor(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(
        "Authentication required",
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
    }
    if (!req.projectContext) {
      // Programmer error: route chain missing requireProjectMember.
      throw new AppError(
        "Internal authorization configuration error",
        500,
        ERROR_CODES.INTERNAL_SERVER_ERROR,
      );
    }
    const role = req.projectContext.projectRole;
    if (role !== "Manager" && role !== "Contributor") {
      throw new AppError(
        "Manager or Contributor role required on this project",
        403,
        ERROR_CODES.AUTHZ_FORBIDDEN,
      );
    }
    next();
  } catch (err: unknown) {
    next(err);
  }
}
