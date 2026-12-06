/**
 * @file src/modules/notifications/notifications.controller.ts
 * @description Thin Express 4 HTTP handlers for the Notifications endpoints (Phase 8 C5).
 */

import type { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendPaginated } from '../../core/responses/index.js';
import {
  listForUser,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
} from './notifications.service.js';
import type {
  ListNotificationsFilters,
  NotificationType,
} from './notifications.types.js';

function extractParsedFilters(query: Request['query']): ListNotificationsFilters {
  const filters: ListNotificationsFilters = {
    page: typeof query.page === 'number' ? query.page : Number(query.page ?? 1),
    limit: typeof query.limit === 'number' ? query.limit : Number(query.limit ?? 20),
    unreadOnly:
      typeof query.unreadOnly === 'boolean' ? query.unreadOnly : query.unreadOnly === 'true',
  };

  if (typeof query.type === 'string') {
    filters.type = query.type as NotificationType;
  }

  if (typeof query.since === 'string') {
    filters.since = query.since;
  }

  return filters;
}

/**
 * GET /api/v1/notifications
 */
export async function list(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.id;
    const filters = extractParsedFilters(req.query);
    const result = await listForUser(userId, filters);
    sendPaginated(res, result.rows, result.meta);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * GET /api/v1/notifications/unread-count
 */
export async function unreadCount(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await getUnreadCount(req.user!.id);
    sendSuccess(res, result);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * PATCH /api/v1/notifications/:id/read
 */
export async function markRead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const notificationId = req.params.id!;
    const result = await markAsRead(req.user!.id, notificationId);
    sendSuccess(res, result);
  } catch (err: unknown) {
    next(err);
  }
}

/**
 * PATCH /api/v1/notifications/read-all
 */
export async function markAllRead(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await markAllAsRead(req.user!.id);
    sendSuccess(res, result);
  } catch (err: unknown) {
    next(err);
  }
}
