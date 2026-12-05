/**
 * @file tests/unit/security/auth-verifier.test.ts
 * @description Unit tests for shared fail-closed AuthVerifier covering all AuthReason outcomes.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import { AuthVerifier, type AuthVerifierDeps } from '../../../src/core/security/auth-verifier.js';
import { tokenService } from '../../../src/modules/auth/token.service.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { env } from '../../../src/config/env.js';

function createDeps(overrides: Partial<AuthVerifierDeps> = {}): AuthVerifierDeps {
  return {
    verifyJwt: (token: string) => tokenService.verifyAccessToken(token),
    checkJtiBlacklist: vi.fn(async () => ({ ok: true as const, blacklisted: false })),
    findUserById: vi.fn(async (userId: string) => ({
      id: userId,
      email: 'active@fyp.local',
      globalRole: 'Team Member',
      isActive: true,
    })),
    ...overrides,
  };
}

describe('AuthVerifier (Package C — F06)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns MISSING when token is undefined, empty, or whitespace', async () => {
    const verifier = new AuthVerifier(createDeps());

    expect(await verifier.verifyAccessToken(undefined)).toMatchObject({
      valid: false,
      reason: 'MISSING',
    });
    expect(await verifier.verifyAccessToken(null)).toMatchObject({
      valid: false,
      reason: 'MISSING',
    });
    expect(await verifier.verifyAccessToken('   ')).toMatchObject({
      valid: false,
      reason: 'MISSING',
    });
  });

  it('returns EXPIRED when JWT has expired', async () => {
    const userId = randomUUID();
    const expired = jwt.sign(
      { userId, email: 'u@fyp.local', globalRole: 'Viewer', type: 'access' },
      env.JWT_ACCESS_SECRET,
      { algorithm: 'HS256', jwtid: randomUUID(), expiresIn: -10 },
    );

    const verifier = new AuthVerifier(createDeps());
    const result = await verifier.verifyAccessToken(expired);

    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe('EXPIRED');
    }
  });

  it('returns INVALID when JWT signature is tampered or malformed', async () => {
    const { token } = tokenService.signAccessToken({
      id: randomUUID(),
      email: 'u@fyp.local',
      globalRole: 'Team Member',
    });
    const tampered = `${token.slice(0, -6)}TAMPER`;

    const verifier = new AuthVerifier(createDeps());

    const tamperedResult = await verifier.verifyAccessToken(tampered);
    expect(tamperedResult).toMatchObject({ valid: false, reason: 'INVALID' });

    const garbageResult = await verifier.verifyAccessToken('not.a.jwt');
    expect(garbageResult).toMatchObject({ valid: false, reason: 'INVALID' });
  });

  it('returns INVALID when a refresh token is presented as an access token', async () => {
    const { token: refreshToken } = tokenService.signRefreshToken({
      id: randomUUID(),
      email: 'u@fyp.local',
      globalRole: 'Team Member',
    });

    const verifier = new AuthVerifier(createDeps());
    const result = await verifier.verifyAccessToken(refreshToken);

    expect(result).toMatchObject({ valid: false, reason: 'INVALID' });
  });

  it('returns REVOKED when JTI is blacklisted in Redis and skips DB lookup', async () => {
    const userId = randomUUID();
    const { token, jti } = tokenService.signAccessToken({
      id: userId,
      email: 'revoked@fyp.local',
      globalRole: 'Team Member',
    });

    const findUserById = vi.fn();
    const verifier = new AuthVerifier(
      createDeps({
        checkJtiBlacklist: vi.fn(async () => ({ ok: true as const, blacklisted: true })),
        findUserById,
      }),
    );

    const result = await verifier.verifyAccessToken(token);
    expect(result).toMatchObject({ valid: false, reason: 'REVOKED' });
    expect(findUserById).not.toHaveBeenCalled();
    expect(jti).toHaveLength(36);
  });

  it('fails closed with INFRA_UNAVAILABLE when Redis JTI check returns ok: false', async () => {
    const { token } = tokenService.signAccessToken({
      id: randomUUID(),
      email: 'u@fyp.local',
      globalRole: 'Team Member',
    });

    const findUserById = vi.fn();
    const verifier = new AuthVerifier(
      createDeps({
        checkJtiBlacklist: vi.fn(async () => ({
          ok: false as const,
          error: new Error('ECONNREFUSED Redis'),
        })),
        findUserById,
      }),
    );

    const result = await verifier.verifyAccessToken(token);
    expect(result).toMatchObject({ valid: false, reason: 'INFRA_UNAVAILABLE' });
    expect(findUserById).not.toHaveBeenCalled();
  });

  it('fails closed with INFRA_UNAVAILABLE when Redis JTI check throws', async () => {
    const { token } = tokenService.signAccessToken({
      id: randomUUID(),
      email: 'u@fyp.local',
      globalRole: 'Team Member',
    });

    const verifier = new AuthVerifier(
      createDeps({
        checkJtiBlacklist: vi.fn(async () => {
          throw new Error('Redis socket closed');
        }),
      }),
    );

    const result = await verifier.verifyAccessToken(token);
    expect(result).toMatchObject({ valid: false, reason: 'INFRA_UNAVAILABLE' });
  });

  it('returns INACTIVE when user does not exist or is deactivated in PostgreSQL', async () => {
    const userId = randomUUID();
    const { token } = tokenService.signAccessToken({
      id: userId,
      email: 'inactive@fyp.local',
      globalRole: 'Team Member',
    });

    const missingUserVerifier = new AuthVerifier(
      createDeps({ findUserById: vi.fn(async () => null) }),
    );
    expect(await missingUserVerifier.verifyAccessToken(token)).toMatchObject({
      valid: false,
      reason: 'INACTIVE',
    });

    const inactiveUserVerifier = new AuthVerifier(
      createDeps({
        findUserById: vi.fn(async () => ({
          id: userId,
          email: 'inactive@fyp.local',
          globalRole: 'Team Member',
          isActive: false,
        })),
      }),
    );
    expect(await inactiveUserVerifier.verifyAccessToken(token)).toMatchObject({
      valid: false,
      reason: 'INACTIVE',
    });
  });

  it('fails closed with INFRA_UNAVAILABLE when PostgreSQL lookup throws', async () => {
    const { token } = tokenService.signAccessToken({
      id: randomUUID(),
      email: 'db-down@fyp.local',
      globalRole: 'Team Member',
    });

    const verifier = new AuthVerifier(
      createDeps({
        findUserById: vi.fn(async () => {
          throw new Error('PrismaClientInitializationError: DB unreachable');
        }),
      }),
    );

    const result = await verifier.verifyAccessToken(token);
    expect(result).toMatchObject({ valid: false, reason: 'INFRA_UNAVAILABLE' });
  });

  it('returns INVALID when database role is not a recognized GlobalRole', async () => {
    const userId = randomUUID();
    const { token } = tokenService.signAccessToken({
      id: userId,
      email: 'badrole@fyp.local',
      globalRole: 'Team Member',
    });

    const verifier = new AuthVerifier(
      createDeps({
        findUserById: vi.fn(async () => ({
          id: userId,
          email: 'badrole@fyp.local',
          globalRole: 'UnknownRole',
          isActive: true,
        })),
      }),
    );

    const result = await verifier.verifyAccessToken(token);
    expect(result).toMatchObject({ valid: false, reason: 'INVALID' });
  });

  it('returns valid identity using authoritative PostgreSQL email and globalRole', async () => {
    const userId = randomUUID();
    const { token, jti } = tokenService.signAccessToken({
      id: userId,
      email: 'old@fyp.local',
      globalRole: 'Viewer',
    });

    const verifier = new AuthVerifier(
      createDeps({
        findUserById: vi.fn(async () => ({
          id: userId,
          email: 'updated@fyp.local',
          globalRole: 'Project Manager',
          isActive: true,
        })),
      }),
    );

    const result = await verifier.verifyAccessToken(token);
    expect(result).toEqual({
      valid: true,
      userId,
      email: 'updated@fyp.local',
      globalRole: 'Project Manager',
      jti,
    });
  });

  it('default singleton delegates dynamically to tokenService and prisma', async () => {
    const { authVerifier } = await import('../../../src/core/security/auth-verifier.js');
    const userId = randomUUID();
    const { token, jti } = tokenService.signAccessToken({
      id: userId,
      email: 'singleton@fyp.local',
      globalRole: 'Administrator',
    });

    vi.spyOn(tokenService, 'safeIsAccessJtiBlacklisted').mockResolvedValue({
      ok: true,
      blacklisted: false,
    });
    vi.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      id: userId,
      email: 'singleton@fyp.local',
      globalRole: 'Administrator',
      isActive: true,
    } as never);

    const result = await authVerifier.verifyAccessToken(token);
    expect(result).toEqual({
      valid: true,
      userId,
      email: 'singleton@fyp.local',
      globalRole: 'Administrator',
      jti,
    });
  });
});
