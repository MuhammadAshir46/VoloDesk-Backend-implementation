/**
 * @file src/core/middleware/authenticate.ts
 * @description Express authentication middleware delegating verification to shared AuthVerifier
 * (JWT signature/expiry, fail-closed Redis JTI blacklist check, active PostgreSQL user check)
 * and populating AsyncLocalStorage request context.
 */

import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../errors/AppError.js';
import { ERROR_CODES } from '../errors/codes.js';
import { authVerifier } from '../security/auth-verifier.js';
import { setAuthOnContext } from '../context/request-context.js';

/**
 * Express middleware to authenticate REST requests using Bearer JWT.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Bearer access token is required', 401, ERROR_CODES.UNAUTHORIZED);
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Bearer access token is missing', 401, ERROR_CODES.UNAUTHORIZED);
    }

    const result = await authVerifier.verifyAccessToken(token);

    if (!result.valid) {
      switch (result.reason) {
        case 'MISSING':
          throw new AppError(result.message, 401, ERROR_CODES.UNAUTHORIZED);
        case 'EXPIRED':
          throw new AppError(result.message, 401, ERROR_CODES.TOKEN_EXPIRED);
        case 'REVOKED':
          throw new AppError(result.message, 401, ERROR_CODES.TOKEN_BLACKLISTED);
        case 'INACTIVE':
          throw new AppError(result.message, 403, ERROR_CODES.ACCOUNT_DEACTIVATED);
        case 'INFRA_UNAVAILABLE':
          res.setHeader('Retry-After', '5');
          throw new AppError(result.message, 503, ERROR_CODES.INFRA_REDIS_UNAVAILABLE);
        case 'INVALID':
        default:
          throw new AppError(result.message, 401, ERROR_CODES.TOKEN_INVALID);
      }
    }

    req.user = {
      id: result.userId,
      email: result.email,
      globalRole: result.globalRole,
      jti: result.jti,
      isActive: true,
    };

    setAuthOnContext(result.userId, result.globalRole);

    next();
  } catch (err: unknown) {
    next(err);
  }
}
