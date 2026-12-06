/**
 * @file src/modules/tasks/tasks.audit.ts
 * @description Computes field-level `oldValues` / `newValues` audit diffs for Task updates.
 */

import type { Prisma, Task } from '@prisma/client';
import type { UpdateTaskRequest } from './tasks.validation.js';
import { auditWriter, type AuditInput } from '../../core/audit/audit-writer.js';

/**
 * Audit diff payload containing camelCase API field names for changed values.
 */
export interface TaskAuditDiff {
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
}

/**
 * Computes `oldValues` and `newValues` diffs over the mutable task fields present in `after`.
 * Uses camelCase API field names and ISO-8601 date serialization; returns `{}` for both
 * objects when no fields actually changed.
 */
export function diffTaskUpdate(before: Task, after: UpdateTaskRequest): TaskAuditDiff {
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};

  if (after.title !== undefined && after.title !== before.title) {
    oldValues.title = before.title;
    newValues.title = after.title;
  }

  if (after.description !== undefined && after.description !== before.description) {
    oldValues.description = before.description;
    newValues.description = after.description;
  }

  if (after.status !== undefined && after.status !== before.status) {
    oldValues.status = before.status;
    newValues.status = after.status;
  }

  if (after.priority !== undefined && after.priority !== before.priority) {
    oldValues.priority = before.priority;
    newValues.priority = after.priority;
  }

  if (after.dueDate !== undefined) {
    const beforeDue = before.dueDate ? before.dueDate.toISOString() : null;
    const afterDue = after.dueDate ? after.dueDate.toISOString() : null;
    if (afterDue !== beforeDue) {
      oldValues.dueDate = beforeDue;
      newValues.dueDate = afterDue;
    }
  }

  if (after.startDate !== undefined) {
    const beforeStart = before.startDate ? before.startDate.toISOString() : null;
    const afterStart = after.startDate ? after.startDate.toISOString() : null;
    if (afterStart !== beforeStart) {
      oldValues.startDate = beforeStart;
      newValues.startDate = afterStart;
    }
  }

  if (after.estimatedEffort !== undefined) {
    const beforeEffort = Number(before.estimatedEffort);
    if (after.estimatedEffort !== beforeEffort) {
      oldValues.estimatedEffort = beforeEffort;
      newValues.estimatedEffort = after.estimatedEffort;
    }
  }

  return { oldValues, newValues };
}

export type TaskAuditRecordInput = AuditInput;

/**
 * Records a task-module audit log entry within an active Prisma transaction
 * using the centralized `AuditWriter` (mandates `tx`, sanitizes values,
 * propagates errors so the caller's transaction rolls back).
 */
export async function recordTaskAudit(
  tx: Prisma.TransactionClient,
  input: TaskAuditRecordInput,
): Promise<void> {
  await auditWriter.record(tx, input);
}
