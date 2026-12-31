/**
 * @file src/modules/risks/risk.validation.ts
 * @description Zod validation schemas for Phase 12 PIRAE Risk endpoints.
 *
 * Baseline schemas cover GET /risks, GET /risks/projects/:projectId,
 * GET /risks/:riskId, and PATCH /risks/:riskId/resolve.
 * Option B enhancement schemas cover trends and cross-project workload endpoints.
 */

import { z } from 'zod';

/**
 * Frozen ALL-CAPS risk type enum matching `risk_assessments.risk_type` CHECK constraint.
 */
export const riskTypeSchema = z.enum(['WORKLOAD', 'DELAY', 'DEPENDENCY', 'PRIORITY']);

/**
 * Frozen Title Case severity enum matching `risk_assessments.severity` CHECK constraint.
 */
export const riskSeveritySchema = z.enum(['Low', 'Medium', 'High', 'Critical']);

/**
 * Frozen Title Case status enum matching `risk_assessments.status` CHECK constraint.
 */
export const riskStatusSchema = z.enum(['Open', 'Resolved']);

/**
 * Validates `:riskId` route parameter as a UUID.
 */
export const riskIdParamSchema = z.object({
  riskId: z.string().uuid('Invalid risk ID'),
});

/**
 * Validates `:projectId` route parameter as a UUID.
 */
export const projectIdParamSchema = z.object({
  projectId: z.string().uuid('Invalid project ID'),
});

/**
 * Validates query parameters for listing risks.
 * Defaults: page = 1, limit = 20 (max 100). Unknown keys stripped.
 * No `from`/`to` date-range filters per Phase 12 baseline spec.
 */
export const listRisksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  projectId: z.string().uuid('Invalid project ID').optional(),
  riskType: riskTypeSchema.optional(),
  severity: riskSeveritySchema.optional(),
  status: riskStatusSchema.optional(),
  taskId: z.string().uuid('Invalid task ID').optional(),
  affectedUserId: z.string().uuid('Invalid affected user ID').optional(),
});

/**
 * Option B Enhancement #1 — Validates query parameters for GET /risks/projects/:projectId/trends.
 */
export const trendsQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});

/**
 * Option B Enhancement #4 — Validates `:userId` route parameter for cross-project workload endpoint.
 */
export const userIdParamSchema = z.object({
  userId: z.string().uuid('Invalid user ID'),
});

/** Validated `:riskId` route parameter payload. */
export type RiskIdParam = z.infer<typeof riskIdParamSchema>;

/** Validated `:projectId` route parameter payload. */
export type ProjectIdParam = z.infer<typeof projectIdParamSchema>;

/** Validated query parameters for listing risk assessments. */
export type ListRisksQuery = z.infer<typeof listRisksQuerySchema>;

/** Validated query parameters for project risk trends. */
export type TrendsQuery = z.infer<typeof trendsQuerySchema>;

/** Validated `:userId` route parameter payload. */
export type UserIdParam = z.infer<typeof userIdParamSchema>;
