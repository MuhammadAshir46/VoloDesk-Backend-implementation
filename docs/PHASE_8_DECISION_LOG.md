# Phase 8 Architecture & Product Decision Log

**Document ID:** `PHASE_8_DECISION_LOG`  
**Phase:** Phase 8 — Notifications & Notification Delivery System  
**Chunk:** C0 — Repository Reconnaissance & Architecture Freeze  
**Status:** ALL 14 DECISIONS LOCKED & APPROVED (Zero `PENDING APPROVAL` Items)

---

## Decision Index

| Decision ID | Topic | Status | Impacted Chunk(s) |
|---|---|---|---|
| `DEC-801` | Reuse Existing `notifications` Table (Zero Migrations) | **APPROVED** | C1 |
| `DEC-802` | 8-In / 6-Out Notification Type & Producer Scope | **APPROVED** | C2, C6, C7, C8 |
| `DEC-803` | Transaction-Safe Comment Hook Refactor (`PendingNotificationEmit[]`) | **APPROVED** | C6 |
| `DEC-804` | `NotificationPreference` Not in SRS — Deferred / Zero Table | **APPROVED** | C1–C11 |
| `DEC-805` | Frozen 13-Event Socket.IO Contract (`CA-07`, Event #10 Only) | **APPROVED** | C4, C11 |
| `DEC-806` | Offline Recovery = REST Only (`?since=&unreadOnly=true`) | **APPROVED** | C5, C11 |
| `DEC-807` | Cross-User Access -> `404 NOTIFICATION_NOT_FOUND` (No Admin Bypass) | **APPROVED** | C3, C4, C5, C10 |
| `DEC-808` | Self-Suppression + Inactive-User Filter + Per-Recipient Deduplication | **APPROVED** | C4, C10 |
| `DEC-809` | BullMQ Repeatable Retention Job (180 Days, `NODE_ENV !== 'test'`) | **APPROVED** | C9, C10 |
| `DEC-810` | Dedicated `src/infra/redis/bullmq.ts` (`maxRetriesPerRequest: null`) | **APPROVED** | C9 |
| `DEC-811` | `tasksService.create` Notifies Initial `assigneeIds` | **APPROVED** | C7, C10 |
| `DEC-812` | Project Notifications Persist Inside `projects.service.ts` `tx` | **APPROVED** | C8, C10 |
| `DEC-813` | Rate-Limiting Middleware Deferred Codebase-Wide to Phase 13 | **APPROVED (Deferred to Phase 13)** | Deferred |
| `DEC-814` | Workspace Discrepancy Record (`node`, `tsc`, `tsconfig.json`, 17 Models) | **APPROVED** | C0 Report Only |

---

## Detailed Decision Records

### `DEC-801` — Existing `Notification` Table Reuse (Zero Migrations)
- **Context:** Phase 8 requires PostgreSQL persistence (`FR-NOTIF-02`), read timestamps, and 6-month retention (`SRS §6.3`).
- **Evidence:** `prisma/schema.prisma:262-275` and `prisma/migrations/20261104154812_init/migration.sql:148-157, 257, 260, 341` already define `notifications` (`id`, `user_id`, `type VARCHAR(50)`, `payload JSONB`, `read_at TIMESTAMPTZ(6)`, `created_at TIMESTAMPTZ(6)`), `ON DELETE CASCADE` on `users(id)`, and composite indexes `(user_id, created_at)` + `(user_id, read_at)`.
- **Resolution:** Reuse the existing `notifications` table verbatim; defer standalone `@@index([createdAt])` and `type` SQL `CHECK` constraint unless scale requires them.
- **Rationale:** Matches `SRS §6.2` completely while preserving `TIMESTAMPTZ(6)` precision.
- **Consequences:** C1 executes schema/migration verification (`prisma validate`) only with zero SQL migrations.
- **Status:** `APPROVED`

### `DEC-802` — 8-In / 6-Out Notification Producer Scope
- **Context:** `FR-NOTIF-01` requires notifications for *"relevant task/project events"*. 14 notification type candidates (across 19 `NP-01`–`NP-19` operations) were evaluated.
- **Evidence:** Phase 7 comment hook (`comments.notifications.hook.ts`), `tasks.service.ts` assignment/status flows, `projects.service.ts` membership/archive flows, `teams.routes.ts:19-20` (Phase 3 D4 audit-only teams), and Phase 7.2 B5 engagement isolation.
- **Resolution (8 IN / 6 Optional Types OUT):**
  - **8 IN (Frozen Type Registry):** `COMMENT_MENTION` (`NP-01`), `TASK_ASSIGNED` (`NP-05` + `NP-06`), `TASK_UNASSIGNED` (`NP-07`), `TASK_STATUS_CHANGED` (`NP-08`), `PROJECT_MEMBER_ADDED` (`NP-13`), `PROJECT_MEMBER_ROLE_UPDATED` (`NP-14`), `PROJECT_MEMBER_REMOVED` (`NP-15`), `PROJECT_ARCHIVED` (`NP-17`).
  - **6 Optional Types OUT:** `TASK_COMMENT` (`NP-02` — prevents high-frequency thread noise when `@mentions` exist), `TASK_DEPENDENCY_ADDED` / `TASK_DEPENDENCY_REMOVED` (`NP-11/12` — structural graph changes use `task.updated`), `PROJECT_UPDATED` (`NP-16` — minor metadata edits use `project.updated`, whereas lifecycle archival uses `NP-17`), `TEAM_MEMBER_ADDED` / `TEAM_MEMBER_REMOVED` (`NP-18/19` — teams remain audit-only per Phase 3 D4). Comment edits/deletes (`NP-03`), likes/bookmarks (`NP-04` per B5), task deletes (`NP-09`), and subtasks (`NP-10`) remain excluded.
- **Rationale:** Covers all actionable assignments, mentions, workflow transitions, project membership changes, and project archival without inbox fatigue or cross-module sprawl.
- **Consequences:** Optional target files (`dependency.service.ts`, `teams.service.ts`) remain untouched; type union strictly enforces the 8 frozen types.
- **Status:** `APPROVED`

### `DEC-803` — Comment Hook Transaction-Safe Refactor (`PendingNotificationEmit[]`)
- **Context:** `comments.service.ts:183-191` calls `noOpCommentNotificationHook` **inside** `prisma.$transaction`, whereas `CommentNotificationHook` (`comments.types.ts:94-96`) currently returns `Promise<void>`.
- **Evidence:** `comments.service.ts:183-220`; `comments.notifications.hook.ts:1-27`; `comments.mentions.parser.ts:48-63` (`D10`).
- **Resolution:** Refactor `comments.notifications.hook.ts` / `CommentNotificationHook` to return `Promise<PendingNotificationEmit[]>`, persist `COMMENT_MENTION` rows via `notificationsService.createInTransaction` inside `tx`, and invoke `emitPendingNotifications` in `comments.service.ts` strictly **after** `prisma.$transaction` commits (alongside `emitCommentCreated`). Keep `D10` `extractMentionHandles` unused at runtime (`mentions` UUID array stays authoritative).
- **Rationale:** Preserves `CA-12` transactional persistence while strictly guaranteeing zero phantom Socket.IO emissions on transaction rollback.
- **Consequences:** Non-breaking C6 updates to `comments.types.ts`, `comments.notifications.hook.ts`, and `comments.service.ts`; `CommentDTO` and Phase 7.2 B5 remain unchanged.
- **Status:** `APPROVED`

### `DEC-804` — `NotificationPreference` Not in SRS — Deferred / Zero Table
- **Context:** `docs/PHASE_7_DOD.md:179,206` erroneously claimed a `NotificationPreference` table existed and was deferred to Phase 8.
- **Evidence:** `prisma/schema.prisma` contains zero `NotificationPreference` model; `SRS v3.0` (`§4.9`, `§6.2`) defines zero preference tables or requirements.
- **Resolution:** Defer `NotificationPreference`; create zero preference tables, migrations, or preference filtering logic.
- **Rationale:** `SRS v3.0` is authoritative over historical DoDs.
- **Consequences:** All notifications generated for approved producers are delivered directly to active recipients.
- **Status:** `APPROVED`

### `DEC-805` — Frozen 13-Event Socket.IO Contract (`CA-07`)
- **Context:** Selecting Socket.IO event contract for notification delivery and read-state updates.
- **Evidence:** `shared/socket.contract.ts:53-67,188-198`; `src/realtime/bus-message.schema.ts:19-33`; `SRS §7.2` (`CA-07`).
- **Resolution:** Reuse Event #10 `notification.created` (`{ notificationId, type, payload }`) targeted exclusively to `user:${recipientId}`. Zero 14th event; read-state changes use REST responses only.
- **Rationale:** Enforces `CA-07` frozen 13-event catalog.
- **Consequences:** `shared/socket.contract.ts` and `src/realtime/bus-message.schema.ts` remain untouched.
- **Status:** `APPROVED`

### `DEC-806` — Offline Recovery = REST Only (`GET /api/v1/notifications?since=<ISO>&unreadOnly=true`)
- **Context:** `FR-NOTIF-04` (`MVP`) mandates notifications are *"not permanently lost when user is offline (persisted; replayed on reconnect)"*, while `FR-RT-11` (`Extended`) and `SRS §7.6` describe Socket.IO replay requests.
- **Evidence:** `SRS v3.0 §2.7, §4.7, §4.9, §7.6`; `FR-RT-08` (REST for retrieval/pagination/filtering); `src/realtime/gateway.ts:191-318` (no C2S replay listener).
- **Resolution:** Offline recovery uses PostgreSQL persistence + `GET /api/v1/notifications?since=<ISO-8601>&unreadOnly=true` (`ORDER BY created_at DESC, id DESC`, inclusive `>= since`, client deduplication by `notification.id`). Zero Socket.IO replay handler added in `gateway.ts` (`FR-RT-11` remains `Extended`).
- **Rationale:** Guarantees 100% notification recovery across disconnects and transient Redis Pub/Sub failures (`publisher.ts` returns `false`) without modifying `gateway.ts` or violating `FR-RT-08`.
- **Consequences:** `src/realtime/gateway.ts` requires zero Phase 8 modifications; C5 + C10 + C11 verify REST catch-up end-to-end.
- **Status:** `APPROVED`

### `DEC-807` — Cross-User Access -> `404 NOTIFICATION_NOT_FOUND` (No Admin Bypass)
- **Context:** User A calls `PATCH /api/v1/notifications/:id/read` with a UUID owned by User B (including when User A is `Administrator`).
- **Evidence:** `src/core/errors/codes.ts:72` (`NOTIFICATION_NOT_FOUND`); `comments.service.ts:264-266` scoped `404` pattern; `SRS Appendix B` personal inbox semantics.
- **Resolution:** Query/update strictly with `WHERE id = :id AND userId = req.user.id` and return `404 NOTIFICATION_NOT_FOUND` whenever absent or owned by another user. No `Administrator` bypass.
- **Rationale:** Prevents UUID existence enumeration (`NFR-PRIV-01`) while keeping single-scope inbox isolation atomic.
- **Consequences:** C10 asserts `404 NOTIFICATION_NOT_FOUND` for both non-existent UUIDs and cross-user UUIDs (including `Administrator` callers).
- **Status:** `APPROVED`

### `DEC-808` — Self-Suppression, Inactive-User Filter & Per-Recipient Deduplication
- **Context:** Preventing self-notifications, notifications to deactivated users, and duplicate alerts in batch or overlapping triggers.
- **Evidence:** `tasks.service.ts:249`, `comments.mentions.parser.ts:20-32`, `users.service.ts` deactivation (`isActive`).
- **Resolution:** Centrally in `notificationsService.createInTransaction`: drop `recipientId === actorId`, drop inactive users (`isActive === false`), and deduplicate by `(recipientId, type, dedupeKey)` within each call.
- **Rationale:** Eliminates self-noise, dead-account inbox accumulation, and duplicate fanout rows.
- **Consequences:** Guaranteed uniformly across C6, C7, and C8 producers and verified in C10 unit/API suites.
- **Status:** `APPROVED`

### `DEC-809` — BullMQ Repeatable Retention Job (`180 Days`, `NODE_ENV !== 'test'`)
- **Context:** `SRS §6.3` mandates 6-month notification retention. `bullmq@5.81.6` is installed with zero usages.
- **Evidence:** `SRS v3.0 §6.3`; `package.json:39`; `prisma/schema.prisma:272-273`.
- **Resolution:** Implement a daily BullMQ repeatable retention job (`notifications-retention`, `0 2 * * *` UTC, `attempts: 3`, exponential backoff) running bounded-batch deletions (`LIMIT 1000`) for rows with `createdAt < now - 180 days` (`180 * 86_400_000 ms`), guarded by `env.NODE_ENV !== 'test'` in `src/server.ts` and gracefully closed on shutdown. Defer standalone `@@index([createdAt])`.
- **Rationale:** Deterministic 180-day cutoff matches `BullMQ` operational model without calendar edge-case drift and ensures Vitest suites never spawn background Redis worker loops.
- **Consequences:** Implemented in C9 (`notifications.retention.ts` + `src/server.ts`), tested via unit/API retention calls in C10.
- **Status:** `APPROVED`

### `DEC-810` — Dedicated `src/infra/redis/bullmq.ts` (`maxRetriesPerRequest: null`)
- **Context:** BullMQ Workers require `maxRetriesPerRequest: null` for blocking Redis commands, whereas `src/infra/redis/client.ts` configures `maxRetriesPerRequest: 3` on `redis`, `redisPublisher`, `redisSubscriber`, and `redisJti`.
- **Evidence:** `src/infra/redis/client.ts:8-66`; `token.service.test.ts` fail-closed timeout expectations.
- **Resolution:** Add `src/infra/redis/bullmq.ts` providing dedicated BullMQ `ConnectionOptions` (`maxRetriesPerRequest: null`, `enableReadyCheck: false`) from `env.REDIS_*`. Keep `src/infra/redis/client.ts` and `redisJti` untouched.
- **Rationale:** Avoids breaking fail-closed JTI revocation checks and auth unit test timeouts.
- **Consequences:** Clean Redis isolation between session/JTI/PubSub clients and BullMQ worker connections.
- **Status:** `APPROVED`

### `DEC-811` — `tasksService.create` Notifies Initial `assigneeIds`
- **Context:** `tasksService.create` inserts `TaskAssignee` rows for `input.assigneeIds` inside `tx` while emitting `task.created` (not `task.assigned`).
- **Evidence:** `src/modules/tasks/tasks.service.ts:249-318`.
- **Resolution:** Persist `TASK_ASSIGNED` (`NP-05`) inside `tasksService.create`'s `tx` for each unique initial assignee (`!== ctx.actorId`) and emit `notification.created` post-commit.
- **Rationale:** Assignees must be notified whether assigned at task creation or later via `tasksService.assign`.
- **Consequences:** Preserves project-room `task.created` contract while delivering personal notifications in C7.
- **Status:** `APPROVED`

### `DEC-812` — Project Notifications Persist Inside `projects.service.ts` `tx`
- **Context:** `projects.controller.ts` emits `project.updated` and `membership.changed`, whereas `projects.service.ts` owns all `prisma.$transaction` blocks and no-op short-circuits.
- **Evidence:** `projects.controller.ts:149-322`; `projects.service.ts:434-763` (`line 709` role no-op check).
- **Resolution:** Persist `PROJECT_MEMBER_ADDED` (`NP-13`), `PROJECT_MEMBER_ROLE_UPDATED` (`NP-14`), `PROJECT_MEMBER_REMOVED` (`NP-15`), and `PROJECT_ARCHIVED` (`NP-17`) inside `projects.service.ts` `prisma.$transaction` blocks and emit `notification.created` post-commit from `projects.service.ts`. Keep `projects.controller.ts` untouched.
- **Rationale:** Guarantees `CA-12` transactional atomicity and honors the existing `updateMemberRole` no-op guard.
- **Consequences:** `projects.controller.ts` remains unmodified in C8.
- **Status:** `APPROVED`

### `DEC-813` — Rate-Limiting Middleware Deferred Codebase-Wide to Phase 13
- **Context:** `env.ts:80-89` validates `RATE_LIMIT_*`, `AppError.ts:80-84` defines `RateLimitExceededError`, and OpenAPI patches list `429`, yet no rate-limiter middleware is mounted in `src/app.ts` or `src/routes/v1.ts`.
- **Evidence:** `src/app.ts:1-84`; `src/routes/v1.ts:1-53`; `docs/PHASE_7_DOD.md:169-170,187`; `SRS §2.7` (`FR-API-10` = `Production`).
- **Resolution:** Keep rate-limiting middleware deferred codebase-wide to Production Hardening (Phase 13); do not add notifications-only rate-limit middleware in Phase 8.
- **Rationale:** Matches `SRS §2.7` phase apportioning and prevents asymmetric throttling across API v1 routes.
- **Consequences:** Recorded transparently in Phase 8 specs and DoD; zero rate-limiter code added in C1–C11.
- **Status:** `APPROVED (Deferred to Phase 13)`

### `DEC-814` — Workspace Discrepancies vs Prior Verification Report
- **Context:** Re-verification of actual workspace files vs `docs/PHASE_8_PRE_IMPLEMENTATION_VERIFICATION_REPORT.md`.
- **Evidence:**
  1. `node -v` is `v22.23.5` (matches `engines.node >= 22.0.0`, vs project brief Node 24 LTS).
  2. `npx tsc -v` resolves `typescript@5.9.3` (declared `^5.6.2` in `package.json:67`, vs prior report `5.6` label).
  3. `tsconfig.json:4-5` configures `"module": "ESNext"`, `"moduleResolution": "Bundler"` (vs prior report `line 33` `NodeNext`).
  4. `prisma/schema.prisma` has **17** models (vs prior report `line 87` `"16 models"` typo).
  5. Base OpenAPI JSON referenced in `openapi-{tasks,kanban}-patch.json` is absent from `public/assets/aistudio/`.
- **Resolution:** Document discrepancies in C0 deliverables without modifying `package.json`, `tsconfig.json`, or historical snapshot docs.
- **Status:** `APPROVED`
