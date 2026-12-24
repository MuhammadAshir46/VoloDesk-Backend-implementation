/**
 * @file src/modules/analytics/analytics.controller.ts
 * @description Thin HTTP adapters for Phase 10 Advanced Analytics endpoints.
 *
 * Delegates all 6 read-only handlers directly to `analyticsService` and forwards
 * errors via `next(err)`. Contains no business logic, no repository calls,
 * no calculations, no audit writes, and no realtime emissions.
 */

import type { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendPaginated } from '../../core/responses/index.js';
import { analyticsService } from './analytics.service.js';
import type { OverdueQuery, WeeksQuery } from './analytics.validation.js';

/**
 * Controller handlers for Phase 10 Analytics endpoints.
 */
export const analyticsController = {
  /**
   * GET /api/v1/analytics/projects/:projectId — project analytics summary.
   */
  async getProjectAnalytics(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const data = await analyticsService.getProjectAnalytics(projectId);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/analytics/projects/:projectId/workload — per-member workload.
   */
  async getWorkload(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const data = await analyticsService.getWorkload(projectId);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/analytics/projects/:projectId/overdue — paginated overdue tasks.
   */
  async getOverdueTasks(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const query = req.query as unknown as OverdueQuery;
      const result = await analyticsService.getOverdueTasks(projectId, query);
      sendPaginated(res, result.rows, result.meta);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/analytics/projects/:projectId/trends — weekly completion trends.
   */
  async getTrends(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const query = req.query as unknown as WeeksQuery;
      const data = await analyticsService.getTrends(projectId, query.weeks);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/analytics/projects/:projectId/dependencies — dependency blocking.
   */
  async getDependencyAnalytics(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const data = await analyticsService.getDependencyAnalytics(projectId);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },

  /**
   * GET /api/v1/analytics/projects/:projectId/risks — weekly risk trends.
   */
  async getRiskTrends(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const projectId = req.params.projectId!;
      const query = req.query as unknown as WeeksQuery;
      const data = await analyticsService.getRiskTrends(projectId, query.weeks);
      sendSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  },
} as const;
