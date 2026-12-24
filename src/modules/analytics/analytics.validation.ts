/**
 * @file src/modules/analytics/analytics.validation.ts
 * @description Zod validation schemas and inferred types for Phase 10 Analytics endpoints.
 *
 * Matches `src/modules/tasks/tasks.validation.ts` conventions (non-strict query schemas,
 * coerced integer pagination/range bounds, UUID route parameter checks).
 */

import { z } from 'zod';

/**
 * FR-AN-01..10 — Validates the `:projectId` route parameter as a UUID.
 */
export const projectIdParamSchema = z.object({
  projectId: z.string().uuid('Invalid project ID'),
});

/**
 * FR-AN-02 (Decision H) — Validates pagination query parameters for the overdue tasks endpoint.
 * Defaults: `page = 1`, `limit = 20` (max `100`).
 */
export const overdueQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/**
 * FR-AN-08 & FR-AN-10 — Validates the lookback window in weeks for trend endpoints.
 *
 * Decision J / W — default is `8` (OpenAPI authority). Sprint 11 cites `12`,
 * but OpenAPI takes precedence over Sprint 11 per the specification hierarchy.
 */
export const weeksQuerySchema = z.object({
  weeks: z.coerce.number().int().min(1).max(52).default(8),
});

/** Validated `:projectId` route parameter payload. */
export type ProjectIdParam = z.infer<typeof projectIdParamSchema>;

/** Validated pagination query parameters for overdue tasks (`FR-AN-02`). */
export type OverdueQuery = z.infer<typeof overdueQuerySchema>;

/** Validated lookback window query parameters for trend endpoints (`FR-AN-08`, `FR-AN-10`). */
export type WeeksQuery = z.infer<typeof weeksQuerySchema>;
