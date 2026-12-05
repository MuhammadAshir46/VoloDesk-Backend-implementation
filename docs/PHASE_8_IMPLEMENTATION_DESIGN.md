# Phase 8 Implementation Design — Notifications & Notification Delivery System (Master Index)

**Document ID:** `PHASE_8_IMPLEMENTATION_DESIGN`  
**Phase:** Phase 8 — Notifications & Notification Delivery System  
**Chunk:** C0 — Repository Reconnaissance & Architecture Freeze  
**Status:** FROZEN SPECIFICATION (All 14 `DEC-801`–`DEC-814` Resolved & Approved)  
**Authoritative Requirements Source:** `public/assets/aistudio/SRS_3.0_CONSOLIDATED_BASELINE_e782668d_00a9f0e8.md` (`SRS v3.0`)

---

## 1. Purpose & Document Hierarchy

This document is the master architectural specification and index for Phase 8 (`Notifications & Notification Delivery System`) of `fyp-pm-backend`. In case of conflict, **SRS v3.0** supersedes all supporting documents.

### Phase 8 C0 Deliverable Set (`/docs/`)
1. **`docs/PHASE_8_IMPLEMENTATION_DESIGN.md`** *(this document)* — Master architecture index, frozen contracts, 8-type registry, frozen payload shapes, revised C0–C11 sequence, LOC budget, and C0 -> C1 exit gate checklist.
2. **`docs/PHASE_8_PRODUCER_EVENT_MATRIX.md`** — Resolution of all 19 evaluated domain operations (`NP-01`–`NP-19`: 9 approved producer operations across the 8 frozen types, 10 excluded operations with `DEC-802` / B5 reasons).
3. **`docs/PHASE_8_FILE_IMPACT_MAP.md`** — Authoritative C1–C11 file-by-file creation/modification plan, chunk sequence, and revised LOC budget (`~5,850` LOC).
4. **`docs/PHASE_8_DECISION_LOG.md`** — All 14 architectural & product decisions (`DEC-801`–`DEC-814`) locked as `APPROVED` (zero `PENDING APPROVAL` items).
5. **`docs/PHASE_8_REQUIREMENTS_TRACEABILITY.md`** — Complete `SRS v3.0` -> capability -> module -> chunk -> test -> status traceability matrix.
6. **`docs/PHASE_8_PRE_IMPLEMENTATION_VERIFICATION_REPORT.md`** *(Read-Only Historical Snapshot)* — Pre-C0 reconnaissance baseline; preserved untouched.

---

## 2. Reverified Repository State & Drift Record (`DEC-814`)

Direct read-only inspection of the repository confirmed the foundation and identified the following factual drift against `PHASE_8_PRE_IMPLEMENTATION_VERIFICATION_REPORT.md`:
- **Node.js & TypeScript:** Sandbox runs `node v22.23.5` (satisfying `package.json:7` `engines.node >= 22.0.0`, vs project brief Node 24 LTS). `package.json:67` declares `"typescript": "^5.6.2"`, whereas `node_modules` resolves **`typescript@5.9.3`** (`npx tsc -v`).
- **`tsconfig.json` Module Settings:** `tsconfig.json:4-5` configures `"module": "ESNext"`, `"moduleResolution": "Bundler"` (correcting the prior report `line 33` claim of `NodeNext`), while all relative imports use `.js` extensions for ESM/`tsx` runtime compliance.
- **Database Model Count & Foundation:** `prisma/schema.prisma` contains **17** models (prior report `line 87` wrote `16`). `Notification` (`lines 262-275`) and `prisma/migrations/20261104154812_init/migration.sql` (`lines 148-157, 257, 260, 341`) already provide `notifications`, `(user_id, created_at)`, `(user_id, read_at)`, `TIMESTAMPTZ(6)`, and `ON DELETE CASCADE` on `users(id)`. Zero `NotificationPreference` model exists.
- **Realtime & Error Contracts:** `shared/socket.contract.ts:53-67,188-198` freezes 13 events including Event #10 `notification.created` and `userRoom(userId)`. `src/realtime/gateway.ts:191-192` auto-joins `user:${userId}` with no replay handler. `src/infra/redis/client.ts` exposes 4 `ioredis` clients (`redis`, `redisPublisher`, `redisSubscriber`, `redisJti`) with `maxRetriesPerRequest: 3`. `src/core/errors/codes.ts:72` already defines `NOTIFICATION_NOT_FOUND`. `src/routes/v1.ts:48` reserves `// Phase 8: /notifications`.
- **BullMQ & Tests:** `bullmq@5.81.6` is installed (`package.json:39`) with zero `src/` usages; `smoke:phase-8` is absent from `package.json`. `tests/unit/`, `tests/api/` (8 files), and `tests/realtime/` (4 files) contain zero `notifications.*` test files.

---

## 3. Frozen Contracts List

1. **Persistence Contract (`DEC-801`, `SRS §6.2`):** Reuse existing `notifications` table (`id`, `user_id`, `type VARCHAR(50)`, `payload JSONB`, `read_at TIMESTAMPTZ(6)`, `created_at TIMESTAMPTZ(6)`). Zero schema edits, zero migrations, zero `NotificationPreference` (`DEC-804`).
2. **Real-Time Wire Contract (`DEC-805`, `CA-07`):** Strictly 13 frozen events in `shared/socket.contract.ts`. Phase 8 pushes use Event #10 `REALTIME_EVENTS.NOTIFICATION_CREATED` (`"notification.created"`) with `{ notificationId, type, payload }` delivered to `userRoom(recipientId)` (`user:${recipientId}`) via `publishRealtime` (`rt:events`). Zero 14th event.
3. **Transaction & Post-Commit Invariant (`DEC-803`, `DEC-812`, `CA-12`):** All `Notification` DB inserts execute inside the originating domain service's `prisma.$transaction`. Socket.IO emissions execute strictly **after** commit via best-effort `emitPendingNotifications`. Rollbacks produce zero DB rows and zero events.
4. **Recipient & Suppression Invariant (`DEC-808`):** Server-side recipient resolution only; suppress `recipientId === actorId`; filter inactive users (`isActive === false`); deduplicate per `(recipientId, type, dedupeKey)` within each operation.
5. **REST API Contract (`/api/v1/notifications`, `DEC-806`, `DEC-807`):**
   - Mounted in `src/routes/v1.ts` behind `authenticate`; open to all 4 global roles strictly for `req.user.id` (zero Admin cross-user access).
   - Static routes registered before parameterized routes:
     1. `GET /api/v1/notifications` (`page`, `limit <= 100`, `unreadOnly: 'true'|'false'`, `type` in 8 frozen types, `since` ISO-8601 `>=`, ordered `createdAt DESC, id DESC`)
     2. `GET /api/v1/notifications/unread-count` (`{ unreadCount }`)
     3. `PATCH /api/v1/notifications/read-all` (updates only caller's `readAt IS NULL` rows; `{ updatedCount, readAt }`)
     4. `PATCH /api/v1/notifications/:id/read` (atomic `updateMany(readAt: null)` + `findFirst`; preserves original `readAt`; cross-user or missing `:id` -> `404 NOTIFICATION_NOT_FOUND`)
   - Envelopes: `sendSuccess`, `sendPaginated`, `sendError`; strict Zod `.strict()` validation (`422 VALIDATION_ERROR`).
6. **Offline Recovery Contract (`DEC-806`, `FR-NOTIF-04`):** REST-only catch-up via `GET /api/v1/notifications?since=<ISO>&unreadOnly=true` + client deduplication by `notification.id`. No Socket.IO C2S replay handler in `gateway.ts` (Socket replay `FR-RT-11` remains `Extended`).
7. **Retention & BullMQ Isolation Contract (`DEC-809`, `DEC-810`, `SRS §6.3`):** BullMQ repeatable job (daily `0 2 * * *` UTC), **180 days** cutoff (`now - 180 * 86_400_000`), bounded deletion batches (`LIMIT 1000`), dedicated `src/infra/redis/bullmq.ts` (`maxRetriesPerRequest: null`, leaving `redisJti` untouched), guarded in `src/server.ts` with `env.NODE_ENV !== 'test'`.
8. **Security & Audit Contract (`DEC-813`):** Zero `audit_logs` rows for notification creation, reads, mark-read, or retention purges (existing domain `audit_logs` unchanged). Rate limiting remains deferred codebase-wide to Phase 13 (`DEC-813`).

---

## 4. Frozen Type Registry (`VARCHAR(50)` — Locked 8 Types)

No other notification types, aliases, or renames are permitted in Phase 8 (`DEC-802`):

1. `COMMENT_MENTION`
2. `TASK_ASSIGNED`
3. `TASK_UNASSIGNED`
4. `TASK_STATUS_CHANGED`
5. `PROJECT_MEMBER_ADDED`
6. `PROJECT_MEMBER_ROLE_UPDATED`
7. `PROJECT_MEMBER_REMOVED`
8. `PROJECT_ARCHIVED`

---

## 5. Frozen Payload Shapes (`PHASE_8_PRODUCER_EVENT_MATRIX.md §2`)

All payloads exclude PII (no emails, passwords, tokens, or full comment bodies); `snippet` is trimmed and truncated to `<= 160` characters.

| Type | Exact Frozen Payload Keys | Required Identifiers |
|---|---|---|
| `COMMENT_MENTION` | `{ projectId, taskId, taskTitle, commentId, actorId, actorName, snippet }` | `projectId`, `taskId`, `commentId`, `actorId` |
| `TASK_ASSIGNED` | `{ projectId, taskId, taskTitle, actorId, actorName }` | `projectId`, `taskId`, `actorId` |
| `TASK_UNASSIGNED` | `{ projectId, taskId, taskTitle, actorId, actorName }` | `projectId`, `taskId`, `actorId` |
| `TASK_STATUS_CHANGED` | `{ projectId, taskId, taskTitle, oldStatus, newStatus, actorId, actorName }` | `projectId`, `taskId`, `actorId` |
| `PROJECT_MEMBER_ADDED` | `{ projectId, projectTitle, role, actorId, actorName }` | `projectId`, `actorId` |
| `PROJECT_MEMBER_ROLE_UPDATED` | `{ projectId, projectTitle, oldRole, newRole, actorId, actorName }` | `projectId`, `actorId` |
| `PROJECT_MEMBER_REMOVED` | `{ projectId, projectTitle, oldRole, actorId, actorName }` | `projectId`, `actorId` |
| `PROJECT_ARCHIVED` | `{ projectId, projectTitle, actorId, actorName }` | `projectId`, `actorId` |

---

## 6. Transaction-Safe Comment Hook Flow (C6 — `DEC-803`)

1. `comments.types.ts`: Update `CommentNotificationHook` return type from `Promise<void>` to `Promise<PendingNotificationEmit[]>`.
2. `comments.service.ts` (`createComment`) executes inside `prisma.$transaction`:
   - Creates `Comment` + `CommentMention` rows (`repoCreate`).
   - Invokes `const pendingNotifications = await commentNotificationHook({ ...hookInput, tx })`.
   - `comments.notifications.hook.ts` calls `notificationsService.createInTransaction(tx, ...)` for `COMMENT_MENTION` (`NP-01`), persisting `Notification` rows atomically in `tx` and returning `PendingNotificationEmit[]`.
   - Writes inline `Comment` `CREATE` `AuditLog` in `tx` and returns `{ dto, pendingNotifications }`.
3. Strictly **after** `prisma.$transaction` commits:
   - Calls `await emitCommentCreated(...)` (unchanged).
   - Calls `await emitPendingNotifications(result.pendingNotifications)` (`best-effort`, non-throwing).
   - On any transaction rollback, zero `Notification` rows commit and zero Socket.IO events emit. Phase 7.2 B5 Likes/Bookmarks remain untouched.

---

## 7. Revised C0–C11 Chunk Sequence & LOC Budget

Authoritative sequence from `docs/PHASE_8_FILE_IMPACT_MAP.md`:

| Chunk | Scope | Revised LOC Budget |
|---|---|---|
| **C0** | Architecture freeze, 14 DECs locked, 5 deliverables finalized | 250 |
| **C1** | Database/schema verification ONLY (`DEC-801`, zero migrations) | 150 |
| **C2** | Types (`notifications.types.ts`), Zod `.strict()` validation, pure mapper | 400 |
| **C3** | Repository (`notifications.repository.ts`): createMany, listByUser, countUnread, markReadAtomic, markAllRead, deleteOlderThanBatch | 550 |
| **C4** | Core service & post-commit emitter (`notifications.service.ts`, `notifications.events.ts`) | 450 |
| **C5** | REST controller, routes, barrel & `src/routes/v1.ts` mount | 400 |
| **C6** | Comment hook integration (`NP-01`: `COMMENT_MENTION`) per `DEC-803` | 350 |
| **C7** | Tasks producers (`NP-05..NP-08`: `TASK_ASSIGNED`, `TASK_UNASSIGNED`, `TASK_STATUS_CHANGED`) | 300 |
| **C8** | Projects producers (`NP-13..NP-15` + `NP-17`: `PROJECT_MEMBER_*`, `PROJECT_ARCHIVED`) per `DEC-812` | 350 |
| **C9** | 180-day BullMQ retention worker (`src/infra/redis/bullmq.ts`, `notifications.retention.ts`, `server.ts`) | 350 |
| **C10** | Unit & real PG + Redis API integration tests (`>= 80%` coverage on `src/modules/notifications/`) | 1,800 |
| **C11** | Realtime Socket.IO tests, `scripts/smoke/phase-8.smoke.ts`, `docs/openapi-notifications-patch.json`, `docs/PHASE_8_DOD.md` | 500 |
| **Total** | **C0–C11 Phase 8 Complete Scope** | **~5,850** |

---

## 8. C0 -> C1 Gate Checklist

- [x] All 14 DECs (`DEC-801`–`DEC-814`) resolved and marked `APPROVED` in `docs/PHASE_8_DECISION_LOG.md`.
- [x] Exactly 8 notification types locked in Frozen Type Registry (`DEC-802`).
- [x] Producer Matrix resolved across all 19 `NP-01`–`NP-19` operations with frozen payloads.
- [x] File Impact Map aligned to `C0 -> C1(verify) -> C2..C11` with `~5,850` LOC budget and optional OUT files removed.
- [x] Requirements Traceability updated with all resolved statuses (`DEC-802`, `DEC-806`, `DEC-809`, `DEC-813`).
- [x] `npm run typecheck`, `npm run lint`, and `npx prisma validate` (with synthetic `DATABASE_URL`) exit `0`.
- [x] Zero source, schema, migration, test, dependency, or config changes made during C0.
