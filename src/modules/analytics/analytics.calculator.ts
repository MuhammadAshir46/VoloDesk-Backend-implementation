/**
 * @file src/modules/analytics/analytics.calculator.ts
 * @description Pure, deterministic analytics calculation functions (zero DB/Redis/HTTP dependencies).
 *
 * Traces to SRS v3.0 §4.11 (FR-AN-01..10), §8.1 (FR-PIRAE-03 / CA-14),
 * Sprint 11 formulas, and Phase 10 Decisions D, L, R, S, T, U, V.
 *
 * R-04: Uses relative `.js` imports only (Vitest config does not define `@config`).
 */

import type { WorkloadSeverity } from './analytics.types.js';
import { PIRAE_THRESHOLDS } from '../../config/policy.js';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * Rounds a finite numeric value to 2 decimal places for stable JSON responses (Decision K).
 */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * FR-AN-01 — Calculates project completion percentage rounded to 2 decimal places.
 *
 * Decision U: parameter order `(total, completed)` matches Sprint 11 verbatim.
 * Edge case: returns `0` when `total <= 0`.
 */
export function completionPercentage(total: number, completed: number): number {
  if (total <= 0) return 0;
  return round2((completed / total) * 100);
}

/**
 * FR-AN-05 / FR-PIRAE-03 / CA-14 — Classifies workload ratio into the 4 frozen severity levels.
 *
 * Decision R: thresholds are imported directly from `PIRAE_THRESHOLDS` in `../../config/policy.js`
 * (no hardcoded literals).
 * - `ratio <= 0.70` -> `'Low'`
 * - `ratio <= 0.90` -> `'Medium'`
 * - `ratio <= 1.20` -> `'High'`
 * - `ratio > 1.20`  -> `'Critical'`
 */
export function workloadSeverity(ratio: number): WorkloadSeverity {
  if (ratio <= PIRAE_THRESHOLDS.WORKLOAD_LOW_THRESHOLD) return 'Low';
  if (ratio <= PIRAE_THRESHOLDS.WORKLOAD_MED_THRESHOLD) return 'Medium';
  if (ratio <= PIRAE_THRESHOLDS.WORKLOAD_HIGH_THRESHOLD) return 'High';
  return 'Critical';
}

/**
 * FR-AN-02 — Computes whole completed days overdue relative to `now`.
 *
 * Decision T: returns `0` for tasks `<24h` overdue (Math.floor per Sprint 11 line 635)
 * and `0` when `now <= dueDate` (not past due).
 */
export function daysOverdue(dueDate: Date, now: Date): number {
  const ms = now.getTime() - dueDate.getTime();
  return Math.max(0, Math.floor(ms / MS_PER_DAY));
}

/**
 * FR-AN-07 — Computes a single task's cycle time in hours using immutable `firstCompletedAt`.
 *
 * Decision D / Y: cycle time = `firstCompletedAt - (startDate ?? createdAt)` (NOT `completedAt`).
 * Decision V: clamped >= 0; handles `startDate > firstCompletedAt` (e.g., backdated tasks) safely.
 */
export function cycleTimeHours(
  firstCompletedAt: Date,
  startDate: Date | null,
  createdAt: Date,
): number {
  const start = startDate ?? createdAt;
  const ms = firstCompletedAt.getTime() - start.getTime();
  return Math.max(0, ms / MS_PER_HOUR);
}

/**
 * FR-AN-09 — Computes the age in hours of a blocking dependency edge relative to `now`.
 *
 * Decision V: clamped >= 0 when `createdAt` is in the future relative to `now`.
 */
export function blockerAgeHours(createdAt: Date, now: Date): number {
  const ms = now.getTime() - createdAt.getTime();
  return Math.max(0, ms / MS_PER_HOUR);
}

/**
 * FR-AN-05 — Computes single-week workload ratio (`estimatedActiveHours / configuredCapacityHours`).
 *
 * Decision C: uses single-week capacity (NOT capacity * weeks).
 * Edge case: returns `0` when `configuredCapacityHours <= 0`.
 */
export function workloadRatio(
  estimatedActiveHours: number,
  configuredCapacityHours: number,
): number {
  if (configuredCapacityHours <= 0) return 0;
  return round2(estimatedActiveHours / configuredCapacityHours);
}

/**
 * Computes the arithmetic mean of numeric values rounded to 2 decimal places.
 *
 * Decision L: returns `null` when `values` is empty.
 */
export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, value) => acc + value, 0);
  return round2(sum / values.length);
}

/**
 * Computes the median of numeric values rounded to 2 decimal places without mutating input.
 *
 * Decision L: returns `null` when `values` is empty.
 * Uses explicit undefined guards to satisfy `noUncheckedIndexedAccess: true`.
 */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 1) {
    const middle = sorted[mid];
    return middle === undefined ? null : round2(middle);
  }

  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left === undefined || right === undefined) return null;
  return round2((left + right) / 2);
}

/**
 * FR-AN-07 — Aggregates cycle time summary statistics over tasks with `firstCompletedAt`.
 *
 * Decision D / Y: filters exclusively to rows where `firstCompletedAt !== null` and computes
 * `firstCompletedAt - (startDate ?? createdAt)` via `cycleTimeHours`.
 * Decision L: returns `{ sampleSize: 0, averageHours: null, medianHours: null }` when no rows qualify.
 */
export function cycleTimeStats(
  items: ReadonlyArray<{
    firstCompletedAt: Date | null;
    startDate: Date | null;
    createdAt: Date;
  }>,
): { sampleSize: number; averageHours: number | null; medianHours: number | null } {
  const hours: number[] = [];

  for (const item of items) {
    if (item.firstCompletedAt !== null) {
      hours.push(cycleTimeHours(item.firstCompletedAt, item.startDate, item.createdAt));
    }
  }

  return {
    sampleSize: hours.length,
    averageHours: average(hours),
    medianHours: median(hours),
  };
}
