/**
 * @file src/modules/kanban/kanban.types.ts
 * @description Public DTOs and input types for the Kanban board read endpoint.
 *
 * Phase 5.2A (Tier 1 — SRS v3.0 §4.6, §6.2, §11 App H).
 * Fixed columns: TODO, IN_PROGRESS, DONE. No WIP limits. No column config.
 *
 * The board is READ-ONLY. It does NOT mutate tasks. It does NOT emit events.
 * It relies on:
 *   - existing Task rows (Phase 4 + Phase 5)
 *   - existing TaskDependency rows (Phase 5) for isBlocked badge
 *   - existing TaskStatus & Priority types (CA-01, CA-09)
 */

import { z } from "zod";
import type { TaskStatus, Priority } from "../tasks/index.js";

// Re-export canonical domain types from Tasks module for consumer convenience.
export type { TaskStatus, Priority };

/**
 * Lean card shape for the Kanban grid — excludes heavy fields not needed
 * for the board UI (description, startDate, estimatedEffort, raw subtasks).
 */
export interface KanbanCardDTO {
  id: string;
  projectId: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: string | null;
  completedAt: string | null;
  assigneeIds: string[];
  subtaskTotal: number;
  subtaskDone: number;
  isBlocked: boolean;
  blockedByCount: number;
}

/**
 * One column of the Tier-1 Kanban board.
 */
export interface KanbanColumnDTO {
  status: TaskStatus;
  label: string;
  displayOrder: number;
  taskCount: number;
  cards: KanbanCardDTO[];
  hasMore: boolean;
}

/**
 * Full grouped Kanban board response for a project.
 */
export interface KanbanBoardDTO {
  projectId: string;
  columns: KanbanColumnDTO[];
  totalTaskCount: number;
  generatedAt: string;
}

/**
 * Normalized query input after validation and coercion.
 */
export interface KanbanBoardQuery {
  perColumnLimit: number;
  includeDone: boolean;
}

/**
 * Zod-inferred parsed query type for `GET /projects/:projectId/kanban`.
 */
export type KanbanBoardQueryParsed = z.infer<
  typeof import("./kanban.validation.js").kanbanBoardQuerySchema
>;
