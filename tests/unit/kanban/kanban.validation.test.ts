/**
 * @file tests/unit/kanban/kanban.validation.test.ts
 * @description Pure unit tests for Kanban Zod validation schemas (Chunk 5.2C).
 *
 * Tests `kanbanProjectParamSchema` and `kanbanBoardQuerySchema` with no DB,
 * no HTTP, and no mocks.
 */

import { describe, it, expect } from "vitest";
import {
  kanbanBoardQuerySchema,
  kanbanProjectParamSchema,
} from "../../../src/modules/kanban/kanban.validation.js";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("kanban.validation", () => {
  describe("kanbanProjectParamSchema", () => {
    it("accepts a valid UUID v4", () => {
      const result = kanbanProjectParamSchema.safeParse({
        projectId: VALID_UUID,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.projectId).toBe(VALID_UUID);
      }
    });

    it("rejects a non-UUID projectId string", () => {
      const result = kanbanProjectParamSchema.safeParse({
        projectId: "not-a-uuid",
      });
      expect(result.success).toBe(false);
    });

    it("rejects missing projectId (empty object)", () => {
      const result = kanbanProjectParamSchema.safeParse({});
      expect(result.success).toBe(false);
    });

    it("rejects unknown extra param keys (strict)", () => {
      const result = kanbanProjectParamSchema.safeParse({
        projectId: VALID_UUID,
        extra: "unexpected",
      });
      expect(result.success).toBe(false);
    });
  });

  describe("kanbanBoardQuerySchema — defaults and explicit values", () => {
    it("defaults empty query {} to perColumnLimit=50 and includeDone=true", () => {
      const parsed = kanbanBoardQuerySchema.parse({});
      expect(parsed).toEqual({
        perColumnLimit: 50,
        includeDone: true,
      });
    });

    it("respects explicit numeric perColumnLimit", () => {
      const parsed = kanbanBoardQuerySchema.parse({ perColumnLimit: 25 });
      expect(parsed.perColumnLimit).toBe(25);
      expect(parsed.includeDone).toBe(true);
    });

    it("respects explicit boolean includeDone=false", () => {
      const parsed = kanbanBoardQuerySchema.parse({ includeDone: false });
      expect(parsed.includeDone).toBe(false);
      expect(parsed.perColumnLimit).toBe(50);
    });
  });

  describe("kanbanBoardQuerySchema — perColumnLimit bounds and coercion", () => {
    it('coerces numeric string "10" to number 10', () => {
      const parsed = kanbanBoardQuerySchema.parse({ perColumnLimit: "10" });
      expect(parsed.perColumnLimit).toBe(10);
    });

    it("accepts lower boundary 1 and upper boundary 100", () => {
      const low = kanbanBoardQuerySchema.parse({ perColumnLimit: 1 });
      const high = kanbanBoardQuerySchema.parse({ perColumnLimit: 100 });
      expect(low.perColumnLimit).toBe(1);
      expect(high.perColumnLimit).toBe(100);
    });

    it("rejects out-of-range bounds 0, 101, and negative -5", () => {
      expect(kanbanBoardQuerySchema.safeParse({ perColumnLimit: 0 }).success).toBe(false);
      expect(kanbanBoardQuerySchema.safeParse({ perColumnLimit: 101 }).success).toBe(false);
      expect(kanbanBoardQuerySchema.safeParse({ perColumnLimit: -5 }).success).toBe(false);
    });

    it('rejects non-numeric string "abc" and non-integer float 10.5', () => {
      expect(kanbanBoardQuerySchema.safeParse({ perColumnLimit: "abc" }).success).toBe(false);
      expect(kanbanBoardQuerySchema.safeParse({ perColumnLimit: 10.5 }).success).toBe(false);
    });
  });

  describe("kanbanBoardQuerySchema — includeDone", () => {
    it("accepts boolean true and false", () => {
      expect(kanbanBoardQuerySchema.parse({ includeDone: true }).includeDone).toBe(true);
      expect(kanbanBoardQuerySchema.parse({ includeDone: false }).includeDone).toBe(false);
    });

    it('transforms string "true" to boolean true', () => {
      expect(kanbanBoardQuerySchema.parse({ includeDone: "true" }).includeDone).toBe(true);
    });

    it('transforms string "false" to boolean false', () => {
      expect(kanbanBoardQuerySchema.parse({ includeDone: "false" }).includeDone).toBe(false);
    });

    it('rejects non-canonical values "TRUE", "1", and "yes"', () => {
      expect(kanbanBoardQuerySchema.safeParse({ includeDone: "TRUE" }).success).toBe(false);
      expect(kanbanBoardQuerySchema.safeParse({ includeDone: "1" }).success).toBe(false);
      expect(kanbanBoardQuerySchema.safeParse({ includeDone: "yes" }).success).toBe(false);
    });
  });

  describe("kanbanBoardQuerySchema — strict", () => {
    it("rejects unknown extra query keys", () => {
      const result = kanbanBoardQuerySchema.safeParse({ foo: "bar" });
      expect(result.success).toBe(false);
    });
  });
});
