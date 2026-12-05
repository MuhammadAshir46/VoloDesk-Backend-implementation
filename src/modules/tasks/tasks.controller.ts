/**
 * @file src/modules/tasks/tasks.controller.ts
 * @description Thin HTTP adapter for Tasks endpoints.
 *
 * Delegates all 11 handlers directly to `tasksService` and forwards errors via `next(err)`.
 * Contains no business logic, no DB access, no audit logging, and no realtime emission.
 */

import type { Request, Response, NextFunction } from "express";
import { sendSuccess, sendPaginated } from "../../core/responses/index.js";
import { tasksService } from "./tasks.service.js";
import type { ServiceContext } from "./tasks.types.js";
import type {
  AddSubtaskRequest,
  AssignTaskRequest,
  CreateTaskRequest,
  ListTasksQuery,
  UpdateSubtaskRequest,
  UpdateTaskRequest,
  UpdateTaskStatusRequest,
} from "./tasks.validation.js";

/**
 * Builds the ServiceContext from the authenticated request.
 * Assumes `authenticate` middleware has run (`req.user` is set) and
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
 * Controller handlers for Tasks endpoints.
 */
export const tasksController = {
  /**
   * GET /api/v1/projects/:projectId/tasks — list tasks in a project.
   */
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const query = req.query as unknown as ListTasksQuery;
      const result = await tasksService.list(projectId, query);
      sendPaginated(res, result.rows, result.meta);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/tasks/:taskId — retrieve a single task by ID.
   */
  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const data = await tasksService.getById(taskId);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * POST /api/v1/projects/:projectId/tasks — create a task in a project.
   */
  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const input = req.body as CreateTaskRequest;
      const data = await tasksService.create(projectId, input, buildContext(req));
      sendSuccess(res, data, 201);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * PATCH /api/v1/tasks/:taskId — update task metadata.
   */
  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const input = req.body as UpdateTaskRequest;
      const data = await tasksService.update(taskId, input, buildContext(req));
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * DELETE /api/v1/tasks/:taskId — hard-delete a task.
   */
  async remove(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      await tasksService.delete(taskId, buildContext(req));
      sendSuccess(res, null);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * PATCH /api/v1/tasks/:taskId/status — transition task Kanban status.
   */
  async updateStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const input = req.body as UpdateTaskStatusRequest;
      const data = await tasksService.updateStatus(taskId, input.status, buildContext(req));
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * POST /api/v1/tasks/:taskId/assignees — assign a project member to a task.
   */
  async assign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const input = req.body as AssignTaskRequest;
      const data = await tasksService.assign(taskId, input.userId, buildContext(req));
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * DELETE /api/v1/tasks/:taskId/assignees/:userId — unassign a user from a task.
   */
  async unassign(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const userId = req.params.userId!;
      const data = await tasksService.unassign(taskId, userId, buildContext(req));
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * POST /api/v1/tasks/:taskId/subtasks — append a subtask to a task.
   */
  async addSubtask(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const input = req.body as AddSubtaskRequest;
      const data = await tasksService.addSubtask(taskId, input, buildContext(req));
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * PATCH /api/v1/tasks/:taskId/subtasks — update an existing subtask (D2 additive endpoint).
   */
  async updateSubtask(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      const input = req.body as UpdateSubtaskRequest;
      const data = await tasksService.updateSubtask(taskId, input, buildContext(req));
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/tasks/:taskId/history — retrieve paginated task audit history.
   */
  async getHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const taskId = req.params.taskId!;
      // Inline parse (small defensive bounds — OpenAPI does not declare page/limit for history; defaults to page 1, limit 20).
      const rawPage = Number(req.query.page);
      const rawLimit = Number(req.query.limit);
      const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
      const limit =
        Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, Math.floor(rawLimit)) : 20;
      const result = await tasksService.getHistory(taskId, page, limit);
      sendPaginated(res, result.rows, result.meta);
    } catch (err: unknown) {
      next(err);
    }
  },
};
