/**
 * @file tests/helpers/dependency-test-helpers.ts
 * @description Test helpers for seeding and cleaning up task dependencies.
 *
 * `seedTempDependency` bypasses the HTTP API (and the service audit / realtime
 * side effects) so tests can pre-stage dependencies for scenarios that are not
 * exercising the POST endpoint. For tests that DO exercise the POST endpoint
 * (audit + realtime verification), use the API directly.
 *
 * Tracks created dependency IDs for `cleanupDependencies()`. Since tasks are
 * cleaned via `cleanupTasks()` in `task-test-helpers.ts`, and dependencies
 * cascade on task deletion, most dependencies will already be gone by the
 * time `cleanupDependencies()` runs. It tolerates that (try/catch).
 */

import { prisma } from "../../src/core/db/prisma.js";

const createdDependencyIds: string[] = [];

/**
 * Inserts a `TaskDependency` row directly via Prisma (bypasses HTTP API).
 * Tracks the created row for cleanup.
 *
 * @param blockingTaskId  UUID of the prerequisite task (must reach DONE first)
 * @param blockedTaskId   UUID of the dependent task
 * @returns `{ id }` of the created dependency
 */
export async function seedTempDependency(
  blockingTaskId: string,
  blockedTaskId: string,
): Promise<{ id: string }> {
  const dep = await prisma.taskDependency.create({
    data: {
      blockingTaskId,
      blockedTaskId,
      type: "BLOCKS",
    },
  });
  createdDependencyIds.push(dep.id);
  return { id: dep.id };
}

/**
 * Deletes all dependencies created via `seedTempDependency` in reverse order.
 * Tolerates already-cascaded rows (deleted when their parent task was removed).
 */
export async function cleanupDependencies(): Promise<void> {
  for (const id of [...createdDependencyIds].reverse()) {
    try {
      await prisma.taskDependency.delete({ where: { id } });
    } catch {
      // Already cascaded from task deletion — ok
    }
  }
  createdDependencyIds.length = 0;
}
