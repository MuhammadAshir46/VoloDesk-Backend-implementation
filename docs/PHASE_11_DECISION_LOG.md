# PHASE 11 — AUDIT MODULE — DECISION LOG

**Document ID:** `PHASE_11_DECISION_LOG`
**Phase:** 11
**Chunks:** 11-A, 11-B, 11-C, 11-D, 11-E, 11.5
**Status:** FROZEN (COMPLETE — 11.5 completed 2026-12-29)

---

## Decision Index

| Decision ID | Topic | Status | Impacted Chunk(s) |
|---|---|---|---|
| `DEC-11-01` | FK-less nullable `audit_logs.project_id` | **FROZEN (AMENDED from D1)** | 11-A, 11-B |
| `DEC-11-02` | Migration `20261225120000` — 7 backfill UPDATEs + 2 indexes | **FROZEN** | 11-A |
| `DEC-11-03` | Append-only immutability via DB triggers | **FROZEN** | 11-A, 11-B |
| `DEC-11-04` | Read-time sanitization via `sanitizeAuditValue` | **FROZEN** | 11-A, 11-C |
| `DEC-11-05` | Producer `project_id` propagation (COMPLETED 11.5) | **FROZEN** | 11-A, 11-E, 11.5 |
| `DEC-11-06` | `ipAddress` / `userAgent` omitted from DTO & validation | **FROZEN** | 11-A |
| `DEC-11-07` | `AuditAction` as local TS union | **FROZEN** | 11-A |
| `DEC-11-08` | `AUDIT_NOT_FOUND` error code added | **FROZEN** | 11-A |
| `DEC-11-09` | E-028 scope resolution matrix | **FROZEN** | 11-B, 11-C |
| `DEC-11-10` | INFO_LEAK asymmetry (LIST 403 / DETAIL 404) | **FROZEN** | 11-C |
| `DEC-11-11` | Middleware order — `authorize` before `validate` | **FROZEN** | 11-C |
| `DEC-11-12` | Defensive role check in service | **FROZEN** | 11-C |
| `DEC-11-13` | Manual batch join for `projectTitle` | **FROZEN** | 11-B |
| `DEC-11-14` | Deterministic sort — `timestamp DESC, id DESC` | **FROZEN** | 11-B |
| `DEC-11-15` | Sequential `findById` -> `findMember` | **FROZEN** | 11-C |
| `DEC-11-16` | Zero `vi.mock` test strategy (real HTTP + real PG + real Redis) | **FROZEN** | 11-B, 11-C, 11-D |
| `DEC-11-17` | 3 deviations from Sprint 12 `E-029` | **FROZEN** | 11-A |
| `DEC-11-18` | Rate limiting deferred to Phase 13 | **DEFERRED (references DEC-813)** | 11-C, 11-E |
| `DEC-11-19` | OpenAPI base spec absent from repo | **FROZEN (references DEC-814 #5)** | 11-E |
| `DEC-11-20` | 11.5 surgical approach (no refactor to `auditWriter`) | **FROZEN** | 11.5 |

---

## Detailed Decision Records

### `DEC-11-01` — FK-less nullable `audit_logs.project_id`

- **Context:** `E-028` requires a nullable `project_id` column on `audit_logs` to support Project Manager project-scoped audit reads.
- **Evidence:**
  - `prisma/schema.prisma:263` — `projectId String? @map("project_id") @db.Uuid` (no `@relation`).
  - `prisma/migrations/20261225120000_phase_11_audit_project_id_and_indexes/migration.sql:58` — `ALTER TABLE "audit_logs" ADD COLUMN "project_id" UUID;`.
  - `src/modules/audit/audit.types.ts:8-9,35-36,51-52` — `projectId: string | null` and manually resolved `projectTitle: string | null`.
  - 5 test/smoke files hard-delete projects (migration header line `9`).
- **Resolution:** Add `project_id` as a nullable UUID without a foreign key constraint. Enforce referential validity at the service layer and via `EXISTS` checks during historical backfill; resolve `projectTitle` via manual batch join (`DEC-11-13`).
- **Rationale:** An FK with `ON DELETE SET NULL` triggers an `UPDATE` on `audit_logs` whenever a project is hard-deleted, which collides with the `audit_logs_no_update` append-only trigger and breaks project deletion across 5 existing test/smoke files.
- **Consequences:** Prisma `include: { project }` is unavailable; deleted-project rows retain their historical `projectId` UUID and map `projectTitle` to `null`.
- **Status:** `FROZEN (AMENDED from D1)`

### `DEC-11-02` — Migration `20261225120000` — 7 backfill UPDATEs + 2 indexes

- **Context:** Historical audit rows must be backfilled with `project_id` and indexed for scope/entity query performance.
- **Evidence:**
  - `prisma/migrations/20261225120000_phase_11_audit_project_id_and_indexes/migration.sql:61-65` — `audit_logs_project_id_timestamp_idx` and `audit_logs_entity_type_entity_id_timestamp_idx`.
  - `migration.sql:70-152` — 7 backfill `UPDATE` statements (`3a` Project, `3b` Task/TaskAssignee, `3b-fallback` deleted Task via `old_values.projectId` regex-guarded CTE, `3c` TaskDependency, `3d` Comment, `3e` Attachment, `3f` ProjectMember) bracketed by `DISABLE`/`ENABLE TRIGGER "audit_logs_no_update"`.
  - `prisma/schema.prisma:275` — Prisma `@@index([projectId, timestamp(sort: Desc)])`.
- **Resolution:** Apply column, 2 plain B-tree indexes, and 7 backfill `UPDATE`s in one atomic additive migration transaction while leaving `audit_logs_no_delete` enabled throughout.
- **Rationale:** Wraps trigger disable inside the migration transaction so any failure rolls back both data and trigger state. Regex + `EXISTS` guards in `3b-fallback` prevent invalid UUID casts and orphan references.
- **Consequences:** Historical project-scoped rows are backfilled; `Team`, `TeamMember`, `User`, and auth rows intentionally remain `NULL` per `E-029`.
- **Status:** `FROZEN`

### `DEC-11-03` — Append-only immutability via DB triggers

- **Context:** `E-029` / `CA-12` mandate that `audit_logs` records cannot be mutated or deleted.
- **Evidence:**
  - `prisma/migrations/20261104155425_add_check_constraints_and_audit_trigger/migration.sql:33-34` — `audit_logs_action_check`.
  - `prisma/migrations/20261104155425_add_check_constraints_and_audit_trigger/migration.sql:54-67` — `audit_logs_prevent_mutation()`, `audit_logs_no_update`, `audit_logs_no_delete` raising `'audit_logs is append-only; UPDATE and DELETE are forbidden (SRS CA-12)'`.
  - `tests/integration/audit-append-only.int.test.ts` (144 lines, 8/8 trigger tests).
- **Resolution:** Retain PostgreSQL-level `BEFORE UPDATE` and `BEFORE DELETE` triggers and `audit_logs_action_check` unchanged. Migration `20261225120000` temporarily disables only `audit_logs_no_update` inside its transaction for backfill.
- **Rationale:** Database-level enforcement guarantees immutability against application bugs, raw SQL, and direct Prisma mutations.
- **Consequences:** Test suites cannot delete `audit_logs` rows (scoped via unique `entityType` prefix per run) and must soft-delete users (`ON DELETE SET NULL` on `actor_id` would trigger `audit_logs_no_update`).
- **Status:** `FROZEN`

### `DEC-11-04` — Read-time sanitization via `sanitizeAuditValue`

- **Context:** 21 legacy direct `tx.auditLog.create` call sites bypass write-time sanitization in `auditWriter`.
- **Evidence:**
  - `src/modules/audit/audit.mapper.ts:13,43-59,86-87` — `toSanitizedRecord` applies `sanitizeAuditValue` to `oldValues` and `newValues`.
  - `src/modules/audit/audit.types.ts:38-39` — documents read-time sanitization on `AuditLogDTO`.
  - `tests/api/audit.api.test.ts` — verifies sensitive keys (`password`) serialize as `'[REDACTED]'`.
- **Resolution:** Sanitize `oldValues` and `newValues` defensively at mapper level on every read, returning `null` for `null`/`undefined`/non-plain-object values.
- **Rationale:** Idempotent read-time redaction closes legacy write-site exposure without modifying 21 frozen write paths in Phases 11-A..11-D.
- **Consequences:** Every `AuditLogDTO` response recursively redacts sensitive keys (`'[REDACTED]'`).
- **Status:** `FROZEN`

### `DEC-11-05` — Producer `project_id` propagation deferred to Phase 11.5

- **Context:** Producer modules (`tasks`, `comments`, `projects`, `attachments`, `dependencies`) currently write `project_id = NULL` on newly created audit rows.
- **Evidence:**
  - `prisma/migrations/20261225120000_phase_11_audit_project_id_and_indexes/migration.sql:11-13,37-50` — documents `S12-N1..S12-N5` + dependencies gap (`23` sites across `6` files).
  - Phase 11-A `D5` amendment designates Phase 11.5 mandatory for full Phase 11 sign-off.
- **Resolution:** Defer write-side propagation to Phase 11.5: add `projectId?: string | null` to `AuditInput` (`audit-writer.ts`), patch 23 sites across 6 files (`tasks.service.ts` 8, `comments.service.ts` 3, `projects.service.ts` 7, `attachments.service.ts` 3 + 2 destructuring updates, `dependency.service.ts` 2), update 4 `audit-writer.test.ts` exact-match assertions, and tighten `11-D` + smoke step 17 assertions.
- **Rationale:** Decouples documentation and verification of the frozen read surface (`11-A..11-E`) from cross-module write patches, mirroring Phase 10's `10-E -> 10.5` sequence.
- **Consequences:** Pre-11.5, `?projectId=` returned backfilled historical rows only. Post-11.5, PM `?projectId=` filters return both historical backfilled rows and new producer mutations.
- **Completion evidence (Phase 11.5 — 2026-12-29):**
  - 23 project-scoped sites patched across 5 producer files + `audit-writer.ts` (`11.5-D1`..`D3`).
  - 4 strict `audit-writer.test.ts` assertions updated (`projectId: null`) + 1 new forwarding test (`7 -> 8`).
  - Smoke step 17 tightened to assert `rows.length >= 3`, every `row.projectId === projectId`, and `Project` `CREATE` row present.
  - Producer test impact diagnostic confirmed zero unexpected breaks across `tasks`, `comments`, `projects`, `attachments`, and `dependencies` suites.
- **Status:** `FROZEN (Completed in Phase 11.5 — 2026-12-29)`

### `DEC-11-06` — `ipAddress` / `userAgent` omitted from DTO & validation

- **Context:** Sprint 12 DTO sketches included `ipAddress` and `userAgent` fields and filters.
- **Evidence:**
  - `src/modules/audit/audit.types.ts:6,32-33` — documents omission (`D6`).
  - `src/modules/audit/audit.validation.ts:6` — omits both query parameters.
  - `src/modules/audit/audit.mapper.ts:65` — excludes both fields from `toAuditLogDTO`.
- **Resolution:** Omit `ipAddress` and `userAgent` from `AuditLogDTO`, `listAuditQuerySchema`, OpenAPI patch, and smoke checks.
- **Rationale:** Neither column exists in `audit_logs`, and no schema addition is required for Phase 11.
- **Consequences:** Avoids returning perpetual `null` placeholders or dead filter parameters; smoke step 10 explicitly asserts both keys are absent from `AuditLogDTO`.
- **Status:** `FROZEN`

### `DEC-11-07` — `AuditAction` as local TS union

- **Context:** `audit_logs.action` is stored as `VARCHAR(50)` with a SQL `CHECK` constraint rather than a Prisma enum.
- **Evidence:**
  - `prisma/migrations/20261104155425_add_check_constraints_and_audit_trigger/migration.sql:33-34` — `CHECK (action IN ('CREATE', 'UPDATE', 'DELETE'))`.
  - `src/modules/audit/audit.types.ts:7,13-16` — `export type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE';`.
  - `src/modules/audit/audit.validation.ts:16` — `z.enum(['CREATE', 'UPDATE', 'DELETE'])`.
  - `src/modules/audit/audit.mapper.ts:26-31` — `toAuditAction` narrowing helper with defensive `'CREATE'` fallback.
- **Resolution:** Represent `AuditAction` as a local TypeScript union mirroring `analytics.types.ts` conventions (no Prisma enum migration).
- **Rationale:** Matches existing database `CHECK` constraint without introducing a breaking column type migration.
- **Consequences:** Type-safe union across validation, mapper, DTO, and OpenAPI schema.
- **Status:** `FROZEN`

### `DEC-11-08` — `AUDIT_NOT_FOUND` error code added

- **Context:** Phase 11 detail endpoint needs a dedicated `404` code for missing and cross-scope audit records.
- **Evidence:**
  - `src/core/errors/codes.ts:89-90` — `AUDIT_NOT_FOUND: 'AUDIT_NOT_FOUND'`.
  - `src/modules/audit/audit.service.ts:143-146,160-163,172-175`.
- **Resolution:** Add `AUDIT_NOT_FOUND` as the single net-new error code in Phase 11 (`D8`). Reuse existing `PROJECT_NOT_FOUND`, `AUTHZ_NOT_PROJECT_MEMBER`, `AUTHZ_FORBIDDEN`, `UNAUTHORIZED`, and `VALIDATION_ERROR`.
- **Rationale:** Minimal error-catalog surface matching `NOTIFICATION_NOT_FOUND` / `RISK_NOT_FOUND` conventions.
- **Consequences:** Uniform `404 AUDIT_NOT_FOUND` across missing-row and INFO_LEAK cross-scope detail paths.
- **Status:** `FROZEN`

### `DEC-11-09` — E-028 scope resolution matrix

- **Context:** `GET /api/v1/audit` must enforce role-appropriate visibility without allowing query filters to widen caller scope.
- **Evidence:**
  - `src/modules/audit/audit.service.ts:50-85` — `resolveListScope`.
  - `src/modules/audit/audit.repository.ts:52-92` — `buildWhere` applies scope first, ignores `filters.actorId` in `'self'` scope (`line 70`), and applies `filters.projectId` only in `'global'` scope (`line 80`).
- **Resolution:**
  - `Administrator` -> `{ kind: 'global' }` (filters narrow freely).
  - `Project Manager` + `?projectId=X` -> verify project exists (`404 PROJECT_NOT_FOUND`) and membership (`403 AUTHZ_NOT_PROJECT_MEMBER`) -> `{ kind: 'project', projectId: X }`.
  - `Project Manager` without `?projectId` -> `{ kind: 'self', actorId: ctx.actorId }` (`filters.projectId` and `filters.actorId` ignored).
  - Other roles -> `403 AUTHZ_FORBIDDEN`.
- **Rationale:** Authoritative scope prevents privilege escalation via crafted query parameters (`E-028`).
- **Consequences:** Repository and service jointly guarantee filters can narrow but never widen authorized rows.
- **Status:** `FROZEN`

### `DEC-11-10` — INFO_LEAK asymmetry (LIST 403 / DETAIL 404)

- **Context:** Cross-scope Project Manager responses must balance API clarity on project-filtered lists against row-existence opacity on detail fetches.
- **Evidence:**
  - `src/modules/audit/audit.service.ts:11-14,68-73` — LIST throws `ForbiddenError(..., ERROR_CODES.AUTHZ_NOT_PROJECT_MEMBER)`.
  - `src/modules/audit/audit.service.ts:117-118,159-175` — DETAIL throws `NotFoundError(..., ERROR_CODES.AUDIT_NOT_FOUND)`.
- **Resolution:** Return `403 AUTHZ_NOT_PROJECT_MEMBER` on `GET /audit?projectId=<non-member>` and `404 AUDIT_NOT_FOUND` on any out-of-scope `GET /audit/:auditId`.
- **Rationale:** Matches Sprint 12 `TS-AUD-11` vs `TS-AUD-14`: callers explicitly supply `projectId` on LIST (consistent with all other project-scoped endpoints), whereas DETAIL hides row existence to prevent UUID enumeration.
- **Consequences:** Verified by both `audit.service.test.ts` and `audit.api.test.ts`, plus smoke steps 15 and 16.
- **Status:** `FROZEN`

### `DEC-11-11` — Middleware order — `authorize` before `validate`

- **Context:** Unauthorized roles must not probe Zod validation rules by sending malformed query/path parameters.
- **Evidence:**
  - `src/modules/audit/audit.routes.ts:9-14,28-42` — `auditRouter.use(authenticate)`, then `authorize('Administrator', 'Project Manager')`, then `validate(...)`, then controller.
- **Resolution:** Enforce `authenticate -> authorize -> validate -> controller` on both routes.
- **Rationale:** Guarantees Team Member / Viewer callers always receive `403 AUTHZ_FORBIDDEN` instead of `422 VALIDATION_ERROR`.
- **Consequences:** Verified in `audit.api.test.ts` and smoke step 9 (`GET /audit/not-a-uuid` as `dev1` -> `403`).
- **Status:** `FROZEN`

### `DEC-11-12` — Defensive role check in service

- **Context:** `auditService` may be invoked directly by tests or future internal callers bypassing HTTP middleware.
- **Evidence:**
  - `src/modules/audit/audit.service.ts:79-84` — `resolveListScope` fallback throws `ForbiddenError(AUTHZ_FORBIDDEN)`.
  - `src/modules/audit/audit.service.ts:130-139` — `getById` checks role before calling `auditRepository.findById`.
- **Resolution:** Fail closed with `403 AUTHZ_FORBIDDEN` for any role other than `Administrator` or `Project Manager` inside both service methods, before touching the database in `getById`.
- **Rationale:** Defense-in-depth ensures authorization invariants hold independently of the Express router layer.
- **Consequences:** Direct service invocation tests confirm unauthorized roles are rejected pre-DB.
- **Status:** `FROZEN`

### `DEC-11-13` — Manual batch join for `projectTitle`

- **Context:** Because `project_id` has no FK / Prisma `@relation` (`DEC-11-01`), Prisma cannot join `projects` inline.
- **Evidence:**
  - `src/modules/audit/audit.repository.ts:109-137` — `attachProjects` helper.
  - `src/modules/audit/audit.repository.ts:166-168,191` — invoked by `list` and `findById`.
- **Resolution:** Collect distinct non-null `projectId` values per page, run a single `prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, title: true } })`, map `id -> title`, and attach `{ title } | null`. Short-circuit immediately when no non-null `projectId` exists.
- **Rationale:** Prevents N+1 queries and gracefully yields `project: null` for both `NULL` `projectId` and deleted projects.
- **Consequences:** Zero extra database queries when a page contains only non-project-scoped audit rows.
- **Status:** `FROZEN`

### `DEC-11-14` — Deterministic sort — `timestamp DESC, id DESC`

- **Context:** Offset pagination requires deterministic ordering when multiple audit rows share the same timestamp.
- **Evidence:**
  - `src/modules/audit/audit.repository.ts:18,156` — `orderBy: [{ timestamp: 'desc' }, { id: 'desc' }]`.
- **Resolution:** Always sort `GET /api/v1/audit` by `timestamp DESC, id DESC`.
- **Rationale:** Matches repository conventions (analytics/notifications/tasks) and prevents duplicate or skipped records across page boundaries.
- **Consequences:** Stable newest-first ordering across paginated reads.
- **Status:** `FROZEN`

### `DEC-11-15` — Sequential `findById` -> `findMember`

- **Context:** Sprint 12 referenced a nonexistent `membershipService.getProjectContext` helper for PM project scope checks.
- **Evidence:**
  - `src/modules/audit/audit.service.ts:60-74` — sequential `await projectsRepository.findById` then `await projectsRepository.findMember`.
- **Resolution:** Use existing `projectsRepository.findById` (throws `404 PROJECT_NOT_FOUND` if missing) followed sequentially by `projectsRepository.findMember` (throws `403 AUTHZ_NOT_PROJECT_MEMBER` if not a member).
- **Rationale:** Fail-fast avoids a wasted membership query when the project does not exist, reuses canonical repository helpers, and fails closed if a project is deleted between calls.
- **Consequences:** Maximum 2 sub-ms primary-key lookups per PM project-scoped list call.
- **Status:** `FROZEN`

### `DEC-11-16` — Zero `vi.mock` test strategy

- **Context:** Choosing between mocked unit tests and real-infrastructure tests for repository, service, and API suites.
- **Evidence:**
  - `tests/unit/audit/audit.repository.test.ts:5` — `"Zero vi.mock of Prisma. Real DB queries against audit_logs."`.
  - `tests/unit/audit/audit.service.test.ts:5` — `"Zero vi.mock — matches codebase convention"`.
  - `tests/api/audit.api.test.ts` (696 lines) — real Express + Supertest + PostgreSQL + Redis.
- **Resolution:** Use zero `vi.mock()` calls across `11-B`, `11-C`, and `11-D`, testing against real PostgreSQL (and Redis for API tests) with unique `entityType` scoping and soft-deleted users.
- **Rationale:** Real-DB execution catches trigger, cast, constraint, and Prisma query bugs that mocks hide, matching repository conventions.
- **Consequences:** Integration and API suites require live local PostgreSQL and Redis; fixtures respect append-only triggers.
- **Status:** `FROZEN`

### `DEC-11-17` — 3 deviations from Sprint 12 `E-029`

- **Context:** Sprint 12 `E-029` schema/migration assumptions conflicted with actual repository behavior and Prisma limitations.
- **Evidence:**
  - `prisma/migrations/20261225120000_phase_11_audit_project_id_and_indexes/migration.sql:16-25` — enumerates all 3 deviations verbatim.
  - Cross-referenced in `DEC-11-01` and `DEC-11-02`.
- **Resolution:** Record 3 explicit deviations:
  1. FK-less `project_id` instead of FK `ON DELETE SET NULL` (5 files hard-delete projects).
  2. Plain B-tree index `(project_id, timestamp DESC)` instead of partial index `WHERE project_id IS NOT NULL` (avoids Prisma `@@index` drift, matching Phase 10.5-B).
  3. `DISABLE`/`ENABLE TRIGGER audit_logs_no_update` inside migration transaction for backfill only (`audit_logs_no_delete` untouched).
- **Rationale:** Preserves append-only safety, avoids breaking existing hard-delete tests, and keeps Prisma schema drift-free.
- **Consequences:** Deviations documented consistently in migration header, DoD, and this decision log.
- **Status:** `FROZEN`

### `DEC-11-18` — Rate limiting deferred to Phase 13

- **Context:** Evaluating whether `/api/v1/audit` endpoints should mount module-local rate limiting in Phase 11.
- **Evidence:**
  - `docs/PHASE_8_DECISION_LOG.md:131-137` — `DEC-813` defers rate-limiting middleware codebase-wide to Phase 13.
  - `src/app.ts` has no global rate limiter mounted.
- **Resolution:** Add no audit-specific rate-limit middleware in Phase 11; rely on Phase 13 Production Hardening for uniform API v1 throttling.
- **Rationale:** Consistent with analytics and notifications modules (`DEC-813`).
- **Consequences:** Tracked in `docs/PHASE_11_DOD.md` Sections 6 and 7.
- **Status:** `DEFERRED (references DEC-813)`

### `DEC-11-19` — OpenAPI base spec absent from repo

- **Context:** OpenAPI patch files reference shared response/schema components and bearer auth assumed to live in a base spec.
- **Evidence:**
  - `docs/PHASE_8_DECISION_LOG.md:146` — `DEC-814 #5` confirms base OpenAPI JSON is absent from the repository.
  - Existing standalone patches in `docs/`: `openapi-tasks-patch.json`, `openapi-kanban-patch.json`, `openapi-notifications-patch.json`, `openapi-analytics-patch.json`.
- **Resolution:** Author `docs/openapi-audit-patch.json` as a standalone OpenAPI 3.1.0 patch mirroring `docs/openapi-analytics-patch.json` — no `securitySchemes`, no operation-level `security`, no inline examples, and explicit `$comment` documenting inheritance.
- **Rationale:** Matches established repository convention; fabricating a placeholder base spec is out of scope.
- **Consequences:** JSON syntax is validated with `JSON.parse`; downstream consumers merge with the external base spec.
- **Status:** `FROZEN (references DEC-814 #5)`

### `DEC-11-20` — 11.5 surgical approach (no refactor of `projects`/`dependencies` to `auditWriter`)

- **Context:** 9 sites in `projects.service.ts` (7) and `dependency.service.ts` (2) use direct `tx.auditLog.create` calls bypassing `auditWriter`. Phase 11.5 must populate `projectId` on those audit rows.
- **Evidence:**
  - `src/modules/projects/projects.service.ts` — 7 direct `tx.auditLog.create` sites (`lines 254, 277, 393, 439, 565, 667, 758`).
  - `src/modules/tasks/dependencies/dependency.service.ts` — 2 direct `tx.auditLog.create` sites (`lines 156, 248`).
  - `src/core/audit/audit-writer.ts` — accepts `projectId?: string | null` after `11.5-D1`.
- **Resolution:** Keep all 9 sites as direct `tx.auditLog.create` calls and add `projectId` directly inside `data: { ... }`. Do not migrate them to `auditWriter.record` in Phase 11.5.
- **Rationale:**
  - Minimal-diff surgical edits reduce churn and simplify rollback.
  - Migrating to `auditWriter` introduces write-time `sanitizeAuditValue` behavior, which is unnecessary scope for `projectId` propagation.
  - Read-time sanitization (`DEC-11-04` / `D4`) already protects all audit consumers.
- **Consequences:** These 9 sites retain their direct-call pattern; any future `auditWriter` migration is a separate deferred refactor.
- **Status:** `FROZEN`
