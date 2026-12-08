-- Phase 9 Package A — Attachments soft-delete + deleted_by tracking
--
-- DEC-922 (amended per review Issues 5, 6): Adds soft-delete for the "Restore
-- Deleted" MVP feature, plus deleted_by for local audit consistency. Cascade
-- deletes from Task/Comment are HARD (permanent); direct DELETE /attachments/:id
-- is SOFT (restorable within 30 days). This asymmetry is intentional per DEC-922.
--
-- This modifies the Phase 0 frozen schema (DEC-801 exception, documented in
-- Phase 9 DoD). Rationale: Restore Deleted MVP feature requires persistent
-- soft-delete tracking.
--
-- ─── ROLLBACK PROCEDURE (if needed) ─────────────────────────────────────────
-- 1. Backup first:   pg_dump --table=attachments > attachments_backup.sql
-- 2. If any soft-deletes happened, purge them first (avoid orphan data):
--      DELETE FROM attachments WHERE deleted_at IS NOT NULL;
-- 3. Drop column:    ALTER TABLE attachments DROP COLUMN deleted_by;
--                    ALTER TABLE attachments DROP COLUMN deleted_at;
-- 4. Drop index:     DROP INDEX attachments_deleted_at_idx;
-- ────────────────────────────────────────────────────────────────────────────

-- 1. Add soft-delete + deleted_by columns
ALTER TABLE "attachments"
  ADD COLUMN "deleted_at" TIMESTAMPTZ(6),
  ADD COLUMN "deleted_by" UUID;

-- 2. FK for deleted_by — SET NULL so deleted_by survives user deletion
--    (audit trail preserved even after user account removed)
ALTER TABLE "attachments"
  ADD CONSTRAINT "attachments_deleted_by_fkey"
  FOREIGN KEY ("deleted_by") REFERENCES "users"("id") ON DELETE SET NULL;

-- 3. Partial index — efficient purge queries without bloating for non-deleted rows
CREATE INDEX "attachments_deleted_at_idx"
  ON "attachments" ("deleted_at")
  WHERE "deleted_at" IS NOT NULL;
