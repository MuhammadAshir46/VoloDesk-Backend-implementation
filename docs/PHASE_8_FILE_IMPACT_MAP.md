# Phase 8 File Impact Map & Authoritative C0–C11 Plan

**Document ID:** `PHASE_8_FILE_IMPACT_MAP`  
**Phase:** Phase 8 — Notifications & Notification Delivery System  
**Chunk:** C0 — Repository Reconnaissance & Architecture Freeze  
**Status:** FROZEN IMPACT PLAN (All Optional OUT Files Removed per `DEC-802` / `DEC-806` / `DEC-809`)

---

## 1. Existing Files Modified in C1–C11

| File Path | Current State | Planned Change | Owning Chunk | Dependencies | Kind |
|---|---|---|---|---|---|
| `src/routes/v1.ts` | Holds `// Phase 8: /notifications` placeholder (`line 48`) | Import `notificationsRouter` via `../modules/notifications/index.js` and mount `v1Router.use('/notifications', notificationsRouter)` | **C5** | C4, C5 (`index.ts`) | Existing Modification |
| `src/modules/comments/comments.types.ts` | `CommentNotificationHook` returns `Promise<void>` (`lines 94-96`) | Update `CommentNotificationHook` return type to `Promise<PendingNotificationEmit[]>` (`DEC-803`) | **C6** | C4, `DEC-803` | Existing Modification |
| `src/modules/comments/comments.notifications.hook.ts` | `noOpCommentNotificationHook` empty stub (`lines 21-26`) | Persist `COMMENT_MENTION` (`NP-01`) via `notificationsService.createInTransaction` inside `tx` and return `PendingNotificationEmit[]` | **C6** | C4, C6 (`comments.types.ts`), `DEC-802`, `DEC-803` | Existing Modification |
| `src/modules/comments/comments.service.ts` | Invokes hook inside `tx` (`line 191`); emits `comment.created` (`line 212`) | Collect `pendingNotifications` from `tx` in `createComment`; invoke `emitPendingNotifications` post-commit after `emitCommentCreated` | **C6** | C4, C6 (`hook`), `DEC-803` | Existing Modification |
| `src/modules/tasks/tasks.service.ts` | Transactional CRUD/assign/status + post-commit `emitBestEffort` | Persist `TASK_ASSIGNED` (`create` initial assignees + `assign`), `TASK_UNASSIGNED` (`unassign`), `TASK_STATUS_CHANGED` (`updateStatus` + `update`) in `tx` + emit post-commit (`NP-05`–`NP-08`) | **C7** | C4, `DEC-802`, `DEC-811` | Existing Modification |
| `src/modules/projects/projects.service.ts` | Transactional `archive`, `addMember`, `removeMember`, `updateMemberRole` | Persist `PROJECT_MEMBER_ADDED` (`NP-13`), `PROJECT_MEMBER_ROLE_UPDATED` (`NP-14`), `PROJECT_MEMBER_REMOVED` (`NP-15`), `PROJECT_ARCHIVED` (`NP-17`) inside `tx` + emit post-commit (`DEC-812`) | **C8** | C4, `DEC-802`, `DEC-812` | Existing Modification |
| `src/server.ts` | Starts Express + Socket.IO gateway + graceful shutdown | Start BullMQ retention worker when `env.NODE_ENV !== 'test'` and close worker/queue/connection cleanly on shutdown (`DEC-809`) | **C9** | C9 (`retention.ts`), `DEC-809` | Existing Modification |
| `package.json` | Defines `smoke:phase-1`..`phase-7`; `bullmq` installed | Add `"smoke:phase-8": "tsx scripts/smoke/phase-8.smoke.ts"` | **C11** | C11 (`phase-8.smoke.ts`) | Existing Modification |

---

## 2. New Files Created in C1–C11

| File Path | Current State | Planned Change | Owning Chunk | Dependencies | Kind |
|---|---|---|---|---|---|
| `src/modules/notifications/notifications.types.ts` | Absent | Define frozen 8-type `NOTIFICATION_TYPES`, frozen payload shapes, `NotificationDTO`, `UnreadCountDTO`, `MarkAllReadResultDTO`, `PendingNotificationEmit` | **C2** | C1 | New File |
| `src/modules/notifications/notifications.validation.ts` | Absent | Define `.strict()` `NotificationIdParamSchema` (`id` UUID) and `ListNotificationsQuerySchema` (string `'true'\|'false'`, 8 frozen types, `since` ISO-8601) | **C2** | C2 (`types.ts`), `zod` | New File |
| `src/modules/notifications/notifications.mapper.ts` | Absent | Pure `toNotificationDTO` and `toNotificationListDTO` | **C2** | C2 (`types.ts`), `@prisma/client` | New File |
| `src/modules/notifications/notifications.repository.ts` | Absent | Pure Prisma persistence (`createManyNotifications`, `listByUser`, `countUnread`, `markReadAtomic`, `markAllRead`, `deleteOlderThanBatch`) | **C3** | C2, `prisma` | New File |
| `src/modules/notifications/notifications.events.ts` | Absent | Best-effort post-commit `emitNotificationCreated` & `emitPendingNotifications` publishing Event #10 to `userRoom(recipientId)` | **C4** | C2, `shared/socket.contract.ts`, `publisher.ts` | New File |
| `src/modules/notifications/notifications.service.ts` | Absent | `createInTransaction` (`DEC-808`), `listForUser`, `getUnreadCount`, `markAsRead` (`404 NOTIFICATION_NOT_FOUND`), `markAllAsRead`, `purgeExpiredNotifications` (`180 days`) | **C4** | C2, C3, `DEC-807`, `DEC-808` | New File |
| `src/modules/notifications/notifications.controller.ts` | Absent | Thin Express handlers (`list`, `unreadCount`, `markAllRead`, `markRead`) scoped to `req.user!.id` | **C5** | C2, C4, `sendSuccess`, `sendPaginated` | New File |
| `src/modules/notifications/notifications.routes.ts` | Absent | Authenticated Express router; `/unread-count` & `/read-all` mounted before `/:id/read` | **C5** | C2, C5 (`controller.ts`), `authenticate`, `validate` | New File |
| `src/modules/notifications/index.ts` | Absent | Public module barrel exporting `notificationsRouter`, `notificationsService`, `emitPendingNotifications`, types, retention lifecycle | **C5** | C2–C5 | New File |
| `src/infra/redis/bullmq.ts` | Absent | Dedicated BullMQ Redis connection options (`maxRetriesPerRequest: null`, `enableReadyCheck: false`) using `env.REDIS_*` (`DEC-810`) | **C9** | `env.ts`, `DEC-810` | New File |
| `src/modules/notifications/notifications.retention.ts` | Absent | BullMQ repeatable queue + worker (`0 2 * * *` UTC, `180 days`, `attempts: 3`, `NODE_ENV !== 'test'`) | **C9** | C4, C9 (`bullmq.ts`), `DEC-809`, `DEC-810` | New File |
| `tests/unit/notifications/notifications.validation.test.ts` | Absent | Unit tests for `.strict()` Zod schemas (`unreadOnly: "false"`, invalid UUID/since/type) | **C10** | C2 | New File |
| `tests/unit/notifications/notifications.mapper.test.ts` | Absent | Pure mapper & ISO-8601 unit tests | **C10** | C2 | New File |
| `tests/unit/notifications/notifications.service.test.ts` | Absent | Unit tests for self-suppression, inactive user filter, deduplication, idempotent `readAt`, 180-day batch purge | **C10** | C4 | New File |
| `tests/api/notifications.api.test.ts` | Absent | Real PG + Redis API integration tests (list, unread-count, read-all, read, cross-user `404`, Admin isolation, `?since=`, E2E NP-01/05/06/07/08/13/14/15/17 + rollbacks) | **C10** | C5–C9 | New File |
| `tests/realtime/notifications.rt.test.ts` | Absent | Real Express + Socket.IO + Redis `user:{id}` delivery (`<= 200 ms`), cross-user isolation, zero emit on 4xx/rollback/B5, REST reconnect catch-up | **C11** | C10 | New File |
| `scripts/smoke/phase-8.smoke.ts` | Absent | Live server Phase 8 E2E smoke test script | **C11** | C5–C9 | New File |
| `docs/openapi-notifications-patch.json` | Absent | Additive OpenAPI 3.1 contract fragment for `/api/v1/notifications/*` | **C11** | C5 | New File |
| `docs/PHASE_8_DOD.md` | Absent | Phase 8 closure & Definition of Done verification report | **C11** | C10, C11 | New File |

---

## 3. Frozen / Untouched Files (Strictly Unmodified in Phase 8)

- `prisma/schema.prisma`, `prisma/migrations/*` (`DEC-801` — zero schema changes; zero `NotificationPreference`)
- `shared/socket.contract.ts`, `src/realtime/bus-message.schema.ts` (`CA-07` — 13 frozen events)
- `src/realtime/gateway.ts` (`DEC-806` — REST-only offline recovery; no replay listener)
- `src/infra/redis/client.ts` (`DEC-810` — `redis`, `redisPublisher`, `redisSubscriber`, `redisJti` untouched)
- `src/modules/projects/projects.controller.ts` (`DEC-812`)
- `src/modules/tasks/dependencies/dependency.service.ts` (`DEC-802` — `NP-11/12` OUT)
- `src/modules/teams/teams.service.ts` (`DEC-802` — `NP-18/19` OUT)
- `src/modules/comments/{comments.controller.ts,comments.routes.ts,comments.validation.ts,comments.repository.ts,comments.mapper.ts,comments.events.ts,comments.mentions.parser.ts}`
- `src/app.ts` (`DEC-813` — rate-limit middleware deferred to Phase 13)

---

## 4. Authoritative C0–C11 Sequence & Revised LOC Budget

| Chunk | Scope | Exit Gate | Revised LOC Budget |
|---|---|---|---|
| **C0** | Architecture freeze, 14 DECs locked, 5 docs finalized | All §EXIT GATES pass; `typecheck`, `lint`, `prisma validate` exit `0` | 250 |
| **C1** | Schema VERIFICATION only (`DEC-801`). Zero migrations. | `prisma validate` PASS; confirm `Notification` model & 2 indexes match `SRS §6.2` | 150 |
| **C2** | `notifications.types.ts`, Zod `.strict()` validation, pure mapper | `tsc --noEmit` & `eslint` exit `0`; `unreadOnly: "false"` -> `false` | 400 |
| **C3** | `notifications.repository.ts`: `createMany`, `listByUser`, `countUnread`, `markReadAtomic`, `markAllRead`, `deleteOlderThanBatch` | Deterministic `(createdAt DESC, id DESC)`, bounded batch delete, atomic idempotent `markRead` | 550 |
| **C4** | Core service + post-commit emitter (`notifications.service.ts`, `notifications.events.ts`) | Self-suppression, inactive user filter, dedupe, post-commit Event #10 emit | 450 |
| **C5** | Controller, routes, barrel & `src/routes/v1.ts` mount | `/unread-count` & `/read-all` before `/:id/read`; cross-user -> `404 NOTIFICATION_NOT_FOUND` | 400 |
| **C6** | Comment hook (`NP-01`: `COMMENT_MENTION`) refactor per `DEC-803` | Mentions persist in `tx` & emit post-commit; rollback = 0 notifs; Likes/Bookmarks 0 events | 350 |
| **C7** | Tasks producers (`NP-05`–`NP-08`: initial assignees, assign, unassign, status) | All 4 task paths persist in `tx` & emit post-commit; no-ops / `409` -> 0 notifs | 300 |
| **C8** | Projects producers (`NP-13`–`NP-15` + `NP-17` `PROJECT_ARCHIVED`) | Persist inside `projects.service.ts` `tx`; emit post-commit; controller untouched | 350 |
| **C9** | BullMQ 180-day retention worker (`src/infra/redis/bullmq.ts`, `notifications.retention.ts`, `server.ts`) | `maxRetriesPerRequest: null`; 180 days; `NODE_ENV !== 'test'` guard; `redisJti` untouched | 350 |
| **C10** | Unit + real PostgreSQL & Redis API integration tests | `>= 80%` coverage on `src/modules/notifications/`; zero mocks/fakes/`.skip()` | 1,800 |
| **C11** | Realtime Socket.IO tests, `phase-8.smoke.ts`, `docs/openapi-notifications-patch.json`, `docs/PHASE_8_DOD.md` | `phase-8.smoke.ts` PASS; OpenAPI + DoD closed | 500 |
| **Total** | **C0–C11 Phase 8 Complete Scope** | **Full Phase 8 Exit** | **~5,850** |
