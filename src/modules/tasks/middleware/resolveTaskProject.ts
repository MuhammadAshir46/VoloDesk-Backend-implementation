/**
 * @file src/modules/tasks/middleware/resolveTaskProject.ts
 * @description Express middleware bridging `/tasks/:taskId` routes to project-scoped authorization.
 *
 * ARCHITECTURAL DESIGN:
 * The tasks module mounts under `/tasks/:taskId` for read/update/delete routes, whereas
 * `requireProjectMember` (frozen from Phase 3) reads `req.params.projectId`. Rather than
 * modifying `requireProjectMember` or introducing a custom request property, this middleware
 * looks up the task's `projectId` and shadows it onto `req.params.projectId` so the
 * standard Phase 3 project-scoped authorization chain works unchanged.
 *
 * Preconditions:
 * - Must run AFTER `validate({ params: taskIdParamSchema })` (catches malformed UUIDs with 422).
 * - Must run BEFORE `requireProjectMember`.
 */

import type { Request, Response, NextFunction } from "express";
import { prisma } from "../../../core/db/prisma.js";
import { NotFoundError } from "../../../core/errors/AppError.js";
import { ERROR_CODES } from "../../../core/errors/codes.js";

/**
 * Loads the task identified by `req.params.taskId`, verifies it exists, and
 * shadows `req.params.projectId` with the task's `projectId` so that
 * `requireProjectMember` (Phase 3) can authorize the caller for the task's
 * project using the standard project-scoped middleware chain.
 *
 * Must run AFTER `validate({ params: taskIdParamSchema })` and BEFORE
 * `requireProjectMember` in the route chain.
 */
export async function resolveTaskProject(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const taskId = req.params.taskId;
    if (!taskId || typeof taskId !== "string") {
      throw new NotFoundError("Task not found", ERROR_CODES.TASK_NOT_FOUND);
    }

    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true },
    });
    if (!task) {
      throw new NotFoundError("Task not found", ERROR_CODES.TASK_NOT_FOUND);
    }

    // Shadow projectId into req.params so frozen Phase 3 requireProjectMember reads it unchanged.
    (req.params as Record<string, string>).projectId = task.projectId;

    next();
  } catch (err: unknown) {
    next(err);
  }
}
