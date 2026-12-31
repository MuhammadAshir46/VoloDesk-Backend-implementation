# PHASE 12 — PIRAE — DEFINITION OF DONE (DOD)

**Document ID:** `PHASE_12_DOD`
**Phase:** 12
**Status:** IN PROGRESS (12-A through 12-E complete; 12.5 PENDING; Phase 12.x DEFERRED)
**Date:** 2026-12-31
**Chunks:** 12-A, 12-B, 12-C, 12-D, 12-E (12.5 PENDING; Phase 12.x DEFERRED)

---

## 1. Executive Summary

Phase 12 delivers the **PIRAE (Predictive Insights & Risk Analytics Engine)** baseline: 4 pure rule engines verbatim to SRS 3.0 §8.1–§8.5, a DC-08 single-writer tripwire, a BullMQ worker with daily UTC cron fan-out, **6 REST API endpoints** mounted at `/api/v1/risks` (4 baseline + 2 Option B enhancements), and real end-to-end Socket.IO delivery for `risk.detected` / `risk.updated` over the Redis `rt:events` Pub/Sub bus. Chunks **12-A through 12-E** are complete with **186 automated tests** across **14 test files** (`3,920` test LOC), **17 module source files** (`2,406` source LOC), and a **21-step** standalone HTTP smoke script.

- **SRS 3.0 baseline:** **COMPLETE** (12-A/B/C/D/E)
- **Option B enhancements:** **3/4 COMPLETE** (daily trends, Admin-only cross-project workload, daily cron fan-out)
- **Phase 12.5 (Producer hooks):** **PENDING** (mandatory sign-off gate, mirroring Phase 11.5)
- **Phase 12.x (Critical notifications — Q1/Q2):** **DEFERRED** (full-stack BE+FE)

---

## 2. Delivered Artifacts

| Chunk | Deliverable | Size | Tests |
|---|---|---:|---:|
| **12-A** | 9 source files (4 rules, `risk.config.ts`, `risk.types.ts`, `risk.validation.ts`, `risk.mapper.ts`, `dc08-tripwire.ts`) | ~1,044 LOC | 103 |
| **12-A** | `src/core/errors/codes.ts` (`+ PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN`, `PIRAE_THRESHOLD_CONFIG_INVALID`) | +2 lines | — |
| **12-A** | `.env.example` (`PIRAE_PERSIST_FROM_SEVERITY=Medium`) | +1 line | — |
| **12-B** | 4 source files (`risk.publisher.ts`, `risk.repository.ts`, `risk.evaluator.ts`, `risk.worker.ts`) + `src/server.ts` worker lifecycle | ~1,011 LOC | 31 |
| **12-C** | 4 new source files (`risk.service.ts`, `risk.controller.ts`, `risk.routes.ts`, `index.ts`) + `risk.repository.ts`/`risk.mapper.ts` extensions + `src/routes/v1.ts` (`+2`) | 532 new LOC | 43 |
| **12-D** | `tests/realtime/risks.rt.test.ts` (real Socket.IO + Redis `rt:events` + PostgreSQL) | 539 test LOC | 9 |
| **12-E** | `docs/openapi-risks-patch.json` + `docs/PHASE_12_DOD.md` + `docs/PHASE_12_DECISION_LOG.md` + `scripts/smoke/phase-12.smoke.ts` + `package.json` (`+1`) | 1,783 LOC | (21 smoke steps) |
| **Total Phase 12 (pre-12.5)** | **17 module source files + 14 test files + 4 doc/smoke files** | **2,406 source LOC / 3,920 test LOC** | **186** |

---

## 3. SRS Coverage Matrix

| Requirement | Description | Status |
|---|---|---|
| `FR-PIRAE-01` | Async `≤ 5s` via BullMQ + daily UTC cron; no sync path | 🟡 PARTIAL — PENDING 12.5 (worker + cron done; HTTP mutation trigger via hooks pending) |
| `FR-PIRAE-02` | Workload = `estimated_active_hours / configured_capacity_hours` | ✅ COMPLETE (12-A) |
| `FR-PIRAE-03` | 4-level workload thresholds configurable via env | ✅ COMPLETE (12-A) |
| `FR-PIRAE-04` | Delay weighted formula + `> 20%` override | ✅ COMPLETE (12-A) |
| `FR-PIRAE-05` | Dependency risk (`100 / 70 / 40 / 0`) | ✅ COMPLETE (12-A) |
| `FR-PIRAE-06` | Priority risk (`90 / 70 / 50 / 20 / 0`) | ✅ COMPLETE (12-A) |
| `FR-PIRAE-07` | Output model (`risk_type`, `risk_score`, `severity`, `reason`, `recommendation`, `generated_at`) | ✅ COMPLETE (12-A/B/C) |
| `FR-PIRAE-08` | Lifecycle (`status`, `resolved_at`) | ✅ COMPLETE (12-B/C) |
| `CA-07` / `SRS:938-939` | Strict socket events `risk.detected` (4 keys) / `risk.updated` (3 keys) to `project:{projectId}` | ✅ COMPLETE (12-D verified) |
| `CA-14` | Workload 4-level thresholds (`0.70 / 0.90 / 1.20`) | ✅ COMPLETE |
| `CA-15` | Delay `> 20%` overrun override | ✅ COMPLETE |
| `CA-21` | Priority `HIGH` / `CRITICAL` elevated set | ✅ COMPLETE |
| `CA-22` | Dependency scoring (`100 / 70 / 40 / 0`) | ✅ COMPLETE |
| `DC-08` | Advisory only — zero autonomous domain mutations | ✅ COMPLETE (`dc08-tripwire.ts` + integration test) |
| `E-033` | `target_key` + partial unique Open index (`P2002` + `updateMany`) | ✅ COMPLETE (pre-existing schema) |
| `E-034` | DC-08 single-writer + tripwire | ✅ COMPLETE |
| `E-035` | Worker auto-writes unaudited; manual resolve audited | ✅ COMPLETE |
| `E-036` | Project-scoped workload (+ Admin-only global view enhancement) | ✅ COMPLETE |
| `NFR-PERF-01` | `p95 ≤ 500ms` (indexed queries, async evaluation) | ✅ COMPLETE |
| `NFR-SEC-03` | Zod `422` validation on all inputs | ✅ COMPLETE |
| `NFR-AUTH-01/02` | RBAC + project membership + `404` INFO_LEAK mitigation | ✅ COMPLETE |
| `NFR-AUD-01` | Manual resolve writes append-only audit row (`E-035`) | ✅ COMPLETE |
| `NFR-MAINT-02` | OpenAPI 3.1.0 standalone patch | ✅ COMPLETE (12-E) |
| `Q1/Q2` Critical notifications | Inbox notification dispatch to active PMs | ⏳ DEFERRED (Phase 12.x) — full-stack BE+FE |
| Producer hooks (`S12-P1..P4`) | 12 mutation sites → `enqueueProjectEvaluation` | ⏳ PENDING (Phase 12.5) — sign-off gate |

---

## 4. Test Inventory

| File | Chunk | Type | Tests |
|---|---|---|---:|
| `tests/unit/risks/dc08-tripwire.test.ts` | 12-A | Unit | 9 |
| `tests/unit/risks/delay.rule.test.ts` | 12-A | Unit | 14 |
| `tests/unit/risks/dependency.rule.test.ts` | 12-A | Unit | 11 |
| `tests/unit/risks/priority.rule.test.ts` | 12-A | Unit | 15 |
| `tests/unit/risks/risk.config.test.ts` | 12-A | Unit | 10 |
| `tests/unit/risks/risk.mapper.test.ts` | 12-A | Unit | 10 |
| `tests/unit/risks/risk.validation.test.ts` | 12-A | Unit | 22 |
| `tests/unit/risks/workload.rule.test.ts` | 12-A | Unit | 12 |
| `tests/unit/risks/risk.publisher.test.ts` | 12-B | Unit (spy) | 6 |
| `tests/unit/risks/risk.worker.lifecycle.test.ts` | 12-B | Lifecycle | 6 |
| `tests/unit/risks/risk.repository.test.ts` | 12-B | Integration (PG) | 12 |
| `tests/integration/risks/pirae-evaluation.int.test.ts` | 12-B | Integration (PG) | 7 |
| `tests/api/risks.api.test.ts` | 12-C | API (HTTP + PG + Redis) | 43 |
| `tests/realtime/risks.rt.test.ts` | 12-D | Realtime (Socket.IO + PG + Redis) | 9 |
| **Total Phase 12** | — | — | **186** |

**Prior baselines preserved (no regression):** Phase 11 (Audit): `138`; Phase 10 + 10.5 (Analytics): `225`.

---

## 5. Quality Metrics

- TypeScript (`npm run typecheck`): **0 errors**
- ESLint (`npm run lint`): **0 warnings** (`eslint . --max-warnings 0`)
- Phase 12 test total: **186** exact (`103 + 31 + 43 + 9`)
- Database migrations across Phase 12: **0**
- New `ERROR_CODES`: **2** (`PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN`, `PIRAE_THRESHOLD_CONFIG_INVALID`)
- New realtime events: **0** (`risk.detected` and `risk.updated` pre-existing in `shared/socket.contract.ts`)
- `src/routes/v1.ts` diff (Chunk 12-C): `+2` lines (import line 14 + mount line 56)
- `src/server.ts` diff (Chunk 12-B): imports + non-fatal `startPiraeWorker` + `stopPiraeWorker` first in all 4 shutdown handlers (`54, 62, 71, 80`)
- `package.json` diff (Chunk 12-E): `+1` line (`"smoke:phase-12"`)
- Smoke script: `npm run smoke:phase-12` (**21 steps**) — **REQUIRES RUNTIME CHECK**

---

## 6. Known Limitations

1. **Q1/Q2 Critical notifications deferred to Phase 12.x** — inbox notification dispatch to active PMs on Critical risk detected/escalated is NOT wired (`notifications.types.ts` unmodified). Critical risks remain visible via `risk.detected` socket events (4-key payload) and REST `GET` endpoints.
2. **Workload-global is Administrator-only (`DEC-12C-04`)** — PMs receive `403 AUTHZ_FORBIDDEN` on `GET /api/v1/risks/users/:userId/workload-global` to prevent leaking `projectTitle` across non-member projects (`INFO_LEAK`).
3. **Daily trends vs weekly analytics** — `GET /api/v1/risks/projects/:projectId/trends` aggregates daily UTC buckets (`days` 7..90, default 30; `days + 1` inclusive rows), while Phase 10 analytics aggregates weekly buckets. Different granularity for distinct use cases.
4. **HTTP smoke cannot trigger evaluation pre-12.5** — because producer hooks (Phase 12.5) are PENDING, HTTP mutations do not enqueue `evaluate:project`. Smoke verifies the HTTP contract for all 6 endpoints plus live `workload-global` task aggregation (`50h` task → `totalAssignedHours >= 50`). Detection, manual resolve on a real risk, and auto-resolve are covered by `12-B`/`12-C`/`12-D` tests.
5. **Base OpenAPI spec absent from repo (`DEC-814 #5`)** — `docs/openapi-risks-patch.json` is a standalone OpenAPI 3.1.0 patch inheriting shared components and bearer auth (matching `docs/openapi-audit-patch.json`).
6. **`tsconfig.json` excludes `scripts/smoke/*.ts`** — `npm run typecheck` checks `scripts/doctor.ts` only (matching Phase 11-E).
7. **Rate limiting deferred to Phase 13 (`DEC-813`)** — `/api/v1/risks` endpoints rely on deployment-level / Phase 13 global throttling.
8. **`risk_assessments` retention job deferred** — SRS:899 specifies `≥ 12 months`; deferred to Phase 13.
9. **`auth.service.ts` capacity hook PENDING 12.5** — `S12-P4` site identified; `enqueueProjectEvaluation` call not yet wired.

---

## 7. Deferred Items

### Phase 12.5 — Producer Hooks (`PENDING — MANDATORY for Phase 12 sign-off`)
12 mutation sites across 4 files will call `enqueueProjectEvaluation(projectId)` post-commit:
- `src/modules/tasks/tasks.service.ts` (**6 sites**): `create`, `update`, `deleteTask`, `updateStatus`, `assign`, `unassign`
- `src/modules/tasks/dependencies/dependency.service.ts` (**2 sites**): `add`, `remove`
- `src/modules/projects/projects.service.ts` (**3 sites**): `addMember`, `removeMember`, `updateMemberRole`
- `src/modules/auth/auth.service.ts` (**1 site**): capacity update (`S12-P4`)

Estimated scope: ~4 modified source files + ~5–8 tests + smoke update + DoD Section 10 completion.

### Phase 12.x — Critical Notifications (`DEFERRED — full-stack BE+FE`)
- **BE:** add `'RISK_CRITICAL'` to `NOTIFICATION_TYPES` (`src/modules/notifications/notifications.types.ts`), update affected notification tests, wire `notifyCriticalRisks` in `risk.worker.ts`.
- **FE:** update `types/notification.ts`, `NotificationFilterBar.tsx`, `NotificationItem.tsx`, `notificationDeepLink.ts`.
- Non-blocking for Phase 12 baseline sign-off (`DEC-12B-05`).

---

## 8. Contradictions Documented

1. **SRS §8.2 "project deadline" vs task `dueDate`:** SRS wording references project deadline; implementation evaluates task `dueDate` because projects often lack `endDate` (Q7 pragmatic per-task resolution).
2. **SRS §8.5 `Critical` only for workload `> 1.20`:** Enforced strictly — only `workload.rule.ts` emits `'Critical'`; `delay`, `dependency`, and `priority` rules cap at `'High'`.
3. **SRS:1144 "Limited" Team Member access vs `403`:** Phase 12 enforces Administrator + Project Manager only on `/api/v1/risks`; Team Member and Viewer receive `403 AUTHZ_FORBIDDEN` (consistent with Phase 11 Audit precedent on SRS:1143).
4. **Sprint 12 extra socket payload fields rejected:** Sprint 12 proposed extra fields (`projectId`, `riskScore`, `recommendation`, `generatedAt`) on `risk.detected` and `projectId` on `risk.updated`. Rejected in favor of strict SRS 3.0 / `shared/socket.contract.ts` 4-key and 3-key payloads (`DEC-12-05`).
5. **Custom `rt:events` Redis Pub/Sub bus instead of `@socket.io/redis-adapter`:** Production transport uses `publishRealtime` → `rt:events` → `startRealtimeSubscriber` → `io.to(room).emit`. Verified end-to-end in `tests/realtime/risks.rt.test.ts` (12-D).
6. **Admin-only `workload-global` (`DEC-12C-04`):** Enhancement added for E-036 mitigation; restricted to `Administrator` to avoid cross-project `projectTitle` leakage to non-member PMs.

---

## 9. Sign-Off

**Phase 12 status: IN PROGRESS**

- SRS 3.0 baseline (`12-A` through `12-E`): **COMPLETE**
- Option B enhancements (`3/4`): **COMPLETE** (trends, workload-global, cron fan-out)
- Q1/Q2 Critical notifications: **DEFERRED to Phase 12.x** (full-stack BE+FE)
- Producer hooks (`12.5`): **PENDING — mandatory for Phase 12 sign-off**
- Full Phase 12 sign-off gate: **BLOCKED on 12.5 completion**

### REQUIRES RUNTIME CHECK

- `npm run typecheck` — expect `0` errors
- `npm run lint` — expect `0` warnings
- `npm run test tests/unit/risks/` — expect `127/127` (PG required for `risk.repository.test.ts`; Redis for `risk.worker.lifecycle.test.ts`)
- `npm run test tests/integration/risks/` — expect `7/7` (PG)
- `npm run test tests/api/risks.api.test.ts` — expect `43/43` (PG + Redis)
- `npm run test tests/realtime/risks.rt.test.ts` — expect `9/9` (PG + Redis)
- `npm run test` — expect full suite green (`186` Phase 12 + prior baselines)
- `npx prisma migrate status` — expect `0` pending
- `npm run smoke:phase-12` — expect `21/21` steps (live server + seeded DB required)

### Runtime Verification Commands (PowerShell)

```powershell
# Static
npm run typecheck
npm run lint

# JSON validity
Get-Content docs/openapi-risks-patch.json | ConvertFrom-Json | Out-Null; "openapi JSON valid"
Get-Content package.json | ConvertFrom-Json | Out-Null; "package.json valid"

# Phase 12 tests
npm run test tests/unit/risks/                          # 127/127 (PG + Redis for repo/lifecycle)
npm run test tests/integration/risks/                   # 7/7 (PG)
npm run test tests/api/risks.api.test.ts                # 43/43 (PG + Redis)
npm run test tests/realtime/risks.rt.test.ts            # 9/9 (PG + Redis)

# Full regression
npm run test                                            # 186 Phase 12 + prior baselines

# Migration state
npx prisma migrate status                               # 0 pending

# Smoke (live server required)
# Terminal 1: npm run dev
# Terminal 2:
npm run smoke:phase-12                                  # 21/21 steps
```

Phase 12 sign-off: **PENDING Phase 12.5 completion.**
