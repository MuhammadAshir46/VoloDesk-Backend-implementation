/**
 * @file src/core/context/request-context.ts
 * @description AsyncLocalStorage-backed per-request context for correlation and auth identity.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { GlobalRole } from '../middleware/authorize.js';

export interface RequestContext {
  requestId: string;
  clientCorrelationId?: string;
  userId?: string;
  globalRole?: GlobalRole;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

/**
 * Returns the active RequestContext for the current async execution chain, if any.
 */
export function getRequestContext(): RequestContext | undefined {
  return requestContext.getStore();
}

/**
 * Returns the server-generated requestId for the current async execution chain, if any.
 */
export function currentRequestId(): string | undefined {
  return requestContext.getStore()?.requestId;
}

/**
 * Attaches authenticated user identity to the active RequestContext store.
 */
export function setAuthOnContext(userId: string, globalRole: GlobalRole): void {
  const store = requestContext.getStore();
  if (store) {
    store.userId = userId;
    store.globalRole = globalRole;
  }
}
