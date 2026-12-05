/**
 * @file tests/unit/dependencies/dependency.validation.test.ts
 * @description Pure unit tests for dependency Zod validation schemas.
 */

import { describe, it, expect } from "vitest";
import {
  taskIdParamSchema,
  dependencyIdParamSchema,
  addDependencyRequestSchema,
} from "../../../src/modules/tasks/dependencies/dependency.validation.js";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";
const NON_UUID = "not-a-uuid";

describe("taskIdParamSchema", () => {
  it("accepts valid UUID", () => {
    const result = taskIdParamSchema.safeParse({ taskId: VALID_UUID_1 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.taskId).toBe(VALID_UUID_1);
    }
  });

  it("rejects non-UUID taskId", () => {
    const result = taskIdParamSchema.safeParse({ taskId: NON_UUID });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });

  it("rejects empty object (missing taskId)", () => {
    const result = taskIdParamSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });
});

describe("dependencyIdParamSchema", () => {
  it("accepts both valid UUIDs", () => {
    const result = dependencyIdParamSchema.safeParse({
      taskId: VALID_UUID_1,
      dependencyId: VALID_UUID_2,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.taskId).toBe(VALID_UUID_1);
      expect(result.data.dependencyId).toBe(VALID_UUID_2);
    }
  });

  it("rejects non-UUID taskId", () => {
    const result = dependencyIdParamSchema.safeParse({
      taskId: NON_UUID,
      dependencyId: VALID_UUID_2,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });

  it("rejects non-UUID dependencyId", () => {
    const result = dependencyIdParamSchema.safeParse({
      taskId: VALID_UUID_1,
      dependencyId: NON_UUID,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["dependencyId"]);
    }
  });

  it("rejects empty object (missing both)", () => {
    const result = dependencyIdParamSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });
});

describe("addDependencyRequestSchema", () => {
  it("accepts valid blockingTaskId UUID", () => {
    const result = addDependencyRequestSchema.safeParse({
      blockingTaskId: VALID_UUID_1,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.blockingTaskId).toBe(VALID_UUID_1);
    }
  });

  it("rejects empty object (missing blockingTaskId)", () => {
    const result = addDependencyRequestSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["blockingTaskId"]);
    }
  });

  it("rejects non-UUID blockingTaskId", () => {
    const result = addDependencyRequestSchema.safeParse({
      blockingTaskId: NON_UUID,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["blockingTaskId"]);
    }
  });

  it("rejects non-string blockingTaskId", () => {
    const result = addDependencyRequestSchema.safeParse({
      blockingTaskId: 12345,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["blockingTaskId"]);
    }
  });

  it("rejects unknown key in strict mode", () => {
    const result = addDependencyRequestSchema.safeParse({
      blockingTaskId: VALID_UUID_1,
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });
});
