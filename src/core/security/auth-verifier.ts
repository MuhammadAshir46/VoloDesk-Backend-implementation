/**
 * @file src/core/security/auth-verifier.ts
 * @description Shared fail-closed access token verifier used by both REST middleware and Socket.IO gateway.
 */

import { prisma } from '../db/prisma.js';
import { AppError } from '../errors/AppError.js';
import { ERROR_CODES } from '../errors/codes.js';
import { logger } from '../logger/index.js';
import type { GlobalRole } from '../middleware/authorize.js';
import { tokenService, type AccessTokenClaims } from '../../modules/auth/token.service.js';

export type AuthReason =
  | 'MISSING'
  | 'EXPIRED'
  | 'INVALID'
  | 'REVOKED'
  | 'INACTIVE'
  | 'INFRA_UNAVAILABLE';

export interface VerifiedAuthIdentity {
  valid: true;
  userId: string;
  email: string;
  globalRole: GlobalRole;
  jti: string;
}

export interface RejectedAuthIdentity {
  valid: false;
  reason: AuthReason;
  message: string;
  cause?: Error;
}

export type AuthVerificationResult = VerifiedAuthIdentity | RejectedAuthIdentity;

export interface AuthUserRecord {
  id: string;
  email: string;
  globalRole: string;
  isActive: boolean;
}

export interface AuthVerifierDeps {
  verifyJwt: (token: string) => AccessTokenClaims;
  checkJtiBlacklist: (
    jti: string,
  ) => Promise<{ ok: true; blacklisted: boolean } | { ok: false; error: Error }>;
  findUserById: (userId: string) => Promise<AuthUserRecord | null>;
}

function parseGlobalRole(role: string): GlobalRole | null {
  switch (role) {
    case 'Administrator':
    case 'Project Manager':
    case 'Team Member':
    case 'Viewer':
      return role;
    default:
      return null;
  }
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

const defaultDeps: AuthVerifierDeps = {
  verifyJwt: (token: string) => tokenService.verifyAccessToken(token),
  checkJtiBlacklist: (jti: string) => tokenService.safeIsAccessJtiBlacklisted(jti),
  findUserById: (userId: string) =>
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        globalRole: true,
        isActive: true,
      },
    }),
};

export class AuthVerifier {
  private readonly deps: AuthVerifierDeps;

  constructor(deps: Partial<AuthVerifierDeps> = {}) {
    this.deps = {
      verifyJwt: deps.verifyJwt ?? defaultDeps.verifyJwt,
      checkJtiBlacklist: deps.checkJtiBlacklist ?? defaultDeps.checkJtiBlacklist,
      findUserById: deps.findUserById ?? defaultDeps.findUserById,
    };
  }

  /**
   * Verifies a raw JWT access token end-to-end (signature/claims -> Redis JTI blacklist -> PG active user).
   * Fail-closed: any Redis or PostgreSQL failure returns reason='INFRA_UNAVAILABLE'.
   */
  async verifyAccessToken(rawToken?: string | null): Promise<AuthVerificationResult> {
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    if (!token) {
      return {
        valid: false,
        reason: 'MISSING',
        message: 'Access token is required',
      };
    }

    let claims: AccessTokenClaims;
    try {
      claims = this.deps.verifyJwt(token);
    } catch (err: unknown) {
      if (err instanceof AppError) {
        if (err.code === ERROR_CODES.UNAUTHORIZED) {
          return {
            valid: false,
            reason: 'MISSING',
            message: err.message,
          };
        }
        if (err.code === ERROR_CODES.TOKEN_EXPIRED) {
          return {
            valid: false,
            reason: 'EXPIRED',
            message: err.message,
          };
        }
        return {
          valid: false,
          reason: 'INVALID',
          message: err.message,
        };
      }
      return {
        valid: false,
        reason: 'INVALID',
        message: 'Invalid access token',
        cause: toError(err),
      };
    }

    let jtiCheck: { ok: true; blacklisted: boolean } | { ok: false; error: Error };
    try {
      jtiCheck = await this.deps.checkJtiBlacklist(claims.jti);
    } catch (err: unknown) {
      const error = toError(err);
      logger.error(
        { jti: claims.jti, userId: claims.userId, err: error },
        'JTI blacklist check failed — Redis unavailable (fail-closed rejection)',
      );
      return {
        valid: false,
        reason: 'INFRA_UNAVAILABLE',
        message: 'Authentication service temporarily unavailable',
        cause: error,
      };
    }

    if (!jtiCheck.ok) {
      logger.error(
        { jti: claims.jti, userId: claims.userId, err: jtiCheck.error },
        'JTI blacklist check failed — Redis unavailable (fail-closed rejection)',
      );
      return {
        valid: false,
        reason: 'INFRA_UNAVAILABLE',
        message: 'Authentication service temporarily unavailable',
        cause: jtiCheck.error,
      };
    }

    if (jtiCheck.blacklisted) {
      return {
        valid: false,
        reason: 'REVOKED',
        message: 'Access token has been revoked',
      };
    }

    let user: AuthUserRecord | null;
    try {
      user = await this.deps.findUserById(claims.userId);
    } catch (err: unknown) {
      const error = toError(err);
      logger.error(
        { userId: claims.userId, err: error },
        'Database lookup failed during access token verification (fail-closed rejection)',
      );
      return {
        valid: false,
        reason: 'INFRA_UNAVAILABLE',
        message: 'Authentication service temporarily unavailable',
        cause: error,
      };
    }

    if (!user || !user.isActive) {
      return {
        valid: false,
        reason: 'INACTIVE',
        message: 'Account is deactivated or does not exist',
      };
    }

    const globalRole = parseGlobalRole(user.globalRole);
    if (!globalRole) {
      return {
        valid: false,
        reason: 'INVALID',
        message: 'Account role is invalid',
      };
    }

    return {
      valid: true,
      userId: user.id,
      email: user.email,
      globalRole,
      jti: claims.jti,
    };
  }
}

export const authVerifier = new AuthVerifier();
