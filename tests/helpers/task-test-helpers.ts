/**
 * @file tests/helpers/task-test-helpers.ts
 * @description Test helpers for seeding and cleaning up isolated Tasks in
 * API integration tests.
 *
 * Mirrors tests/helpers/team-project-helpers.ts: writes directly via the
 * real Prisma singleton (no mocks/stubs) and tracks created Task IDs for
 * best-effort reverse-order cleanup in teardown.
 */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../../src/core/db/prisma.js";

const createdTaskIds: string[] = [];

/**
 * Shape of a JSONB subtask entry stored in `tasks.subtasks`.
 */
export interface SeedSubtaskInput {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

/**
 * Optional fields when seeding a temporary task for integration test setup.
 */
export interface SeedTaskOptions {
  title?: string;
  description?: string | null;
  status?: "TODO" | "IN_PROGRESS" | "DONE";
  priority?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  dueDate?: Date | null;
  startDate?: Date | null;
  completedAt?: Date | null;
  estimatedEffort?: number;
  subtasks?: SeedSubtaskInput[];
  assigneeIds?: string[];
}

/**
 * Creates a Task row via direct Prisma write (bypasses HTTP API and audit log
 * side effects) so integration tests have clean, isolated fixtures.
 * Tracks the created task ID for `cleanupTasks()`.
 *
 * @param projectId Target project UUID.
 * @param _creatorId Actor UUID (retained for call-site symmetry with `seedTempProject`).
 * @param options Optional field overrides.
 * @returns Minimal created task summary `{ id, title }`.
 */
export async function seedTempTask(
  projectId: string,
  _creatorId: string,
  options: SeedTaskOptions = {},
): Promise<{ id: string; title: string }> {
  const title = options.title ?? `Test Task ${randomUUID().slice(0, 8)}`;
  const status = options.status ?? "TODO";
  const completedAt =
    options.completedAt !== undefined
      ? options.completedAt
      : status === "DONE"
        ? new Date()
        : null;

  const task = await prisma.task.create({
    data: {
      projectId,
      title,
      description: options.description ?? null,
      status,
      ...(options.priority !== undefined ? { priority: options.priority } : {}),
      dueDate: options.dueDate ?? null,
      startDate: options.startDate ?? null,
      completedAt,
      estimatedEffort: options.estimatedEffort ?? 0,
      subtasks: (options.subtasks ?? []) as unknown as Prisma.InputJsonValue,
      ...(options.assigneeIds && options.assigneeIds.length > 0
        ? {
            assignees: {
              create: options.assigneeIds.map((userId) => ({ userId })),
            },
          }
        : {}),
    },
  });

  createdTaskIds.push(task.id);
  return { id: task.id, title: task.title };
}

/**
 * Deletes all tasks created via `seedTempTask` in reverse creation order.
 * Tolerates already-deleted rows (e.g., hard-delete endpoint tests or project cascade).
 */
export async function cleanupTasks(): Promise<void> {
  for (const tid of [...createdTaskIds].reverse()) {
    try {
      await prisma.task.delete({ where: { id: tid } });
    } catch {
      // Already deleted by test or project cascade — ok
    }
  }
  createdTaskIds.length = 0;
}
