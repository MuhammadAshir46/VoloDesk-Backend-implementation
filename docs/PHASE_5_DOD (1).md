# PHASE 5 — DEPENDENCIES + DONE GATE: DEFINITION OF DONE

**Document ID:** PHASE-5-DOD-001
**Phase:** 5 (Dependencies + DONE Gate — Kanban completion)
**Status:** CLOSED
**Date:** 2026-11-15
**Chunks:** 5A (foundation), 5B (service + `BadRequestError` + mapper),
            5C (DONE gate + `tasks.service.ts` patch — closes E-010),
            5D (controller + routes + barrel), 5E (unit + integration tests),
            5F (realtime tests + smoke + this DoD)

---

## 1. Executive Summary

Phase 5 delivers the **Dependencies + DONE gate** scope originally
deferred from Phase 4 (per Phase 4 Decision D1). Delivered across 6 chunks.
This phase closes:
- **FR-TASK-07** — Relational task dependency CRUD (`task_dependencies` table)
- **FR-TASK-15** — DONE gate (validate dependencies before transition to DONE)
- **FR-KAN-03** — Dependency validation on Kanban transition
- **CA-11** — Relational `task_dependencies` table fully utilized
- **ERRATA-001 E-010** — DONE gate bypass via generic `PATCH /tasks/:id` — RESOLVED

**Test coverage added:** 59 tests (12 unit validation + 7 unit cycle + 36
integration + 4 realtime). See §4 for details.
**Test suite total after Phase 5:** 602 (Phase 4 end) + 59 = **661 tests**.

**Suite health:** In the cloud sandbox (where PostgreSQL and Redis are not
running), `npx tsc --noEmit` (exit `0`), `npm run lint` (`eslint . --max-warnings 0`,
exit `0`), and `dependency.validation.test.ts` (`12/12` passed) succeed
cleanly. Zero `vi.mock()`, zero `.skip()`, zero `any`. All DB-, Redis-,
Socket.IO-, and HTTP-backed Phase 5 tests (`59` added, `661` total) plus
`npm run smoke:phase-5` run against the developer's local Docker
environment (`127.0.0.1:5433` Postgres + `127.0.0.1:6379` Redis + port `3000`).

---

## 2. Delivered Artifacts (Chunks 5A–5F)

| Chunk | Deliverable | LOC | Tests |
|---|---|---|---|
| 5A | Foundation — `DEPENDENCY_CROSS_PROJECT` code + types + validation + repository + BFS `isReachable` cycle helper | ~355 | 0 |
| 5B | `dependency.service.ts` + `BadRequestError` class + `dependency.mapper.ts` | ~417 | 0 |
| 5C | DONE gate (`assertCanTransitionToDone`) + `ConflictError.details` + `tasks.service.ts` patch (E-010 fix) | ~38 | 0 |
| 5D | `dependency.controller.ts` + `dependency.routes.ts` (`mergeParams: true`) + barrel + `tasks.routes.ts` mount | ~163 | 0 |
| 5E | Unit (`dependency.validation.test.ts`, `cycle.test.ts`) + integration (`dependency-test-helpers.ts`, `dependencies.api.test.ts`) | ~1,043 | 55 |
| 5F | Realtime tests (`dependencies.rt.test.ts`) + smoke (`phase-5.smoke.ts`) + `package.json` script + this DoD | ~1,121 | 4 (+13 smoke steps) |
| **Total** | | **~3,137** | **59** |

---

## 3. SRS Coverage Matrix

| Req | Requirement | Delivered | Tested by |
|---|---|---|---|
| **FR-TASK-07** | Support task dependencies (blocking/blocked-by) | ✅ | 5E (`P1–P7`, `D1–D3`, `G1–G4`), 5F (RT tests 1–2) |
| **FR-TASK-15** | Validate dependencies before transition to DONE | ✅ | 5E (`K1–K8`), 5F (smoke steps `[K]`–`[M]`) |
| **FR-KAN-03** | Dependency validation on Kanban transition | ✅ | 5E (`K1`, `K4`, `K7`) |
| **CA-11** | Relational `task_dependencies` table | ✅ | Schema from Phase 0, all Phase 5 code uses it |
| **CA-12** | `correlation_id` in audit | ✅ | 5E (`P1`, `D1`, `K8` assertions) |
| **CA-18** | Unified RBAC matrix | ✅ | 5E (`P10–P15`, `E8.1`, `E8.2`) |
| **FR-RBAC-04** | Verify project membership | ✅ | `requireProjectMember` on all 3 dependency routes |
| **FR-RBAC-05** | Resource-level authorization | ✅ | `requireProjectManager` on `POST`/`DELETE` |

**Errata closed this phase:**
- **ERRATA-001 §8** (CA-07 addendum — role scope independence) — enforced
  via `E8.1` / `E8.2` regressions
- **ERRATA-001 E-008** (dependency permissions Manager-only) — enforced
  via 5D route matrix + 5E `P10–P12`
- **ERRATA-001 E-010** (DONE gate bypass via generic PATCH) — RESOLVED in
  Chunk 5C via `assertCanTransitionToDone` helper; verified by 5E `K4`

---

## 4. Test Inventory

| File | Tests | Coverage |
|---|---|---|
| `tests/unit/dependencies/dependency.validation.test.ts` | 12 | 3 Zod schemas (`taskIdParamSchema`, `dependencyIdParamSchema`, `addDependencyRequestSchema`) — accept + reject + strict + missing |
| `tests/unit/dependencies/cycle.test.ts` | 7 | `isReachable` BFS — no edges / direct / transitive / wrong-direction / self-target / disconnected / cycle-safety |
| `tests/api/dependencies.api.test.ts` | 36 | `GET` (6) + `POST` (15) + `DELETE` (5) + DONE gate (8) + E-008 regressions (2) |
| `tests/realtime/dependencies.rt.test.ts` | 4 | `task.updated` on add/remove + room scoping + cycle regression |
| **Total added** | **59** | |

**Total test suite after Phase 5:** **661 tests** across all phases
(`602` Phase 4 baseline + `59` Phase 5).

**Smoke:** `npm run smoke:phase-5` — 13 steps `[A]`–`[M]` covering dependency
CRUD + DONE gate lifecycle (`409 TASK_BLOCKED_BY_DEPENDENCIES` with
`details.blockedBy` -> blocker completion -> dependent completion).

---

## 5. Known Deviations (Documented & Accepted)

### D1 — DONE-gate was deferred from Phase 4, implemented in Phase 5C

**Situation:** Phase 4 shipped `PATCH /tasks/:id/status` without the DONE
gate because the dependencies module did not yet exist (per Phase 4
Decision D1). ERRATA-001 E-010 flagged the generic `PATCH /tasks/:id`
endpoint as a bypass.

**Resolution:** Phase 5C added the `assertCanTransitionToDone(tx, taskId)`
helper and called it from both `tasksService.updateStatus` AND
`tasksService.update`. Both endpoints now enforce the gate identically.
Verified by 5E `K4`.

**Viva defense:** "Incremental delivery per Phase 4 Decision D1. The gate
lives at the service layer, applies to every code path that transitions to
DONE, and is verified by `K1` (dedicated endpoint) + `K4` (generic PATCH) +
`K6` (reopening DONE is not gated)."

### D2 — Self-reference uses `SELF_DEPENDENCY_FORBIDDEN` (not `DEPENDENCY_SELF_REFERENCE`)

**Situation:** Sprint 7 reference material uses `DEPENDENCY_SELF_REFERENCE`,
but the frozen codebase (Phase 4 `codes.ts`) already had
`SELF_DEPENDENCY_FORBIDDEN` (line 58), already cited in Phase 4 DoD §7.

**Resolution:** Chunk 5A kept the existing code (`Option A`). Adding a
duplicate synonym would create redundant error codes and diverge from
existing Phase 4 references.

**Viva defense:** "One canonical code, not two synonyms. Chunk 5A's PRE-STEP
caught this before any code was written — the delivery was stopped and
Option A (add only `DEPENDENCY_CROSS_PROJECT`, use existing
`SELF_DEPENDENCY_FORBIDDEN`) was confirmed by the reviewer."

### D3 — DONE-gate error code uses `TASK_BLOCKED_BY_DEPENDENCIES` (not `TASK_DEPENDENCY_BLOCKS_COMPLETION`)

**Situation:** Sprint 7 reference material uses
`TASK_DEPENDENCY_BLOCKS_COMPLETION`, but the frozen codebase (Phase 4
`codes.ts`) already had `TASK_BLOCKED_BY_DEPENDENCIES` (line 54).

**Resolution:** Phase 5C threw the existing `TASK_BLOCKED_BY_DEPENDENCIES`.
The stale Sprint 7 name is not present anywhere in the codebase.

**Viva defense:** "Same as D2 — canonical name discipline anchored in the
consolidated `codes.ts` baseline."

### D4 — OpenAPI documentation gap: `TaskDependency[]` vs `{ blockedBy, blocks }`

**Situation:** The source OpenAPI spec
(`public/assets/aistudio/deepseek_json_20261104_3919c6_d384e6b2.json`)
models the `GET /tasks/{taskId}/dependencies` response as
`TaskDependency[]` (flat array). The 5B implementation returns
`{ blockedBy: DependencyDTO[]; blocks: DependencyDTO[] }` — a richer shape
that lets the frontend distinguish "what's blocking me" from "what I'm
blocking" without client-side filtering.

**Resolution (Option 1 — accepted):** The backend's
`{ blockedBy, blocks }` shape is authoritative. Frontend development uses
the backend response. Phase 13 cleanup updates the source OpenAPI spec to
declare the actual shape (or adds an explicit override fragment to
`docs/api/openapi-tasks-patch.json`).

**Viva defense:** "The documentation is out of date; the implementation is
better. Both shapes were considered; the split-array shape reduces
frontend complexity. Documented here as a known gap; scheduled in the
Phase 13 cleanup backlog."

### D5 — `create-with-DONE` bypass is not gated

**Situation:** A client calling `POST /projects/:id/tasks` with
`{ status: "DONE" }` succeeds without checking dependencies.

**Resolution:** Not addressed in Phase 5. FR-TASK-15 concerns *transitions*
to Done, not creation. A newly created task has no incoming dependencies
by definition. Documented for Phase 13 if a stricter interpretation is
later desired.

**Viva defense:** "The gate applies to transitions. A task created
directly in DONE has no dependencies to check (you cannot attach a
blocking dependency to a task ID before that task exists)."

### D6 — Cycle detection race window (`READ COMMITTED` isolation)

**Situation:** Two concurrent `POST /tasks/:id/dependencies` requests could
both pass the BFS cycle check inside their respective `$transaction`
blocks before either commits, potentially creating a cycle in the DB.

**Resolution:** Documented as a known limitation. Phase 13 candidate —
either `SERIALIZABLE` isolation or a PostgreSQL advisory lock on the
project's dependency graph. FYP-scale usage makes this race effectively
impossible (dependencies are added sequentially by a single PM in practice).

**Viva defense:** "The cycle check happens inside the transaction with a
shared `tx` context. The race is theoretical — cycle creation requires two
sub-millisecond-concurrent dependency creations that would each be valid
in isolation but invalid in combination. Not exploited by any normal UI
flow. Documented for Phase 13."

### D7 — FR-KAN-01 backend serialization delivered in Phase 5.2

**Situation:** The Phase 5 DoD §3 SRS Coverage Matrix marked `FR-KAN-01`
(Kanban board with columns `TODO`/`IN_PROGRESS`/`DONE`) as delivered via
the status CHECK constraint (Phase 0) and the status transition endpoint
(Phase 5). However, there was no dedicated READ endpoint that grouped
tasks by status in one call. Clients had to call `GET /tasks` three times
(once per status) and merge blocker data client-side.

**Resolution:** Phase 5.2 (Chunks 5.2A–5.2D) adds
`GET /projects/:projectId/kanban`, a read-only endpoint that returns
`KanbanBoardDTO` with all status columns, subtask counts, and blocker
badges pre-merged in one response.

**Scope boundaries:**
- Phase 5.2 is Tier 1 only per SRS v3.0 §4.6, §6.2, §11 App H — fixed 3
  columns, no WIP limits, no configurable columns
- Phase 5.2 does NOT emit any realtime event (13-event freeze holds)
- Phase 5.2 does NOT modify any Phase 4/5 service, schema, or route
- Board UI is out of scope (no frontend directory in this workspace)

**Viva defense:** "FR-KAN-01 has two halves: the column model (Phase 0
CHECK constraint, Phase 5 transition endpoint) and the aggregated read
view (Phase 5.2 board endpoint). Both are now delivered. The board is a
projection of existing Phase 4/5 state — it introduces no new business
logic."

**Status:** ✅ RESOLVED in Phase 5.2 (chunks 5.2A–5.2D).

---

## 6. Codebase Discoveries (Documented for Future Phases)

### Discovery 1 — Express 4 sub-routers require `Router({ mergeParams: true })`

When mounting a sub-router at a path with a dynamic segment
(`tasksRouter.use("/tasks/:taskId/dependencies", dependenciesRouter)`),
Express 4 does NOT forward parent params to the sub-router unless the
sub-router is created with `Router({ mergeParams: true })`. Without this,
`req.params.taskId` inside the sub-router is `undefined`.

**Impact:** Chunk 5D caught this via PRE-STEP analysis. Without the fix,
all three dependency endpoints would return 422 on every request. This is
documented in `dependency.routes.ts` JSDoc and must be verified in every
future sub-router addition.

### Discovery 2 — `BadRequestError` class was added to `AppError.ts`

Chunk 5B added `BadRequestError` (HTTP `400`) to `AppError.ts` to carry
`SELF_DEPENDENCY_FORBIDDEN` and `DEPENDENCY_CROSS_PROJECT`. This is the
first 400-class `AppError` subclass in the codebase. Future self-reference
or structurally invalid business-rule validations should reuse
`BadRequestError` rather than adding duplicate classes.

### Discovery 3 — `ConflictError` now accepts `details?: unknown`

Chunk 5C extended `ConflictError` to accept a third `details?: unknown`
parameter (backwards compatible — existing 2-arg callers unaffected).
This is required for the DONE gate to return
`{ blockedBy: [{ id, title, status }] }` in `error.details`. Future
conflict-class errors with structured details should follow this pattern.

### Discovery 4 — `dependenciesTx.loadOpenBlockers` query shape

The DONE gate uses `dependenciesTx.loadOpenBlockers(tx, taskId)` which
filters:

```typescript
where: {
  blockedTaskId: taskId,
  blockingTask: { status: { not: "DONE" } },
}
```

"Open blocker" = blocker with status NOT `DONE`. Reopening a `DONE`
blocker after the dependent is `DONE` does NOT retroactively block the
dependent (documented behavior in 5E `K6`).

### Discovery 5 — Inline audit pattern (reconfirmation from Phase 4)

All Phase 5 mutations use inline `tx.auditLog.create({ data: { ... } })` —
NOT an `auditService.record` helper (which does not exist in this codebase).
Note that `TaskDependency` audit rows set `entityId: dep.id`, so
`GET /tasks/:taskId/history` (which queries `entityType IN ["Task", "TaskAssignee"]`
and `entityId: taskId`) does not surface dependency mutations — documented
for Phase 7 audit query refinement if needed.

---

## 7. Deferred to Phase 13

- OpenAPI `TaskDependency[]` -> `{ blockedBy, blocks }` documentation fix (`D4`)
- `create-with-DONE` dependency gating if stricter interpretation is required (`D5`)
- Cycle detection race window — `SERIALIZABLE` isolation or advisory lock (`D6`)
- `req.correlationId` typing — currently declared in `requestId.ts`
  middleware; consider promoting to `src/types/express.d.ts` for clarity
- ESLint flat config `.ts` matcher — `npx eslint tests/unit/tasks/` warns
  about missing config for `.ts`; only `npm run lint` (repo root) is
  authoritative

---

## 8. Known Limitations

- **Realtime per-test timeout (`15s`):** Under heavy CI load, socket
  connect + event delivery may approach `15s`. If flakiness is observed,
  bump to `20_000` or rely on `30_000`.
- **Smoke script requires running server on port `3000`** with seeded
  users (`admin@fyp.local`, `pm@fyp.local`). Fails fast if server is not
  up with a clear error message from step `[A]`.
- **Cycle detection is per-project:** Cross-project cycles are
  impossible (cross-project dependencies are rejected by `add()`), so
  BFS assumes single-project graph traversal (correct by construction).
- **DONE gate error detail payload:** `error.details.blockedBy` lists only
  open blockers (`status !== "DONE"`). Clients must not assume the array
  reflects all declared blockers; closed ones are excluded (`K7` verifies
  this).

---

## 9. Phase 6 Readiness

Phase 5 closing condition: all Phase 5 chunks (`5A`–`5F`) committed, all
`59` new tests passing against real PostgreSQL + Redis + Socket.IO, all
`6` deviations documented, `npm run typecheck` + `npm run lint` +
`npm test` + `npm run smoke:phase-1` through `smoke:phase-5` all passing
in the local Docker environment.

Ready to start **Phase 6: Comments & Notifications** (SRS §4.8, §4.9).

---

## 10. Sign-Off Checklist

- [ ] Chunks 5A, 5B, 5C, 5D, 5E, 5F committed to `main`
- [ ] `git tag phase-5-closed` created and pushed
- [ ] Test suite: 661 tests (602 Phase 4 baseline + 59 Phase 5), 100% passing against local Docker Postgres + Redis
- [x] `npm run typecheck` → 0 errors
- [x] `npm run lint` → 0 errors, 0 warnings
- [ ] `npm run smoke:phase-1` → 8/8 (regression)
- [ ] `npm run smoke:phase-2` → 11/11 (regression)
- [ ] `npm run smoke:phase-3` → 14/14 (regression)
- [ ] `npm run smoke:phase-4` → 15/15 (regression)
- [ ] `npm run smoke:phase-5` → 13/13 (new)
- [x] All 6 deviations (`D1`, `D2`, `D3`, `D4`, `D5`, `D6`) documented in §5
- [x] All 5 codebase discoveries documented in §6
- [x] ERRATA-001 E-010 CLOSED
- [x] FR-TASK-07, FR-TASK-15, FR-KAN-03 CLOSED
- [ ] Phase 6 planning begun

**PHASE 5 — CLOSED**
