/**
 * @file tests/unit/tasks/tasks.schemas.test.ts
 * @description Pure unit tests for Tasks Zod validation schemas (Chunk 4D).
 *
 * Imports all 10 public schemas via the tasks module barrel (`index.ts`).
 * Tests `taskStatusSchema` and `prioritySchema` indirectly through the public
 * request/query schemas without importing internal schemas directly.
 */

import { describe, it, expect } from "vitest";
import {
  taskIdParamSchema,
  projectIdParamSchema,
  taskAssigneeParamSchema,
  createTaskRequestSchema,
  updateTaskRequestSchema,
  updateTaskStatusRequestSchema,
  listTasksQuerySchema,
  assignTaskRequestSchema,
  addSubtaskRequestSchema,
  updateSubtaskRequestSchema,
} from "../../../src/modules/tasks/index.js";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";
const VALID_UUID_3 = "33333333-3333-4333-8333-333333333333";
const ISO_DATE_1 = "2026-06-15T10:00:00.000Z";
const ISO_DATE_2 = "2026-06-16T10:00:00.000Z";
const NON_UUID = "not-a-uuid";
const NON_ISO = "not-a-date";

describe("createTaskRequestSchema", () => {
  it("accepts minimal payload with title and applies status/priority defaults", () => {
    const result = createTaskRequestSchema.safeParse({ title: "X" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("X");
      expect(result.data.status).toBe("TODO");
      expect(result.data.priority).toBe("MEDIUM");
      expect(result.data.description).toBeUndefined();
      expect(result.data.dueDate).toBeUndefined();
      expect(result.data.startDate).toBeUndefined();
      expect(result.data.estimatedEffort).toBeUndefined();
      expect(result.data.assigneeIds).toBeUndefined();
    }
  });

  it("accepts title of exactly 200 characters", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "A".repeat(200),
    });
    expect(result.success).toBe(true);
  });

  it("accepts full payload with all fields populated", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Full Task",
      description: "Detailed description",
      status: "IN_PROGRESS",
      priority: "HIGH",
      startDate: ISO_DATE_1,
      dueDate: ISO_DATE_2,
      estimatedEffort: 16.5,
      assigneeIds: [VALID_UUID_1, VALID_UUID_2, VALID_UUID_3],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("Full Task");
      expect(result.data.description).toBe("Detailed description");
      expect(result.data.status).toBe("IN_PROGRESS");
      expect(result.data.priority).toBe("HIGH");
      expect(result.data.startDate).toBeInstanceOf(Date);
      expect(result.data.dueDate).toBeInstanceOf(Date);
      expect(result.data.estimatedEffort).toBe(16.5);
      expect(result.data.assigneeIds).toEqual([
        VALID_UUID_1,
        VALID_UUID_2,
        VALID_UUID_3,
      ]);
    }
  });

  it("accepts description set to null", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      description: null,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.description).toBeNull();
    }
  });

  it("accepts status IN_PROGRESS", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      status: "IN_PROGRESS",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("IN_PROGRESS");
    }
  });

  it("accepts status DONE", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      status: "DONE",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("DONE");
    }
  });

  it("accepts priority LOW", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      priority: "LOW",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.priority).toBe("LOW");
    }
  });

  it("accepts priority CRITICAL", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      priority: "CRITICAL",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.priority).toBe("CRITICAL");
    }
  });

  it("accepts estimatedEffort equal to 0", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      estimatedEffort: 0,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.estimatedEffort).toBe(0);
    }
  });

  it("accepts estimatedEffort equal to 1000 maximum", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      estimatedEffort: 1000,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.estimatedEffort).toBe(1000);
    }
  });

  it("accepts decimal estimatedEffort such as 12.5", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      estimatedEffort: 12.5,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.estimatedEffort).toBe(12.5);
    }
  });

  it("accepts dueDate as ISO-8601 string and transforms to Date", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      dueDate: ISO_DATE_1,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.dueDate).toBeInstanceOf(Date);
      expect(result.data.dueDate?.toISOString()).toBe(ISO_DATE_1);
    }
  });

  it("accepts dueDate set to null", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      dueDate: null,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.dueDate).toBeNull();
    }
  });

  it("accepts startDate as ISO-8601 string and transforms to Date", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      startDate: ISO_DATE_1,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.startDate).toBeInstanceOf(Date);
      expect(result.data.startDate?.toISOString()).toBe(ISO_DATE_1);
    }
  });

  it("accepts empty assigneeIds array", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      assigneeIds: [],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.assigneeIds).toEqual([]);
    }
  });

  it("accepts assigneeIds with 50 UUIDs maximum", () => {
    const uuids = Array.from({ length: 50 }, (_, i) =>
      `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`,
    );
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      assigneeIds: uuids,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.assigneeIds).toHaveLength(50);
    }
  });

  it("rejects empty object when title is missing", () => {
    const result = createTaskRequestSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects empty title string", () => {
    const result = createTaskRequestSchema.safeParse({ title: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects whitespace-only title after trim", () => {
    const result = createTaskRequestSchema.safeParse({ title: "   " });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects title exceeding 200 characters", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "T".repeat(201),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects description exceeding 5000 characters", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      description: "D".repeat(5001),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["description"]);
    }
  });

  it("rejects status REVIEW outside frozen TaskStatus enum", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      status: "REVIEW",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["status"]);
    }
  });

  it("rejects lowercase status due to case sensitivity", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      status: "review",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["status"]);
    }
  });

  it("rejects priority URGENT outside frozen Priority enum", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      priority: "URGENT",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["priority"]);
    }
  });

  it("rejects lowercase priority due to case sensitivity", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      priority: "low",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["priority"]);
    }
  });

  it("rejects negative estimatedEffort", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      estimatedEffort: -1,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["estimatedEffort"]);
    }
  });

  it("rejects estimatedEffort above 1000", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      estimatedEffort: 1001,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["estimatedEffort"]);
    }
  });

  it("rejects malformed dueDate string", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      dueDate: NON_ISO,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["dueDate"]);
    }
  });

  it("rejects assigneeIds exceeding 50 items", () => {
    const uuids = Array.from({ length: 51 }, (_, i) =>
      `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`,
    );
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      assigneeIds: uuids,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["assigneeIds"]);
    }
  });

  it("rejects assigneeIds containing non-UUID entry", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "Task",
      assigneeIds: [NON_UUID],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["assigneeIds", 0]);
    }
  });

  it("rejects unknown key due to strict mode", () => {
    const result = createTaskRequestSchema.safeParse({
      title: "X",
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });
});

describe("updateTaskRequestSchema", () => {
  it("accepts title only", () => {
    const result = updateTaskRequestSchema.safeParse({ title: "New" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("New");
    }
  });

  it("accepts status only", () => {
    const result = updateTaskRequestSchema.safeParse({ status: "DONE" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("DONE");
    }
  });

  it("accepts priority only", () => {
    const result = updateTaskRequestSchema.safeParse({ priority: "CRITICAL" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.priority).toBe("CRITICAL");
    }
  });

  it("accepts estimatedEffort only", () => {
    const result = updateTaskRequestSchema.safeParse({ estimatedEffort: 5 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.estimatedEffort).toBe(5);
    }
  });

  it("accepts dueDate ISO string and transforms to Date", () => {
    const result = updateTaskRequestSchema.safeParse({ dueDate: ISO_DATE_1 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.dueDate).toBeInstanceOf(Date);
    }
  });

  it("accepts multiple fields together", () => {
    const result = updateTaskRequestSchema.safeParse({
      title: "Updated",
      status: "IN_PROGRESS",
      priority: "HIGH",
    });
    expect(result.success).toBe(true);
  });

  it("rejects empty object via at-least-one-field refine", () => {
    const result = updateTaskRequestSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("custom");
    }
  });

  it("rejects unknown key even when a valid field is present (strict mode)", () => {
    const result = updateTaskRequestSchema.safeParse({
      title: "X",
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });

  it("rejects empty title string", () => {
    const result = updateTaskRequestSchema.safeParse({ title: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects title exceeding 200 characters", () => {
    const result = updateTaskRequestSchema.safeParse({
      title: "T".repeat(201),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects negative estimatedEffort", () => {
    const result = updateTaskRequestSchema.safeParse({ estimatedEffort: -1 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["estimatedEffort"]);
    }
  });

  it("rejects invalid status outside frozen TaskStatus enum", () => {
    const result = updateTaskRequestSchema.safeParse({ status: "Invalid" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["status"]);
    }
  });
});

describe("updateTaskStatusRequestSchema", () => {
  it("accepts status TODO", () => {
    const result = updateTaskStatusRequestSchema.safeParse({ status: "TODO" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("TODO");
    }
  });

  it("accepts status IN_PROGRESS", () => {
    const result = updateTaskStatusRequestSchema.safeParse({
      status: "IN_PROGRESS",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("IN_PROGRESS");
    }
  });

  it("accepts status DONE", () => {
    const result = updateTaskStatusRequestSchema.safeParse({ status: "DONE" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("DONE");
    }
  });

  it("rejects empty object when status is missing", () => {
    const result = updateTaskStatusRequestSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["status"]);
    }
  });

  it("rejects status outside frozen TaskStatus enum", () => {
    const result = updateTaskStatusRequestSchema.safeParse({
      status: "Review",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["status"]);
    }
  });

  it("rejects unknown key due to strict mode", () => {
    const result = updateTaskStatusRequestSchema.safeParse({
      status: "DONE",
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });
});

describe("listTasksQuerySchema", () => {
  it("applies default page 1 and limit 20 on empty query", () => {
    const result = listTasksQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.limit).toBe(20);
      expect(result.data.status).toBeUndefined();
      expect(result.data.priority).toBeUndefined();
      expect(result.data.assigneeId).toBeUndefined();
    }
  });

  it("coerces string page to number", () => {
    const result = listTasksQuerySchema.safeParse({ page: "5" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(5);
    }
  });

  it("coerces string limit to number", () => {
    const result = listTasksQuerySchema.safeParse({ limit: "50" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(50);
    }
  });

  it("accepts valid status filter", () => {
    const result = listTasksQuerySchema.safeParse({ status: "DONE" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.status).toBe("DONE");
    }
  });

  it("accepts valid priority filter", () => {
    const result = listTasksQuerySchema.safeParse({ priority: "CRITICAL" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.priority).toBe("CRITICAL");
    }
  });

  it("accepts valid UUID assigneeId filter", () => {
    const result = listTasksQuerySchema.safeParse({ assigneeId: VALID_UUID_1 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.assigneeId).toBe(VALID_UUID_1);
    }
  });

  it("rejects page less than 1", () => {
    const result = listTasksQuerySchema.safeParse({ page: "0" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["page"]);
    }
  });

  it("rejects limit greater than 100", () => {
    const result = listTasksQuerySchema.safeParse({ limit: "101" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["limit"]);
    }
  });

  it("rejects invalid status filter outside TaskStatus enum", () => {
    const result = listTasksQuerySchema.safeParse({ status: "REVIEW" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["status"]);
    }
  });

  it("rejects non-UUID assigneeId filter", () => {
    const result = listTasksQuerySchema.safeParse({ assigneeId: NON_UUID });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["assigneeId"]);
    }
  });

  it("silently strips unknown query params because query schema is not strict", () => {
    const result = listTasksQuerySchema.safeParse({ foo: "bar", page: "2" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(2);
      expect((result.data as Record<string, unknown>).foo).toBeUndefined();
    }
  });
});

describe("assignTaskRequestSchema", () => {
  it("accepts valid userId UUID", () => {
    const result = assignTaskRequestSchema.safeParse({ userId: VALID_UUID_1 });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.userId).toBe(VALID_UUID_1);
    }
  });

  it("rejects empty object when userId is missing", () => {
    const result = assignTaskRequestSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["userId"]);
    }
  });

  it("rejects non-UUID userId", () => {
    const result = assignTaskRequestSchema.safeParse({ userId: NON_UUID });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["userId"]);
    }
  });

  it("rejects unknown key due to strict mode", () => {
    const result = assignTaskRequestSchema.safeParse({
      userId: VALID_UUID_1,
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });
});

describe("addSubtaskRequestSchema", () => {
  it("accepts title only and defaults done to false", () => {
    const result = addSubtaskRequestSchema.safeParse({ title: "Subtask" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("Subtask");
      expect(result.data.done).toBe(false);
    }
  });

  it("accepts explicit done true", () => {
    const result = addSubtaskRequestSchema.safeParse({
      title: "Subtask",
      done: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.done).toBe(true);
    }
  });

  it("rejects empty title string", () => {
    const result = addSubtaskRequestSchema.safeParse({ title: "" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects title exceeding 200 characters", () => {
    const result = addSubtaskRequestSchema.safeParse({
      title: "S".repeat(201),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["title"]);
    }
  });

  it("rejects unknown key due to strict mode", () => {
    const result = addSubtaskRequestSchema.safeParse({
      title: "X",
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });
});

describe("updateSubtaskRequestSchema", () => {
  it("accepts subtaskId and done flag", () => {
    const result = updateSubtaskRequestSchema.safeParse({
      subtaskId: VALID_UUID_1,
      done: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.done).toBe(true);
    }
  });

  it("accepts subtaskId and title", () => {
    const result = updateSubtaskRequestSchema.safeParse({
      subtaskId: VALID_UUID_1,
      title: "New",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("New");
    }
  });

  it("accepts subtaskId with both title and done", () => {
    const result = updateSubtaskRequestSchema.safeParse({
      subtaskId: VALID_UUID_1,
      title: "New",
      done: false,
    });
    expect(result.success).toBe(true);
  });

  it("rejects subtaskId alone via at-least-one-field refine", () => {
    const result = updateSubtaskRequestSchema.safeParse({
      subtaskId: VALID_UUID_1,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("custom");
    }
  });

  it("rejects missing subtaskId", () => {
    const result = updateSubtaskRequestSchema.safeParse({ done: true });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["subtaskId"]);
    }
  });

  it("rejects non-UUID subtaskId", () => {
    const result = updateSubtaskRequestSchema.safeParse({
      subtaskId: NON_UUID,
      done: true,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["subtaskId"]);
    }
  });

  it("rejects unknown key due to strict mode", () => {
    const result = updateSubtaskRequestSchema.safeParse({
      subtaskId: VALID_UUID_1,
      done: true,
      foo: "bar",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe("unrecognized_keys");
    }
  });
});

describe("param schemas", () => {
  it("taskIdParamSchema accepts valid UUID", () => {
    const result = taskIdParamSchema.safeParse({ taskId: VALID_UUID_1 });
    expect(result.success).toBe(true);
  });

  it("taskIdParamSchema rejects empty object", () => {
    const result = taskIdParamSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });

  it("taskIdParamSchema rejects non-UUID taskId", () => {
    const result = taskIdParamSchema.safeParse({ taskId: NON_UUID });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });

  it("projectIdParamSchema accepts valid UUID", () => {
    const result = projectIdParamSchema.safeParse({ projectId: VALID_UUID_1 });
    expect(result.success).toBe(true);
  });

  it("projectIdParamSchema rejects non-UUID projectId", () => {
    const result = projectIdParamSchema.safeParse({ projectId: NON_UUID });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["projectId"]);
    }
  });

  it("taskAssigneeParamSchema accepts valid taskId and userId UUIDs", () => {
    const result = taskAssigneeParamSchema.safeParse({
      taskId: VALID_UUID_1,
      userId: VALID_UUID_2,
    });
    expect(result.success).toBe(true);
  });

  it("taskAssigneeParamSchema rejects non-UUID taskId", () => {
    const result = taskAssigneeParamSchema.safeParse({
      taskId: NON_UUID,
      userId: VALID_UUID_2,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["taskId"]);
    }
  });

  it("taskAssigneeParamSchema rejects non-UUID userId", () => {
    const result = taskAssigneeParamSchema.safeParse({
      taskId: VALID_UUID_1,
      userId: NON_UUID,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["userId"]);
    }
  });
});
