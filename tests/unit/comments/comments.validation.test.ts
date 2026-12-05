/**
 * @file tests/unit/comments/comments.validation.test.ts
 * @description Pure unit tests for Comments module Zod validation schemas (Phase 7D).
 * Zero DB, zero Redis, zero mocks.
 */

import { describe, expect, it } from "vitest";
import {
  commentIdParamSchema,
  createCommentSchema,
  listCommentsQuerySchema,
  taskIdParamSchema,
  updateCommentSchema,
} from "../../../src/modules/comments/comments.validation.js";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

describe("comments.validation", () => {
  describe("createCommentSchema", () => {
    it("accepts valid body only and trims surrounding whitespace", () => {
      const parsed = createCommentSchema.parse({ body: "  hello world  " });
      expect(parsed).toEqual({ body: "hello world" });
    });

    it("accepts body with valid mentions UUID array and empty mentions array", () => {
      const withMentions = createCommentSchema.parse({
        body: "Looks good",
        mentions: [UUID_1, UUID_2],
      });
      expect(withMentions).toEqual({
        body: "Looks good",
        mentions: [UUID_1, UUID_2],
      });

      const withEmptyMentions = createCommentSchema.parse({
        body: "No mentions",
        mentions: [],
      });
      expect(withEmptyMentions).toEqual({ body: "No mentions", mentions: [] });
    });

    it("enforces body length boundaries (1..5000 chars) after trimming", () => {
      const maxBody = "a".repeat(5000);
      expect(createCommentSchema.parse({ body: maxBody }).body).toHaveLength(
        5000,
      );

      expect(
        createCommentSchema.safeParse({ body: "a".repeat(5001) }).success,
      ).toBe(false);
      expect(createCommentSchema.safeParse({ body: "" }).success).toBe(false);
      expect(createCommentSchema.safeParse({ body: "   \t\n  " }).success).toBe(
        false,
      );
    });

    it("rejects non-UUID mentions and more than 50 mentions", () => {
      expect(
        createCommentSchema.safeParse({
          body: "hi",
          mentions: ["not-a-uuid"],
        }).success,
      ).toBe(false);

      const fiftyOne = Array.from({ length: 51 }, () => UUID_1);
      expect(
        createCommentSchema.safeParse({
          body: "hi",
          mentions: fiftyOne,
        }).success,
      ).toBe(false);
    });

    it("rejects unknown top-level keys (strict)", () => {
      expect(
        createCommentSchema.safeParse({
          body: "hi",
          content: "legacy-field",
        }).success,
      ).toBe(false);
      expect(
        createCommentSchema.safeParse({
          body: "hi",
          parentCommentId: UUID_1,
        }).success,
      ).toBe(false);
    });
  });

  describe("updateCommentSchema", () => {
    it("accepts body field and trims whitespace up to 5000 chars", () => {
      const parsed = updateCommentSchema.parse({ body: "  edited body  " });
      expect(parsed).toEqual({ body: "edited body" });

      const maxParsed = updateCommentSchema.parse({ body: "x".repeat(5000) });
      expect(maxParsed.body).toHaveLength(5000);
    });

    it("rejects empty body, body > 5000 chars, and unknown keys (strict)", () => {
      expect(updateCommentSchema.safeParse({ body: "" }).success).toBe(false);
      expect(updateCommentSchema.safeParse({ body: "   " }).success).toBe(
        false,
      );
      expect(
        updateCommentSchema.safeParse({ body: "x".repeat(5001) }).success,
      ).toBe(false);
      expect(
        updateCommentSchema.safeParse({ body: "ok", mentions: [UUID_1] })
          .success,
      ).toBe(false);
    });
  });

  describe("listCommentsQuerySchema", () => {
    it("applies default pagination and sort values and coerces numeric strings", () => {
      expect(listCommentsQuerySchema.parse({})).toEqual({
        page: 1,
        limit: 20,
        sort: "createdAt",
        order: "desc",
      });

      expect(
        listCommentsQuerySchema.parse({ page: "3", limit: "50" }),
      ).toEqual({
        page: 3,
        limit: 50,
        sort: "createdAt",
        order: "desc",
      });
    });

    it("accepts explicit sort and order enum values and boundary limits", () => {
      const parsed = listCommentsQuerySchema.parse({
        page: 1,
        limit: 100,
        sort: "updatedAt",
        order: "asc",
      });
      expect(parsed).toEqual({
        page: 1,
        limit: 100,
        sort: "updatedAt",
        order: "asc",
      });
    });

    it("rejects out-of-range page/limit, invalid sort/order, and unknown keys (strict)", () => {
      expect(listCommentsQuerySchema.safeParse({ page: 0 }).success).toBe(
        false,
      );
      expect(listCommentsQuerySchema.safeParse({ limit: 0 }).success).toBe(
        false,
      );
      expect(listCommentsQuerySchema.safeParse({ limit: 101 }).success).toBe(
        false,
      );
      expect(listCommentsQuerySchema.safeParse({ sort: "body" }).success).toBe(
        false,
      );
      expect(listCommentsQuerySchema.safeParse({ order: "up" }).success).toBe(
        false,
      );
      expect(
        listCommentsQuerySchema.safeParse({ extra: "unexpected" }).success,
      ).toBe(false);
    });
  });

  describe("route param schemas", () => {
    it("commentIdParamSchema validates { taskId, commentId } strictly", () => {
      expect(
        commentIdParamSchema.parse({ taskId: UUID_1, commentId: UUID_2 }),
      ).toEqual({
        taskId: UUID_1,
        commentId: UUID_2,
      });

      expect(
        commentIdParamSchema.safeParse({ commentId: UUID_2 }).success,
      ).toBe(false);
      expect(commentIdParamSchema.safeParse({ taskId: UUID_1 }).success).toBe(
        false,
      );
      expect(
        commentIdParamSchema.safeParse({ taskId: "bad", commentId: UUID_2 })
          .success,
      ).toBe(false);
      expect(
        commentIdParamSchema.safeParse({ taskId: UUID_1, commentId: "bad" })
          .success,
      ).toBe(false);
      expect(
        commentIdParamSchema.safeParse({
          taskId: UUID_1,
          commentId: UUID_2,
          userId: UUID_1,
        }).success,
      ).toBe(false);
    });

    it("taskIdParamSchema validates { taskId } strictly", () => {
      expect(taskIdParamSchema.parse({ taskId: UUID_1 })).toEqual({
        taskId: UUID_1,
      });
      expect(taskIdParamSchema.safeParse({}).success).toBe(false);
      expect(taskIdParamSchema.safeParse({ taskId: "bad" }).success).toBe(
        false,
      );
      expect(
        taskIdParamSchema.safeParse({ taskId: UUID_1, extra: "nope" }).success,
      ).toBe(false);
    });
  });
});
