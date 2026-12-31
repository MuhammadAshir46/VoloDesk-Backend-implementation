# PHASE 12 — PIRAE — DECISION LOG

**Document ID:** `PHASE_12_DECISION_LOG`
**Phase:** 12
**Chunks:** 12-A, 12-B, 12-C, 12-D, 12-E
**Status:** FROZEN (12.5 PENDING; Phase 12.x DEFERRED)

---

## Decision Index

| Decision ID | Topic | Status | Impacted Chunk(s) |
|---|---|---|---|
| `DEC-12-01` | FK-less `project_id` reuse (Phase 11-A era) | **FROZEN** | 12-A |
| `DEC-12-02` | `src/modules/risks/` layout | **FROZEN** | 12-A, 12-B, 12-C |
| `DEC-12-03` | Admin + PM only RBAC | **FROZEN** | 12-C |
| `DEC-12-04` | 2 new PIRAE error codes (reuse others) | **FROZEN** | 12-A |
| `DEC-12-05` | Strict 4-key / 3-key socket payloads | **FROZEN** | 12-A, 12-B, 12-C, 12-D |
| `DEC-12-06` | BullMQ infra reuse (notifications/attachments pattern) | **FROZEN** | 12-B |
| `DEC-12-07` | Worker unaudited; manual resolve audited (`E-035`) | **FROZEN** | 12-B, 12-C |
| `DEC-12-08` | Project-scoped workload + `Medium` persistence floor | **FROZEN** | 12-A |
| `DEC-12-09` | Auto-resolve cleared conditions (D9) | **FROZEN** | 12-B |
| `DEC-12-10` | Capacity hook at `auth.service.ts` | **PENDING (Phase 12.5)** | 12.5 |
| `DEC-12-11` | Env alignment with `policy.ts` | **FROZEN** | 12-A |
| `DEC-12-12` | Safe BullMQ shutdown (D12 — no `closeBullmqConnection`) | **FROZEN** | 12-B |
| `DEC-12-13` | `isActive = true` filter for WORKLOAD + DELAY (D13) | **FROZEN** | 12-B |
| `DEC-12-14` | `risk.updated` emit on status + score change (D14, Q4) | **FROZEN** | 12-B, 12-C |
| `DEC-12A-01` | `RiskCandidate` field names (`taskId?` / `affectedUserId?`) | **FROZEN** | 12-A |
| `DEC-12A-02` | Workload threshold coupling (`0 <= low < med < high`) | **FROZEN** | 12-A |
| `DEC-12A-03` | Empty-string env safety | **FROZEN** | 12-A |
| `DEC-12A-04` | `loadRiskConfig` factory | **FROZEN** | 12-A |
| `DEC-12A-05` | Optional config param on pure rules | **FROZEN** | 12-A |
| `DEC-12A-06` | Defensive mapper narrowing | **FROZEN** | 12-A |
| `DEC-12A-07` | No `index.ts` in 12-A | **FROZEN** | 12-A |
| `DEC-12B-01` | Consolidated `risk.worker.ts` (Q5) | **FROZEN** | 12-B |
| `DEC-12B-02` | `PIRAE_SYSTEM_ACTOR_ID` sentinel | **FROZEN** | 12-B |
| `DEC-12B-03` | `__setPiraeWorkerForceStartForTest` hook | **FROZEN** | 12-B |
| `DEC-12B-04` | `P2002` + `updateMany` concurrency safety | **FROZEN** | 12-B |
| `DEC-12B-05` | Q1/Q2 Critical notifications deferred to 12.x | **DEFERRED (Phase 12.x)** | 12-B, 12-E |
| `DEC-12B-06` | Shutdown order (`stopPiraeWorker` first) | **FROZEN** | 12-B |
| `DEC-12B-07` | Strict D5 payloads (folded with `DEC-12-05`) | **FROZEN** | 12-B |
| `DEC-12C-01` | Use 12-A types verbatim | **FROZEN** | 12-C |
| `DEC-12C-02` | Service-level checks for single-risk endpoints | **FROZEN** | 12-C |
| `DEC-12C-03` | Resolve INFO_LEAK (`404 RISK_NOT_FOUND`, membership before status) | **FROZEN** | 12-C |
| `DEC-12C-04` | Workload-global Admin-only (security) | **FROZEN** | 12-C |
| `DEC-12C-05` | Middleware order + static-before-param routes | **FROZEN** | 12-C |
| `DEC-12C-06` | Barrel + `v1.ts` mount | **FROZEN** | 12-C |
| `DEC-12C-07` | Daily trends via `$queryRaw` `generate_series` | **FROZEN** | 12-C |
| `DEC-12D-01` | Self-contained test file (zero helper edits) | **FROZEN** | 12-D |
| `DEC-12D-02` | `processProjectEvaluation` + `PATCH /resolve` triggers | **FROZEN** | 12-D |
| `DEC-12D-03` | Self-contained temp users | **FROZEN** | 12-D |
| `DEC-12D-04` | Strict wire key + Zod assertions | **FROZEN** | 12-D |
| `DEC-12D-05` | Zero mocking | **FROZEN** | 12-D |
| `DEC-12D-06` | Fail fast on infra | **FROZEN** | 12-D |
| `DEC-12D-07` | `afterEach` clears risks | **FROZEN** | 12-D |
| `DEC-12D-08` | Per-test risk seeding | **FROZEN** | 12-D |
| `DEC-12D-09` | Keep Test 9 (unsubscribe) | **FROZEN** | 12-D |
| `DEC-12D-10` | Local helpers only | **FROZEN** | 12-D |
| `DEC-12-Q3` | `listActiveProjectIds` filter (`not: 'Archived'`) | **FROZEN** | 12-B |
| `DEC-12E-01` | OpenAPI 3.1.0 standalone patch | **FROZEN** | 12-E |
| `DEC-12E-02` | DoD status `IN PROGRESS` + no Section 10 | **FROZEN** | 12-E |
| `DEC-12E-03` | 21-step HTTP-only smoke | **FROZEN** | 12-E |
| `DEC-12E-04` | Consolidated Q1/Q2/Q4/Q5 statuses | **FROZEN** | 12-E |

---

## Detailed Decision Records

### `DEC-12-01` — FK-less `project_id` reuse (Phase 11-A era)
- **Context:** PIRAE writes risk assessments referencing existing `projects` and aligns with the append-only audit pattern established in Phase 11-A.
- **Evidence:** `prisma/schema.prisma:263` (`audit_logs.project_id` FK-less), `prisma/schema.prisma:279-303` (`RiskAssessment` pre-existing with `project` cascade relation; zero new schema/migrations in Phase 12).
- **Resolution:** Reuse existing `risk_assessments` and Phase 11-A `audit_logs.project_id` schema verbatim with zero new migrations.
- **Rationale:** SRS 3.0 §6.2 baseline already covers all required columns including G-06 additive fields (`target_key`, `task_id`, `affected_user_id`).
- **Consequences:** Zero migration risk; `prisma/migrations/` remains unchanged at 7 migrations.
- **Status:** `FROZEN`

### `DEC-12-02` — `src/modules/risks/` layout
- **Context:** Standard backend module layout requires consistent separation of controller, service, repository, routes, validation, types, mapper, and barrel.
- **Evidence:** `src/modules/risks/{risk.types.ts, risk.validation.ts, risk.mapper.ts, risk.repository.ts, risk.service.ts, risk.controller.ts, risk.routes.ts, index.ts}`.
- **Resolution:** House all PIRAE code under `src/modules/risks/` with rule engines in `src/modules/risks/rules/`.
- **Rationale:** Mirrors Phases 2–11 module boundaries and keeps cross-module imports routed through `index.ts`.
- **Consequences:** 17 source files totaling `2,406` LOC.
- **Status:** `FROZEN`

### `DEC-12-03` — Admin + PM only RBAC
- **Context:** SRS:1144 lists Team Member access as "Limited", while risk management surfaces project-wide insights.
- **Evidence:** `src/modules/risks/risk.routes.ts:39-86`, `src/modules/risks/risk.service.ts:50-85,126-131,143-148,173-178,247-252`.
- **Resolution:** Restrict REST `/api/v1/risks` access to `Administrator` and `Project Manager`; Team Member and Viewer receive `403 AUTHZ_FORBIDDEN`.
- **Rationale:** Matches Phase 11 Audit precedent (`DEC-11-09` / SRS:1143).
- **Consequences:** Only Admin/PM can query or resolve risks via REST; TM visibility remains advisory/socket-scoped.
- **Status:** `FROZEN`

### `DEC-12-04` — 2 new PIRAE error codes (reuse others)
- **Context:** Phase 12 requires explicit codes for DC-08 tripwire violations and invalid env threshold configuration.
- **Evidence:** `src/core/errors/codes.ts:86-89` (`RISK_NOT_FOUND`, `RISK_ALREADY_RESOLVED`, `PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN`, `PIRAE_THRESHOLD_CONFIG_INVALID`).
- **Resolution:** Add only `PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN` and `PIRAE_THRESHOLD_CONFIG_INVALID`; reuse all pre-existing auth/validation/project/risk/user codes.
- **Rationale:** Minimal catalog surface consistent with Phase 11 (`DEC-11-08`).
- **Consequences:** Uniform error responses across all 6 endpoints and internal rule config checks.
- **Status:** `FROZEN`

### `DEC-12-05` — Strict 4-key / 3-key socket payloads
- **Context:** Sprint 12 proposed extra fields (`projectId`, `riskScore`, `recommendation`, `generatedAt`) on `risk.detected` and `projectId` on `risk.updated`.
- **Evidence:** `shared/socket.contract.ts:209-226`, `shared/event-schemas.ts:75-86`, `src/modules/risks/risk.publisher.ts:29-43,53-58,92-96`.
- **Resolution:** Emit strict 4-key `risk.detected` (`{ riskId, riskType, severity, reason }`) and strict 3-key `risk.updated` (`{ riskId, status, resolvedAt }`) to `[projectRoom(projectId)]`.
- **Rationale:** SRS 3.0 §7.2 (`CA-07`) and `shared/socket.contract.ts` are authoritative over Sprint 12 docs.
- **Consequences:** Verified in publisher unit tests (`12-B`), API resolve test (`12-C`), and live Socket.IO tests (`12-D`).
- **Status:** `FROZEN`

### `DEC-12-06` — BullMQ infra reuse (notifications/attachments pattern)
- **Context:** `FR-PIRAE-01` requires async `≤ 5s` evaluation and daily UTC cron execution.
- **Evidence:** `src/modules/risks/risk.worker.ts:14-44,117-202`, `src/infra/redis/bullmq.ts`.
- **Resolution:** Reuse `getBullmqConnection()` for the `pirae` queue, worker, and repeatable `0 0 * * *` UTC cron job, skipping startup in test/mock mode.
- **Rationale:** Consistent with Phase 8 notifications and Phase 9 attachments workers; zero new infrastructure deps.
- **Consequences:** Non-fatal worker boot in `src/server.ts:44-49`.
- **Status:** `FROZEN`

### `DEC-12-07` — Worker unaudited; manual resolve audited (`E-035`)
- **Context:** Automated daily/mutation evaluations generate frequent `risk_assessments` writes, while manual resolve is a human state transition.
- **Evidence:** `src/modules/risks/risk.repository.ts:10` (zero `audit_logs` writes), `src/modules/risks/risk.service.ts:209-224` (`auditWriter.record` inside `$transaction`).
- **Resolution:** Worker auto-inserts/updates/auto-resolves do not write `audit_logs`; manual `PATCH /api/v1/risks/:riskId/resolve` writes an append-only `UPDATE` row with `correlationId` and `projectId` inside `$transaction`.
- **Rationale:** Preserves audit log signal-to-noise ratio while ensuring full traceability of human actions (`E-035`).
- **Consequences:** `audit_logs` stays focused on human mutations.
- **Status:** `FROZEN`

### `DEC-12-08` — Project-scoped workload + `Medium` persistence floor
- **Context:** Per-project evaluation scores assignee load within the evaluated project and must avoid persisting low-signal noise.
- **Evidence:** `src/modules/risks/risk.config.ts:56-70,123-128`, `.env.example:10-13` (`PIRAE_PERSIST_FROM_SEVERITY=Medium`).
- **Resolution:** Workload = `estimated_active_hours / configured_capacity_hours` (`0.70 / 0.90 / 1.20` thresholds); persist assessments meeting `>= Medium` by default (`Low` filtered unless env overrides).
- **Rationale:** Aligns with `E-036` and SRS 3.0 §8.1 / §8.5; cross-project visibility mitigated by `DEC-12C-04`.
- **Consequences:** Reduces dashboard noise while allowing threshold tuning via env.
- **Status:** `FROZEN`

### `DEC-12-09` — Auto-resolve cleared conditions (D9)
- **Context:** Previously Open risks whose triggering condition no longer holds must close automatically during subsequent evaluation runs.
- **Evidence:** `src/modules/risks/risk.repository.ts:8,28` (`AUTO_RESOLVE_SUFFIX = ' (condition cleared by PIRAE)'`).
- **Resolution:** Transition Open risks absent from the current candidate set to `Resolved` with `resolvedAt` and append ` (condition cleared by PIRAE)` to `reason`.
- **Rationale:** Keeps project risk snapshots accurate without requiring manual dismissal.
- **Consequences:** Tested in `risk.repository.test.ts` and `pirae-evaluation.int.test.ts`.
- **Status:** `FROZEN`

### `DEC-12-10` — Capacity hook at `auth.service.ts`
- **Context:** Updating a user's `configuredCapacityHours` changes workload risk ratios across assigned projects (`S12-P4`).
- **Evidence:** `docs/PHASE_12_DOD.md` Section 7 (`auth.service.ts` identified; `users.service.update` does not exist).
- **Resolution:** Wire `enqueueProjectEvaluation` at the `auth.service.ts` capacity update site during Phase 12.5 along with the remaining 11 producer hook sites.
- **Rationale:** Keeps Phase 12-A..12-E scoped cleanly without modifying frozen upstream modules prior to 12.5.
- **Consequences:** Capacity updates do not auto-trigger PIRAE until Phase 12.5 ships.
- **Status:** `PENDING (Phase 12.5)`

### `DEC-12-11` — Env alignment with `policy.ts`
- **Context:** Threshold defaults must have one canonical source of truth.
- **Evidence:** `src/config/policy.ts:93-97` (`PIRAE_THRESHOLDS`), `src/modules/risks/risk.config.ts:12,77-91`, `.env.example:10-13`.
- **Resolution:** Source defaults from `PIRAE_THRESHOLDS` (`0.7 / 0.9 / 1.2`) and document all 4 env vars in `.env.example`.
- **Rationale:** Prevents drift between central policy constants and runtime config.
- **Consequences:** Unset env vars always match frozen SRS defaults.
- **Status:** `FROZEN`

### `DEC-12-12` — Safe BullMQ shutdown (D12 — no `closeBullmqConnection`)
- **Context:** `stopPiraeWorker()` runs alongside attachment and retention workers that share the BullMQ Redis connection.
- **Evidence:** `src/modules/risks/risk.worker.ts:10,203-225`, `src/server.ts:54,62,71,80`.
- **Resolution:** `stopPiraeWorker()` closes only the PIRAE worker and queue — never calls `closeBullmqConnection()`.
- **Rationale:** Prevents tearing down the shared Redis connection while sibling workers are still draining.
- **Consequences:** Safe deterministic shutdown verified in `risk.worker.lifecycle.test.ts`.
- **Status:** `FROZEN`

### `DEC-12-13` — `isActive = true` filter for WORKLOAD + DELAY (D13)
- **Context:** Deactivated users should not generate misleading active workload or delay capacity assessments.
- **Evidence:** `src/modules/risks/risk.evaluator.ts` and `src/modules/risks/risk.repository.ts:397-403` (`where: { id: userId, isActive: true }`).
- **Resolution:** Exclude inactive users from WORKLOAD/DELAY evaluation and return `404 USER_NOT_FOUND` on `workload-global` for inactive users.
- **Rationale:** Prevents stale capacity noise and aligns with soft-delete user lifecycle.
- **Consequences:** Verified in `pirae-evaluation.int.test.ts` and `risks.api.test.ts`.
- **Status:** `FROZEN`

### `DEC-12-14` — `risk.updated` emit on status + score change (D14, Q4)
- **Context:** Clients need updates on meaningful score/severity shifts without socket spam on trivial fluctuations.
- **Evidence:** `src/modules/risks/risk.repository.ts:9,26` (`SCORE_CHANGE_EMIT_THRESHOLD = 5`), `src/modules/risks/risk.worker.ts:74-88`, `src/modules/risks/risk.publisher.ts:88-120`.
- **Resolution:** Emit strict 3-key `risk.updated` (`{ riskId, status, resolvedAt }`, Q4) on status transitions (auto-resolve / manual resolve) and when Open risks shift by `|Δscore| >= 5` or change severity.
- **Rationale:** Reduces WebSocket chatter while strictly honoring SRS 3.0 §7.2 payload keys.
- **Consequences:** Verified in repository, publisher, API, and realtime tests.
- **Status:** `FROZEN`

### `DEC-12A-01` — `RiskCandidate` field names (`taskId?` / `affectedUserId?`)
- **Context:** WORKLOAD targets a user (`user:<uuid>`); DELAY/DEPENDENCY/PRIORITY target a task (`task:<uuid>`).
- **Evidence:** `src/modules/risks/risk.types.ts:8,33-42`.
- **Resolution:** Use optional `taskId?: string` and `affectedUserId?: string` on `RiskCandidate`.
- **Rationale:** Clean TS strict typing without redundant nullable boilerplate in pure rules.
- **Consequences:** Mapped to nullable DB columns inside `risk.repository.ts`.
- **Status:** `FROZEN`

### `DEC-12A-02` — Workload threshold coupling (`0 <= low < med < high`)
- **Context:** Misordered env thresholds would silently invert severity bands.
- **Evidence:** `src/modules/risks/risk.config.ts:93-108`.
- **Resolution:** Validate `0 <= low < med < high` at load time; throw `AppError(500, PIRAE_THRESHOLD_CONFIG_INVALID)` on violation.
- **Rationale:** Fail-fast prevents corrupt risk classification in production.
- **Consequences:** Covered by `risk.config.test.ts`.
- **Status:** `FROZEN`

### `DEC-12A-03` — Empty-string env safety
- **Context:** `.env.example` contains empty assignments (`PIRAE_WORKLOAD_LOW_THRESHOLD=`), which `Number('')` would coerce to `0`.
- **Evidence:** `src/modules/risks/risk.config.ts:41-43,57-59`.
- **Resolution:** Treat `undefined`, empty, and whitespace-only env strings as unset so defaults apply.
- **Rationale:** Avoids accidental `0` thresholds from `.env` templates.
- **Consequences:** Covered by `risk.config.test.ts`.
- **Status:** `FROZEN`

### `DEC-12A-04` — `loadRiskConfig` factory
- **Context:** Testing env parsing requires deterministic isolation from global `process.env`.
- **Evidence:** `src/modules/risks/risk.config.ts:76,133`.
- **Resolution:** Export pure `loadRiskConfig(envSource?)` factory plus default `riskConfig` singleton.
- **Rationale:** Keeps unit tests deterministic with zero global env mutation.
- **Consequences:** Reused cleanly by `risk.mapper.ts` and tests.
- **Status:** `FROZEN`

### `DEC-12A-05` — Optional config param on pure rules
- **Context:** Pure rule functions need default singleton behavior in production and injectable config in tests.
- **Evidence:** `src/modules/risks/rules/*.rule.ts` (`evaluateWorkloadRule`, `evaluateDelayRule`, `evaluateDependencyRule`, `evaluatePriorityRule`).
- **Resolution:** Accept optional `config: RiskConfig = riskConfig` parameter on pure rules where thresholds apply.
- **Rationale:** Zero global mocking required in unit tests.
- **Consequences:** Clean, pure functional signatures across all 4 rules.
- **Status:** `FROZEN`

### `DEC-12A-06` — Defensive mapper narrowing
- **Context:** Prisma returns DB CHECK-constrained strings as `string`.
- **Evidence:** `src/modules/risks/risk.mapper.ts:8-9,29-66`.
- **Resolution:** Narrow raw strings via `toRiskType` (fallback `'WORKLOAD'`), `toRiskSeverity` (`'Low'`), and `toRiskStatus` (`'Open'`).
- **Rationale:** Avoids unsafe `as` casts in strict TypeScript.
- **Consequences:** Type-safe DTO mapping with zero `any`.
- **Status:** `FROZEN`

### `DEC-12A-07` — No `index.ts` in 12-A
- **Context:** Barrel export references router, controller, and service created in 12-C.
- **Evidence:** `src/modules/risks/index.ts` created in Chunk 12-C.
- **Resolution:** Defer `src/modules/risks/index.ts` creation until 12-C so 12-A has no dead/partial exports.
- **Rationale:** Clean incremental chunk boundaries.
- **Consequences:** Final barrel exports full public surface (`DEC-12C-06`).
- **Status:** `FROZEN`

### `DEC-12B-01` — Consolidated `risk.worker.ts` (Q5)
- **Context:** Queue, worker, cron registration, and single-project runner share constants and lifecycle state.
- **Evidence:** `src/modules/risks/risk.worker.ts:7,22-225`.
- **Resolution:** Consolidate queue, worker, daily UTC cron fan-out (`evaluate:all` → per-project `evaluate:project`), and `processProjectEvaluation` into one file (Q5).
- **Rationale:** Reduces cross-file indirection and avoids circular imports.
- **Consequences:** Single import point for `src/server.ts` and `12-D` tests.
- **Status:** `FROZEN`

### `DEC-12B-02` — `PIRAE_SYSTEM_ACTOR_ID` sentinel
- **Context:** `publishRealtime` requires a UUID `actorId`, and automated PIRAE evaluations have no human actor.
- **Evidence:** `src/modules/risks/risk.publisher.ts:24` (`'00000000-0000-0000-0000-000000000000'`).
- **Resolution:** Export and use `PIRAE_SYSTEM_ACTOR_ID` sentinel for PIRAE-emitted `risk.detected` and `risk.updated` events.
- **Rationale:** Satisfies `RealtimeEnvelopeSchema` (`z.string().uuid()`) cleanly.
- **Consequences:** Verified on wire in `risks.api.test.ts` and `risks.rt.test.ts`.
- **Status:** `FROZEN`

### `DEC-12B-03` — `__setPiraeWorkerForceStartForTest` hook
- **Context:** `env.NODE_ENV` is Zod-parsed at module load, blocking worker lifecycle tests under `NODE_ENV=test`.
- **Evidence:** `src/modules/risks/risk.worker.ts:50-52,118`.
- **Resolution:** Provide `__setPiraeWorkerForceStartForTest(v: boolean | null)` mirroring the attachments cleanup worker convention.
- **Rationale:** Enables real BullMQ worker start/stop testing without mutating global `env`.
- **Consequences:** Used by `risk.worker.lifecycle.test.ts`.
- **Status:** `FROZEN`

### `DEC-12B-04` — `P2002` + `updateMany` concurrency safety
- **Context:** Concurrent workers evaluating the same project can race on insert or resolve against the partial Open unique index (`E-033`).
- **Evidence:** `src/modules/risks/risk.repository.ts:7,260-305` (P2002 catch + `updateMany` `{ id, status: 'Open' }`).
- **Resolution:** Catch Prisma `P2002` on concurrent insert and guard updates/resolves with `where: { id, status: 'Open' }`.
- **Rationale:** Guarantees idempotent sync and prevents double-resolve races.
- **Consequences:** Verified in `risk.repository.test.ts`.
- **Status:** `FROZEN`

### `DEC-12B-05` — Q1/Q2 Critical notifications deferred to 12.x
- **Context:** Adding `'RISK_CRITICAL'` to frozen `NOTIFICATION_TYPES` impacts Phase 8 notification test loops and requires full-stack frontend label/filter/deep-link support.
- **Evidence:** `src/modules/notifications/notifications.types.ts` (unmodified; `RISK_CRITICAL` absent), `src/modules/risks/risk.worker.ts:9,56`.
- **Resolution:** Defer Q1 (`RISK_CRITICAL` enum addition) and Q2 (recipient selection) to a dedicated full-stack Phase 12.x slice.
- **Rationale:** Keeps Phase 12 backend-only and avoids unrequested edits to frozen Phase 8 modules.
- **Consequences:** No inbox notification rows created on Critical risks until Phase 12.x; `risk.detected` socket event and REST endpoints still expose Critical risks immediately.
- **Status:** `DEFERRED (Phase 12.x)`

### `DEC-12B-06` — Shutdown order (`stopPiraeWorker` first)
- **Context:** Graceful shutdown must stop enqueuing/processing PIRAE jobs before sibling workers and shared Redis teardown.
- **Evidence:** `src/server.ts:52-85` (`stopPiraeWorker()` before `stopAttachmentsCleanupWorker()`, `stopRetentionWorker()`, and `shutdown(...)`).
- **Resolution:** Call `await stopPiraeWorker()` first in all 4 signal/error handlers (`SIGTERM`, `SIGINT`, `uncaughtException`, `unhandledRejection`).
- **Rationale:** Prevents in-flight PIRAE jobs from hitting closed connections.
- **Consequences:** Deterministic shutdown sequence.
- **Status:** `FROZEN`

### `DEC-12B-07` — Strict D5 payloads (folded with `DEC-12-05`)
- **Context:** Publisher layer must prevent accidental extra keys leaking onto Redis `rt:events`.
- **Evidence:** `src/modules/risks/risk.publisher.ts:53-58,92-96`.
- **Resolution:** Construct explicit `strictPayload` objects (4 keys for `risk.detected`, 3 keys for `risk.updated`) before calling `publishRealtime`.
- **Rationale:** Defense-in-depth alongside Zod schemas (which do not use `.strict()`).
- **Consequences:** Enforces `DEC-12-05` at the call site.
- **Status:** `FROZEN`

### `DEC-12C-01` — Use 12-A types verbatim
- **Context:** Frozen 12-A types already define `ServiceContext`, `RiskScope`, `RiskTrendDTO`, and `CrossProjectWorkloadDTO`.
- **Evidence:** `src/modules/risks/risk.types.ts:93-152`, `src/modules/risks/risk.service.ts:6-7,34-40`.
- **Resolution:** Consume all frozen 12-A type definitions verbatim with zero edits to `risk.types.ts`.
- **Rationale:** Eliminates contract drift across chunks.
- **Consequences:** Single source of DTO shapes through OpenAPI and tests.
- **Status:** `FROZEN`

### `DEC-12C-02` — Service-level checks for single-risk endpoints
- **Context:** `GET /:riskId` and `PATCH /:riskId/resolve` resolve `projectId` from the database row rather than URL params.
- **Evidence:** `src/modules/risks/risk.service.ts:150-160,180-190`, `src/modules/risks/risk.routes.ts:71-86`.
- **Resolution:** Perform membership verification inside `riskService` for single-risk routes (no `risk.middleware.ts`); reuse `requireProjectMember` on `/projects/:projectId` and `/projects/:projectId/trends`.
- **Rationale:** Avoids duplicate DB lookups and unnecessary middleware files.
- **Consequences:** Uniform authorization and cleaner module layout.
- **Status:** `FROZEN`

### `DEC-12C-03` — Resolve INFO_LEAK (`404 RISK_NOT_FOUND`, membership before status)
- **Context:** Returning `403` or `409` to a non-member PM on `PATCH /:riskId/resolve` leaks whether a risk UUID exists or is already resolved.
- **Evidence:** `src/modules/risks/risk.service.ts:185-197`.
- **Resolution:** Verify project membership **before** checking `row.status === 'Resolved'`; return `404 RISK_NOT_FOUND` for non-member PMs regardless of risk status.
- **Rationale:** Consistent with `GET /:riskId` (`TS-PIRAE-31`) and Phase 11 detail INFO_LEAK mitigation (`DEC-11-10`).
- **Consequences:** Verified on both Open and already-Resolved cross-project risks in `tests/api/risks.api.test.ts`.
- **Status:** `FROZEN`

### `DEC-12C-04` — Workload-global Admin-only (security)
- **Context:** `CrossProjectWorkloadDTO` lists `projectTitle` for all non-Archived projects a user belongs to.
- **Evidence:** `src/modules/risks/risk.routes.ts:64-69`, `src/modules/risks/risk.service.ts:268-273`.
- **Resolution:** Restrict `GET /api/v1/risks/users/:userId/workload-global` to `authorize('Administrator')` only (+ defensive service check).
- **Rationale:** Prevents leaking non-member project titles to Project Managers (`INFO_LEAK`).
- **Consequences:** PMs receive `403 AUTHZ_FORBIDDEN`; documented in DoD Section 6 and OpenAPI patch.
- **Status:** `FROZEN`

### `DEC-12C-05` — Middleware order + static-before-param routes
- **Context:** Express matches routes in registration order, and unauthorized callers should not probe Zod schemas.
- **Evidence:** `src/modules/risks/risk.routes.ts:38-86`.
- **Resolution:** Run `authenticate → authorize → validate → controller` on all 6 routes; mount `/projects/:projectId/trends`, `/projects/:projectId`, and `/users/:userId/workload-global` before `/:riskId`.
- **Rationale:** Mirrors Phase 11 (`DEC-11-11`) and prevents route shadowing.
- **Consequences:** TM/Viewer always receive `403`, never `422`.
- **Status:** `FROZEN`

### `DEC-12C-06` — Barrel + `v1.ts` mount
- **Context:** Risks module must expose a clean public surface and register under `/api/v1/risks`.
- **Evidence:** `src/modules/risks/index.ts` (61 lines), `src/routes/v1.ts:14,56`.
- **Resolution:** Export router, service, controller, repository, publisher, mappers, schemas, and types from `src/modules/risks/index.ts` and mount at `/risks` in `v1Router`.
- **Rationale:** Enforces module boundary rule and Rule 12 (`/api/v1/`).
- **Consequences:** All 6 endpoints served under `/api/v1/risks`.
- **Status:** `FROZEN`

### `DEC-12C-07` — Daily trends via `$queryRaw` `generate_series`
- **Context:** Trend charts require zero-filled contiguous daily UTC buckets even on days with zero risk assessments.
- **Evidence:** `src/modules/risks/risk.repository.ts:343-377`.
- **Resolution:** Use parameterized Prisma `$queryRaw` with PostgreSQL `generate_series(date_trunc('day', ${now}::timestamptz, 'UTC') - (${days}::int * interval '1 day'), date_trunc('day', ${now}::timestamptz, 'UTC'), '1 day'::interval)` returning `days + 1` inclusive buckets `ASC`, converting bigint/numeric fields with `Number()`.
- **Rationale:** Single indexed SQL query with exact UTC semantics and no JS gap-filling bugs.
- **Consequences:** Verified in `risks.api.test.ts` (`days=7` → 8, default `30` → 31, `90` → 91).
- **Status:** `FROZEN`

### `DEC-12D-01` — Self-contained test file (zero helper edits)
- **Context:** Existing `.rt.test.ts` suites define local room-subscription and `expectNoEvent` helpers rather than mutating shared helpers.
- **Evidence:** `tests/realtime/risks.rt.test.ts` (1 new file, 0 modified files), `tests/helpers/socket-test-helpers.ts` (unmodified).
- **Resolution:** Keep `12-D` strictly to one new file with zero modifications to shared helpers or source files.
- **Rationale:** Mirrors `notifications.rt.test.ts` and minimizes blast radius.
- **Consequences:** Clean 1-file diff for `12-D`.
- **Status:** `FROZEN`

### `DEC-12D-02` — `processProjectEvaluation` + `PATCH /resolve` triggers
- **Context:** Realtime tests need deterministic `risk.detected` and `risk.updated` triggers without flaky BullMQ scheduling delays.
- **Evidence:** `tests/realtime/risks.rt.test.ts:46,399,450`.
- **Resolution:** Call `processProjectEvaluation(projectAId, new Date())` directly for `risk.detected` and HTTP `PATCH /api/v1/risks/:riskId/resolve` for `risk.updated`.
- **Rationale:** Deterministic, fast, and exercises the real publisher + Redis `rt:events` + Socket.IO path.
- **Consequences:** Zero timing flakiness from background queues.
- **Status:** `FROZEN`

### `DEC-12D-03` — Self-contained temp users
- **Context:** Test suites must not rely on pre-seeded `admin@fyp.local` accounts that may conflict across parallel runs.
- **Evidence:** `tests/realtime/risks.rt.test.ts:233-264`.
- **Resolution:** Seed 4 isolated temp users (`admin`, `pmA`, `pmB`, `workerUser`) via `seedTempUser` and authenticate active callers via `loginAs`.
- **Rationale:** Mirrors `notifications.rt.test.ts` and `audit.api.test.ts`.
- **Consequences:** Clean teardown via soft-delete `deleteTempUser`.
- **Status:** `FROZEN`

### `DEC-12D-04` — Strict wire key + Zod assertions
- **Context:** `RiskDetectedSchema` and `RiskUpdatedSchema` do not use `.strict()` and strip unknown keys during `safeParse`.
- **Evidence:** `shared/event-schemas.ts:75-86`, `tests/realtime/risks.rt.test.ts:418-425,456-466`.
- **Resolution:** Assert both `Object.keys(envelope.data).sort()` exact key arrays and `RiskDetectedSchema.safeParse` / `RiskUpdatedSchema.safeParse` on received client envelopes.
- **Rationale:** Guarantees no extra keys slip onto the wire.
- **Consequences:** Enforces D5 contract end-to-end.
- **Status:** `FROZEN`

### `DEC-12D-05` — Zero mocking
- **Context:** Spy-based tests (`12-B`, `12-C`) already verify `publishRealtime` invocations; `12-D` exists specifically to prove real transport.
- **Evidence:** `tests/realtime/risks.rt.test.ts` (zero `vi.mock` / `vi.spyOn`).
- **Resolution:** Use zero mocks or spies — 100% real HTTP + Socket.IO + Redis `rt:events` + PostgreSQL.
- **Rationale:** Catches serialization, adapter, auth, and room-isolation bugs mocks hide.
- **Consequences:** Requires live PG + Redis at runtime.
- **Status:** `FROZEN`

### `DEC-12D-06` — Fail fast on infra
- **Context:** Silent `.skip` blocks mask broken realtime transport in CI.
- **Evidence:** `vitest.config.ts:1-43`, `tests/realtime/risks.rt.test.ts` (no `.skip`).
- **Resolution:** Fail fast when PostgreSQL or Redis is unreachable, matching existing `.rt.test.ts` suites.
- **Rationale:** Consistent repository test contract.
- **Consequences:** Runtime verification requires live services.
- **Status:** `FROZEN`

### `DEC-12D-07` — `afterEach` clears risks
- **Context:** Sequential tests calling `processProjectEvaluation` on the same `projectA` task would skip emission if the prior test's risk remained Open.
- **Evidence:** `tests/realtime/risks.rt.test.ts:310-322`.
- **Resolution:** After disconnecting sockets and draining `40ms`, delete `risk_assessments` for `[projectAId, projectBId]`; tasks persist from `beforeAll`.
- **Rationale:** Guarantees clean, deterministic emission on every test.
- **Consequences:** Tests remain completely order-independent.
- **Status:** `FROZEN`

### `DEC-12D-08` — Per-test risk seeding
- **Context:** Pre-seeding Open risks in `beforeAll` would collide with `afterEach` cleanup and D9 auto-resolve.
- **Evidence:** `tests/realtime/risks.rt.test.ts:193-212,435,496,523`.
- **Resolution:** Seed zero risks in `beforeAll`; each test requiring an existing Open risk calls local `seedOpenRisk(...)`.
- **Rationale:** Eliminates cross-test coupling and spurious `409 RISK_ALREADY_RESOLVED` failures.
- **Consequences:** Clean isolation across all 9 tests.
- **Status:** `FROZEN`

### `DEC-12D-09` — Keep Test 9 (unsubscribe)
- **Context:** Verifying `unsubscribe:project` specifically stops `risk.updated` delivery through `rt:events`.
- **Evidence:** `tests/realtime/risks.rt.test.ts:522-537`.
- **Resolution:** Include Test 9 (asserting `unsubAck.ok === true` before triggering `PATCH /resolve`), bringing `12-D` to 9 tests.
- **Rationale:** Completes room-lifecycle symmetry with minimal LOC (~15 lines).
- **Consequences:** Phase 12 exact test total = `186`.
- **Status:** `FROZEN`

### `DEC-12D-10` — Local helpers only
- **Context:** Avoiding shared test-helper churn during `12-D`.
- **Evidence:** `tests/realtime/risks.rt.test.ts:89-167`.
- **Resolution:** Keep `waitForConnect`, `subscribeToProject`, `unsubscribeFromProject`, `expectNoEvent`, `seedOpenRisk`, and `trackSocket` local; reuse only `connectTestSocket`, `waitForEvent`, and `waitForConnectError` from `socket-test-helpers.ts`.
- **Rationale:** Reinforces `DEC-12D-01`.
- **Consequences:** Zero modifications to existing helper files.
- **Status:** `FROZEN`

### `DEC-12-Q3` — `listActiveProjectIds` filter (`not: 'Archived'`)
- **Context:** Daily cron fan-out must decide which project statuses remain eligible for PIRAE evaluation.
- **Evidence:** `src/modules/risks/risk.evaluator.ts:202` (`status: { not: 'Archived' }`).
- **Resolution:** Evaluate all non-Archived projects (`Active`, `OnHold`, `Completed`), matching Sprint 12 verbatim.
- **Rationale:** Preserves consistency with `getCrossProjectWorkloadSource` (`risk.repository.ts:408`) and Sprint 12 spec.
- **Consequences:** Archived projects are excluded from both daily cron and cross-project workload views.
- **Status:** `FROZEN`

### `DEC-12E-01` — OpenAPI 3.1.0 standalone patch
- **Context:** Base OpenAPI JSON is absent from the repository (`DEC-814 #5`).
- **Evidence:** `docs/openapi-risks-patch.json`, `docs/openapi-audit-patch.json:7`, `docs/openapi-analytics-patch.json:7`.
- **Resolution:** Publish standalone OpenAPI `3.1.0` patch with `$comment`, 6 endpoints, 8 schemas, no `securitySchemes`, no `security` block, and no inline examples.
- **Rationale:** Exact match to Phase 10 and Phase 11 OpenAPI patch conventions.
- **Consequences:** Valid standalone JSON ready to merge with external base spec.
- **Status:** `FROZEN`

### `DEC-12E-02` — DoD status `IN PROGRESS` + no Section 10
- **Context:** Phase 12.5 producer hooks are still PENDING (mandatory sign-off gate), mirroring Phase 11-E → 11.5.
- **Evidence:** `docs/PHASE_12_DOD.md` header and Section 9.
- **Resolution:** Mark DoD `IN PROGRESS (12-A through 12-E complete; 12.5 PENDING; Phase 12.x DEFERRED)` and omit Section 10 until Phase 12.5 completes.
- **Rationale:** Accurate representation of completion state without prematurely declaring sign-off.
- **Consequences:** Phase 12.5 will update DoD status to `COMPLETE` and append Section 10.
- **Status:** `FROZEN`

### `DEC-12E-03` — 21-step HTTP-only smoke
- **Context:** Producer hooks (`12.5`) are PENDING, so HTTP mutations cannot trigger risk evaluation or seed real risks.
- **Evidence:** `scripts/smoke/phase-12.smoke.ts` (21 steps, zero `src/`/Prisma/Redis imports).
- **Resolution:** Ship a 21-step HTTP-only smoke verifying auth, RBAC, middleware order, validation, scope, `404` unknown risks, trends (`days=7` → 8 buckets; `days=6` → `422`), and live `workload-global` aggregation (`50h` task → `totalAssignedHours >= 50`).
- **Rationale:** Tests every reachable HTTP contract today without adding fake test-only endpoints.
- **Consequences:** Pre-12.5 gaps documented in smoke header and DoD Section 6.
- **Status:** `FROZEN`

### `DEC-12E-04` — Consolidated Q1/Q2/Q4/Q5 statuses
- **Context:** Several open questions overlap frozen chunk decisions.
- **Evidence:** `DEC-12B-01` (Q5), `DEC-12B-05` (Q1/Q2), `DEC-12-14` (Q4), `DEC-12-Q3` (Q3).
- **Resolution:** Fold Q1/Q2 into `DEC-12B-05`, Q4 into `DEC-12-14`, Q5 into `DEC-12B-01`, and retain Q3 as `DEC-12-Q3` using exact status tags (`FROZEN`, `PENDING (Phase 12.5)`, `DEFERRED (Phase 12.x)`).
- **Rationale:** Prevents duplicate decision records and status drift.
- **Consequences:** Single authoritative record per decision across 50 unique IDs.
- **Status:** `FROZEN`
