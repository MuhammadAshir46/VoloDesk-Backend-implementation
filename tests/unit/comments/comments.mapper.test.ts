/**
 * @file tests/unit/comments/comments.mapper.test.ts
 * @description Pure unit tests for Comments DTO mappers and 15-minute
 * edit-window boundary math (Phase 7D). Service-layer enforcement (HTTP 403
 * throw) is deferred to Phase 7E API integration tests.
 */

import { describe, expect, it } from "vitest";
import {
  computeEditableUntil,
  toCommentDTO,
  toCommentListDTO,
  type MappableCommentRow,
} from "../../../src/modules/comments/comments.mapper.js";
import {
  COMMENT_EDIT_WINDOW_MS,
  type CommentAuthorDTO,
} from "../../../src/modules/comments/comments.types.js";

const COMMENT_ID = "11111111-1111-4111-8111-111111111111";
const TASK_ID = "22222222-2222-4222-8222-222222222222";
const AUTHOR_ID = "33333333-3333-4333-8333-333333333333";
const MENTION_1 = "44444444-4444-4444-8444-444444444444";
const MENTION_2 = "55555555-5555-4555-8555-555555555555";

const DEFAULT_AUTHOR: CommentAuthorDTO = {
  id: AUTHOR_ID,
  email: "alice@fyp.local",
  fullName: "Alice",
  globalRole: "Team Member",
};

function makeRow(
  overrides: Partial<MappableCommentRow> = {},
): MappableCommentRow {
  return {
    id: COMMENT_ID,
    taskId: TASK_ID,
    authorId: AUTHOR_ID,
    body: "Initial comment body",
    createdAt: new Date("2026-11-28T10:00:00.000Z"),
    updatedAt: null,
    author: DEFAULT_AUTHOR,
    mentions: [],
    ...overrides,
  };
}

describe("comments.mapper", () => {
  describe("computeEditableUntil", () => {
    it("computes ISO timestamp exactly createdAt + 900_000 ms (15 minutes)", () => {
      expect(COMMENT_EDIT_WINDOW_MS).toBe(15 * 60 * 1000);
      expect(COMMENT_EDIT_WINDOW_MS).toBe(900_000);

      const createdAt = new Date("2026-11-28T10:00:00.000Z");
      const editableUntil = computeEditableUntil(createdAt);

      expect(editableUntil).toBe("2026-11-28T10:15:00.000Z");
      expect(new Date(editableUntil).getTime()).toBe(
        createdAt.getTime() + 900_000,
      );
    });

    it("keeps exact cutoff millisecond inside the window when compared with strict >", () => {
      const createdAt = new Date("2026-11-28T10:00:00.000Z");
      const editableUntilMs = new Date(
        computeEditableUntil(createdAt),
      ).getTime();

      expect(editableUntilMs > createdAt.getTime() + 900_000).toBe(false);
      expect(editableUntilMs + 1 > createdAt.getTime() + 900_000).toBe(true);
    });
  });

  describe("toCommentDTO", () => {
    it("maps all core fields, enriched author summary, and computed editableUntil", () => {
      const dto = toCommentDTO(makeRow());

      expect(dto).toEqual({
        id: COMMENT_ID,
        taskId: TASK_ID,
        authorId: AUTHOR_ID,
        author: DEFAULT_AUTHOR,
        body: "Initial comment body",
        mentions: [],
        editableUntil: "2026-11-28T10:15:00.000Z",
        createdAt: "2026-11-28T10:00:00.000Z",
        updatedAt: null,
      });
    });

    it("serializes updatedAt as null when unedited and ISO string when edited", () => {
      expect(toCommentDTO(makeRow({ updatedAt: null })).updatedAt).toBeNull();

      const editedAt = new Date("2026-11-28T10:07:30.000Z");
      expect(toCommentDTO(makeRow({ updatedAt: editedAt })).updatedAt).toBe(
        "2026-11-28T10:07:30.000Z",
      );
    });

    it("maps CommentMention[] rows to string[] userIds and handles empty mentions", () => {
      expect(toCommentDTO(makeRow({ mentions: [] })).mentions).toEqual([]);
      expect(
        toCommentDTO(
          makeRow({
            mentions: [{ userId: MENTION_1 }, { userId: MENTION_2 }],
          }),
        ).mentions,
      ).toEqual([MENTION_1, MENTION_2]);
    });

    it("allows passing an explicit author argument to override row.author", () => {
      const overrideAuthor: CommentAuthorDTO = {
        id: AUTHOR_ID,
        email: "override@fyp.local",
        fullName: "Alice Override",
        globalRole: "Project Manager",
      };

      const dto = toCommentDTO(makeRow(), overrideAuthor);
      expect(dto.author).toEqual(overrideAuthor);
    });
  });

  describe("toCommentListDTO", () => {
    it("returns { data, meta } matching sendPaginated and preserves page/limit", () => {
      const rows = [makeRow()];
      const listDto = toCommentListDTO(rows, 1, 2, 10);

      expect(listDto.data).toHaveLength(1);
      expect(listDto.meta).toEqual({
        page: 2,
        limit: 10,
        total: 1,
        totalPages: 1,
      });
    });

    it("computes totalPages=0 when total=0 and exact division when total=limit*N", () => {
      expect(toCommentListDTO([], 0, 1, 20).meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });

      expect(toCommentListDTO([], 40, 2, 20).meta).toEqual({
        page: 2,
        limit: 20,
        total: 40,
        totalPages: 2,
      });
    });

    it("computes ceil(total / limit) for partial last pages and resolves authorsMap", () => {
      const mappedAuthor: CommentAuthorDTO = {
        id: AUTHOR_ID,
        email: "mapped@fyp.local",
        fullName: "Mapped Alice",
        globalRole: "Administrator",
      };
      const rowWithoutAuthor: MappableCommentRow = {
        id: COMMENT_ID,
        taskId: TASK_ID,
        authorId: AUTHOR_ID,
        body: "Paged comment",
        createdAt: new Date("2026-11-28T10:00:00.000Z"),
        updatedAt: null,
        mentions: [{ userId: MENTION_1 }],
      };

      const listDto = toCommentListDTO(
        [rowWithoutAuthor],
        41,
        3,
        20,
        new Map([[AUTHOR_ID, mappedAuthor]]),
      );

      expect(listDto.meta.totalPages).toBe(3);
      expect(listDto.data[0]?.author).toEqual(mappedAuthor);
      expect(listDto.data[0]?.mentions).toEqual([MENTION_1]);
    });
  });
});
