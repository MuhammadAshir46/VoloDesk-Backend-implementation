/**
 * @file src/modules/tasks/dependencies/cycle.ts
 * @description BFS-based cycle detection helper for `task_dependencies`.
 */

import type { Prisma } from "@prisma/client";
import { dependenciesTx } from "./dependency.repository.js";

/**
 * Returns `true` if `targetId` is reachable from `startId` by following
 * `blocking → blocked` edges (i.e., there is an existing chain where
 * `startId` transitively blocks `targetId`).
 *
 * Used by `dependenciesService.add` (Chunk 5B): adding edge `A blocks B`
 * creates a cycle iff `B` already reaches `A` in the current graph. This
 * function checks that condition.
 *
 * Direction of traversal:
 *   From X → follow edges where X is `blockingTaskId` (what X blocks) →
 *   recurse on each `blockedTaskId`.
 *   If we ever reach `targetId`, `targetId` is reachable from `startId`.
 *
 * Traversal is BFS layer-by-layer with a visited set. Each layer is one
 * DB round-trip. Bounded by the size of the project's dependency graph —
 * O(V + E) queries in the worst case, typically O(depth) queries.
 *
 * MUST be called inside a `prisma.$transaction` — the traversal uses `tx`
 * so the graph state is consistent with the subsequent insert.
 *
 * @param tx       Active Prisma transaction client
 * @param startId  Starting task UUID (BFS root)
 * @param targetId Target task UUID to test reachability for
 * @returns `true` if `targetId` is reachable from `startId`
 */
export async function isReachable(
  tx: Prisma.TransactionClient,
  startId: string,
  targetId: string,
): Promise<boolean> {
  if (startId === targetId) {
    return true;
  }

  const visited = new Set<string>([startId]);
  let frontier: string[] = [startId];

  while (frontier.length > 0) {
    const next = await dependenciesTx.nextLayer(tx, frontier);
    const unvisited = next.filter((id) => !visited.has(id));

    if (unvisited.includes(targetId)) {
      return true;
    }

    unvisited.forEach((id) => visited.add(id));
    frontier = unvisited;
  }

  return false;
}
