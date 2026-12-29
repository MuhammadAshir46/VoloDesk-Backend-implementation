-- Phase 11 — Audit module foundation (Chunk 11-A)
-- E-028 (PM project-scoped view) + D2 (composite entity index)
-- Additive only. Zero breaking changes. Zero data deletion.
--
-- PRE-EXECUTION VERIFICATION REFERENCE (report: PHASE_11_CHUNK_A_PRE_EXEC_VERIFICATION)
--   §1: ProjectMember entityId == projectId (all 4 sites) — backfill 3f SAFE
--   §2: TaskDependency cross-project blocked at app layer (dependency.service.ts:121-126) — 3c SAFE
--   §3: Attachment columns task_id + comment_id exist; XOR constraint enforced; soft-delete preserves parents — 3e SAFE
--   §4: Project hard-delete in 5 test/smoke files → FK-less project_id MANDATORY
--   §5: DISABLE TRIGGER privilege — REQUIRES RUNTIME CHECK (fyp_user owner per Docker Compose)
--   §6: Producer patches S12-N1..S12-N5 + dependencies gap — DEFERRED to 11.5 (23 sites, 6 files)
--   §7: Producer pattern confirmed — AuditInput needs projectId; ~28-30 lines across 6 files
--   §8: Migration safe for existing tests (Chunk 11.5 updates 4 audit-writer.test.ts assertions)
--   §9: 3b-fallback (deleted Task rows via old_values) — INCLUDED in this migration (7th UPDATE)
--
-- DEVIATIONS FROM SPRINT 12 E-029 (documented in PHASE_11_DECISION_LOG.md):
--   1. project_id WITHOUT FK constraint — FK ON DELETE SET NULL would trigger
--      UPDATE audit_logs → append-only trigger audit_logs_no_update → RAISE
--      EXCEPTION → project delete fails. Confirmed: 5 files hard-delete projects.
--      Referential integrity enforced at service level + backfill EXISTS check.
--   2. Partial index (project_id, timestamp DESC) WHERE project_id IS NOT NULL
--      replaced with plain B-tree — Prisma @@index cannot represent partial
--      indexes (drift avoidance per Phase 10.5-B decision).
--   3. Backfill wraps UPDATEs in DISABLE/ENABLE TRIGGER audit_logs_no_update
--      (audit_logs_no_delete untouched — no DELETEs performed).
--
-- BACKFILL SUMMARY: 7 UPDATE statements:
--   3a. Project → entityId IS projectId (EXISTS check)
--   3b. Task/TaskAssignee → join tasks (entityId = task.id)
--   3b-fallback. Deleted Task rows → extract projectId from old_values.projectId (JSONB)
--   3c. TaskDependency → join via blocked_task_id (app-enforced same-project)
--   3d. Comment → join via task_id
--   3e. Attachment → COALESCE via task_id OR comment_id → tasks
--   3f. ProjectMember → entityId IS projectId (pre-exec §1 confirmed)
--   Team / TeamMember / User / auth — not project-scoped → stay NULL per E-029
--
-- KNOWN LIMITATIONS (accepted for Phase 11, resolved in Phase 11.5 — see D5):
--   - New mutations from producer modules (tasks, comments, projects,
--     attachments, dependencies) have project_id=NULL until 11.5 chunk A
--     applies S12-N1..S12-N5 producer patches (23 sites, 6 files).
--   - Historical rows for Team / TeamMember / User are intentionally NULL
--     (not project-scoped — permanent per E-029).
--   - Deleted Task CREATE/UPDATE audit rows (where old_values/new_values lack
--     projectId) stay project_id=NULL permanently — no recovery path. Only
--     Task DELETE rows have projectId in old_values (recovered by 3b-fallback).
--
-- PHASE 11.5 SCOPE (MANDATORY for full sign-off — parallel to Phase 10.5):
--   1. Producer patches S12-N1..S12-N5 + dependencies gap (23 sites, 6 files).
--   2. Update audit-writer.test.ts (4 assertions need projectId: null).
--   3. Chunk 11-D test updates to assert new mutation projectId.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS "audit_logs_entity_type_entity_id_timestamp_idx";
--   DROP INDEX IF EXISTS "audit_logs_project_id_timestamp_idx";
--   ALTER TABLE "audit_logs" DROP COLUMN "project_id";

-- Step 1: add nullable project_id column (NO FK — see deviation note)
ALTER TABLE "audit_logs" ADD COLUMN "project_id" UUID;

-- Step 2: plain B-tree indexes (Prisma @@index compatible — no partial WHERE)
CREATE INDEX "audit_logs_project_id_timestamp_idx"
  ON "audit_logs"("project_id", "timestamp" DESC);

CREATE INDEX "audit_logs_entity_type_entity_id_timestamp_idx"
  ON "audit_logs"("entity_type", "entity_id", "timestamp" DESC);

-- Step 3: backfill (bypass append-only trigger for migration transaction only)
-- Safe: runs inside migration transaction — rollback restores trigger state if
-- any UPDATE fails.
ALTER TABLE "audit_logs" DISABLE TRIGGER "audit_logs_no_update";

-- 3a. Project → entityId IS projectId (validate via EXISTS to avoid orphan UUIDs)
UPDATE "audit_logs" al
SET "project_id" = al."entity_id"
WHERE al."entity_type" = 'Project'
  AND al."project_id" IS NULL
  AND EXISTS (SELECT 1 FROM "projects" p WHERE p."id" = al."entity_id");

-- 3b. Task / TaskAssignee → join tasks (entityId = task.id)
UPDATE "audit_logs" al
SET "project_id" = t."project_id"
FROM "tasks" t
WHERE al."entity_type" IN ('Task', 'TaskAssignee')
  AND al."entity_id" = t."id"
  AND al."project_id" IS NULL;

-- 3b-fallback. Deleted Task rows → extract projectId from old_values JSONB.
--   Task DELETE audit rows include oldValues.projectId (tasks.service.ts:514-524).
--   CASE guards the cast — regex check first, cast only if valid UUID.
--   EXISTS check guards against deleted projects.
WITH task_extracted AS (
  SELECT id,
    CASE
      WHEN old_values->>'projectId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      THEN (old_values->>'projectId')::uuid
      ELSE NULL
    END AS pid
  FROM "audit_logs"
  WHERE entity_type = 'Task'
    AND project_id IS NULL
    AND old_values IS NOT NULL
)
UPDATE "audit_logs" al
SET "project_id" = te.pid
FROM task_extracted te
WHERE al.id = te.id
  AND te.pid IS NOT NULL
  AND EXISTS (SELECT 1 FROM "projects" p WHERE p."id" = te.pid);

-- 3c. TaskDependency → join via blocked_task_id (app-enforced same-project per pre-exec §2)
UPDATE "audit_logs" al
SET "project_id" = t."project_id"
FROM "task_dependencies" td
INNER JOIN "tasks" t ON t."id" = td."blocked_task_id"
WHERE al."entity_type" = 'TaskDependency'
  AND al."entity_id" = td."id"
  AND al."project_id" IS NULL;

-- 3d. Comment → join comments → tasks (entityId = comment.id)
UPDATE "audit_logs" al
SET "project_id" = t."project_id"
FROM "comments" c
INNER JOIN "tasks" t ON t."id" = c."task_id"
WHERE al."entity_type" = 'Comment'
  AND al."entity_id" = c."id"
  AND al."project_id" IS NULL;

-- 3e. Attachment → COALESCE via task_id OR comment_id → tasks
--   Soft-delete preserves task_id/comment_id (attachments.repository.ts:178-187)
UPDATE "audit_logs" al
SET "project_id" = COALESCE(t."project_id", ct."project_id")
FROM "attachments" a
LEFT JOIN "tasks" t ON t."id" = a."task_id"
LEFT JOIN "comments" c ON c."id" = a."comment_id"
LEFT JOIN "tasks" ct ON ct."id" = c."task_id"
WHERE al."entity_type" = 'Attachment'
  AND al."entity_id" = a."id"
  AND al."project_id" IS NULL
  AND COALESCE(t."project_id", ct."project_id") IS NOT NULL;

-- 3f. ProjectMember → entityId IS projectId (pre-exec §1: all 4 sites confirmed)
UPDATE "audit_logs" al
SET "project_id" = al."entity_id"
WHERE al."entity_type" = 'ProjectMember'
  AND al."project_id" IS NULL
  AND EXISTS (SELECT 1 FROM "projects" p WHERE p."id" = al."entity_id");

-- Team / TeamMember / User — not project-scoped → intentionally NULL per E-029
-- Deleted Task rows (action=DELETE) — recovered via 3b-fallback above

-- Re-enable append-only trigger (audit_logs_no_delete was never disabled — no DELETEs)
ALTER TABLE "audit_logs" ENABLE TRIGGER "audit_logs_no_update";
