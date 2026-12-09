/**
 * @file src/modules/attachments/middleware/feature-flag.middleware.ts
 * @description Feature-flag gate for attachments endpoints (Phase 9 Package D).
 */

import type { Request, Response, NextFunction } from 'express';
import { env } from '../../../config/env.js';
import { sendError } from '../../../core/responses/index.js';

/**
 * Test-only override (D1 fix). env.ATTACHMENTS_ENABLED is Zod-parsed at module
 * load, so vi.stubEnv does NOT change it. Tests use __setAttachmentsEnabledForTest
 * to override. NOT exported from attachments barrel.
 */
let __forceEnabledForTest: boolean | null = null;

export function __setAttachmentsEnabledForTest(v: boolean | null): void {
  __forceEnabledForTest = v;
}

export function requireAttachmentsEnabled(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  const enabled = __forceEnabledForTest ?? env.ATTACHMENTS_ENABLED;
  if (!enabled) {
    res.setHeader('Retry-After', '3600');
    sendError(
      res,
      503,
      'SERVICE_UNAVAILABLE',
      'Attachments feature is currently disabled',
    );
    return;
  }
  next();
}
