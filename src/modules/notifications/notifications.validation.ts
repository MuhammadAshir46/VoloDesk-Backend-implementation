/**
 * @file src/modules/notifications/notifications.validation.ts
 * @description Strict Zod validation schemas for notification route parameters and query filters.
 */

import { z } from 'zod';
import { NOTIFICATION_TYPES } from './notifications.types.js';

function strictPositiveIntQuery(defaultValue: number, maxValue?: number) {
  const numberSchema =
    maxValue !== undefined
      ? z.number().int().min(1).max(maxValue)
      : z.number().int().min(1);

  return z
    .union([z.number(), z.string().trim().min(1, 'Must be a valid integer')])
    .pipe(z.coerce.number().pipe(numberSchema))
    .default(defaultValue);
}

/**
 * Validates `:id` route parameter as a UUID.
 */
export const notificationIdParamSchema = z
  .object({
    id: z.string().uuid(),
  })
  .strict();

/**
 * Validates pagination and filter query parameters for `GET /api/v1/notifications`.
 */
export const listNotificationsQuerySchema = z
  .object({
    page: strictPositiveIntQuery(1),
    limit: strictPositiveIntQuery(20, 100),
    unreadOnly: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    type: z.enum(NOTIFICATION_TYPES).optional(),
    since: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

/** Validated `:id` route parameter. */
export type NotificationIdParam = z.infer<typeof notificationIdParamSchema>;

/** Validated query parameters for listing notifications. */
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
