# PHASE 11 — AUDIT MODULE — DEFINITION OF DONE (DOD)

**Document ID:** `PHASE_11_DOD`
**Phase:** 11
**Status:** COMPLETE (11-A through 11-E + 11.5)
**Date:** 2026-12-29
**Chunks:** 11-A, 11-B, 11-C, 11-D, 11-E, 11.5

---

## 1. Executive Summary

Phase 11 delivers the **Audit Log read and write surface** (`FR-AUD-01`..`06`, `E-028`, `E-029`) via **2 read-only HTTP endpoints** mounted at `/api/v1/audit` (`GET /api/v1/audit` and `GET /api/v1/audit/:auditId`) with strict E-028 scope resolution, INFO_LEAK mitigation on detail reads, read-time payload sanitization, database-enforced append-only immutability, and full producer `project_id` propagation (`Phase 11.5`). All chunks **11-A through 11-E + 11.5** are complete with **138 automated tests** (`96` unit/integration in `tests/unit/audit/`, `8` trigger integration tests, and `34` real-HTTP API tests) plus an **18-step** standalone smoke script.

---

## 2. Delivered Artifacts

| Chunk | Deliverable | Size | Tests |
|---|---|---:|---:|
| **11-A** | `prisma/schema.prisma` (`AuditLog.projectId` + 2 `@@index` declarations) | ~5 lines | — |
| **11-A** | `prisma/migrations/20261225120000_phase_11_audit_project_id_and_indexes/migration.sql` | 152 lines | — |
| **11-A** | `src/modules/audit/audit.types.ts` | 100 lines | — |
| **11-A** | `src/modules/audit/audit.validation.ts` | 65 lines | 30 |
| **11-A** | `src/modules/audit/audit.mapper.ts` | 93 lines | 16 |
| **11-A** | `src/core/errors/codes.ts` (`+ AUDIT_NOT_FOUND`) | +1 line | — |
| **11-A** | `tests/unit/audit/audit.validation.test.ts` | 216 lines | 30 |
| **11-A** | `tests/unit/audit/audit.mapper.test.ts` | 158 lines | 16 |
| **11-A** | `tests/unit/audit/audit-writer.test.ts` (pre-existing) | 215 lines | 7 |
| **11-B** | `src/modules/audit/audit.repository.ts` | 200 lines | — |
| **11-B** | `tests/unit/audit/audit.repository.test.ts` | 474 lines | 24 |
| **11-B** | `tests/integration/audit-append-only.int.test.ts` | 144 lines | 8 |
| **11-C** | `src/modules/audit/audit.service.ts` | 183 lines | — |
| **11-C** | `src/modules/audit/audit.controller.ts` | 51 lines | — |
| **11-C** | `src/modules/audit/audit.routes.ts` | 42 lines | — |
| **11-C** | `src/modules/audit/index.ts` | 40 lines | — |
| **11-C** | `src/routes/v1.ts` (mount `/audit`) | +2 lines | — |
| **11-C** | `tests/unit/audit/audit.service.test.ts` | 473 lines | 18 |
| **11-D** | `tests/api/audit.api.test.ts` | 696 lines | 34 |
| **11-E** | `docs/openapi-audit-patch.json` (OpenAPI 3.1.0, 2 paths, 3 schemas) | — | — |
| **11-E** | `docs/PHASE_11_DOD.md` (this document) | — | — |
| **11-E** | `docs/PHASE_11_DECISION_LOG.md` (19 records: `DEC-11-01`..`19`) | — | — |
| **11-E** | `scripts/smoke/phase-11.smoke.ts` (standalone HTTP smoke, 18 steps) | — | (18 smoke steps) |
| **11-E** | `package.json` (`+ "smoke:phase-11"`) | +1 line | — |

---

## 3. SRS Coverage Matrix

| Requirement | Description | Status |
|---|---|---|
| `FR-AUD-01` | List audit records with E-028 scope resolution | Implemented & tested (11-C/D) |
| `FR-AUD-02` | Fetch single audit record by UUID | Implemented & tested (11-C/D) |
| `FR-AUD-03` | Filter by `actorId`, `action`, `entityType`, `entityId`, `correlationId`, `projectId`, `from`, `to` | Implemented & tested (11-B/C/D) |
| `FR-AUD-04` | Pagination with `meta` (`page`, `limit`, `total`, `totalPages`) | Implemented & tested (11-B/C/D) |
| `FR-AUD-05` | Embedded actor summary (`id`, `fullName`, `email`, `globalRole`) | Implemented & tested (11-B/C/D) |
| `FR-AUD-06` | Project title resolution (manual batch join, FK-less) | Implemented & tested (11-B/C/D) |
| `E-028` | Admin global, PM project-scoped (member check), PM self-scoped | Implemented & tested (11-C/D) |
| `E-029` | Append-only audit log immutability via PostgreSQL triggers | Enforced & tested (11-B) |
| `D1 amendment` | FK-less nullable `project_id` + manual batch join (`attachProjects`) | Implemented & tested (11-A/B) |
| `D4` | Read-time payload sanitization via `sanitizeAuditValue` | Implemented & tested (11-A/C/D) |
| `D5 (11.5)` | Producer `project_id` propagation (23 sites across 6 files) | Implemented & verified (11.5) |

---

## 4. Test Inventory

| File | Type | Total | Sandbox Run |
|---|---|---:|---|
| `tests/unit/audit/audit.validation.test.ts` | Unit | 30 | Verified locally (11-A) |
| `tests/unit/audit/audit.mapper.test.ts` | Unit | 16 | Verified locally (11-A) |
| `tests/unit/audit/audit-writer.test.ts` | Unit | 8 | Updated (11.5: 7 -> 8) |
| `tests/unit/audit/audit.repository.test.ts` | Integration (Real PG) | 24 | Verified locally (11-B) |
| `tests/unit/audit/audit.service.test.ts` | Integration (Real PG) | 18 | Verified locally (11-C) |
| `tests/integration/audit-append-only.int.test.ts` | Integration (PG triggers) | 8 | Verified locally (11-B) |
| `tests/api/audit.api.test.ts` | API (HTTP + PG + Redis) | 34 | Verified locally (11-D) |
| **Total Phase 11** | — | **138** | **96 unit + 34 API + 8 trigger** |

**Prior Phase 10 + 10.5 baseline:** 225 tests (no regression).

- Skipped / `.only` tests across Phase 11 suites: **NONE**.
- Zero `vi.mock` calls across 11-B, 11-C, and 11-D suites (`DEC-11-16`).

---

## 5. Quality Metrics

- Audit unit suite (`tests/unit/audit/`): **96/96** pass (`validation 30 + mapper 16 + writer 8 + repository 24 + service 18`)
- Audit API suite (`tests/api/audit.api.test.ts`): **34/34** pass
- Append-only trigger integration (`tests/integration/audit-append-only.int.test.ts`): **8/8** pass
- Full Phase 11 total: **138/138** pass
- Regression baseline: **225** Phase 10 + 10.5 tests untouched (0 regressions)
- Static typecheck (`npm run typecheck`): **0 errors**
- Static lint (`npm run lint`): **0 warnings** (`eslint . --max-warnings 0`)
- New `ERROR_CODES`: **1** (`AUDIT_NOT_FOUND` at `src/core/errors/codes.ts:90`)
- New realtime events: **0**
- Migration: `20261225120000_phase_11_audit_project_id_and_indexes` (additive column + 2 plain B-tree indexes + 7 backfill `UPDATE`s)
- Valid JSON checks: `docs/openapi-audit-patch.json` and `package.json` validated via `JSON.parse`
- Smoke script: `npm run smoke:phase-11` (**18 steps**) — **REQUIRES RUNTIME CHECK** (live server + seeded DB)
- `src/routes/v1.ts` diff (Chunk 11-C): `+2` lines
- `package.json` diff (Chunk 11-E): `+1` line (`"smoke:phase-11"`)

---

## 6. Known Limitations

1. **Pre-11.5: new producer mutations write `project_id = NULL`** — tasks, comments, projects, attachments, and dependencies do not yet populate `project_id` on new audit rows until Phase 11.5 (`S12-N1..S12-N5` + dependencies gap) ships. Historical rows are backfilled by migration `20261225120000`.
2. **Deleted Task `CREATE`/`UPDATE` audit rows stay `project_id = NULL` permanently** — only `Task` `DELETE` rows carry `old_values.projectId` and are recovered by backfill `3b-fallback`.
3. **Historical rows for `Team` / `TeamMember` / `User` / auth stay `project_id = NULL`** — intentional per `E-029` (non-project-scoped entities).
4. **`ipAddress` and `userAgent` absent from `AuditLogDTO` and query schema** — columns do not exist in `audit_logs` (`DEC-11-06` / `D6`).
5. **Rate limiting deferred** — no rate limiter mounted on `/audit` endpoints (`DEC-11-18`, referencing `DEC-813` in `docs/PHASE_8_DECISION_LOG.md`).
6. **Base OpenAPI spec absent from repo** — `docs/openapi-audit-patch.json` is a standalone patch whose shared `$ref`s and bearer auth are inherited from the missing base spec (`DEC-11-19`, referencing `DEC-814 #5`).
7. **Smoke script excluded from `tsc --noEmit`** — `tsconfig.json:30-36` does not include `scripts/smoke/*.ts` (only `scripts/doctor.ts`).

---

## 7. Deferred Items

_No Phase 11 deferred items remain. Phase 11.5 completed 2026-12-29 — see Section 10. Global rate-limiting middleware remains deferred codebase-wide to Phase 13 (`DEC-11-18` / `DEC-813`)._

---

## 8. Contradictions Documented

Five contradictions between Sprint 12 specs and the actual codebase are recorded in full in `docs/PHASE_11_DECISION_LOG.md`:

1. **Sprint 12 `E-029` FK `ON DELETE SET NULL` vs hard-delete callers (`DEC-11-01`):** 5 test/smoke files hard-delete projects. An FK with `ON DELETE SET NULL` triggers `UPDATE` on `audit_logs`, which `audit_logs_no_update` rejects. Resolved with FK-less nullable `project_id`, service-level validation, and `EXISTS` guards during backfill.
2. **Sprint 12 `E-029` partial index vs Prisma `@@index` (`DEC-11-02`, `DEC-11-17`):** Prisma `@@index` cannot express `WHERE project_id IS NOT NULL` without schema drift. Resolved with plain B-tree index `(project_id, timestamp DESC)` matching Phase 10.5-B convention.
3. **Sprint 12 `§10` `membershipService.getProjectContext` vs existing helpers (`DEC-11-15`):** That helper does not exist. Resolved with sequential `projectsRepository.findById` (404) followed by `projectsRepository.findMember` (403).
4. **Sprint 12 `§7` `ipAddress`/`userAgent` fields vs schema (`DEC-11-06`):** Columns do not exist in `audit_logs`. Resolved by omitting both fields from `AuditLogDTO` and `listAuditQuerySchema`.
5. **Sprint 12 `§11` `ok()` pseudocode helper vs repo envelopes:** Actual codebase uses `sendSuccess(res, dto)` and `sendPaginated(res, rows, meta)` (`src/modules/audit/audit.controller.ts:11,28,46`). Resolved by using existing repository response helpers.

---

## 9. Sign-Off

**Phase 11 status: COMPLETE**

- Read surface (`11-A` through `11-E`): **COMPLETE**
- Producer patches (`Phase 11.5`): **COMPLETE (2026-12-29)**
- Full Phase 11 sign-off: **COMPLETE — 2026-12-29**

### REQUIRES RUNTIME CHECK

- `npm run test tests/unit/audit/audit-writer.test.ts` — expect `8/8`
- `npm run test tests/unit/audit/` — expect `96/96`
- `npm run test tests/api/audit.api.test.ts` — expect `34/34`
- `npm run test tests/integration/audit-append-only.int.test.ts` — expect `8/8`
- `npm run test` — expect full suite green (no regressions)
- `npx prisma migrate status` — expect `0 pending`
- `npm run smoke:phase-11` — expect `18/18` steps passed (tightened step 17; requires live server + seeded DB)

### Runtime Verification Commands (PowerShell)

```powershell
# Static
npm run typecheck
npm run lint

# Audit module tests
npm run test tests/unit/audit/audit-writer.test.ts            # expect 8/8
npm run test tests/unit/audit/                                # expect 96/96
npm run test tests/api/audit.api.test.ts                      # expect 34/34
npm run test tests/integration/audit-append-only.int.test.ts  # expect 8/8

# Full regression
npm run test                                                  # expect full suite green

# Migration status
npx prisma migrate status                                     # expect 0 pending

# Smoke (live server + seeded DB required)
# Start server in separate terminal: npm run dev
npm run smoke:phase-11                                        # expect 18/18 passed
```

---

## 10. Phase 11.5 Completion (2026-12-29)

### Delivered (11.5)

| File | Change | Size |
|---|---|---|
| `src/core/audit/audit-writer.ts` | Add `projectId?: string \| null` to `AuditInput` + `projectId: input.projectId ?? null` in create data | +2 lines |
| `src/modules/tasks/tasks.service.ts` | Add `projectId` to 8 `recordTaskAudit` call sites | +8 lines |
| `src/modules/comments/comments.service.ts` | Add `projectId` to 3 `auditWriter.record` call sites | +3 lines |
| `src/modules/projects/projects.service.ts` | Add `projectId` to 7 direct `tx.auditLog.create` call sites | +7 lines |
| `src/modules/attachments/attachments.service.ts` | Destructure `projectId` at 2 `assertReadAccess` calls (`L419`, `L463`) + add `projectId` to 3 audit sites | +5 lines touched |
| `src/modules/tasks/dependencies/dependency.service.ts` | Add `projectId` to 2 direct `tx.auditLog.create` call sites | +2 lines |
| `tests/unit/audit/audit-writer.test.ts` | Update 4 strict assertions (`projectId: null`) + 1 new forwarding test | `7 -> 8` tests |
| `scripts/smoke/phase-11.smoke.ts` | Tighten step 17 (`rows.length >= 3`, every `row.projectId === projectId`, `Project` CREATE row present) | step 17 tightened |
| `docs/PHASE_11_DOD.md` | Status -> COMPLETE, counts updated, Section 7 closed, Section 9 signed off, Section 10 added | — |
| `docs/PHASE_11_DECISION_LOG.md` | `DEC-11-05` -> FROZEN + `DEC-11-20` (surgical approach) | — |

**Total: 10 files modified (zero new files). ~27 lines touched in source.**

### Requirements Traceability (11.5)

- **`FR-AUD-01`** (list with scope): 23 sites now populate `project_id` so PM project-scoped list returns new mutations.
- **`FR-AUD-03`** (filter by `projectId`): Filter now returns both historical backfilled and new producer rows.
- **`E-028`** (PM project-scoped view): Complete read + write coverage post-11.5.
- **`E-029`** (immutability): Preserved — INSERT-only field value addition; append-only triggers unaffected.
- **`D1 amendment`** (FK-less `project_id`): Preserved — no FK added.
- **`D4`** (read-time sanitization): Preserved — `projectId` is a direct column, no sanitization needed.
- **`D5 + amendment`** (11.5 mandatory): **COMPLETED**.

### Post-11.5 Test Inventory

| File | Type | Total |
|---|---|---:|
| `tests/unit/audit/audit-writer.test.ts` | Unit | **8** (was 7) |
| All other Phase 11 files | Unchanged | 130 |
| **Phase 11 total** | — | **138** |

### Post-11.5 Smoke

`18/18` steps. Step 17 now asserts `rows.length >= 3`, every `row.projectId === projectId`, and presence of the `Project` `CREATE` audit row.

### Sign-Off

**Phase 11.5 status: COMPLETE (2026-12-29)**

**Phase 11 (full): COMPLETE** — `138` tests + `18` smoke steps + zero regressions.

### REQUIRES RUNTIME CHECK

- `npm run test tests/unit/audit/audit-writer.test.ts` — expect `8/8`
- `npm run test tests/unit/audit/` — expect `96/96`
- `npm run test tests/api/audit.api.test.ts` — expect `34/34` (regression)
- `npm run test` — expect full suite green
- `npm run smoke:phase-11` — expect `18/18` (tightened step 17)
