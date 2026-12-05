/**
 * @file tests/unit/kanban/kanban.mapper.test.ts
 * @description Pure unit tests for Kanban DTO mappers and constants (Chunk 5.2C).
 *
 * No DB, no HTTP, no mocks. Constructs in-memory `BoardRow` objects matching
 * `BOARD_CARD_SELECT`.
 */

import { describe, it, expect } from "vitest";
import type { Prisma } from "@prisma/client";
import {
  toKanbanCardDTO,
  toKanbanColumnDTO,
  buildBoardDTO,
  KANBAN_STATUS_ORDER,
  KANBAN_STATUS_LABELS,
} from "../../../src/modules/kanban/kanban.mapper.js";
import type { TaskStatus } from "../../../src/modules/kanban/kanban.types.js";
import type {
  BoardRow,
  PerStatusBucket,
} from "../../../src/modules/kanban/kanban.repository.js";

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TASK_ID_1 = "11111111-1111-4111-8111-111111111111";
const TASK_ID_2 = "22222222-2222-4222-8222-222222222222";
const USER_ID_1 = "33333333-3333-4333-8333-333333333333";
const USER_ID_2 = "44444444-4444-4444-8444-444444444444";

function makeRow(overrides: Partial<BoardRow> = {}): BoardRow {
  return {
    id: TASK_ID_1,
    projectId: PROJECT_ID,
    title: "Sample Task",
    status: "TODO",
    priority: "MEDIUM",
    dueDate: null,
    completedAt: null,
    subtasks: [] as Prisma.JsonValue,
    assignees: [],
    ...overrides,
  };
}

describe("kanban.mapper", () => {
  describe("toKanbanCardDTO", () => {
    it("maps all fields cleanly from BoardRow with openBlockerCount=0", () => {
      const dueDate = new Date("2026-12-15T12:00:00.000Z");
      const row = makeRow({
        priority: "HIGH",
        dueDate,
        assignees: [{ userId: USER_ID_1 }],
      });

      const dto = toKanbanCardDTO(row, 0);

      expect(dto).toEqual({
        id: TASK_ID_1,
        projectId: PROJECT_ID,
        title: "Sample Task",
        status: "TODO",
        priority: "HIGH",
        dueDate: "2026-12-15T12:00:00.000Z",
        completedAt: null,
        assigneeIds: [USER_ID_1],
        subtaskTotal: 0,
        subtaskDone: 0,
        isBlocked: false,
        blockedByCount: 0,
      });
      expect("deletedAt" in dto).toBe(false);
      expect("createdById" in dto).toBe(false);
    });

    it("serializes null dueDate and null completedAt as null (not string)", () => {
      const dto = toKanbanCardDTO(makeRow({ dueDate: null, completedAt: null }), 0);
      expect(dto.dueDate).toBeNull();
      expect(dto.completedAt).toBeNull();
    });

    it("serializes Date dueDate and completedAt via .toISOString()", () => {
      const dueDate = new Date("2026-12-01T08:30:00.000Z");
      const completedAt = new Date("2026-11-30T16:45:00.000Z");

      const dto = toKanbanCardDTO(
        makeRow({ status: "DONE", dueDate, completedAt }),
        0,
      );

      expect(dto.dueDate).toBe(dueDate.toISOString());
      expect(dto.completedAt).toBe(completedAt.toISOString());
    });

    it("maps empty assignees array to []", () => {
      const dto = toKanbanCardDTO(makeRow({ assignees: [] }), 0);
      expect(dto.assigneeIds).toEqual([]);
    });

    it("preserves order of populated assignees in assigneeIds", () => {
      const dto = toKanbanCardDTO(
        makeRow({
          assignees: [{ userId: USER_ID_2 }, { userId: USER_ID_1 }],
        }),
        0,
      );
      expect(dto.assigneeIds).toEqual([USER_ID_2, USER_ID_1]);
    });

    it("computes subtaskTotal=0, subtaskDone=0 for empty subtasks JSONB []", () => {
      const dto = toKanbanCardDTO(makeRow({ subtasks: [] }), 0);
      expect(dto.subtaskTotal).toBe(0);
      expect(dto.subtaskDone).toBe(0);
    });

    it("computes 3/3 when all subtasks have done=true", () => {
      const dto = toKanbanCardDTO(
        makeRow({
          subtasks: [
            { id: "s1", title: "One", done: true, createdAt: "2026-11-01T00:00:00Z" },
            { id: "s2", title: "Two", done: true, createdAt: "2026-11-01T00:00:00Z" },
            { id: "s3", title: "Three", done: true, createdAt: "2026-11-01T00:00:00Z" },
          ],
        }),
        0,
      );
      expect(dto.subtaskTotal).toBe(3);
      expect(dto.subtaskDone).toBe(3);
    });

    it("computes 3/2 for mixed subtasks (2 done, 1 open)", () => {
      const dto = toKanbanCardDTO(
        makeRow({
          subtasks: [
            { id: "s1", title: "One", done: true, createdAt: "2026-11-01T00:00:00Z" },
            { id: "s2", title: "Two", done: false, createdAt: "2026-11-01T00:00:00Z" },
            { id: "s3", title: "Three", done: true, createdAt: "2026-11-01T00:00:00Z" },
          ],
        }),
        0,
      );
      expect(dto.subtaskTotal).toBe(3);
      expect(dto.subtaskDone).toBe(2);
    });

    it("defensively returns 0/0 for malformed or non-array subtasks", () => {
      expect(toKanbanCardDTO(makeRow({ subtasks: null }), 0)).toMatchObject({
        subtaskTotal: 0,
        subtaskDone: 0,
      });
      expect(
        toKanbanCardDTO(makeRow({ subtasks: { broken: true } }), 0),
      ).toMatchObject({
        subtaskTotal: 0,
        subtaskDone: 0,
      });
    });

    it("sets isBlocked=false for 0 blockers and isBlocked=true with count for 1 or 5 blockers", () => {
      expect(toKanbanCardDTO(makeRow(), 0)).toMatchObject({
        isBlocked: false,
        blockedByCount: 0,
      });
      expect(toKanbanCardDTO(makeRow(), 1)).toMatchObject({
        isBlocked: true,
        blockedByCount: 1,
      });
      expect(toKanbanCardDTO(makeRow(), 5)).toMatchObject({
        isBlocked: true,
        blockedByCount: 5,
      });
    });
  });

  describe("toKanbanColumnDTO", () => {
    it("uses canonical labels from KANBAN_STATUS_LABELS and passes displayOrder", () => {
      const emptyBucket: PerStatusBucket = { rows: [], total: 0 };

      expect(
        toKanbanColumnDTO("TODO", 0, emptyBucket, new Map()),
      ).toMatchObject({
        status: "TODO",
        label: "To Do",
        displayOrder: 0,
      });
      expect(
        toKanbanColumnDTO("IN_PROGRESS", 1, emptyBucket, new Map()),
      ).toMatchObject({
        status: "IN_PROGRESS",
        label: "In Progress",
        displayOrder: 1,
      });
      expect(
        toKanbanColumnDTO("DONE", 2, emptyBucket, new Map()),
      ).toMatchObject({
        status: "DONE",
        label: "Done",
        displayOrder: 2,
      });
    });

    it("sets taskCount to pre-truncation total and calculates hasMore accurately", () => {
      const row = makeRow();
      const notTruncated = toKanbanColumnDTO(
        "TODO",
        0,
        { rows: [row], total: 1 },
        new Map(),
      );
      const truncated = toKanbanColumnDTO(
        "TODO",
        0,
        { rows: [row], total: 4 },
        new Map(),
      );

      expect(notTruncated.taskCount).toBe(1);
      expect(notTruncated.hasMore).toBe(false);
      expect(truncated.taskCount).toBe(4);
      expect(truncated.hasMore).toBe(true);
    });

    it("merges openBlockerMap into each card via row.id lookup", () => {
      const r1 = makeRow({ id: TASK_ID_1 });
      const r2 = makeRow({ id: TASK_ID_2, title: "Unblocked" });
      const blockerMap = new Map<string, number>([[TASK_ID_1, 3]]);

      const col = toKanbanColumnDTO(
        "TODO",
        0,
        { rows: [r1, r2], total: 2 },
        blockerMap,
      );

      expect(col.cards[0]).toMatchObject({
        id: TASK_ID_1,
        isBlocked: true,
        blockedByCount: 3,
      });
      expect(col.cards[1]).toMatchObject({
        id: TASK_ID_2,
        isBlocked: false,
        blockedByCount: 0,
      });
    });
  });

  describe("buildBoardDTO", () => {
    it("preserves passed statuses order and fills missing buckets as empty", () => {
      const buckets = new Map<TaskStatus, PerStatusBucket>([
        ["TODO", { rows: [makeRow()], total: 1 }],
      ]);

      const board = buildBoardDTO(
        PROJECT_ID,
        ["TODO", "IN_PROGRESS", "DONE"],
        buckets,
        new Map(),
      );

      expect(board.columns.map((c) => c.status)).toEqual([
        "TODO",
        "IN_PROGRESS",
        "DONE",
      ]);
      expect(board.columns[1]).toMatchObject({
        status: "IN_PROGRESS",
        cards: [],
        taskCount: 0,
        hasMore: false,
      });
      expect(board.columns[2]).toMatchObject({
        status: "DONE",
        cards: [],
        taskCount: 0,
        hasMore: false,
      });
    });

    it("sums columns' taskCount into totalTaskCount and produces valid ISO generatedAt", () => {
      const buckets = new Map<TaskStatus, PerStatusBucket>([
        ["TODO", { rows: [makeRow()], total: 4 }],
        ["IN_PROGRESS", { rows: [], total: 2 }],
        ["DONE", { rows: [], total: 5 }],
      ]);

      const board = buildBoardDTO(
        PROJECT_ID,
        ["TODO", "IN_PROGRESS", "DONE"],
        buckets,
        new Map(),
      );

      expect(board.projectId).toBe(PROJECT_ID);
      expect(board.totalTaskCount).toBe(11);
      expect(Number.isNaN(new Date(board.generatedAt).getTime())).toBe(false);
      expect(board.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe("KANBAN constants", () => {
    it('freezes KANBAN_STATUS_ORDER to ["TODO", "IN_PROGRESS", "DONE"]', () => {
      expect(KANBAN_STATUS_ORDER).toEqual(["TODO", "IN_PROGRESS", "DONE"]);
    });

    it("freezes KANBAN_STATUS_LABELS to exactly 3 canonical labels", () => {
      expect(Object.keys(KANBAN_STATUS_LABELS)).toHaveLength(3);
      expect(KANBAN_STATUS_LABELS).toEqual({
        TODO: "To Do",
        IN_PROGRESS: "In Progress",
        DONE: "Done",
      });
    });
  });
});
