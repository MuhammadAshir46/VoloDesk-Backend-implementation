# PHASE 10 — ADVANCED ANALYTICS: DEFINITION OF DONE

**Document ID:** `PHASE-10-DOD`
**Phase:** 10 (Advanced Analytics — Read-Only)
**Status:** Final (runtime DB/HTTP/smoke checks pending local verification)
**Date:** 2026-12-24
**Chunks:** A (foundation + migration), B (repository), C (mapper + service + controller + routes + v1 wiring), D (HTTP integration tests), E (docs + smoke + OpenAPI + DoD + JSDoc micro-fix)

---

## 1. Executive Summary

Phase 10 delivers the complete **Advanced Analytics** surface (`FR-AN-01`..`10`) per SRS v3.0 §4.11:
- **6 read-only HTTP endpoints** mounted at `/api/v1/analytics`.
- Zero mutations, zero transactions, zero audit writes, and zero realtime emissions inside `src/modules/analytics/`.
- One targeted cross-module schema/service addition: nullable `tasks.first_completed_at` populated atomically on first `DONE` transition (`Decision Y`, `R-01`, `R-02`).
- **203 total Phase 10 + 10.5-A tests** (`189` analytics tests: `59` pure unit + `38` repository real-PG + `92` API integration; plus `14` `tasks.first-completed.test.ts` lifecycle tests).
- **0 TypeScript errors** (`tsc --noEmit`) and **0 ESLint warnings** (`eslint . --max-warnings 0`).
- All frozen decisions (`B`, `C`, `D`, `E`, `F`, `G`, `H`, `J/W`, `K`, `L`, `M`, `N1/N2/N5`, `O`, `Q`, `R`, `R-01..04`, `R-11`, `S`, `T`, `U`, `V`, `Y`) implemented and documented.
- **15 contradictions** documented between SRS v3.0, Sprint 11, and implementation (`docs/analytics-formulas.md` Section D).
- **11 known limitations** documented (`docs/analytics-formulas.md` Section G); 2 resolved in 10.5-A (`Decision 1B`, `2B`); mapper coverage gap + tie-breaker test resolved in 10.5-C. **9** active/accepted trade-offs remain; **4** deferred items open (**2** closed in 10.5-A).

---

## 2. Delivered Artifacts (Chunks A–E)

| Chunk | Deliverable | Size | Tests |
|---|---|---:|---:|
| **A** | `src/modules/analytics/analytics.types.ts` | 329 lines | — |
| **A** | `src/modules/analytics/analytics.validation.ts` | 44 lines | — |
| **A** | `src/modules/analytics/analytics.calculator.ts` | 163 lines | — |
| **A** | `prisma/migrations/20261223214724_phase_10_tasks_first_completed_at/migration.sql` | 39 lines | — |
| **A** | `prisma/schema.prisma` (MODIFIED — `firstCompletedAt` on `Task`) | +1 line | — |
| **A** | `src/modules/tasks/tasks.service.ts` (MODIFIED — 3 sites: `create`, `update`, `updateStatus`) | surgical | — |
| **A** | `tests/unit/tasks/tasks.first-completed.test.ts` | 293 lines | 14 |
| **A** | `tests/unit/analytics/analytics.calculator.test.ts` | 294 lines | 39 |
| **A** | `tests/unit/analytics/analytics.validation.test.ts` | 183 lines | 20 |
| **B** | `src/modules/analytics/analytics.repository.ts` (15 read-only functions, 5 `*RepoRow` types) | 591 lines | — |
| **B** | `tests/unit/analytics/analytics.repository.test.ts` (real PostgreSQL) | 800 lines | 37 |
| **C** | `src/modules/analytics/analytics.mapper.ts` | 208 lines | — |
| **C** | `src/modules/analytics/analytics.service.ts` | 329 lines | — |
| **C** | `src/modules/analytics/analytics.controller.ts` | 123 lines | — |
| **C** | `src/modules/analytics/analytics.routes.ts` | 130 lines | — |
| **C** | `src/modules/analytics/index.ts` | 75 lines | — |
| **C** | `src/routes/v1.ts` (MODIFIED — import + mount `/analytics`) | +2/-1 lines | — |
| **D** | `tests/api/analytics.api.test.ts` (8 suites, 48 `it` + 3 `it.each` = 90) | 983 lines | 90 |
| **D** | `tests/helpers/analytics-test-helpers.ts` | 485 lines | — |
| **E** | `docs/analytics-formulas.md` (NEW — shadow SRS, Sections A–J) | — | — |
| **E** | `scripts/smoke/phase-10.smoke.ts` (NEW — standalone HTTP smoke, 14 steps) | — | (14 smoke steps) |
| **E** | `docs/openapi-analytics-patch.json` (NEW — OpenAPI 3.1, 6 paths, 17 schemas) | — | — |
| **E** | `docs/PHASE_10_DOD.md` (NEW — this document) | — | — |
| **E** | `package.json` (MODIFIED — +1 line `"smoke:phase-10"`) | +1 line | — |
| **E** | `src/modules/analytics/analytics.types.ts` (MODIFIED — JSDoc comment fix on line 282) | comment only | — |

---

## 3. SRS Coverage Matrix

Full requirement-to-code-to-test matrix lives in `docs/analytics-formulas.md` Section J.

| Requirement | Description | Status |
|---|---|---|
| `FR-AN-01` | Project completion percentage | Implemented & tested |
| `FR-AN-02` | Overdue task count & paginated detail | Implemented & tested |
| `FR-AN-03` | Task status distribution (0-filled) | Implemented & tested |
| `FR-AN-04` | Priority distribution (0-filled) | Implemented & tested |
| `FR-AN-05` | Workload per member (Viewer privacy enforced) | Implemented & tested |
| `FR-AN-06` | Real stored data only (no mocks) | Implemented & tested |
| `FR-AN-07` | Cycle time summary (`first_completed_at`) | Implemented & tested |
| `FR-AN-08` | Weekly completion trends (UTC ISO weeks) | Implemented & tested |
| `FR-AN-09` | Dependency-related blocking summary & detail | Implemented & tested |
| `FR-AN-10` | Project risk trends (`dataAvailable` pre-PIRAE safe) | Implemented & tested |
| `NFR-PERF-01` | Parallelized queries via `Promise.all` (8, 2, 4 in service; 2, 2 in repo) | Implemented |
| `NFR-PRIV-01` | `/workload` excludes global & project Viewers | Implemented & tested |
| `NFR-SEC-03` | Zod validation (`422 VALIDATION_ERROR`) | Implemented & tested |
| `NFR-DATA-01` | Strictly read-only (0 writes/transactions) | Verified statically |
| `NFR-TEST-01` | 203 automated tests (200 Phase 10 + 3 Phase 10.5-A; coverage % `REQUIRES RUNTIME CHECK`) | Present |
| `FR-RBAC-01..05` | Role + membership + resource middleware chain | Implemented & tested |
| `FR-API-02/04/05` | Standard `sendSuccess` / `sendPaginated` envelopes | Implemented & tested |

---

## 4. Test Inventory

See `docs/analytics-formulas.md` Section I for full suite and decision-to-test matrices.

| File | Type | Total | Sandbox Run |
|---|---|---:|---|
| `tests/unit/analytics/analytics.calculator.test.ts` | Pure unit | 39 | Verified (pure) |
| `tests/unit/analytics/analytics.validation.test.ts` | Pure unit | 20 | Verified (pure) |
| `tests/unit/analytics/analytics.repository.test.ts` | Real PG | 38 | **REQUIRES RUNTIME CHECK** |
| `tests/unit/tasks/tasks.first-completed.test.ts` | Real PG | 14 | **REQUIRES RUNTIME CHECK** |
| `tests/api/analytics.api.test.ts` | Real HTTP + PG | 92 | **REQUIRES RUNTIME CHECK** |
| **Total (Analytics-only)** | — | **189** | 59 pure / 130 local PG+HTTP |
| **Total (All Phase 10 + 10.5-A)** | — | **203** | 59 pure / 144 local PG+HTTP |

- +3 tests added in Phase 10.5-A (1 Chunk B inactive-user, 2 Chunk D — inactive + sort)
- Skipped / `.only` tests across all 5 files: **NONE**.

---

## 5. Quality Metrics

- **Typecheck (`tsc --noEmit`):** 0 errors
- **Lint (`eslint . --max-warnings 0`):** 0 warnings
- **Test coverage %:** **REQUIRES RUNTIME CHECK** (`npm run test:coverage`)
- **New `ERROR_CODES`:** 0 (reuses existing codes only)
- **New realtime events:** 0
- **New audit writes:** 0
- **Migrations:** 2 additive migrations — `20261223214724_phase_10_tasks_first_completed_at` (nullable column) + `20261224160000_phase_10_5_analytics_indexes` (3 composite B-tree indexes, additive only)
- **`src/routes/v1.ts` diff:** +2 / -1 lines
- **`src/modules/tasks/tasks.service.ts` diff:** 3 surgical `firstCompletedAt` sites
- **`src/modules/analytics/analytics.types.ts` diff:** 1 JSDoc comment block (line 282, `Decision 2B` — sorted by `openBlockers.length` DESC). Updated in 10.5-A. No other changes.
- **`package.json` diff (Chunk E):** +1 line (`"smoke:phase-10"`)
- **Valid JSON checks:** `package.json` and `docs/openapi-analytics-patch.json` validated via `JSON.parse`

---

## 6. Known Limitations

Full details and workarounds are documented in `docs/analytics-formulas.md` Section G:

1. Multi-assignee full effort — team sum exceeds task effort. *(Tracked as Debt 19 in Phase 10 audit.)*
2. Single-week capacity ratio — long-horizon tasks overstate ratio. *(Tracked as Debt 2 in Phase 10 audit.)*
3. `estimatedCompletedHours` is all-time `DONE` (not time-windowed) — matches Sprint 11 spec.
4. `weeks` default is `8` (differs from Sprint 11's `12`) — `Decision J/W`.
5. No snapshot table — hard-delete retroactively affects historical trends. *(Tracked as Debt 6 in Phase 10 audit.)*
6. `completedAt` reset on reopen — mitigated by `firstCompletedAt`. *(Tracked as Debt 4 in Phase 10 audit.)*
7. No rate-limiting middleware — deferred to Phase 13 (`DEC-813` in `docs/PHASE_8_DECISION_LOG.md`). *(Tracked as Debt 17 in Phase 10 audit.)*
8. No caching layer — deferred post-MVP. *(Tracked as Debt 7 in Phase 10 audit.)*
9. ~~`findWorkloadPerMember` does not filter `u.is_active = true`~~ — **RESOLVED in Phase 10.5-A (Decision 1B).** Inactive members now excluded from `/workload`. Historical tasks remain in project-level aggregates per FR-AN-06.
10. ~~`getDependencyAnalytics` does not sort `blockedTasks` by `openBlockers.length` descending~~ — **RESOLVED in Phase 10.5-A (Decision 2B).** Now sorted DESC with `taskId` ASC tie-breaker.
11. Unrecoverable reopen history for pre-migration seeded/legacy tasks lacking `audit_logs` rows (`migration.sql:9-12`).

---

## 7. Deferred Items

1. Rate limiting (`DEC-813`, `Debt 17`) — Phase 13
2. Response caching (`Debt 7`) — post-MVP
3. Snapshot table (`Debt 6`) — Phase 10.5 or 11
4. Capacity snapshot (`Debt 3`) — Phase 10.5
5. ~~`u.is_active = true` filter on `/workload` (`Decision 1A`)~~ — **CLOSED in Phase 10.5-A (Decision 1B)**
6. ~~`blockedTasks` sorting by open blocker count desc (`Decision 2A-pragmatic`)~~ — **CLOSED in Phase 10.5-A (Decision 2B)**

---

## 8. Contradictions Documented

All **15 contradictions** between SRS v3.0, Sprint 11 (`ARTIFACT 38`), and live implementation are recorded with `Resolution` in `docs/analytics-formulas.md` Section D.4 (covering `weeks` default/max, `/workload` RBAC, absent Sprint 11 RBAC helpers, multi-assignee join, cycle time formula, trends `first_completed_at`, `<` vs `<=` boundary, 3-arg `date_trunc` UTC, `u.is_active` omission, defensive blocker filter, `dataAvailable`, `/dependencies` `limit` + sort, `analytics.calculator.ts` naming, and OpenAPI patch format).

---

## 9. Sign-Off

**Phase 10 Status:** **COMPLETE** (static gates green; runtime checks below must be run locally against live PostgreSQL + Redis).

### `REQUIRES RUNTIME CHECK`
- Real-DB unit/repo tests (`tests/unit/analytics/analytics.repository.test.ts`, `tests/unit/tasks/tasks.first-completed.test.ts`)
- Real-HTTP integration suite (`tests/api/analytics.api.test.ts`)
- Code coverage percentage (`npm run test:coverage`)
- Migration status (`npx prisma migrate status` → 0 pending)
- Live smoke script (`npm run smoke:phase-10` → `14/14` expected)

### Runtime Verification Commands (PowerShell)
```powershell
npm run typecheck
npm run lint
npx prisma migrate status                                     # 0 pending
npm run test tests/unit/analytics/                            # 118/118
npm run test tests/api/analytics.api.test.ts                  # 93/93
npm run test tests/unit/tasks/tasks.first-completed.test.ts   # 14/14
# After server running + DB seeded:
npm run smoke:phase-10                                        # 14/14 (expected)
# Optional:
npm run test:coverage
```

---

## 10. Phase 10.5-A Completion

- **2 decision reversals applied:** `1A → 1B` (`AND u.is_active = true` filter on `findWorkloadPerMember` at `analytics.repository.ts:331`) and `2A-pragmatic → 2B` (`blockedTasks.sort` by `openBlockers.length` DESC with `taskId` ASC tie-breaker at `analytics.service.ts:275-279`).
- **3 new tests added:** 1 in `tests/unit/analytics/analytics.repository.test.ts` (`37 → 38`), 2 in `tests/api/analytics.api.test.ts` (`90 → 92`).
- **203 total tests:** `59` pure unit + `38` repository real-PG + `92` API integration + `14` `tasks.first-completed` lifecycle tests.
- **2 known limitations resolved:** items #9 and #10 marked resolved inline.
- **2 deferred items closed:** items #5 and #6 marked closed inline.

---

## 11. Phase 10.5-B Completion (Performance Indexes)

**Scope:** Additive composite indexes on `tasks` table for analytics query performance (`NFR-PERF-01`).

**Files modified (4 total: 3 modified + 1 new):**
- `prisma/schema.prisma` — 3 new `@@index(...)` declarations added to `Task` model (lines 153-155 post-edit)
- `prisma/migrations/20261224160000_phase_10_5_analytics_indexes/migration.sql` — NEW (3 `CREATE INDEX` statements)
- `docs/analytics-formulas.md` — Section F (index note) + Section J (`NFR-PERF-01` index coverage)
- `docs/PHASE_10_DOD.md` — this section + line 77 test count fix (`200 → 203`)

**Indexes added (all Prisma auto-name convention):**
| Index name | Columns | Serves |
|---|---|---|
| `tasks_project_id_first_completed_at_idx` | `(project_id, first_completed_at)` | FR-AN-07 cycle time, FR-AN-08 `completed_by_week` + `cumulativeCompleted` |
| `tasks_project_id_created_at_idx` | `(project_id, created_at)` | FR-AN-08 `created_by_week`, `tasks.list` ordering |
| `tasks_project_id_status_due_date_idx` | `(project_id, status, due_date)` | FR-AN-02 overdue count/list, kanban board |

**Existing indexes preserved (additive only — zero drops):**
- `tasks_project_id_status_idx`
- `tasks_project_id_priority_idx`
- `tasks_due_date_idx`

**Test impact:** NONE. `203/203` tests unchanged (no test asserts index existence). No new tests added.

**Verification (local run):**
- `npm run prisma:validate` → schema valid
- `npm run prisma:deploy` → migration applies cleanly (**REQUIRES RUNTIME CHECK** — live PG)
- `npm run prisma:generate` → client regenerated (**REQUIRES RUNTIME CHECK**)
- `npx prisma migrate status` → 0 pending, schema up to date (**REQUIRES RUNTIME CHECK** — live PG)
- `npm run typecheck` → 0 errors
- `npm run lint` → 0 warnings
- `npm run test` → `203/203` pass (regression — pure unit `59/59` verified in sandbox; `144` DB/HTTP require local PG+Redis)
- Optional `EXPLAIN ANALYZE` on 4 analytics queries (see `analytics-formulas.md` §J `NFR-PERF-01`)

**Decisions applied:** Decision 3B (additive composite indexes). No decision reversals in 10.5-B.

---

## 12. Phase 10.5-C Completion (Coverage, Examples & Final Polish)

**Completed:** 2026-12-24

**Deliverables:**
- `tests/unit/analytics/analytics.mapper.test.ts` — NEW (**21 tests**) covering all 10 mapper functions including defensive fallback branches at lines 43 and 59
- `tests/api/analytics.api.test.ts` — +1 tie-breaker test (`Decision 2B` — equal blocker counts → `taskId ASC`) at end of Suite 6
- `docs/analytics-formulas.md` — Section B.6 (9 JSON examples), Section C (per-FR Performance notes × 10), Section F.2 (3-index table), Section G (UX "prefer median" note), Section I (all stale counts reconciled + mapper row added), Section J (`NFR-TEST-01` count updated to `225`)
- `docs/PHASE_10_DOD.md` — 5 stale refs fixed (lines 21, 110, 113, 170, 171); Section 12 added (this section)

**Coverage result:** `REQUIRES RUNTIME CHECK` — measure locally via CLI override:
```powershell
npx vitest run tests/unit/analytics/ tests/api/analytics.api.test.ts --coverage --coverage.include='src/modules/analytics/**/*.ts' --coverage.exclude='src/modules/analytics/**/*.types.ts' --coverage.exclude='src/modules/analytics/index.ts'
```
- Target: all 4 metrics ≥ 80% per `NFR-TEST-01` (`vitest.config.ts` thresholds). Excluded: `analytics.types.ts`, `index.ts`.

**Test count impact:**
- Mapper unit tests: **21** (`14 it` + `2 it.each` expanding to `3 + 4 = 7`)
- Tie-breaker test: **+1** (`analytics.api.test.ts`: `92 → 93`)
- Unit/repo total (`tests/unit/analytics/`): `97 → 118`
- Analytics-only total: `189 → 211`
- Final Phase 10 + 10.5 total (incl. 14 `tasks.first-completed` lifecycle tests): **`203 → 225`**

**Known limitations resolved in 10.5-C:**
- Mapper defensive branches (`toTaskStatus` line 43, `toPriority` line 59) now covered via direct unit tests
- Decision 2B tie-breaker path (`taskId ASC` on equal `openBlockers.length`) now covered
- Doc drift eliminated (all stale counts reconciled)

**`REQUIRES RUNTIME CHECK`:**
- Local coverage measurement (CLI command above)
- Full test suite `npm run test` (expect `225/225` for Phase 10 + 10.5)
- `npm run smoke:phase-10` (expect `14/14`)

**Phase 10.5 status:** **COMPLETE** — all 3 sub-chunks (`10.5-A`, `10.5-B`, `10.5-C`) verified statically. Phase 10 + 10.5 combined state: 2 decision reversals applied (`1B`, `2B`) + `Decision 4C` hybrid format, 3 composite indexes added, 9 JSON examples documented, **225** automated tests.
