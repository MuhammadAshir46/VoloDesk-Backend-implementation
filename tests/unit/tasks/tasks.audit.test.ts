/**
 * @file tests/unit/tasks/tasks.audit.test.ts
 * @description Pure unit tests for `diffTaskUpdate` in `tasks.audit.ts` (Chunk 4D).
 *
 * No database, no Redis, no mocks. Uses `Prisma.Decimal` solely as an
 * in-memory value class.
 */

import { describe, it, expect } from "vitest";
import { Prisma } from "@prisma/client";
import type { Task } from "@prisma/client";
import { diffTaskUpdate } from "../../../src/modules/tasks/tasks.audit.js";
import type { UpdateTaskRequest } from "../../../src/modules/tasks/tasks.validation.js";

function makeBaseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "22222222-2222-4222-8222-222222222222",
    title: "Original title",
    description: "Original description",
    status: "TODO",
    priority: "MEDIUM",
    dueDate: new Date("2026-06-15T10:00:00.000Z"),
    startDate: new Date("2026-06-01T10:00:00.000Z"),
    completedAt: null,
    estimatedEffort: new Prisma.Decimal("4.00"),
    subtasks: [],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  } as Task;
}

describe("diffTaskUpdate", () => {
  it("returns empty diff for empty after object", () => {
    const before = makeBaseTask();
    const after = {} as UpdateTaskRequest;
    const result = diffTaskUpdate(before, after);
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });

  it("returns empty diff when after contains only undefined fields", () => {
    const before = makeBaseTask();
    const after: UpdateTaskRequest = { title: undefined };
    const result = diffTaskUpdate(before, after);
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });

  it("returns empty diff when title matches existing value", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, { title: "Original title" });
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });

  it("returns empty diff when status matches existing value", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, { status: "TODO" });
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });

  it("returns empty diff when dueDate references the same Date value", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, { dueDate: before.dueDate });
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });

  it("returns empty diff when estimatedEffort matches Decimal numeric value", () => {
    const before = makeBaseTask({
      estimatedEffort: new Prisma.Decimal("4.00"),
    });
    const result = diffTaskUpdate(before, { estimatedEffort: 4 });
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });

  it("records title change in oldValues and newValues", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, { title: "New title" });
    expect(result.oldValues).toEqual({ title: "Original title" });
    expect(result.newValues).toEqual({ title: "New title" });
  });

  it("records description change in oldValues and newValues", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, { description: "Updated desc" });
    expect(result.oldValues).toEqual({ description: "Original description" });
    expect(result.newValues).toEqual({ description: "Updated desc" });
  });

  it("records description transition from null to string", () => {
    const before = makeBaseTask({ description: null });
    const result = diffTaskUpdate(before, { description: "new" });
    expect(result.oldValues).toEqual({ description: null });
    expect(result.newValues).toEqual({ description: "new" });
  });

  it("records description transition from string to null", () => {
    const before = makeBaseTask({ description: "Existing" });
    const result = diffTaskUpdate(before, { description: null });
    expect(result.oldValues).toEqual({ description: "Existing" });
    expect(result.newValues).toEqual({ description: null });
  });

  it("records status change in oldValues and newValues", () => {
    const before = makeBaseTask({ status: "TODO" });
    const result = diffTaskUpdate(before, { status: "IN_PROGRESS" });
    expect(result.oldValues).toEqual({ status: "TODO" });
    expect(result.newValues).toEqual({ status: "IN_PROGRESS" });
  });

  it("records priority change in oldValues and newValues", () => {
    const before = makeBaseTask({ priority: "MEDIUM" });
    const result = diffTaskUpdate(before, { priority: "CRITICAL" });
    expect(result.oldValues).toEqual({ priority: "MEDIUM" });
    expect(result.newValues).toEqual({ priority: "CRITICAL" });
  });

  it("records dueDate change serialized as ISO-8601 strings", () => {
    const before = makeBaseTask({
      dueDate: new Date("2026-06-15T10:00:00.000Z"),
    });
    const nextDate = new Date("2026-07-01T12:30:00.000Z");
    const result = diffTaskUpdate(before, { dueDate: nextDate });
    expect(result.oldValues).toEqual({ dueDate: "2026-06-15T10:00:00.000Z" });
    expect(result.newValues).toEqual({ dueDate: "2026-07-01T12:30:00.000Z" });
  });

  it("records startDate change serialized as ISO-8601 strings", () => {
    const before = makeBaseTask({
      startDate: new Date("2026-06-01T10:00:00.000Z"),
    });
    const nextStart = new Date("2026-06-05T08:00:00.000Z");
    const result = diffTaskUpdate(before, { startDate: nextStart });
    expect(result.oldValues).toEqual({ startDate: "2026-06-01T10:00:00.000Z" });
    expect(result.newValues).toEqual({ startDate: "2026-06-05T08:00:00.000Z" });
  });

  it("records startDate cleared to null", () => {
    const before = makeBaseTask({
      startDate: new Date("2026-06-01T10:00:00.000Z"),
    });
    const result = diffTaskUpdate(before, { startDate: null });
    expect(result.oldValues).toEqual({ startDate: "2026-06-01T10:00:00.000Z" });
    expect(result.newValues).toEqual({ startDate: null });
  });

  it("records estimatedEffort change using numeric comparison", () => {
    const before = makeBaseTask({
      estimatedEffort: new Prisma.Decimal("4.00"),
    });
    const result = diffTaskUpdate(before, { estimatedEffort: 6 });
    expect(result.oldValues).toEqual({ estimatedEffort: 4 });
    expect(result.newValues).toEqual({ estimatedEffort: 6 });
  });

  it("records all changed fields when multiple fields are updated", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, {
      title: "Updated title",
      status: "DONE",
      priority: "HIGH",
    });
    expect(result.oldValues).toEqual({
      title: "Original title",
      status: "TODO",
      priority: "MEDIUM",
    });
    expect(result.newValues).toEqual({
      title: "Updated title",
      status: "DONE",
      priority: "HIGH",
    });
  });

  it("excludes unchanged fields from partial update diff", () => {
    const before = makeBaseTask();
    const result = diffTaskUpdate(before, {
      title: "Original title",
      status: "IN_PROGRESS",
    });
    expect(result.oldValues).toEqual({ status: "TODO" });
    expect(result.newValues).toEqual({ status: "IN_PROGRESS" });
  });

  it("treats two distinct Date instances with identical timestamp as unchanged", () => {
    const iso = "2026-06-15T10:00:00.000Z";
    const before = makeBaseTask({ dueDate: new Date(iso) });
    const result = diffTaskUpdate(before, { dueDate: new Date(iso) });
    expect(result.oldValues).toEqual({});
    expect(result.newValues).toEqual({});
  });
});
