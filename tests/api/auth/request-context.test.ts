/**
 * @file tests/api/auth/request-context.test.ts
 * @description API and request-context tests for server-generated X-Request-Id,
 * validated X-Correlation-Id echoing, middleware ordering before JSON parsing,
 * AsyncLocalStorage propagation into Pino logs, and fail-closed HTTP 503 auth response.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../../src/app.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import { getRequestContext } from '../../../src/core/context/request-context.js';
import { tokenService } from '../../../src/modules/auth/token.service.js';
import { authRepository } from '../../../src/modules/auth/auth.repository.js';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Package C — RequestContext, X-Request-Id, and Fail-Closed HTTP Auth (F06, F07)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates a valid UUID v4 X-Request-Id on every request without client headers', async () => {
    const app = createApp();
    const res = await request(app).get('/health/live');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res.headers['x-correlation-id']).toBeUndefined();
  });

  it('ignores client-supplied X-Request-Id and always generates a fresh server UUID v4', async () => {
    const app = createApp();
    const spoofedUuid = randomUUID();

    const res1 = await request(app).get('/health/live').set('X-Request-Id', 'spoofed-id-123');
    expect(res1.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res1.headers['x-request-id']).not.toBe('spoofed-id-123');

    const res2 = await request(app).get('/health/live').set('X-Request-Id', spoofedUuid);
    expect(res2.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res2.headers['x-request-id']).not.toBe(spoofedUuid);
  });

  it('echoes valid X-Correlation-Id separately while assigning distinct server X-Request-Id per request', async () => {
    const app = createApp();
    const clientCorrId = 'client-trace-abc.123';

    const [res1, res2] = await Promise.all([
      request(app).get('/health/live').set('X-Correlation-Id', clientCorrId),
      request(app).get('/health/live').set('X-Correlation-Id', clientCorrId),
    ]);

    expect(res1.headers['x-correlation-id']).toBe(clientCorrId);
    expect(res2.headers['x-correlation-id']).toBe(clientCorrId);
    expect(res1.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res2.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res1.headers['x-request-id']).not.toBe(res2.headers['x-request-id']);
    expect(res1.headers['x-request-id']).not.toBe(clientCorrId);
  });

  it('ignores malformed or unsafe X-Correlation-Id headers', async () => {
    const app = createApp();

    const res = await request(app)
      .get('/health/live')
      .set('X-Correlation-Id', 'bad header with spaces and <script>');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res.headers['x-correlation-id']).toBeUndefined();
  });

  it('includes X-Request-Id even when express.json fails on malformed JSON body', async () => {
    const app = createApp();

    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken');

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers['x-request-id']).toMatch(UUID_V4_REGEX);
  });

  it('propagates requestId, clientCorrelationId, and userId into AsyncLocalStorage and Pino log formatter', async () => {
    const app = createApp();
    const userId = randomUUID();
    const clientCorrId = 'trace-als-propagation-01';
    const { token } = tokenService.signAccessToken({
      id: userId,
      email: 'ctx@fyp.local',
      globalRole: 'Team Member',
    });

    vi.spyOn(tokenService, 'safeIsAccessJtiBlacklisted').mockResolvedValue({
      ok: true,
      blacklisted: false,
    });
    vi.spyOn(prisma.user, 'findUnique').mockResolvedValue({
      id: userId,
      email: 'ctx@fyp.local',
      globalRole: 'Team Member',
      isActive: true,
    } as never);

    let capturedContext: ReturnType<typeof getRequestContext>;

    vi.spyOn(authRepository, 'findById').mockImplementation(async () => {
      capturedContext = getRequestContext();
      return {
        id: userId,
        email: 'ctx@fyp.local',
        passwordHash: 'hash',
        fullName: 'Context User',
        globalRole: 'Team Member',
        configuredCapacityHours: 40,
        isActive: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    });

    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Correlation-Id', clientCorrId);

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res.headers['x-correlation-id']).toBe(clientCorrId);
    expect(capturedContext).toEqual({
      requestId: res.headers['x-request-id'],
      clientCorrelationId: clientCorrId,
      userId,
      globalRole: 'Team Member',
    });
  });

  it('injects requestId and userId via Pino logger formatter inside active requestContext', async () => {
    const { requestContext, setAuthOnContext } = await import(
      '../../../src/core/context/request-context.js'
    );
    const lines: string[] = [];
    const destination = {
      write(chunk: string): void {
        lines.push(chunk);
      },
    };
    const pino = (await import('pino')).default;
    const testLogger = pino(
      {
        level: 'info',
        formatters: {
          log(object: Record<string, unknown>): Record<string, unknown> {
            const ctx = getRequestContext();
            if (!ctx) return object;
            return {
              requestId: ctx.requestId,
              ...(ctx.clientCorrelationId ? { clientCorrelationId: ctx.clientCorrelationId } : {}),
              ...(ctx.userId ? { userId: ctx.userId } : {}),
              ...object,
            };
          },
        },
      },
      destination,
    );

    const requestId = randomUUID();
    const userId = randomUUID();

    requestContext.run({ requestId, clientCorrelationId: 'corr-99' }, () => {
      setAuthOnContext(userId, 'Project Manager');
      testLogger.info({ action: 'test-log' }, 'Context log line');
    });

    expect(lines).toHaveLength(1);
    const firstLine = lines[0];
    expect(firstLine).toBeDefined();
    const parsed = JSON.parse(firstLine ?? '{}') as Record<string, unknown>;
    expect(parsed.requestId).toBe(requestId);
    expect(parsed.clientCorrelationId).toBe('corr-99');
    expect(parsed.userId).toBe(userId);
    expect(parsed.action).toBe('test-log');
  });

  it('returns 503 INFRA_REDIS_UNAVAILABLE with Retry-After: 5 when Redis JTI check fails', async () => {
    const app = createApp();
    const { token } = tokenService.signAccessToken({
      id: randomUUID(),
      email: 'failclosed@fyp.local',
      globalRole: 'Team Member',
    });

    vi.spyOn(tokenService, 'safeIsAccessJtiBlacklisted').mockResolvedValue({
      ok: false,
      error: new Error('Redis unreachable'),
    });

    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.headers['x-request-id']).toMatch(UUID_V4_REGEX);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe(ERROR_CODES.INFRA_REDIS_UNAVAILABLE);
  });
});
