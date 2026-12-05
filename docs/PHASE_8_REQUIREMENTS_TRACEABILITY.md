# Phase 8 Requirements Traceability Matrix (`SRS v3.0`)

**Document ID:** `PHASE_8_REQUIREMENTS_TRACEABILITY`  
**Phase:** Phase 8 — Notifications & Notification Delivery System  
**Chunk:** C0 — Repository Reconnaissance & Architecture Freeze  
**Status:** ALL TRACEABILITY STATUSES RESOLVED (Zero `Pending Approval` Entries)  
**Authoritative Source:** `public/assets/aistudio/SRS_3.0_CONSOLIDATED_BASELINE_e782668d_00a9f0e8.md` (`SRS v3.0`)

---

## 1. Frozen 8-Type Registry Alignment

`FR-NOTIF-01` implementation is strictly locked to the **8 frozen types** (`DEC-802`):
`COMMENT_MENTION`, `TASK_ASSIGNED`, `TASK_UNASSIGNED`, `TASK_STATUS_CHANGED`, `PROJECT_MEMBER_ADDED`, `PROJECT_MEMBER_ROLE_UPDATED`, `PROJECT_MEMBER_REMOVED`, `PROJECT_ARCHIVED`.

Optional candidates evaluated and excluded:
- `TASK_COMMENT` (`NP-02`) — **OUT per `DEC-802`** (prevents noisy comment fanout; explicit `@mentions` via `COMMENT_MENTION` cover targeted notifications).
- `TASK_DEPENDENCY_ADDED`, `TASK_DEPENDENCY_REMOVED` (`NP-11`, `NP-12`) — **OUT per `DEC-802`** (dependency graph edits propagate via `task.updated` project room events).
- `PROJECT_UPDATED` (`NP-16`) — **OUT per `DEC-802`** (routine field edits propagate via `project.updated` room events; lifecycle closure uses `PROJECT_ARCHIVED`).
- `TEAM_MEMBER_ADDED`, `TEAM_MEMBER_REMOVED` (`NP-18`, `NP-19`) — **OUT per `DEC-802`** (team membership remains audit-only per Phase 3 D4).
- Comment likes/bookmarks (`NP-04`) — **OUT per `DEC-802` & Phase 7.2 B5** (zero audit, zero realtime, zero notifications).

---

## 2. Functional, Architectural & Data Requirements Traceability

| SRS Requirement | Notification Type / API Capability | Planned Source Module(s) | Chunk(s) | Planned Tests | Acceptance Criteria | Status |
|---|---|---|---|---|---|---|
| `FR-NOTIF-01` (`MVP`, High) | 8 Frozen Types across 9 ops (`NP-01`, `NP-05`–`NP-08`, `NP-13`–`NP-15`, `NP-17`); 6 optional types OUT | `notifications.service.ts`, `comments.notifications.hook.ts`, `tasks.service.ts`, `projects.service.ts` | C4, C6, C7, C8 | `notifications.service.test.ts`, `notifications.api.test.ts`, `notifications.rt.test.ts`, `phase-8.smoke.ts` | Approved mutations generate persisted notifications for active non-actor recipients without duplicates; OUT ops generate 0 rows | **Confirmed (`DEC-802`, `DEC-811`, `DEC-812`)** |
| `FR-NOTIF-02` (`MVP`, High) | Persist notifications in PostgreSQL (`notifications` table) | `prisma/schema.prisma`, `notifications.repository.ts` | C1, C3, C4 | `notifications.api.test.ts` (DB persistence + rollback 0-row tests) | Every notification persists inside producer `prisma.$transaction`; rollback yields zero rows | **Confirmed (`DEC-801`)** |
| `FR-NOTIF-03` (`MVP`, High) | Real-time online delivery via Event #10 `notification.created` | `notifications.events.ts`, `publisher.ts`, `subscriber.ts`, `gateway.ts` | C4, C6–C8, C11 | `notifications.rt.test.ts` (`<= 200 ms`), `phase-8.smoke.ts` | Online recipients receive Event #10 in `user:${userId}` strictly post-commit | **Confirmed (`DEC-805`)** |
| `FR-NOTIF-04` (`MVP`, High) | Zero permanent loss offline; REST catch-up on reconnect | `GET /api/v1/notifications` (`?since=<ISO>&unreadOnly=true`) | C3, C4, C5, C10, C11 | `notifications.api.test.ts`, `notifications.rt.test.ts` (disconnect -> trigger -> REST catch-up) | Reconnecting client recovers 100% of missed/unread rows deterministically (`createdAt DESC, id DESC`) | **Confirmed (`DEC-806`)** |
| `FR-COMM-02` (`MVP`, High) | Comment `@mentions` generate `COMMENT_MENTION` | `comments.types.ts`, `comments.notifications.hook.ts`, `comments.service.ts` (`NP-01`) | C6 | `notifications.api.test.ts`, `notifications.rt.test.ts` | Validated mentions persist in `tx` & emit post-commit; author self-mention suppressed; Likes/Bookmarks 0 events | **Confirmed (`DEC-803`)** |
| `FR-RT-01` (`MVP`, High) | Synchronize notifications with task/comment/project flows | `notifications.events.ts`, `tasks.service.ts`, `projects.service.ts`, `comments.service.ts` | C4, C6–C8, C11 | `notifications.rt.test.ts` | `notification.created` coexists cleanly alongside room events | **Confirmed** |
| `FR-RT-05` (`MVP`, High) | Personal user room `user:{userId}` routing | `shared/socket.contract.ts`, `gateway.ts:191-192`, `notifications.events.ts` | C4, C11 | `notifications.rt.test.ts` (cross-user isolation) | Authenticated sockets auto-join `user:${userId}`; only target recipient receives Event #10 | **Confirmed** |
| `FR-RT-06` (`MVP`, High) | Redis Pub/Sub (`rt:events`) event distribution | `publisher.ts`, `subscriber.ts`, `notifications.events.ts` | C4, C10, C11 | `notifications.api.test.ts` (`rt:events`), `notifications.rt.test.ts` | Messages pass `RedisBusMessageSchema` validation and dispatch via Socket.IO | **Confirmed** |
| `FR-RT-11` (`Extended`, High) & `SRS §7.6` | Client reconnect replay semantics | REST catch-up (`?since=<ISO>`) in Phase 8; Socket.IO C2S replay remains `Extended` | C5, C11 | `notifications.rt.test.ts` | Documented per `DEC-806`; zero Socket.IO `gateway.ts` changes in Phase 8 | **Confirmed (`DEC-806` — REST Catch-Up; Socket Replay Deferred)** |
| `FR-API-01`–`09` (`MVP`/`Ext`) | Versioned `/api/v1/notifications*`, `{success,data,meta,error}`, pagination, `?unreadOnly&type&since` filters | `notifications.routes.ts`, `notifications.controller.ts`, `notifications.validation.ts`, `src/routes/v1.ts` | C2, C5 | `notifications.validation.test.ts`, `notifications.api.test.ts` | Static routes mounted before `/:id/read`; `unreadOnly: "false"` -> `false`; `.strict()` rejects unknown fields | **Confirmed** |
| `FR-API-10` (`Prod`, Medium) & `NFR-SEC-08` | Rate limiting (`100 req / 15 min`) | Global `src/app.ts` / `src/routes/v1.ts` (unmounted codebase-wide) | Deferred | `—` | Rate-limit gap documented accurately; zero per-module limiter added in Phase 8 | **Deferred to Phase 13 (`DEC-813`)** |
| `FR-API-11` (`Prod`, Medium) | OpenAPI 3.1 additive patch fragment | `docs/openapi-notifications-patch.json` | C11 | OpenAPI parity review | Documents all 4 endpoints, DTOs, filters, and error responses (`401`, `403`, `404`, `422`) | **Confirmed** |
| `CA-07` & `FR-SOCK-01..05` | Frozen 13-event catalog (`#10 notification.created`), JWT auth, room auth | `shared/socket.contract.ts`, `bus-message.schema.ts`, `gateway.ts` | C0–C11 | `contract.test.ts`, `notifications.rt.test.ts` | Zero 14th event; Event #10 `{ notificationId, type, payload }` untouched | **Confirmed (`DEC-805`)** |
| `CA-12` | Transactional atomicity (`prisma.$transaction`) | Producer `prisma.$transaction` blocks | C3, C4, C6–C8 | `notifications.api.test.ts` | Domain write, `AuditLog`, and `Notification` commit or roll back atomically | **Confirmed** |
| `SRS §6.2` | `notifications` table schema & indexes | `prisma/schema.prisma:262-275`, `notifications.repository.ts` | C1, C3 | `prisma validate`, `notifications.api.test.ts` | Reused verbatim with `TIMESTAMPTZ(6)` & `ON DELETE CASCADE`; zero `NotificationPreference` | **Confirmed (`DEC-801`, `DEC-804`)** |
| `SRS §6.3` | 6-month notification retention | `notifications.retention.ts`, `src/infra/redis/bullmq.ts`, `notifications.service.ts`, `server.ts` | C4, C9 | `notifications.service.test.ts`, `notifications.api.test.ts` | BullMQ repeatable job deletes rows `> 180 days` in bounded batches; `NODE_ENV !== 'test'` guarded; `redisJti` untouched | **Confirmed (`DEC-809`, `DEC-810`)** |
| `Appendix A` & `B` | Notifications actor scope = `All` authenticated roles | `notifications.routes.ts` (`authenticate`) | C5 | `notifications.api.test.ts` | All 4 global roles access own inbox; cross-user `:id` (even Admin) returns `404 NOTIFICATION_NOT_FOUND` | **Confirmed (`DEC-807`)** |

---

## 3. Security, RBAC, Privacy & Non-Functional Requirements Traceability (`SRS §5.1`)

| SRS Requirement | Design Mechanism | Planned Source Module(s) | Chunk(s) | Planned Tests | Acceptance Criteria | Status |
|---|---|---|---|---|---|---|
| `FR-RBAC-05`, `NFR-AUTH-01`, `NFR-PRIV-01` | Strict `userId = req.user.id` scoping; `404 NOTIFICATION_NOT_FOUND` on cross-user `:id`; no Admin bypass; no client `recipientId` | `notifications.routes.ts`, `notifications.repository.ts`, `notifications.service.ts` | C3–C5 | `notifications.api.test.ts`, `notifications.rt.test.ts` | Cross-user `PATCH /:id/read` returns `404`; `read-all` updates only caller's unread rows | **Confirmed (`DEC-807`)** |
| `NFR-SEC-03` | Strict Zod `.strict()` validation (`id` UUID, `page`, `limit`, `unreadOnly`, `type`, `since`) | `notifications.validation.ts` | C2 | `notifications.validation.test.ts`, `notifications.api.test.ts` | Invalid UUID, unknown query keys, unknown `type`, invalid `since`/`unreadOnly` return `422` | **Confirmed** |
| `NFR-SEC-07` | Secure HTTP headers (`Helmet`) | Inherited from `src/app.ts:16-29` | C5 | Inherited | All `/api/v1/notifications*` responses carry Helmet headers | **Confirmed** |
| `NFR-DATA-01`, `NFR-DATA-02` | FK cascade, `prisma.$transaction`, atomic idempotent `markRead` preserving original `readAt` | `notifications.repository.ts`, domain services | C3, C6–C8 | `notifications.service.test.ts`, `notifications.api.test.ts` | Repeated `PATCH /:id/read` preserves first `readAt`; rollback leaves 0 rows | **Confirmed** |
| `NFR-PERF-01`, `NFR-PERF-02` | Composite index coverage, pagination `limit <= 100`, compact payloads (`snippet <= 160`) | `notifications.repository.ts`, `notifications.events.ts` | C3, C4 | `notifications.api.test.ts`, `notifications.rt.test.ts` | Indexed inbox lookups; Socket.IO push latency `<= 200 ms` | **Confirmed** |
| `NFR-RECON-01` | Exponential backoff + REST `?since=<ISO>&unreadOnly=true` deduplicated sync | `notifications.routes.ts` | C5, C11 | `notifications.rt.test.ts` | Reconnecting client recovers missed notifications without duplicates | **Confirmed (`DEC-806`)** |
| `NFR-OPS-01`, `NFR-MAINT-01/02` | Barrel encapsulation (`index.ts`), Pino error/retention logging, OpenAPI 3.1 patch | `notifications.events.ts`, `notifications.retention.ts`, `index.ts`, `openapi-notifications-patch.json` | C4, C5, C9, C11 | `notifications.service.test.ts`, ESLint | Zero boundary violations; non-fatal Redis publish warnings logged | **Confirmed** |
| `NFR-TEST-01` | Unit, real PG + Redis API, Socket.IO RT, and smoke verification | `tests/{unit,api,realtime}/notifications*`, `scripts/smoke/phase-8.smoke.ts` | C10, C11 | `vitest`, `npm run smoke:phase-8` | `>= 80%` coverage on `src/modules/notifications/`; zero mocks/fakes/`.skip()` | **Confirmed** |
