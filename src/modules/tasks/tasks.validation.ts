/**
 * @file src/modules/tasks/tasks.validation.ts
 * @description Zod validation schemas and inferred TypeScript types for Tasks endpoints.
 *
 * Implements SRS v3.0 CA-01 (TODO | IN_PROGRESS | DONE),
 * CA-09 (LOW | MEDIUM | HIGH | CRITICAL), and G-04 task date fields.
 */

import { z } from "zod";

/**
 * CA-01 — frozen three-state Kanban status schema.
 */
export const taskStatusSchema = z.enum(["TODO", "IN_PROGRESS", "DONE"]);

/**
 * CA-09 — frozen ALL-CAPS priority schema.
 */
export const prioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

/**
 * ISO-8601 datetime transformer — string → Date (nullable, optional).
 * Matches the pattern used in `src/modules/projects/projects.schemas.ts`.
 */
const isoDateTransform = z
  .string()
  .datetime({ offset: true, message: "Must be an ISO-8601 date-time" })
  .transform((v) => new Date(v))
  .nullable()
  .optional();

/**
 * Validates the `:taskId` route parameter as a UUID.
 */
export const taskIdParamSchema = z.object({
  taskId: z.string().uuid(),
});

/**
 * Validates the `:projectId` route parameter as a UUID.
 */
export const projectIdParamSchema = z.object({
  projectId: z.string().uuid(),
});

/**
 * Validates the `:taskId` and `:userId` route parameters for assignee routes.
 */
export const taskAssigneeParamSchema = z.object({
  taskId: z.string().uuid(),
  userId: z.string().uuid(),
});

/**
 * Validates request body for creating a task (`POST /api/v1/projects/:projectId/tasks`).
 */
export const createTaskRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(5000).nullable().optional(),
    status: taskStatusSchema.default("TODO"),
    priority: prioritySchema.default("MEDIUM"),
    dueDate: isoDateTransform,
    startDate: isoDateTransform,
    estimatedEffort: z.coerce
      .number()
      .min(0, "Estimated effort cannot be negative")
      .max(1000, "Estimated effort cannot exceed 1000 hours")
      .optional(),
    assigneeIds: z.array(z.string().uuid()).max(50).optional(),
  })
  .strict();

/**
 * Validates request body for updating task metadata (`PATCH /api/v1/tasks/:taskId`).
 * Requires at least one mutable field to be provided.
 */
export const updateTaskRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    status: taskStatusSchema.optional(),
    priority: prioritySchema.optional(),
    dueDate: isoDateTransform,
    startDate: isoDateTransform,
    estimatedEffort: z.coerce.number().min(0).max(1000).optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.title !== undefined ||
      v.description !== undefined ||
      v.status !== undefined ||
      v.priority !== undefined ||
      v.dueDate !== undefined ||
      v.startDate !== undefined ||
      v.estimatedEffort !== undefined,
    { message: "At least one field must be provided" },
  );

/**
 * Validates request body for transitioning a task's Kanban status (`PATCH /api/v1/tasks/:taskId/status`).
 */
export const updateTaskStatusRequestSchema = z
  .object({
    status: taskStatusSchema,
  })
  .strict();

/**
 * Validates pagination and filter query parameters for listing tasks (`GET /api/v1/projects/:projectId/tasks`).
 */
export const listTasksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: taskStatusSchema.optional(),
  priority: prioritySchema.optional(),
  assigneeId: z.string().uuid().optional(),
});

/**
 * Validates request body for assigning a user to a task (`POST /api/v1/tasks/:taskId/assignees`).
 */
export const assignTaskRequestSchema = z
  .object({
    userId: z.string().uuid(),
  })
  .strict();

/**
 * Validates request body for appending a subtask (`POST /api/v1/tasks/:taskId/subtasks`).
 */
export const addSubtaskRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    done: z.boolean().default(false),
  })
  .strict();

/**
 * Validates request body for updating an existing subtask (`PATCH /api/v1/tasks/:taskId/subtasks`).
 * Requires `title` and/or `done`.
 */
export const updateSubtaskRequestSchema = z
  .object({
    subtaskId: z.string().uuid(),
    title: z.string().trim().min(1).max(200).optional(),
    done: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.title !== undefined || v.done !== undefined, {
    message: "Provide title and/or done",
  });

/** Validated payload for creating a task. */
export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

/** Validated payload for updating task metadata. */
export type UpdateTaskRequest = z.infer<typeof updateTaskRequestSchema>;

/** Validated payload for updating task Kanban status. */
export type UpdateTaskStatusRequest = z.infer<typeof updateTaskStatusRequestSchema>;

/** Validated query parameters for listing tasks. */
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;

/** Validated payload for assigning a user to a task. */
export type AssignTaskRequest = z.infer<typeof assignTaskRequestSchema>;

/** Validated payload for adding a subtask. */
export type AddSubtaskRequest = z.infer<typeof addSubtaskRequestSchema>;

/** Validated payload for updating a subtask. */
export type UpdateSubtaskRequest = z.infer<typeof updateSubtaskRequestSchema>;

/** Validated `:taskId` route parameter payload. */
export type TaskIdParam = z.infer<typeof taskIdParamSchema>;

/** Validated `:projectId` route parameter payload. */
export type ProjectIdParam = z.infer<typeof projectIdParamSchema>;

/** Validated `:taskId` and `:userId` route parameter payload. */
export type TaskAssigneeParam = z.infer<typeof taskAssigneeParamSchema>;
