-- Phase 10.5-B — Add composite performance indexes on tasks
-- Additive only. Zero data/column changes. Zero breaking changes.
--
-- Indexes added (matching schema.prisma @@index declarations):
--   1. tasks_project_id_first_completed_at_idx — FR-AN-07 cycle time,
--      FR-AN-08 completed_by_week + cumulativeCompleted
--   2. tasks_project_id_created_at_idx         — FR-AN-08 created_by_week
--      (+ tasks.list ordering)
--   3. tasks_project_id_status_due_date_idx    — FR-AN-02 overdue count/list
--      (+ kanban board)
--
-- All names use Prisma's auto-generated snake_case convention
-- (table_name + '_' + column_names + '_idx') matching existing indexes.
-- No WHERE clauses — plain B-tree indexes (Prisma @@index compatible).
--
-- KNOWN LIMITATION: PostgreSQL planner may not use these indexes on tiny
-- fixture tables (<10 rows). Meaningful EXPLAIN ANALYZE verification requires
-- seeding 100+ tasks in a test database.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS "tasks_project_id_status_due_date_idx";
--   DROP INDEX IF EXISTS "tasks_project_id_created_at_idx";
--   DROP INDEX IF EXISTS "tasks_project_id_first_completed_at_idx";

-- CreateIndex
CREATE INDEX "tasks_project_id_first_completed_at_idx" ON "tasks"("project_id", "first_completed_at");

-- CreateIndex
CREATE INDEX "tasks_project_id_created_at_idx" ON "tasks"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "tasks_project_id_status_due_date_idx" ON "tasks"("project_id", "status", "due_date");
