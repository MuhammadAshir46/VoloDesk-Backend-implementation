import pino from 'pino';
import { env } from '../../config/env.js';
import { getRequestContext } from '../context/request-context.js';

export const logger = pino({
  level: env.LOG_LEVEL || 'info',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-access-token"]',
      'password',
      'passwordHash',
      'currentPassword',
      'newPassword',
      'refreshToken',
      'accessToken',
      'token',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    log(object: Record<string, unknown>): Record<string, unknown> {
      const ctx = getRequestContext();
      if (!ctx) {
        return object;
      }
      return {
        requestId: ctx.requestId,
        ...(ctx.clientCorrelationId ? { clientCorrelationId: ctx.clientCorrelationId } : {}),
        ...(ctx.userId ? { userId: ctx.userId } : {}),
        ...object,
      };
    },
  },
});
