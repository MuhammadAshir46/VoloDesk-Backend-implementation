/**
 * @file src/modules/tasks/dependencies/dependency.controller.ts
 * @description Thin HTTP adapter for task dependency endpoints.
 *
 * Delegates all 3 handlers directly to `dependencyService` and forwards errors via `next(err)`.
 * Contains no business logic, no DB access, no audit logging, and no realtime emission.
 */

import type { Request, Response, NextFunction } from "express";
import { sendSuccess } from "../../../core/responses/index.js";
import { dependencyService } from "./dependency.service.js";
import type { AddDependencyRequest } from "./dependency.validation.js";
import type { ServiceContext } from "../tasks.types.js";

/**
 * Builds the `ServiceContext` from the authenticated request. Assumes
 * `authenticate` middleware has run (`req.user` is set) and
 * `requestIdMiddleware` has attached `req.correlationId`.
 */
function buildContext(req: Request): ServiceContext {
  return {
    actorId: req.user!.id,
    actorGlobalRole: req.user!.globalRole,
    correlationId: req.correlationId,
  };
}

/**
 * Controller handlers for task dependency endpoints.
 */
export const dependencyController = {
  /**
   * GET /api/v1/tasks/:taskId/dependencies — list both directions of a
   * task's dependency graph. Read-only, no audit, no realtime.
   */
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const data = await dependencyService.list(taskId);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * POST /api/v1/tasks/:taskId/dependencies — add a "blockingTaskId blocks
   * taskId" relationship. Emits `task.updated` after commit (via service).
   */
  async add(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const input = req.body as AddDependencyRequest;
      const data = await dependencyService.add(taskId, input, buildContext(req));
      sendSuccess(res, data, 201);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * DELETE /api/v1/tasks/:taskId/dependencies/:dependencyId — remove a
   * dependency. URL task must be the blocked side (defense in depth in
   * the service). Emits `task.updated` after commit.
   */
  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const dependencyId = req.params.dependencyId!;
      await dependencyService.remove(taskId, dependencyId, buildContext(req));
      sendSuccess(res, null);
    } catch (err: unknown) {
      next(err);
    }
  },
};
