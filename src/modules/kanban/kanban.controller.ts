/**
 * @file src/modules/kanban/kanban.controller.ts
 * @description Thin HTTP adapter for the Kanban board endpoint.
 *
 * Responsibilities:
 *   - Read validated params/query from req
 *   - Delegate to kanbanService
 *   - Send response via sendSuccess
 *
 * Mirrors `tasks.controller.ts` error forwarding (`try/catch` → `next(err)` for Express 4).
 */

import type { Request, Response, NextFunction } from "express";
import { sendSuccess } from "../../core/responses/index.js";
import { kanbanService } from "./kanban.service.js";
import type { KanbanBoardQueryInput } from "./kanban.validation.js";

export const kanbanController = {
  /**
   * GET /api/v1/projects/:projectId/kanban
   *
   * Query params (validated by `kanbanBoardQuerySchema`):
   *   - perColumnLimit: 1..100, default 50
   *   - includeDone: boolean, default true
   */
  async getBoard(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      // `validate` middleware has already coerced/validated query to match
      // `kanbanBoardQuerySchema` — mirrors `tasks.controller.ts` pattern.
      const query = req.query as unknown as KanbanBoardQueryInput;

      const board = await kanbanService.getBoard(projectId, query);
      sendSuccess(res, board);
    } catch (err: unknown) {
      next(err);
    }
  },
};
