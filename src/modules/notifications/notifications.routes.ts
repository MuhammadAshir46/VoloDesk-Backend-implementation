/**
 * @file src/modules/notifications/notifications.routes.ts
 * @description Express router for `/api/v1/notifications` with strict static-before-param ordering.
 */

import { Router } from 'express';
import { authenticate } from '../../core/middleware/authenticate.js';
import { authorize } from '../../core/middleware/authorize.js';
import { validate } from '../../core/middleware/validate.js';
import {
  notificationIdParamSchema,
  listNotificationsQuerySchema,
} from './notifications.validation.js';
import { list, unreadCount, markRead, markAllRead } from './notifications.controller.js';

export const notificationsRouter = Router();

// 1. All notifications routes require authentication
notificationsRouter.use(authenticate);

// 2. All 4 global roles can access their own notifications
notificationsRouter.use(authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer'));

// 3. STATIC ROUTES FIRST (before parameterized :id)
notificationsRouter.get(
  '/',
  validate({ query: listNotificationsQuerySchema }),
  list,
);

notificationsRouter.get('/unread-count', unreadCount);

notificationsRouter.patch('/read-all', markAllRead);

// 4. PARAMETERIZED ROUTE LAST
notificationsRouter.patch(
  '/:id/read',
  validate({ params: notificationIdParamSchema }),
  markRead,
);
