/**
 * @file src/modules/kanban/kanban.service.ts
 * @description Orchestration service for the Tier-1 Kanban board.
 *
 * Reads are the ONLY operation. No mutations. No events. No audit
 * (reads are not audited per SRS §4.7 — audit is for mutations only).
 *
 * Orchestration contract (per Chunk 5.2A handoff):
 *   1. Determine active statuses (includeDone ? all 3 : TODO + IN_PROGRESS)
 *   2. Parallel listBoardTasksByStatus × activeStatuses.length
 *   3. Aggregate all returned task IDs
 *   4. findOpenBlockerCounts(allTaskIds) — one grouped query
 *   5. buildBoardDTO(...) → KanbanBoardDTO
 */

import type { KanbanBoardDTO, TaskStatus } from "./kanban.types.js";
import type { KanbanBoardQueryInput } from "./kanban.validation.js";
import {
  listBoardTasksByStatus,
  findOpenBlockerCounts,
  type PerStatusBucket,
} from "./kanban.repository.js";
import { buildBoardDTO, KANBAN_STATUS_ORDER } from "./kanban.mapper.js";

/** Statuses included when `includeDone` is false. */
const NON_DONE_STATUSES: readonly TaskStatus[] = ["TODO", "IN_PROGRESS"];

export const kanbanService = {
  /**
   * Returns the grouped Kanban board for a project.
   *
   * @param projectId UUID of the project (validated by route middleware)
   * @param query Parsed and coerced query (validated by route middleware)
   * @returns KanbanBoardDTO with fixed or filtered columns
   */
  async getBoard(
    projectId: string,
    query: KanbanBoardQueryInput,
  ): Promise<KanbanBoardDTO> {
    const activeStatuses: readonly TaskStatus[] = query.includeDone
      ? KANBAN_STATUS_ORDER
      : NON_DONE_STATUSES;

    // Parallel per-status fetch (bounded by 3 statuses max)
    const perStatusResults = await Promise.all(
      activeStatuses.map(async (status) => {
        const bucket = await listBoardTasksByStatus(
          projectId,
          status,
          query.perColumnLimit,
        );
        return { status, bucket };
      }),
    );

    const buckets = new Map<TaskStatus, PerStatusBucket>();
    for (const { status, bucket } of perStatusResults) {
      buckets.set(status, bucket);
    }

    // Single grouped query for open-blocker counts (no N+1)
    const allTaskIds = perStatusResults.flatMap((result) =>
      result.bucket.rows.map((row) => row.id),
    );
    const openBlockerMap = await findOpenBlockerCounts(allTaskIds);

    return buildBoardDTO(projectId, activeStatuses, buckets, openBlockerMap);
  },
};
