/**
 * @file tests/unit/comments/comments.mentions.parser.test.ts
 * @description Pure unit tests for mention normalization and handle extraction
 * utilities (Phase 7D). Zero DB, zero Redis, zero mocks.
 */

import { describe, expect, it } from "vitest";
import {
  extractMentionHandles,
  normalizeMentionIds,
} from "../../../src/modules/comments/comments.mentions.parser.js";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("comments.mentions.parser", () => {
  describe("normalizeMentionIds", () => {
    it("returns [] for undefined, null, or empty array", () => {
      expect(normalizeMentionIds(undefined)).toEqual([]);
      expect(normalizeMentionIds(null)).toEqual([]);
      expect(normalizeMentionIds([])).toEqual([]);
    });

    it("trims whitespace and lowercases uppercase UUIDs", () => {
      const upper = UUID_1.toUpperCase();
      expect(normalizeMentionIds([`  ${upper}  `])).toEqual([UUID_1]);
    });

    it("deduplicates repeated IDs while preserving first-appearance order", () => {
      const upper2 = UUID_2.toUpperCase();
      expect(
        normalizeMentionIds([UUID_2, UUID_1, ` ${upper2} `, UUID_3, UUID_1]),
      ).toEqual([UUID_2, UUID_1, UUID_3]);
    });

    it("filters out empty and whitespace-only entries", () => {
      expect(normalizeMentionIds(["", "   ", "\t\n", UUID_1, "  "])).toEqual([
        UUID_1,
      ]);
    });

    it("preserves all distinct valid IDs in order", () => {
      expect(normalizeMentionIds([UUID_3, UUID_1, UUID_2])).toEqual([
        UUID_3,
        UUID_1,
        UUID_2,
      ]);
    });
  });

  describe("extractMentionHandles", () => {
    it("returns [] for empty body or text with no handles", () => {
      expect(extractMentionHandles("")).toEqual([]);
      expect(extractMentionHandles("Plain update without mentions.")).toEqual(
        [],
      );
    });

    it("extracts single and multiple @handles in first-appearance order without duplicates", () => {
      expect(extractMentionHandles("Hello @alice")).toEqual(["alice"]);
      expect(
        extractMentionHandles("CC @bob and @alice, please sync with @bob"),
      ).toEqual(["bob", "alice"]);
    });

    it("extracts email-style handles and handles with dots, hyphens, and underscores", () => {
      expect(
        extractMentionHandles("Ping @john@example.com and @jane.doe_2-lead"),
      ).toEqual(["john@example.com", "jane.doe_2-lead"]);
    });

    it("ignores bare @ tokens and matches literal @ segments consistently", () => {
      expect(extractMentionHandles("Use @ alone or email@domain.com")).toEqual([
        "domain.com",
      ]);
    });
  });
});
