import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { requestContext } from '../context/request-context.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      correlationId: string;
      clientCorrelationId?: string;
    }
  }
}

const SAFE_CORRELATION_ID_REGEX = /^[A-Za-z0-9._-]{1,128}$/;

function extractClientCorrelationId(req: Request): string | undefined {
  const raw = req.headers['x-correlation-id'];
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_CORRELATION_ID_REGEX.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  const clientCorrelationId = extractClientCorrelationId(req);

  req.requestId = requestId;
  req.correlationId = requestId;
  if (clientCorrelationId) {
    req.clientCorrelationId = clientCorrelationId;
    res.setHeader('X-Correlation-Id', clientCorrelationId);
  }

  res.setHeader('X-Request-Id', requestId);

  requestContext.run(
    {
      requestId,
      ...(clientCorrelationId ? { clientCorrelationId } : {}),
    },
    () => next(),
  );
}
