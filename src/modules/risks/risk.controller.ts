/**
 * @file src/modules/risks/risk.controller.ts
 * @description Thin Express HTTP handlers for Phase 12 PIRAE Risk endpoints (Chunk 12-C).
 *
 * All authorization, scope resolution, and transactional logic live in riskService.
 * Uses `req.correlationId ?? 'unknown'` defensive fallback.
 */

import type { NextFunction, Request, Response } from 'express';
import { sendPaginated, sendSuccess } from '../../core/responses/index.js';
import { riskService } from './risk.service.js';
import type { ServiceContext } from './risk.types.js';
import type { ListRisksQuery, TrendsQuery } from './risk.validation.js';

function buildContext(req: Request): ServiceContext {
  return {
    userId: req.user!.id,
    globalRole: req.user!.globalRole,
    correlationId: req.correlationId ?? 'unknown',
  };
}

export const riskController = {
  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = buildContext(req);
      const query = req.query as unknown as ListRisksQuery;
      const { rows, meta } = await riskService.list(ctx, query);
      sendPaginated(res, rows, meta);
    } catch (err: unknown) {
      next(err);
    }
  },

  async latestForProject(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = buildContext(req);
      const rows = await riskService.latestForProject(ctx, req.params.projectId!);
      sendSuccess(res, rows);
    } catch (err: unknown) {
      next(err);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = buildContext(req);
      const dto = await riskService.getById(ctx, req.params.riskId!);
      sendSuccess(res, dto);
    } catch (err: unknown) {
      next(err);
    }
  },

  async resolve(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = buildContext(req);
      const dto = await riskService.resolve(ctx, req.params.riskId!);
      sendSuccess(res, dto);
    } catch (err: unknown) {
      next(err);
    }
  },

  async getTrends(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const ctx = buildContext(req);
      const { days } = req.query as unknown as TrendsQuery;
      const dto = await riskService.getTrends(ctx, req.params.projectId!, days);
      sendSuccess(res, dto);
    } catch (err: unknown) {
      next(err);
    }
  },

  async getCrossProjectWorkload(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const ctx = buildContext(req);
      const dto = await riskService.getCrossProjectWorkload(ctx, req.params.userId!);
      sendSuccess(res, dto);
    } catch (err: unknown) {
      next(err);
    }
  },
} as const;
