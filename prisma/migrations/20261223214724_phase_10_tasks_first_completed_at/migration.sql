-- Phase 10 — Add tasks.first_completed_at
-- FR-AN-07 (cycle time) + FR-AN-08 (trends) — Interpretation Y
-- Additive nullable column. Zero breaking changes.
--
-- Backfill strategy:
--   1. From immutable audit_logs (earliest DONE transition per task)
--   2. Fallback to tasks.completed_at (for seeded/legacy tasks with no audit row)
--
-- KNOWN LIMITATION: Tasks completed, reopened, and lacking audit_logs rows
-- (e.g., seeded data) will backfill as NULL. When re-completed later,
-- first_completed_at captures that next completion. This is acceptable
-- for FYP scope.
--
-- ROLLBACK:
--   ALTER TABLE "tasks" DROP COLUMN "first_completed_at";

-- Step 1: add nullable column
ALTER TABLE "tasks"
  ADD COLUMN "first_completed_at" TIMESTAMPTZ(6);

-- Step 2: backfill from immutable audit_logs (API-created tasks)
UPDATE "tasks" t
SET "first_completed_at" = sub.first_done_at
FROM (
  SELECT "entity_id", MIN("timestamp") AS first_done_at
  FROM "audit_logs"
  WHERE "entity_type" = 'Task'
    AND "action" IN ('CREATE', 'UPDATE')   -- exclude DELETE, defensive
    AND "new_values"->>'status' = 'DONE'
  GROUP BY "entity_id"
) sub
WHERE t."id" = sub."entity_id"
  AND t."first_completed_at" IS NULL;

-- Step 3: fallback for seeded/legacy DONE tasks without audit rows
UPDATE "tasks"
SET "first_completed_at" = "completed_at"
WHERE "first_completed_at" IS NULL
  AND "completed_at" IS NOT NULL;
