# PHASE 8 — PRE-IMPLEMENTATION VERIFICATION REPORT & ARCHITECTURE DISCOVERY

**Document ID:** PHASE-8-PRE-IMPL-VERIFICATION-001  
**Project:** Real-Time Team Project Management Platform with Predictive Insights (`fyp-pm-backend`)  
**Repository Root:** `/app/applet`  
**Inspection Date:** 2026-12-01  
**Scope:** Read-only pre-Phase 8 (Notifications) verification, architecture discovery, SRS compliance audit, and C0–C11 readiness assessment. Zero production, schema, migration, test, or existing documentation files were modified.  
**Authoritative Requirements Source:** `public/assets/aistudio/SRS_3.0_CONSOLIDATED_BASELINE_e782668d_00a9f0e8.md` `[E-001]`

---

## 1. Executive Summary

The repository (`fyp-pm-backend@1.0.0`) is a TypeScript 5.6 / Node.js ESM Express 4.21 modular monolith backed by Prisma 5.22 (PostgreSQL), Redis 7 (`ioredis`), Socket.IO 4.8, Zod, and Pino, with Phases 0–5, 5.2, 7, and 7.2 implemented `[E-002]` `[E-003]` `[E-004]`.

**Overall Phase 8 Readiness Verdict: CONDITIONAL GO (Ready for C0 Architecture Freeze & C1–C11 Implementation Planning)**, subject to resolving 6 design/architecture decisions and accounting for 4 codebase discrepancies uncovered during verification:

1. **Database Foundation Already Exists (With One False DoD Claim):** The `notifications` PostgreSQL table and both composite indexes (`notifications_user_id_created_at_idx`, `notifications_user_id_read_at_idx`) were already created in Phase 0 (`init` migration) `[E-005]` `[E-006]`. However, `docs/PHASE_7_DOD.md` incorrectly states that a `NotificationPreference` table also exists in `prisma/schema.prisma` `[E-007]`; no `NotificationPreference` model exists in Prisma, SQL migrations, or SRS v3.0 `[E-001]` `[E-005]`.
2. **Real-Time Contract & Personal Room Already Ready:** Event #10 of the frozen 13-event catalog in `shared/socket.contract.ts` is already `notification.created` (`{ notificationId, type, payload }`) `[E-008]`, and `src/realtime/gateway.ts` already auto-joins authenticated connections to personal room `user:${userId}` `[E-009]`. No 14th event is required or allowed under CA-07.
3. **Comment Notification Hook Runs Inside `prisma.$transaction`:** `comments.service.ts` invokes `noOpCommentNotificationHook` *inside* `prisma.$transaction` `[E-010]` `[E-011]`. Because the codebase invariant requires Redis/Socket.IO emission strictly *after* transaction commit, Phase 8 cannot safely emit `notification.created` directly inside `noOpCommentNotificationHook` without risking premature events on rollback `[E-011]` `[E-012]`.
4. **Offline Replay / Missed-Event Recovery Gap:** `SRS FR-NOTIF-04`, `FR-RT-11`, and `§7.6` mandate missed-event recovery/replay on reconnect `[E-001]`, yet `src/realtime/gateway.ts` has no reconnect replay handler and Redis Pub/Sub is fire-and-forget (`publishRealtime` returns `false` on failure without retry) `[E-009]` `[E-013]`. PostgreSQL persistence plus REST catch-up (`GET /api/v1/notifications`, `since`/cursor filtering) must cover missed notifications unless a Socket.IO replay mechanism is explicitly scoped `[E-001]` `[E-009]`.
5. **Security & Background Worker Gaps:** `RATE_LIMIT_WINDOW_MS` and `RATE_LIMIT_MAX` are validated in `env.ts` and `RateLimitExceededError` exists in `AppError.ts`, but **no Express rate-limiter middleware is mounted** `[E-014]` `[E-015]` `[E-016]`. `bullmq` (`^5.12.0`) is installed in `package.json`, but **zero BullMQ queues, workers, or retention jobs exist** in `src/` (impacting SRS §6.3 6-month notification retention) `[E-001]` `[E-002]`.
6. **Sandbox Verification Limitation:** PostgreSQL (`localhost:5432`) and Redis (`127.0.0.1:6379`) are unavailable in this cloud sandbox; `npm run typecheck`, `npm run lint`, `npx prisma validate` (with synthetic `DATABASE_URL`), and **405/405 non-infra unit tests across 21 files** pass, while DB/Redis unit tests (`cycle.test.ts`, `token.service.test.ts`), all API integration suites, all realtime suites, and all smoke scripts could not be executed locally `[E-017]` `[E-018]`.

---

## 2. Verified Repository Metadata and Tooling State

| Item | Verified State | Evidence |
|---|---|---|
| Workspace Root | `/app/applet` (not a `.git` repository in sandbox snapshot) | `[E-019]` |
| Backend Package | `fyp-pm-backend@1.0.0`, `"type": "module"`, `"engines": { "node": ">=22.0.0" }` | `[E-002]` |
| TypeScript Version & Mode | `typescript: ^5.6.2`, `strict: true`, `module: NodeNext`, `moduleResolution: NodeNext` (`tsconfig.json` / `package.json`) | `[E-002]` `[E-020]` |
| Runtime Dependencies | `express ^4.21.0`, `@prisma/client ^5.22.0`, `ioredis ^5.4.1`, `bullmq ^5.12.0`, `socket.io ^4.8.0`, `zod ^3.23.8`, `pino ^9.4.0`, `pino-http ^10.3.0`, `helmet ^7.1.0`, `cors ^2.8.5`, `bcryptjs ^2.4.3`, `jsonwebtoken ^9.0.2`, `dotenv ^16.4.5` | `[E-002]` |
| Test / Dev Dependencies | `vitest ^2.1.2`, `supertest ^7.0.0`, `socket.io-client ^4.8.0`, `tsx ^4.19.1`, `prisma ^5.22.0`, `eslint ^9.11.1`, `typescript-eslint ^8.8.0` | `[E-002]` |
| NPM Scripts | `dev`, `start`, `typecheck`, `build` (`tsc --noEmit`), `lint` (`eslint . --max-warnings 0`), `test`, `smoke:phase-1`..`phase-5`, `smoke:phase-5.2`, `smoke:phase-7`, `prisma:*` | `[E-002]` |
| Environment Files | `.env.example` present; `.env` absent in sandbox (requires explicit `DATABASE_URL` or fallback in `env.ts`) | `[E-014]` `[E-021]` |
| Source Modules (`src/modules/`) | `auth`, `users`, `teams`, `projects`, `tasks` (incl. `dependencies/`), `kanban`, `comments` (`notifications/` does **not** exist) | `[E-022]` |
| Frontend Companion (`frontend/`) | React 18 / Vite app (`volodesk-frontend`) present; `/inbox` renders `<ComingSoon badgeLabel="Backend Phase 8" />`; Header notification bell is a hardcoded `0` toast stub (`"No unread notifications"`) | `[E-023]` `[E-024]` `[E-025]` |

---

## 3. Requirements Source Authority and Conflicts Found

Per project authority rules, `public/assets/aistudio/SRS_3.0_CONSOLIDATED_BASELINE_e782668d_00a9f0e8.md` (`SRS v3.0`) overrides all supporting DoDs, OpenAPI fragments, and inline comments `[E-001]`.

### Verified Notification Requirements in SRS v3.0
- **FR-NOTIF-01 (High, MVP):** Generate notifications for relevant task/project events (`§4.9`) `[E-001]`.
- **FR-NOTIF-02 (High, MVP):** Persist notifications in PostgreSQL (`§4.9`) `[E-001]`.
- **FR-NOTIF-03 (High, MVP):** Deliver in real time when user is online (`§4.9`, Event #10 `notification.created` to `user:{userId}` in `§7.2`/`§7.3`) `[E-001]`.
- **FR-NOTIF-04 (High, MVP):** Not permanently lost when user is offline — persisted; replayed on reconnect (`§4.9`, `§7.6`, `FR-RT-11`, `NFR-RECON-01`) `[E-001]`.
- **FR-RT-01 / FR-RT-05 (High, MVP):** Synchronize notifications via personal `user:{userId}` room and Redis Pub/Sub (`§4.7`, `FR-RT-06`) `[E-001]`.
- **§6.2 `notifications` Schema:** `id (UUID PK)`, `user_id (UUID FK users.id ON DELETE CASCADE)`, `type (VARCHAR(50) NOT NULL)`, `payload (JSONB NOT NULL)`, `read_at (TIMESTAMP NULL)`, `created_at (TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`, plus `idx_notifications_user ON notifications(user_id, created_at)` `[E-001]`.
- **§6.3 Data Retention:** Notifications retained for **6 months** `[E-001]`.
- **Appendix A / B:** Notifications actor scope = **All** roles (Authenticated users manage their own inbox) `[E-001]`.

### Documented Conflicts & Spec Discrepancies Found

| # | Conflict / Discrepancy | Authoritative SRS v3.0 | Conflicting Artifact / Code | Impact on Phase 8 | Evidence |
|---|---|---|---|---|---|
| **C-01** | `NotificationPreference` table claim | Not in SRS v3.0 (`§6.2` lists 15 core entities; no preferences entity or FR) | `docs/PHASE_7_DOD.md:179,206` claims *"NotificationPreference tables already present in prisma/schema.prisma"* | False claim. Do NOT assume preference table exists; adding user preferences requires either a new migration (additive beyond SRS) or explicit deferral. | `[E-001]` `[E-005]` `[E-007]` |
| **C-02** | `membership.changed` scope (Team vs Project) | `SRS §7.2` Event #13 triggers on *"Project/team membership change"*, emitting to `project:{projectId}` | `teams.routes.ts:19-20` explicitly documents Phase 3 D4: team membership emits **NO** realtime events; only `projects.controller.ts` emits `membership.changed` | Phase 8 producers on team membership changes cannot piggyback on `membership.changed` without resolving room scoping (`project:` vs `user:`); team membership notifications must target `user:${userId}` (`notification.created`) if included. | `[E-001]` `[E-026]` `[E-027]` |
| **C-03** | Duplicate/divergent DoD snapshots | Authoritative workspace docs in `/docs/` | `public/assets/aistudio/PHASE_7_DOD_feef0609.md` is an older pre-7.2 snapshot (`2026-11-27`) whereas `/docs/PHASE_7_DOD.md` is the closed Phase 7 & 7.2 DoD (`2026-12-01`) | Do not treat `public/assets/aistudio/PHASE_7_DOD_feef0609.md` as current; `CommentLike` and `CommentBookmark` exist in `prisma/schema.prisma`. | `[E-005]` `[E-007]` `[E-028]` |
| **C-04** | Missing `docs/requirements/` & `docs/api/` paths | Prompt/DoDs reference `docs/requirements/` and `docs/api/openapi-*-patch.json` | Neither directory exists; SRS lives in `public/assets/aistudio/` and OpenAPI patches live directly in `docs/openapi-*.json` | Phase 8 OpenAPI patch should be created at `docs/openapi-notifications-patch.json` matching existing `docs/` convention. | `[E-029]` `[E-030]` |
| **C-05** | `tasks.controller.ts` vs `projects.controller.ts` realtime emission layer | `SRS §7.5`: REST -> PostgreSQL -> Redis Pub/Sub -> Socket.IO | `tasks.service.ts`, `dependency.service.ts`, `comments.events.ts` emit inside service post-commit; `projects.controller.ts` emits inside controller | Phase 8 notification triggers for project events (`project.updated`, `membership.changed`) should align carefully with `projects.service.ts` vs `projects.controller.ts` so DB notification persistence stays inside `prisma.$transaction`. | `[E-012]` `[E-026]` `[E-031]` |
| **C-06** | `notifications` `created_at` & `read_at` timestamp type | SRS `§6.2` writes `TIMESTAMP` | Phase 0 migration & Prisma use `TIMESTAMPTZ(6)` (`DateTime @db.Timestamptz(6)`) | Superior timezone safety; preserve `TIMESTAMPTZ(6)` in all queries/ISO-8601 DTOs. | `[E-001]` `[E-005]` `[E-006]` |

---

## 4. Runtime Entry Points and Middleware Stack

- **Server Entry (`src/server.ts`):** Calls `createApp()`, creates `http.Server`, binds `0.0.0.0:${env.PORT}` (`3000` default), calls `connectDatabase()`, initializes Socket.IO + Redis subscriber via `initSocketGateway(server)`, and registers `SIGTERM`/`SIGINT` graceful shutdown (`io.close`, `server.close`, `redis*` quit, `disconnectDatabase`) `[E-032]`.
- **Express Pipeline (`src/app.ts`):**
  1. `helmet(...)` security headers with CSP `connectSrc: ["'self'", 'ws:', 'wss:']` `[E-015]`.
  2. `cors(...)` using centralized `normalizeCorsOrigins` / `isOriginAllowed` (`allowWildcard: env.NODE_ENV !== 'production'`), `credentials: true`, exposed header `X-Correlation-ID` `[E-015]` `[E-033]`.
  3. `express.json({ limit: '10mb' })` + `express.urlencoded({ extended: true, limit: '10mb' })` `[E-015]`.
  4. `requestIdMiddleware` — validates UUID v1–5 in `X-Correlation-ID` / `X-Request-ID` or generates `crypto.randomUUID()`, attaches `req.correlationId`, echoes `X-Correlation-ID` `[E-034]`.
  5. Health endpoints: `/`, `/health`, `/api/v1/health` `[E-015]` `[E-035]`.
  6. API v1 prefix: `/api/v1` -> `v1Router` (`src/routes/v1.ts`) `[E-015]` `[E-036]`.
  7. `notFoundHandler` (`404 RESOURCE_NOT_FOUND`) + `errorHandler` `[E-015]` `[E-037]`.
- **Note on `v1Router` (`src/routes/v1.ts`):** Line 48 already holds `// Phase 8: /notifications` `[E-036]`. Notice `src/routes/v1.ts:4` uses path alias `@/modules/users/index.js` while all other imports use relative `../modules/.../*.js` paths `[E-036]`.

---

## 5. Database Schema, Migrations, and Seed State

- **Prisma Datasource & Models (`prisma/schema.prisma`):** PostgreSQL datasource, **16 models** total (`User`, `Role`, `Team`, `TeamMember`, `Project`, `ProjectMember`, `Task`, `TaskDependency`, `TaskAssignee`, `Comment`, `CommentMention`, `CommentLike`, `CommentBookmark`, `Attachment`, `Notification`, `AuditLog`, `RiskAssessment` — note: 17 `model` blocks counting `CommentLike` + `CommentBookmark` added in Phase 7.2) `[E-005]`.
- **Migrations (`prisma/migrations/`):** 4 sequential SQL migrations `[E-006]` `[E-038]`:
  1. `20261104154812_init`: Creates core tables including `notifications` (`lines 148–157`), composite indexes (`lines 257, 260`), and `CASCADE` FK to `users(id)` (`line 341`).
  2. `20261104155425_add_check_constraints_and_audit_trigger`: Adds SQL `CHECK` constraints across tables (notably **no CHECK constraint on `notifications.type`**), partial unique index for PIRAE, and `audit_logs_no_update` / `audit_logs_no_delete` triggers `[E-038]`.
  3. `20261112120000_phase_3_add_projects_end_date`: Adds `projects.end_date`.
  4. `20261201152500_add_comment_likes_bookmarks`: Adds `comment_likes` and `comment_bookmarks`.
- **`Notification` Model Exact Columns (`prisma/schema.prisma:262-275`)** `[E-005]`:
  - `id`: `String @id @default(uuid()) @db.Uuid` (note: generated by Prisma/Node UUID, no SQL `DEFAULT gen_random_uuid()` in `CREATE TABLE`)
  - `userId`: `String @map("user_id") @db.Uuid` -> `User @relation(onDelete: Cascade)`
  - `type`: `String @db.VarChar(50)`
  - `payload`: `Json @db.JsonB`
  - `readAt`: `DateTime? @map("read_at") @db.Timestamptz(6)`
  - `createdAt`: `DateTime @default(now()) @map("created_at") @db.Timestamptz(6)`
  - Indexes: `@@index([userId, createdAt])` and `@@index([userId, readAt])` (supports both chronological cursor/offset pagination + 6-month retention queries and fast `WHERE user_id = ? AND read_at IS NULL` unread counts/mark-all-read).
- **Seed Data (`prisma/seed.ts`):** Seeds 4 global roles (`Administrator`, `Project Manager`, `Team Member`, `Viewer`), 5 users (`admin@fyp.local`, `pm@fyp.local`, `dev1@fyp.local`, `dev2@fyp.local`, `viewer@fyp.local`), 1 team, 1 project (`pm` as `Manager`, `dev1`/`dev2` as `Contributor`, `viewer` as `Viewer`; `admin` intentionally non-member), 4 tasks, 1 dependency, 1 comment, and **0 notification rows** `[E-039]`.

---

## 6. Existing Notification Infrastructure and Stubs

A workspace-wide search across `src/`, `shared/`, `prisma/`, `tests/`, and `scripts/` confirms the exact notification artifacts already present `[E-040]`:
1. **Database Model & Indexes:** `prisma/schema.prisma:262-275` (`Notification`) `[E-005]`.
2. **Error Code:** `ERROR_CODES.NOTIFICATION_NOT_FOUND` (`src/core/errors/codes.ts:72`) `[E-041]`.
3. **Socket.IO Contract:** `REALTIME_EVENTS.NOTIFICATION_CREATED = 'notification.created'`, `NotificationCreatedData` (`{ notificationId: string; type: string; payload: Record<string, unknown> }`), `NotificationCreatedEnvelope`, and `userRoom(userId)` (`shared/socket.contract.ts:45, 63, 188-198, 294-297`) `[E-008]`.
4. **Socket.IO Gateway Auto-Join:** `src/realtime/gateway.ts:191-192` automatically joins `socket.join(userRoom(userId))` on handshake connect `[E-009]`.
5. **Comments Notification Hook Stub:** `src/modules/comments/comments.notifications.hook.ts:21-26` exports `noOpCommentNotificationHook` typed by `CommentNotificationHook` (`comments.types.ts:81-96`) `[E-010]` `[E-042]`. Called inside `comments.service.ts:183-191` `[E-011]`.
6. **Mention Handle Parser Stub:** `src/modules/comments/comments.mentions.parser.ts:48-63` (`extractMentionHandles`) — currently unused at runtime and has documented email false-positive (`PHASE_7_DOD.md` D10) `[E-043]`.
7. **Route Placeholder:** `src/routes/v1.ts:48` (`// Phase 8: /notifications`) `[E-036]`.
8. **Gateway/Smoke Verification Tests:** `tests/realtime/gateway.rt.test.ts:161-185`, `tests/unit/realtime/publisher.test.ts:28-39`, `scripts/smoke/phase-1.smoke.ts:203-231` already test `notification.created` delivery to `user:{userId}` via direct `publishRealtime(...)` calls `[E-044]` `[E-045]`.

**What Does NOT Exist Yet:** `src/modules/notifications/`, notification repository/service/controller/routes/DTOs/validators, `NotificationType` union/enum, deduplication/self-notification suppression rules, retention cleanup job, or any REST/realtime integration tests for real notification persistence.

---

## 7. Domain Modules and Potential Notification Producers

| Module / Event Source | Service / Controller Location | Transaction & Commit Pattern | Existing Realtime Emit | Notification Producer Candidate & Notes | Evidence |
|---|---|---|---|---|---|
| **Tasks (`create`)** | `src/modules/tasks/tasks.service.ts:231-318` | `prisma.$transaction` + inline `AuditLog` (`CREATE`) | `task.created` -> `project:${id}` post-commit | Initial `assigneeIds` assigned at creation; currently does **not** emit `task.assigned` (`user:${id}`), only `task.created`. Ideal candidate for `TASK_ASSIGNED` notifications to initial assignees (excluding `actorId`). | `[E-012]` |
| **Tasks (`update`)** | `src/modules/tasks/tasks.service.ts:333-419` | `prisma.$transaction` + `assertCanTransitionToDone` + inline `AuditLog` (`UPDATE`) | `task.updated` + optional `task.status_changed` post-commit | Status transitions (`TODO`/`IN_PROGRESS`/`DONE`), due date/priority changes -> notify task assignees (and/or project managers when `DONE`). | `[E-012]` |
| **Tasks (`updateStatus`)** | `src/modules/tasks/tasks.service.ts:483-542` | `prisma.$transaction` + `assertCanTransitionToDone` + inline `AuditLog` | `task.status_changed` post-commit | Kanban/status transitions -> notify assignees (excluding `actorId`). | `[E-012]` |
| **Tasks (`assign` / `unassign`)** | `src/modules/tasks/tasks.service.ts:556-684` | `prisma.$transaction` + inline `AuditLog` (`TaskAssignee`) | `task.assigned` -> `project:${id}` + `user:${userId}` post-commit | Direct `TASK_ASSIGNED` / `TASK_UNASSIGNED` notification to `userId` (suppress if `userId === ctx.actorId`). | `[E-012]` |
| **Tasks (`deleteTask` / subtasks)** | `src/modules/tasks/tasks.service.ts:430-466, 686-845` | `prisma.$transaction` + inline `AuditLog` | `task.deleted` / `task.updated` post-commit | Optional `TASK_DELETED` / subtask update notifications to assignees if desired in C8 matrix. | `[E-012]` |
| **Dependencies (`add` / `remove`)** | `src/modules/tasks/dependencies/dependency.service.ts:99-277` | `prisma.$transaction` + `isReachable` + inline `AuditLog` | `task.updated` -> `project:${id}` post-commit | Optional blocker added/removed notification to assignees of blocked task. | `[E-046]` |
| **Comments (`createComment`)** | `src/modules/comments/comments.service.ts:103-221` | `prisma.$transaction` + `noOpCommentNotificationHook` + inline `AuditLog` | `comment.created` -> `project:${id}` post-commit | Primary producer: `COMMENT_MENTION` for `mentionedUserIds` (excluding `authorId`); optional `TASK_COMMENT` for task assignees (deduplicated so a mentioned assignee gets mention priority, not double-notified). **Critical:** hook runs *inside* `tx`, so `notification.created` emit must occur *after* `prisma.$transaction` resolves! | `[E-011]` |
| **Comments (Likes / Bookmarks / Reference)** | `src/modules/comments/comments.service.ts:446-614` | Read or lightweight `tx` (B5 forbids audit/RT) | **ZERO** realtime events (Phase 7.2 B5 rule) | **Do NOT** generate notifications on likes/bookmarks without explicit approval — violates Phase 7.2 B5 (`zero realtime events`) or adds unexpected noise. | `[E-007]` `[E-011]` |
| **Projects (`update`, `archive`, `addMember`, `removeMember`, `updateMemberRole`)** | `src/modules/projects/projects.service.ts` + `projects.controller.ts` | Service owns `prisma.$transaction` + inline `AuditLog`; **Controller** calls `emitBestEffort` | `project.updated`, `membership.changed` emitted in controller | `PROJECT_MEMBER_ADDED` / `ROLE_UPDATED` / `REMOVED` -> notify target `userId` (and optionally `PROJECT_ARCHIVED` / `PROJECT_UPDATED` to members). **Watch out:** emitting `notification.created` must move/coordinate cleanly with `projects.service.ts` returning notification payloads or controller wiring. | `[E-026]` |
| **Teams (`addMember`, `removeMember`)** | `src/modules/teams/teams.service.ts:356-480` | `prisma.$transaction` + inline `AuditLog` | None (Phase 3 D4) | Optional `TEAM_MEMBER_ADDED` / `REMOVED` to `user:${userId}` (`notification.created`), since team membership has no project room. | `[E-027]` |
| **Auth / Users (`updateRole`, `updateStatus`, `changePassword`)** | `src/modules/auth/auth.service.ts`, `src/modules/users/users.service.ts` | `prisma.$transaction` + Redis session revocation | None | Security notifications optional/future; note `updateStatus(isActive: false)` deactivates user and revokes sessions (inactive users cannot connect via Socket.IO). | `[E-047]` `[E-048]` |

---

## 8. Socket.IO, Redis Pub/Sub, and Real-Time Event Contract

- **Frozen 13 Events (`shared/socket.contract.ts`):** Verified exact match to SRS `§7.2` `[E-001]` `[E-008]`:
  - Tasks (5): `task.created`, `task.updated`, `task.status_changed`, `task.assigned`, `task.deleted`
  - Comments (3): `comment.created`, `comment.updated`, `comment.deleted`
  - Projects (2): `project.updated`, `membership.changed`
  - Notifications (1): `notification.created` (`NotificationCreatedData = { notificationId, type, payload }`)
  - PIRAE (2 — Phase 12): `risk.detected`, `risk.updated`
- **Redis Clients (`src/infra/redis/client.ts`):** Uses 4 separate `ioredis` connections (`redis` DB 0, `redisPublisher` DB 0, `redisSubscriber` DB 0, `redisJti` DB 1) configured via split env vars (`REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_TLS`, `REDIS_DB`, `REDIS_JTI_DB` — no `REDIS_URL`) `[E-049]`.
- **Pub/Sub Bus (`publisher.ts` -> `rt:events` -> `subscriber.ts`):**
  - `publishRealtime(event, projectId, actorId, data, targetRooms)` validates non-empty `targetRooms`, builds `SocketEnvelopeBase` (`eventId: randomUUID()`, `timestamp: new Date().toISOString()`), publishes one Redis message `{ targetRoom, envelope }` per room `[E-013]`.
  - **Best-Effort Semantics:** `publishRealtime` catches Redis/JSON errors, logs `warn`, returns `false`, never throws `[E-013]`. No persistent outbox/retry queue exists `[E-013]`.
  - **Runtime Bus Validation (`bus-message.schema.ts`):** `RedisBusMessageSchema` uses `z.enum(...)` restricted to the exact 13 `REALTIME_EVENTS` values and validates every incoming `rt:events` message inside `subscriber.ts` (`handleBusMessage`) before calling `io.to(targetRoom).emit(envelope.event, envelope)` `[E-050]` `[E-051]`.
- **Gateway (`src/realtime/gateway.ts`):**
  - Handshake checks token (`socket.handshake.auth?.token` -> `authorization` header), delegates to `tokenService.verifyAccessToken`, enforces `safeIsAccessJtiBlacklisted` (fail-closed `AUTH_TOKEN_INVALID`), queries `prisma.user.findUnique` (`isActive === true` -> else `AUTH_ACCOUNT_INACTIVE`) `[E-009]`.
  - Auto-joins `user:${userId}` on connect `[E-009]`.
  - Handles `subscribe:project` (checks `Administrator` bypass or `projectMember` row -> `AUTHZ_NOT_PROJECT_MEMBER`) and `unsubscribe:project` `[E-009]`.
  - **No Replay Handler:** Zero `replay` / `sync` / missed-event listener exists in `gateway.ts` `[E-009]`.

---

## 9. Authentication, Authorization, and RBAC Boundaries

- **Middleware-First RBAC (`src/core/middleware/`):**
  1. `authenticate`: Bearer JWT (`HS256`) -> `tokenService.verifyAccessToken` -> `safeIsAccessJtiBlacklisted` (fail-closed `503 INFRA_REDIS_UNAVAILABLE` if Redis down!) -> DB `isActive` check -> sets `req.user` (`{ id, email, globalRole, jti, isActive }`) `[E-052]` `[E-053]`.
  2. `authorize(...roles)`: Explicit global-role allowlist (no implicit Admin bypass unless `'Administrator'` is included) -> `403 AUTHZ_FORBIDDEN` `[E-054]`.
  3. `requireProjectMember` / `requireProjectContributor` / `requireProjectManager`: Project-scoped membership & role gates (with `Administrator` bypass) -> `AUTHZ_NOT_PROJECT_MEMBER` or `AUTHZ_FORBIDDEN` `[E-055]`.
- **Notifications Ownership Model (Personal Resource):**
  - Notifications are strictly **recipient-scoped** (`notification.userId === req.user.id`), similar to `GET /comments/bookmarks` (B5 privacy) `[E-001]` `[E-007]`.
  - **Admin Privacy Rule Decision Needed:** Under SRS Appendix A, notifications apply to `"All"` roles (`"Administrator"`, `"Project Manager"`, `"Team Member"`, `"Viewer"`). Unlike project resources, Administrators MUST NOT read or mark-read another user's private notifications via `/api/v1/notifications`. Querying `WHERE id = :id AND userId = req.user.id` (or checking ownership and returning `404 NOTIFICATION_NOT_FOUND` vs `403 AUTHZ_FORBIDDEN`) must be standardized consistently in C0/C2.
- **Role-Based Event Filtering Consideration:** If notifications include project context (`taskId`, `projectId`), note that a user removed from a project or deactivated still owns historical rows until retention cleanup, or receives `403` when clicking through to the task if membership was revoked.

---

## 10. Audit Logging, Correlation IDs, Logging, and Error Handling

- **Audit Trail (`audit_logs`):**
  - PostgreSQL triggers (`audit_logs_no_update`, `audit_logs_no_delete`) enforce strict append-only immutability `[E-038]`. **Important test implication:** Hard-deleting a `User` with audit history is blocked or triggers `ON DELETE SET NULL`; tests follow `deleteTempUser` soft-delete fallback (`PHASE_2_DOD.md` L-01) `[E-056]`.
  - All existing mutations write `tx.auditLog.create(...)` inline inside `prisma.$transaction` using `req.correlationId` (`CA-12`) `[E-012]` `[E-040]`.
  - **Should notification read/generation be audited?** SRS `§4.7` / `§4.9` and Phase 7.2 B5 pattern do *not* require audit rows for notification reads (`read`/`read-all`) or automatic system fan-out rows; writing an audit row per notification would double write amplification on mutations. Document explicitly in C0 as **zero AuditLog writes for notification generation/reads** (the triggering domain mutation already writes its own `AuditLog` with the shared `correlationId`).
- **Error Envelope & Classes (`AppError.ts`, `responses/index.ts`, `errorHandler.ts`):**
  - `sendSuccess(res, data, statusCode = 200)` -> `{ success: true, data }` `[E-057]`.
  - `sendPaginated(res, data, meta, statusCode = 200)` -> `{ success: true, data, meta: { page, limit, total, totalPages } }` `[E-057]`.
  - `sendError(res, statusCode, code, message, details?)` -> `{ success: false, error: { code, message, details? } }` `[E-057]`.
  - `AppError` subclasses cover `ValidationError` (`422`), `BadRequestError` (`400`), `UnauthorizedError` (`401`), `ForbiddenError` (`403`), `NotFoundError` (`404`), `ConflictError` (`409`), `RateLimitExceededError` (`429`) `[E-016]`.
  - `ERROR_CODES.NOTIFICATION_NOT_FOUND` already exists (`codes.ts:72`) `[E-041]`.
- **Structured Logging (`src/core/logger/index.ts`):** Pino logger redacts auth headers, passwords, and tokens `[E-058]`. `req.correlationId` is passed into `errorHandler` logs and service contexts `[E-034]` `[E-037]`.

---

## 11. Queues, Background Workers, and Retention Mechanisms

- **BullMQ Installed But Unused:** `package.json` declares `"bullmq": "^5.12.0"` `[E-002]`, and Redis client `redis` (`DB 0`) exists `[E-049]`. However, grep across `src/` confirms **zero** imports of `bullmq`, **zero** `Queue` / `Worker` instances, and **zero** cron/scheduled jobs `[E-040]`.
- **BullMQ + `ioredis` Constraint (Important for C9):** BullMQ requires Redis `maxRetriesPerRequest: null` on worker/blocking connections. Notice `src/infra/redis/client.ts` defines shared `redis`, `redisPublisher`, `redisSubscriber`, `redisJti` without exposing a `maxRetriesPerRequest: null` factory yet (verify `client.ts` options before wiring BullMQ queues/workers in C9 or Phase 12).
- **6-Month Retention (`SRS §6.3`):** Notifications must be retained for 6 months (180 days / 6 calendar months) `[E-001]`. No automated purge job or `retention` script exists today.
- **Sync Transactional vs Async Worker Delivery:** Per `SRS FR-NOTIF-02/03/04`, persisting notifications inside the originating domain transaction (`prisma.$transaction`) guarantees zero notification loss on crash/offline without needing a separate async queue just to create rows; BullMQ (or scheduled cleanup) is best suited for **retention purging** and optional **async fan-out / retry** if decoupled.

---

## 12. Security Baseline Checks

| Control | SRS Ref | Current Repository State | Phase 8 Implication | Evidence |
|---|---|---|---|---|
| **Security Headers** | NFR-SEC-07 | `helmet` mounted in `src/app.ts:16-29` | Inherited automatically by `/api/v1/notifications`. | `[E-015]` |
| **CORS Policy** | NFR-SEC-05 | Shared `normalizeCorsOrigins` + `isOriginAllowed` in REST (`app.ts`) & Socket.IO (`gateway.ts`); production rejects `*` | Inherited automatically. | `[E-015]` `[E-033]` |
| **Rate Limiting** | NFR-SEC-08 | `RATE_LIMIT_WINDOW_MS` (`900000`) & `RATE_LIMIT_MAX` (`100`) parsed in `env.ts`; `RateLimitExceededError` in `AppError.ts`; **NO rate-limiter middleware mounted in `app.ts` or `v1.ts`** | Documented as Phase 13 backlog in `PHASE_7_DOD.md` Discovery 6. Phase 8 endpoints will not trigger 429 unless rate-limiting is explicitly added. | `[E-007]` `[E-014]` `[E-015]` |
| **Input Validation** | NFR-SEC-03 | Strict Zod `.strict()` schemas via `validate({ params, query, body })` -> `422 VALIDATION_ERROR` | All notification params (`:id` UUID), query filters (`page`, `limit`, `unreadOnly`, `type`, `since`), and future bodies must use `.strict()`. | `[E-016]` `[E-059]` |
| **Socket Auth & Active Check** | FR-RT-02/03 | Handshake checks JWT signature, expiry, Redis JTI blacklist (fail-closed), and PostgreSQL `isActive` | Prevents deactivated users from receiving `notification.created` over Socket.IO. | `[E-009]` |
| **IDOR / Data Scoping** | FR-RBAC-05 | Notifications have `userId` owner; must scope all `findMany`, `count`, `update` (`markRead`), `updateMany` (`markAllRead`) by `userId: req.user.id` | Never allow `PATCH /notifications/:id/read` to update another user's row. | `[E-005]` |
| **PII / Payload Minimization** | NFR-SEC-01 | Notification `payload` (`JsonB`) is pushed over Socket.IO and returned by REST | Avoid embedding sensitive PII (emails, tokens, passwords) or huge comment bodies inside `notifications.payload`; store concise excerpts/IDs (`taskId`, `projectId`, `commentId`, `actorId`, `title` / short preview). | `[E-005]` `[E-008]` |

---

## 13. Existing API Surface and Route Compatibility Analysis

- **Current `v1Router` Mounts (`src/routes/v1.ts`):** `[E-036]`
  - `/api/v1/health` (`healthRouter`)
  - `/api/v1/auth` (`authRouter`)
  - `/api/v1/users` (`usersRouter`)
  - `/api/v1/teams` (`teamsRouter`)
  - `/api/v1/projects` (`projectsRouter`, plus `/projects/:projectId/tasks`, `/projects/:projectId/kanban`)
  - `/api/v1/tasks/:taskId` (`tasksRouter`, `dependenciesRouter`, `commentsRouter`)
  - `/api/v1/comments` (`commentDirectRouter`: `GET /comments/bookmarks`, `GET /comments/:commentId/reference`)
  - Placeholder at line 48: `// Phase 8: /notifications`
- **Proposed Notification Routes Compatibility (`v1Router.use('/notifications', notificationsRouter)`):**
  - `GET /api/v1/notifications` — **Zero conflict.**
  - `GET /api/v1/notifications/unread-count` — **Zero conflict**, MUST be registered **before** any `GET /:id` route if one is added.
  - `PATCH /api/v1/notifications/read-all` — **Zero conflict**, MUST be registered **before** `PATCH /:id/read` so `"read-all"` is not captured by `/:id` (matching the exact route-ordering pattern used by `GET /comments/bookmarks` before `GET /comments/:commentId/reference` in `comments.routes.ts`).
  - `PATCH /api/v1/notifications/:id/read` — **Zero conflict**; validate `:id` as UUID via Zod (`422 VALIDATION_ERROR`).
- **OpenAPI Spec Conventions:** Existing patch fragments live in `docs/openapi-tasks-patch.json`, `docs/openapi-kanban-patch.json`, and `docs/openapi-comments-patch.json` (`openapi: 3.1.0`, `$comment`, `SuccessResponse`, `PaginationMeta`, standard `401`/`403`/`404`/`422` refs) `[E-030]`. Phase 8 should add `docs/openapi-notifications-patch.json` following this convention.

---

## 14. Existing Test Infrastructure and Suite Health

### Repository Test Inventory (Direct File & `it()` Count)
- **35 test files total (`tests/`):** 23 unit files (`tests/unit/`), 8 API integration files (`tests/api/`), 4 realtime integration files (`tests/realtime/`), plus 7 smoke scripts (`scripts/smoke/phase-1.smoke.ts`..`phase-7.smoke.ts`) `[E-060]` `[E-061]`.
- **Direct `it()` count across `*.test.ts` files (`875` in 34 standard `.test.ts` files + `5` in misnamed `env-production.test.ts.ts` = `880`):**
  - `tests/unit/` (`*.test.ts`): `433` `it()` cases across 22 files (`auth`: 65, `comments`: 51, `config`: 17, `dependencies`: 19, `kanban`: 33, `projects`: 54, `realtime`: 18, `tasks`: 109, `teams`: 42, `users`: 25) `[E-061]`. *(Note: matches `docs/PHASE_7_DOD.md` §12 count of `UNIT_ALL: 433` `[E-007]`.)*
  - **File-extension bug discovered:** `tests/unit/config/env-production.test.ts.ts` (5 `it()` tests) has a double `.ts.ts` suffix `[E-061]` `[E-062]`. Vitest only collects `*.test.ts`, so these 5 unit tests are silently skipped by `npm test` (Do not rename during this inspection; flag for C0/Phase 13 cleanup).
  - `tests/api/`: `404` `it()` cases across 8 files (`auth`: 41, `comments`: 84, `dependencies`: 36, `kanban`: 30, `projects`: 51, `tasks`: 73, `teams`: 42, `users`: 47) `[E-061]`.
  - `tests/realtime/`: `37` `it()` cases across 4 files (`comments`: 15, `dependencies`: 4, `gateway`: 10, `tasks`: 8) `[E-061]`. *(Sum `433 + 404 + 37 = 874` matches `PHASE_7_DOD.md:245` exact count!)*
- **Sandbox Execution Results (Measured 2026-12-01):**
  - `npm run typecheck` (`tsc --noEmit`): **PASS** (exit 0) `[E-017]`.
  - `npm run lint` (`eslint . --max-warnings 0`): **PASS** (exit 0, 0 warnings) `[E-017]`.
  - `npx prisma validate` (with `DATABASE_URL` supplied): **PASS** (`schema.prisma is valid`) `[E-063]`.
  - **21 non-infra unit test files:** **PASS — 405/405 tests** `[E-018]`.
  - **2 infra-dependent unit test files:**
    - `tests/unit/dependencies/cycle.test.ts`: **FAILED in `beforeAll` / 7 tests skipped** (`Can't reach database server at localhost:5432`) `[E-018]`.
    - `tests/unit/auth/token.service.test.ts` (21 tests): **TIMED OUT / FAILED** (`Reached the max retries per request limit` — Redis `127.0.0.1:6379` unreachable; process had to be cancelled) `[E-064]`.
  - **API (`404` tests), Realtime (`37` tests), and Smoke (`7` scripts):** **NOT EXECUTED** in sandbox due to missing PostgreSQL & Redis.

---

## 15. Phase 8 Readiness Gap Matrix

| Requirement / Capability | SRS / Spec Ref | Current State in Repo | Gap | Risk | Recommended Chunk Owner (C0–C11) |
|---|---|---|---|---|---|
| Notification types & domain taxonomy | `SRS §4.9`, `§6.2` | `type VARCHAR(50)` unvalidated in DB; no TS enum/union | Define canonical notification type constants, payload schemas, and recipient/dedup policy | **Medium** (payload drift with frontend Inbox) | **C0** (freeze) + **C2** (types) |
| Persistence schema & indexes | `SRS §6.2`, `§6.3` | `Notification` table + `(userId, createdAt)` + `(userId, readAt)` already exist; **no** `NotificationPreference` | Confirm no table creation needed; evaluate optional SQL `CHECK` on `type` or `(userId, readAt, createdAt)` index | **Low** | **C1** |
| Input validation & DTO mapping | `NFR-SEC-03` | None for notifications | Need strict Zod query/param schemas + pure `toNotificationDTO` mapper + `UnreadCountDTO` | **Low** | **C2** |
| Repository & query performance | `FR-NOTIF-02` | None | Need paginated inbox (`read` / `unread` / `type` / `since` filters), `unreadCount`, `markRead` (scoped), `markAllRead`, `createMany` (`tx` support) | **Low** | **C3** |
| Notification core service + post-commit RT emitter | `FR-NOTIF-01..03`, `CA-07` | `notification.created` contract & `userRoom` exist; no emitter or service | Need `notificationsService` (`list`, `getUnreadCount`, `markAsRead`, `markAllAsRead`, `createNotificationsInTx`, `emitCreatedPostCommit`) | **Medium** (must enforce strict post-commit emission) | **C4** |
| HTTP surface & `v1.ts` mount | `FR-RT-08`, `v1.ts:48` | `// Phase 8: /notifications` placeholder | Controller + router (`read-all` & `unread-count` before `/:id/read`) + barrel + `v1.ts` mount | **Low** | **C5** |
| Comment mention hook & post-commit coordination | `FR-COMM-02`, `FR-NOTIF-01` | `noOpCommentNotificationHook` runs *inside* `tx` in `comments.service.ts:183-191` | Replacing body alone can persist DB rows in `tx`, **but cannot safely emit RT post-commit** unless hook/service coordinates post-commit callback or return accumulator | **High** (premature RT on rollback if emitted in `tx`) | **C6** (or C4/C6) |
| Task / Project / Dependency producers | `FR-NOTIF-01` | `tasks.service.ts` (`create`/`update`/`status`/`assign`/`unassign`), `projects.service.ts` + `projects.controller.ts` | Wire `createNotificationsInTx` inside `prisma.$transaction` and `emitCreatedPostCommit` after commit; respect self-actor suppression & deduplication | **Medium** (`projects` emits in controller while `tasks` emits in service) | **C7–C8** |
| Reconnect missed-event recovery / offline sync | `FR-NOTIF-04`, `FR-RT-11`, `§7.6` | No gateway replay handler; Redis Pub/Sub is fire-and-forget | PostgreSQL persistence preserves offline notifications; support `since` ISO timestamp / unread catch-up on `GET /notifications` (and decide if WS replay event is deferred) | **Medium** (spec wording check) | **C0** (decision) + **C3/C4** |
| 6-month retention cleanup & BullMQ | `SRS §6.3` | `bullmq` installed; zero queues/workers/cron exist | Implement retention purge service/worker (BullMQ repeatable job or CLI/maintenance helper + Redis `maxRetriesPerRequest: null` connection) | **Medium** (lifecycle / testability) | **C9** |
| Unit, API, Realtime & Smoke tests + OpenAPI | `PHASE_7_DOD` parity | 0 notification module tests; `gateway.rt.test.ts` & `phase-1.smoke.ts` test fake `publishRealtime` only | Add unit tests (validation, mapper, recipient/dedup helpers), API tests, E2E Socket.IO `notification.created` RT tests, `phase-8.smoke.ts`, `docs/openapi-notifications-patch.json` | **Low** | **C10–C11** |

---

## 16. Architectural Constraints and Invariants for Phase 8

Every Phase 8 chunk (C0–C11) MUST preserve the following verified codebase invariants:

1. **ESM `.js` Extensions:** TypeScript `NodeNext` resolution requires explicit `.js` extensions on all relative imports (`import ... from './notifications.service.js'`) `[E-020]`.
2. **Zero `any` / Strict TypeScript / Zero Warnings ESLint:** `tsc --noEmit` and `eslint . --max-warnings 0` must both exit `0`; zero `any`, zero `@ts-ignore`, zero unsafe casts `[E-002]` `[E-007]`.
3. **Zero Mocks / Fakes / `.skip()` in Tests:** All integration, realtime, and smoke tests run against real PostgreSQL, Redis, Express (`createApp()`), and Socket.IO `[E-007]` `[E-044]`.
4. **Module Barrel Encapsulation:** Cross-module imports (from `tasks`, `comments`, `projects`, `v1.ts`) MUST import exclusively through `src/modules/notifications/index.ts`, never deep internal files `[E-065]`.
5. **Transaction-First + Post-Commit Realtime:** All DB mutations (plus any `AuditLog` writes) MUST execute inside `prisma.$transaction(async (tx) => ...)`. `publishRealtime` (`notification.created`) MUST run strictly **after** `prisma.$transaction` commits, wrapped in best-effort non-throwing `emitBestEffort` `[E-012]` `[E-013]`.
6. **13-Event Socket.IO Freeze (CA-07):** `shared/socket.contract.ts` and `RedisBusMessageSchema` freeze exactly 13 events. Phase 8 MUST reuse `REALTIME_EVENTS.NOTIFICATION_CREATED` (`'notification.created'`) with `NotificationCreatedData` (`{ notificationId, type, payload }`) sent to `[userRoom(recipientId)]` (`projectId = undefined` or optional projectId) `[E-008]` `[E-050]`.
7. **Standard HTTP Envelopes & Error Factory:** Use `sendSuccess` / `sendPaginated` (`src/core/responses/index.ts`), `AppError` subclasses (`src/core/errors/AppError.ts`), and `ERROR_CODES` (`src/core/errors/codes.ts`) `[E-016]` `[E-041]` `[E-057]`.
8. **Route Ordering in Express:** Static paths (`/unread-count`, `/read-all`) MUST be registered before parameterized `/:id/*` routes `[E-059]`.
9. **Express 4 Explicit `try { ... } catch (err) { next(err); }`:** All async controller handlers must forward rejected promises explicitly to `next(err)` `[E-026]`.
10. **Strict Zod `.strict()` Schemas:** All `params`, `query`, and `body` validators use `.strict()` to reject unknown fields with `422 VALIDATION_ERROR` `[E-059]`.

---

## 17. C0–C11 Chunk Alignment Recommendations

- **C0 — Architecture Freeze & Producer Matrix Lock:**
  - Lock the exact `NotificationType` values (`VARCHAR(50)`): e.g., `TASK_ASSIGNED`, `TASK_UNASSIGNED`, `TASK_STATUS_CHANGED`, `TASK_UPDATED`, `COMMENT_MENTION`, `PROJECT_MEMBER_ADDED`, `PROJECT_MEMBER_ROLE_UPDATED`, `PROJECT_MEMBER_REMOVED` (and optionally `TASK_COMMENT`, `TASK_DEPENDENCY_ADDED`).
  - Lock `NotificationCreatedData.payload` JSON shapes per type so `frontend` Phase 6 Inbox (`ComingSoon` replacement) has stable navigation IDs (`projectId`, `taskId`, `commentId`, `actorId`, `title`/`summary`).
  - Explicitly record `NotificationPreference` as **NOT in SRS / Deferred** (rebutting `PHASE_7_DOD.md:206`), and document offline recovery via `GET /api/v1/notifications` (`since` / `unreadOnly`).
- **C1 — Database & Schema Verification:**
  - Verify existing `notifications` table (`prisma/schema.prisma:262-275`) satisfies all requirements. **Do NOT recreate the table.** Only add a migration if C0 approves an optional SQL `CHECK` constraint on `type` or an additional index such as `@@index([userId, readAt, createdAt])` or `@@index([createdAt])` (useful for 6-month retention deletes across all users!).
- **C2 — Domain Types, Validation & Pure Mapper:**
  - `notifications.types.ts`, `notifications.validation.ts` (`notificationIdParamSchema`, `listNotificationsQuerySchema` with `page`, `limit`, `unreadOnly` strict string-to-boolean transform avoiding the `z.coerce.boolean` `"false" -> true` footgun seen in `users.schemas.ts`/`kanban.validation.ts`, `type`, `since`), and `notifications.mapper.ts` (`toNotificationDTO`, `toNotificationListDTO`).
- **C3 — Repository Layer (`notifications.repository.ts`):**
  - `DbClient = Prisma.TransactionClient | PrismaClient` pattern (`tx ?? prisma`).
  - Methods: `createMany(rows, tx)` (note: pre-generate UUIDs via `randomUUID()` before `createMany` so post-commit realtime events have exact `notificationId` values without an extra `SELECT` roundtrip!), `findByIdForUser`, `listByUser`, `countUnread`, `markReadForUser` (`updateMany` atomic `where: { id, userId, readAt: null }` plus `findByIdForUser` check to preserve idempotency and `404 NOTIFICATION_NOT_FOUND`), `markAllReadForUser`, `deleteOlderThan(cutoffDate, batchLimit)`.
- **C4 — Core Service & Post-Commit Realtime Emitter (`notifications.service.ts` + `notifications.events.ts`):**
  - Expose `createAndPrepareNotifications(inputs, tx)` (persists rows in `tx` + returns `PendingNotificationEmit[]`) AND `emitPendingNotifications(pending, actorId)` (runs post-commit via `publishRealtime('notification.created', projectId, actorId, { notificationId, type, payload }, [userRoom(userId)])`).
  - Implement self-actor suppression (`recipientId === actorId` skipped) and per-recipient deduplication (e.g., if user is both mentioned and assigned on a comment/task).
  - Inbox service methods: `listForUser`, `getUnreadCount`, `markAsRead` (idempotent if already read, preserving original `readAt`), `markAllAsRead` (returns `{ updatedCount }`).
- **C5 — Controller, Routes, Barrel & `v1.ts` Mount:**
  - `GET /api/v1/notifications`, `GET /api/v1/notifications/unread-count`, `PATCH /api/v1/notifications/read-all`, `PATCH /api/v1/notifications/:id/read`.
  - Auth chain: `authenticate` -> `authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer')` -> `validate(...)` -> controller.
  - Replace `// Phase 8: /notifications` in `src/routes/v1.ts:48` with `v1Router.use('/notifications', notificationsRouter)`.
- **C6 — Comments Hook Integration (`comments.notifications.hook.ts` + `comments.service.ts`):**
  - **Architectural Warning:** `comments.service.ts:183-191` awaits `noOpCommentNotificationHook(hookInput)` *inside* `prisma.$transaction` `[E-011]`. Because emitting Socket.IO events inside a transaction violates post-commit safety (rollback would leak phantom events), update `comments.service.ts` cleanly (or pass a transaction-scoped pending-emit collector / post-commit emit call right next to `emitCommentCreated` at line 212) so DB inserts stay inside `tx` and `emitPendingNotifications` runs strictly after `prisma.$transaction` commits.
  - Also keep `extractMentionHandles` D10 email regex fix scoped cleanly if handle-to-user resolution is enabled, otherwise keep client-supplied `mentions` UUIDs authoritative as documented in `PHASE_7_DOD.md` D10.
- **C7 — Task & Dependency Producer Wiring:**
  - Wire `tasks.service.ts` (`create` with initial `assigneeIds`, `assign`, `unassign`, `update`/`updateStatus` status transitions) inside existing `tx` blocks and emit post-commit alongside existing `emitBestEffort` calls.
  - Check `dependency.service.ts` (`add`/`remove`) if included in C0 producer matrix.
- **C8 — Project & Team Membership Producer Wiring:**
  - Coordinate `projects.service.ts` (owns `prisma.$transaction`) with `projects.controller.ts` (currently emits `project.updated` and `membership.changed`). Prefer returning `{ dto, pendingNotifications }` or keeping notification persistence in `projects.service.ts`'s `tx` and emitting `notification.created` strictly post-commit.
  - Verify whether `teams.service.ts` (`addMember`/`removeMember`) produces user-room notifications (`TEAM_MEMBER_ADDED` / `REMOVED`).
- **C9 — 6-Month Retention Worker (`bullmq`):**
  - Introduce dedicated BullMQ Redis connection options (`maxRetriesPerRequest: null`) in `src/infra/redis/` (leaving `redisJti` untouched), repeatable retention job (`notifications:retention`) deleting rows with `createdAt < now - 6 months` (180 days) in bounded batches, and graceful worker shutdown in `src/server.ts`.
  - Guard startup in tests (`NODE_ENV === 'test'`) so unit/API tests using `createApp()` do not spawn dangling background Redis worker loops!
- **C10 — Unit & API Integration Tests:**
  - Unit tests (`tests/unit/notifications/`): Zod schemas (incl. `unreadOnly: "false"` check), pure DTO mappers, self-suppression & deduplication logic.
  - API integration tests (`tests/api/notifications.api.test.ts`): list pagination/filters, unread count, mark single read (idempotent, `404` for other user's notification, `422` invalid UUID), mark all read, cross-user privacy isolation (even Admin cannot read another user's notifications), and E2E producer verification from comments (`POST /comments` with mentions) + tasks (`assign`/`status`) + projects (`addMember`) checking DB rows + Redis `rt:events` `notification.created`.
- **C11 — Realtime Socket.IO Tests, Smoke Script, OpenAPI & Phase 8 DoD:**
  - `tests/realtime/notifications.rt.test.ts`: full HTTP mutation -> PostgreSQL persistence -> Redis `rt:events` -> Socket.IO `user:{recipientId}` delivery (no room subscription required), cross-user room isolation, zero emission on validation/auth failures, and reconnect catch-up via `GET /api/v1/notifications`.
  - `scripts/smoke/phase-8.smoke.ts` + `smoke:phase-8` script in `package.json`.
  - `docs/openapi-notifications-patch.json` + `docs/PHASE_8_DOD.md`.

---

## 18. Verification Command Outputs

Executed read-only against `/app/applet` on 2026-12-01:

### 18.1 TypeScript & ESLint
```text
$ npm run typecheck && npm run lint
> fyp-pm-backend@1.0.0 typecheck
> tsc --noEmit

> fyp-pm-backend@1.0.0 lint
> eslint . --max-warnings 0
(Exit code: 0)
```

### 18.2 Prisma Schema Validation
```text
$ npx prisma validate
Error: Environment variable not found: DATABASE_URL. (P1012)  # .env absent in sandbox

$ DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy" npx prisma validate
Prisma schema loaded from prisma/schema.prisma
The schema at prisma/schema.prisma is valid 🚀
(Exit code: 0)
```

### 18.3 Non-Infrastructure Unit Tests
```text
$ npx vitest run tests/unit/comments/ tests/unit/kanban/ tests/unit/dependencies/ tests/unit/tasks/ tests/unit/projects/ tests/unit/teams/ tests/unit/users/ tests/unit/auth/auth.schemas.test.ts tests/unit/auth/password.service.test.ts tests/unit/config/ tests/unit/realtime/bus-message.schema.test.ts tests/unit/realtime/contract.test.ts tests/unit/realtime/publisher.test.ts tests/unit/realtime/subscriber.test.ts --reporter=dot

Test Files  1 failed | 21 passed (22)
     Tests  405 passed | 7 skipped (412)
```
- **Passed (21 files, 405 tests):** All pure unit suites (`comments/*`, `kanban/*`, `tasks/*`, `projects/*`, `teams/*`, `users/*`, `auth.schemas`, `password.service`, `cors-origins`, `dependency.validation`, `realtime/*`).
- **Failed/Skipped in Sandbox (infra missing):**
  - `tests/unit/dependencies/cycle.test.ts`: `PrismaClientInitializationError: Can't reach database server at localhost:5432` (7 tests skipped in `beforeAll`).
  - `tests/unit/auth/token.service.test.ts` (21 tests, run separately in `npx vitest run tests/unit/`): failed/hung on Redis `Reached the max retries per request limit` (`127.0.0.1:6379` unreachable).
  - `tests/unit/config/env-production.test.ts.ts` (5 tests): not collected by Vitest due to `.ts.ts` extension.
- **Not Executed (PostgreSQL + Redis Required):**
  - `tests/api/*.api.test.ts` (8 files, 404 tests)
  - `tests/realtime/*.rt.test.ts` (4 files, 37 tests)
  - `scripts/smoke/phase-*.smoke.ts` (7 scripts)

---

## 19. Complete Evidence Index

| ID | Artifact / Command | Lines / Scope | Key Verified Fact |
|---|---|---|---|
| `[E-001]` | `public/assets/aistudio/SRS_3.0_CONSOLIDATED_BASELINE_e782668d_00a9f0e8.md` | Lines 1–1348 (`§4.7`, `§4.9`, `§6.2`, `§6.3`, `§7.1–7.6`, `App A–H`) | Authoritative SRS v3.0 requirements (`FR-NOTIF-01..04`, `notifications` DDL, 6-mo retention, 13 frozen events, reconnect replay). |
| `[E-002]` | `package.json` | Lines 1–72 | Dependencies (`express`, `@prisma/client`, `bullmq ^5.12.0`, `ioredis`, `socket.io`, `zod`, `pino`) and scripts. |
| `[E-003]` | `src/app.ts` | Lines 1–84 | `createApp()` middleware pipeline (Helmet, CORS, JSON/urlencoded, `requestIdMiddleware`, health, `v1Router`, 404/error handlers). |
| `[E-004]` | `tsconfig.json` | Full file | Strict TypeScript ESM (`NodeNext`). |
| `[E-005]` | `prisma/schema.prisma` | Lines 1–322 (`262–275` `Notification`) | 16/17 models, `Notification` columns/indexes, zero `NotificationPreference` model. |
| `[E-006]` | `prisma/migrations/20261104154812_init/migration.sql` | Lines 148–157, 257, 260, 341 | `notifications` table, `user_id_created_at` & `user_id_read_at` indexes, `CASCADE` FK. |
| `[E-007]` | `docs/PHASE_7_DOD.md` | Lines 1–249 (`142–148`, `174–180`, `203–207`, `241–248`) | Phase 7 & 7.2 closure, B1–B5 rules, D10 email regex note, Discovery 6 rate-limit note, inaccurate `NotificationPreference` claim (`line 206`). |
| `[E-008]` | `shared/socket.contract.ts` | Lines 1–405 (`45`, `63`, `188–198`, `294–297`) | Frozen 13 events, `notification.created` payload `{ notificationId, type, payload }`, `userRoom()`. |
| `[E-009]` | `src/realtime/gateway.ts` | Lines 1–318 (`191–192`, `249`, `282`) | Handshake JWT + Redis JTI blacklist + DB `isActive`, auto-join `user:${userId}`, project subscription gate, no replay handler. |
| `[E-010]` | `src/modules/comments/comments.notifications.hook.ts` | Lines 1–27 | `noOpCommentNotificationHook` signature & Phase 8 JSDoc. |
| `[E-011]` | `src/modules/comments/comments.service.ts` | Lines 140–220 (`183–191`, `212`), `446–614` | Invokes hook inside `tx`; emits `comment.created` post-commit; likes/bookmarks emit zero RT/audit. |
| `[E-012]` | `src/modules/tasks/tasks.service.ts` | Lines 225–690 (`252`, `357`, `438`, `503`, `578`, `646`) | Service-layer `prisma.$transaction` + inline `AuditLog` + post-commit `emitBestEffort`. |
| `[E-013]` | `src/infra/redis/publisher.ts` | Lines 1–88 | `publishRealtime` to `rt:events`, catches errors and returns `false` without throwing or retrying. |
| `[E-014]` | `src/config/env.ts` | Lines 1–170 (`79–90`, `167–169`) | Zod env schema, `RATE_LIMIT_*` constants, `DATABASE_URL` dev fallback. |
| `[E-015]` | `src/app.ts` | Lines 16–81 | Helmet, CORS, `requestIdMiddleware`, `v1Router`; confirms no rate-limiter middleware mounted. |
| `[E-016]` | `src/core/errors/AppError.ts` | Lines 1–85 | `AppError` hierarchy including `BadRequestError`, `ConflictError(details)`, `RateLimitExceededError`. |
| `[E-017]` | Shell: `npm run typecheck && npm run lint` | Executed 2026-12-01 | Exit 0, zero TS/ESLint errors or warnings. |
| `[E-018]` | Shell: `npx vitest run ...` (22 unit files) | Executed 2026-12-01 | 21 files passed (405/405); `cycle.test.ts` skipped 7 due to no Postgres. |
| `[E-019]` | Shell: `git status -s` | Executed 2026-12-01 | Sandbox workspace is not a `.git` repo (`fatal: not a git repository`). |
| `[E-020]` | `tsconfig.json` | Full file | ESM `NodeNext` rules requiring `.js` extension imports. |
| `[E-021]` | Shell: `ls -la .env*` | Executed 2026-12-01 | Only `.env.example` exists on disk. |
| `[E-022]` | Shell: `ls -la src/modules/` | Executed 2026-12-01 | 7 existing modules (`auth`, `comments`, `kanban`, `projects`, `tasks`, `teams`, `users`). |
| `[E-023]` | `frontend/package.json` | Lines 1–51 | Companion React 18 / Vite app. |
| `[E-024]` | `frontend/src/routes.tsx` | Lines 103–113 | `/inbox` route renders `<ComingSoon badgeLabel="Backend Phase 8" />`. |
| `[E-025]` | `frontend/src/components/layout/Header.tsx` | Lines 95–97, 158–177 | Notification bell stub displaying hardcoded `0` and `toast.info('No unread notifications')`. |
| `[E-026]` | `src/modules/projects/projects.controller.ts` | Lines 1–341 (`149–322`) | Emits `project.updated` and `membership.changed` from controller after `projectsService` returns. |
| `[E-027]` | `src/modules/teams/teams.routes.ts` & `teams.service.ts` | `teams.routes.ts:19-20`, `teams.service.ts:356-480` | Team membership mutations write audit logs and intentionally emit zero realtime events. |
| `[E-028]` | `diff -u docs/PHASE_7_DOD.md public/assets/aistudio/PHASE_7_DOD_feef0609.md` | Executed 2026-12-01 | Confirms asset copy is older pre-7.2 snapshot. |
| `[E-029]` | `list_dir` `/docs`, `/public/assets/aistudio` | Executed 2026-12-01 | No `docs/requirements/` or `docs/api/` directory exists. |
| `[E-030]` | `docs/openapi-{comments,tasks,kanban}-patch.json` | Full files | OpenAPI 3.1 additive patch format conventions. |
| `[E-031]` | `src/modules/comments/comments.events.ts` | Full file | Post-commit best-effort comment event emitter helpers. |
| `[E-032]` | `src/server.ts` | Lines 1–49 | HTTP server startup, DB connect, Socket gateway init, graceful shutdown. |
| `[E-033]` | `src/config/cors-origins.ts` | Lines 1–77 | Shared REST/Socket CORS origin parser & validator. |
| `[E-034]` | `src/core/middleware/requestId.ts` | Lines 1–33 | `req.correlationId` UUID validation/generation and `X-Correlation-ID` response header. |
| `[E-035]` | `src/routes/health.ts` | Lines 1–46 | DB + Redis health probe (`200`/`503`). |
| `[E-036]` | `src/routes/v1.ts` | Lines 1–53 (`45–48`) | API v1 router mounts and `// Phase 8: /notifications` placeholder. |
| `[E-037]` | `src/core/middleware/errorHandler.ts` | Lines 1–45 | Global operational vs unhandled exception formatting + correlation ID logging. |
| `[E-038]` | `prisma/migrations/20261104155425_.../migration.sql` | Lines 1–68 (`54–67`) | SQL CHECK constraints and append-only `audit_logs` triggers. |
| `[E-039]` | `prisma/seed.ts` | Lines 1–248 | Seeded roles, 5 users, 1 team, 1 project, 4 tasks, 1 dep, 1 comment, 0 notifications. |
| `[E-040]` | Shell: `grep` across `src/` | Executed 2026-12-01 | Audited all `publishRealtime`, `emitBestEffort`, `auditLog.create`, and `bullmq` (0 hits) usage. |
| `[E-041]` | `src/core/errors/codes.ts` | Lines 1–90 (`72`) | Frozen `ERROR_CODES` including `NOTIFICATION_NOT_FOUND`. |
| `[E-042]` | `src/modules/comments/comments.types.ts` | Lines 77–96 | `CommentNotificationHookInput` & `CommentNotificationHook`. |
| `[E-043]` | `src/modules/comments/comments.mentions.parser.ts` | Lines 48–63 | `extractMentionHandles` stub with email false-positive (`D10`). |
| `[E-044]` | `tests/realtime/gateway.rt.test.ts`, `tests/realtime/tasks.rt.test.ts` | Full files | Real Express + Socket.IO + Redis `notification.created` personal-room and `task.assigned` tests. |
| `[E-045]` | `scripts/smoke/phase-1.smoke.ts`, `tests/unit/realtime/publisher.test.ts` | `phase-1.smoke.ts:203-231`, `publisher.test.ts:28-39` | Existing `notification.created` publish smoke/unit checks. |
| `[E-046]` | `src/modules/tasks/dependencies/dependency.service.ts` | Lines 99–277 | Transactional dependency add/remove + post-commit `task.updated`. |
| `[E-047]` | `src/modules/auth/auth.service.ts` | Lines 1–441 | Login, lockout, token rotation, logout, profile/password updates. |
| `[E-048]` | `src/modules/users/users.service.ts` | Lines 1–304 | Advisory lock admin mutations, session revocation on role/status change. |
| `[E-049]` | `src/infra/redis/client.ts` | Lines 1–74 | 4 `ioredis` clients using split `REDIS_*` env vars. |
| `[E-050]` | `src/realtime/bus-message.schema.ts` | Lines 1–49 | Zod schema strictly enforcing the 13 frozen `REALTIME_EVENTS`. |
| `[E-051]` | `src/infra/redis/subscriber.ts` | Lines 1–87 | `handleBusMessage` Zod validation & Socket.IO room dispatch. |
| `[E-052]` | `src/core/middleware/authenticate.ts` | Full file | Bearer JWT + fail-closed JTI blacklist + DB `isActive`. |
| `[E-053]` | `src/modules/auth/token.service.ts` | Lines 1–383 (`353–367`) | `verifyAccessToken`, Lua atomic refresh rotation, `safeIsAccessJtiBlacklisted`. |
| `[E-054]` | `src/core/middleware/authorize.ts` | Full file | Explicit global role allowlist check. |
| `[E-055]` | `src/core/middleware/requireProject*.ts` | Full files | Project membership, Contributor+, and Manager+ checks with Admin bypass. |
| `[E-056]` | `docs/PHASE_2_DOD.md` | Lines 122–128 | Soft-delete cleanup workaround due to append-only `audit_logs` trigger (`L-01`). |
| `[E-057]` | `src/core/responses/index.ts` | Lines 1–70 | `sendSuccess`, `sendPaginated`, `sendError` contracts. |
| `[E-058]` | `src/core/logger/index.ts` | Lines 1–22 | Pino redaction config. |
| `[E-059]` | `src/modules/comments/comments.validation.ts` & `comments.routes.ts` | Full files | `.strict()` Zod patterns and static-before-param route ordering. |
| `[E-060]` | Shell: `find tests scripts -type f` | Executed 2026-12-01 | Full inventory of 35 test files + 7 smoke scripts. |
| `[E-061]` | Shell: `grep -c 'it('` per test file | Executed 2026-12-01 | Verified `433` unit + `404` API + `37` RT = `874` tests (`+5` in `.ts.ts`). |
| `[E-062]` | `tests/unit/config/env-production.test.ts.ts` | Lines 1–69 | Double `.ts.ts` filename causing Vitest to skip 5 env security tests. |
| `[E-063]` | Shell: `DATABASE_URL=... npx prisma validate` | Executed 2026-12-01 | Exit 0 schema validation. |
| `[E-064]` | Shell: `npx vitest run tests/unit/ --reporter=verbose` | Executed 2026-12-01 | Confirmed `token.service.test.ts` fails on Redis `maxRetriesPerRequest` in sandbox. |
| `[E-065]` | `src/modules/*/index.ts` | All 7 barrels | Cross-module barrel encapsulation convention. |

---

## 20. Open Questions / Decisions Required Before C0

1. **Exact Producer Event Matrix:** Which domain actions generate persistent `Notification` rows in Phase 8?
   - Mandatory core candidates: `COMMENT_MENTION` (`createComment`), `TASK_ASSIGNED` (`assign` and initial `assigneeIds` in `create`), `TASK_UNASSIGNED` (`unassign`), `TASK_STATUS_CHANGED` (`update` / `updateStatus`), `PROJECT_MEMBER_ADDED` / `PROJECT_MEMBER_ROLE_UPDATED` / `PROJECT_MEMBER_REMOVED`.
   - Optional candidates to explicitly confirm IN or OUT: `TASK_COMMENT` (notify assignees on new comment even if not `@mentioned`), `TASK_DEPENDENCY_ADDED` / `REMOVED`, `TEAM_MEMBER_ADDED` / `REMOVED`, `PROJECT_UPDATED` / `PROJECT_ARCHIVED`.
2. **Comment Hook Refactor Scope (`comments.service.ts`):** Approve refactoring `comments.service.ts` `createComment` cleanly so `notification.created` emits **post-commit** (e.g., hook returns pending emit payloads inside `tx` and `comments.service.ts` emits after `prisma.$transaction`), rather than emitting inside `noOpCommentNotificationHook` before commit.
3. **Offline Missed-Event Recovery Mechanism (`FR-NOTIF-04` / `FR-RT-11`):** Confirm whether REST catch-up (`GET /api/v1/notifications?unreadOnly=true` or `?since=<ISO8601>`) satisfies Phase 8 offline recovery alongside PostgreSQL persistence, or whether a Socket.IO `replay` listener is also required in `gateway.ts` (note: `shared/socket.contract.ts` has no client->server `replay` event typed yet).
4. **`NotificationPreference` Scope:** Confirm `NotificationPreference` is **deferred / out-of-scope** for Phase 8 (correcting `docs/PHASE_7_DOD.md:206`), since SRS v3.0 contains zero preference tables or requirements.
5. **Other-User Notification Access HTTP Status:** When User A requests `PATCH /api/v1/notifications/:id/read` for a UUID belonging to User B, return **`404 NOTIFICATION_NOT_FOUND`** (anti-enumeration, recommended) or `403 AUTHZ_FORBIDDEN`?
6. **Retention Execution Model (`SRS §6.3`):** Confirm whether 6-month retention (`createdAt < now - 6 months`) runs via an in-process **BullMQ repeatable job** (guarded against `NODE_ENV=test`), a **standalone CLI/maintenance worker script**, or both.

---

## 21. Sign-Off Readiness Verdict

- **Verdict:** **READY FOR C0 SPECIFICATION & PHASE 8 IMPLEMENTATION** (Read-only pre-implementation audit complete).
- **Blockers Found:** None architectural; 6 product/contract decisions (§20) and 1 transaction-hook timing constraint (`comments.service.ts`) must be locked in **C0** before writing C1–C11 code.
- **No Unintended Side Effects:** Zero source, schema, migration, test, or config files were altered during this assessment; `docs/PHASE_8_PRE_IMPLEMENTATION_VERIFICATION_REPORT.md` is the sole created file.

---

## 22. Explicit Limitations and Unverified Areas

1. **No Live PostgreSQL or Redis in Cloud Sandbox:** `localhost:5432` and `127.0.0.1:6379` are unreachable. Consequently:
   - Prisma migration status against a live database (`npx prisma migrate status`) and `prisma/seed.ts` execution were **not verified** in this environment.
   - `tests/unit/dependencies/cycle.test.ts` (7 tests), `tests/unit/auth/token.service.test.ts` (21 tests), all `tests/api/*.api.test.ts` (8 files, 404 tests), all `tests/realtime/*.rt.test.ts` (4 files, 37 tests), and all `scripts/smoke/phase-*.smoke.ts` (7 scripts) remain **UNVERIFIED in sandbox** and must be executed in the local Docker environment (`Postgres + Redis`).
2. **Frontend Build & Runtime Unverified:** `frontend/node_modules`, `frontend/vite.config.ts`, and `frontend/index.html` are absent from this sandbox snapshot (`PHASE_5_FRONTEND_DOD.md` §1); `frontend` typecheck/build and Socket.IO client wiring were assessed via static file inspection only.
3. **No Git History in Snapshot:** `/app/applet` has no `.git` directory `[E-019]`; commit history, tags (`phase-5-closed`, `phase-7-closed`), and branch diffs could not be inspected.
4. **Silent Test Filename Anomaly:** `tests/unit/config/env-production.test.ts.ts` (5 tests) is excluded by Vitest's `*.test.ts` glob and was not executed as part of the Vitest run.
5. **Runtime `rate-limit` Absent:** OpenAPI patch fragments declare `429 RateLimited` responses and `env.ts` configures `RATE_LIMIT_*`, but runtime enforcement is unverified because no rate-limiter middleware is wired in `src/app.ts` or `src/routes/v1.ts`.
