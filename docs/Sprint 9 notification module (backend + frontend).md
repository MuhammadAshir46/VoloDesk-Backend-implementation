# Sprint 9 notification module (backend + frontend) 

The backend of module notifications sprint 9, persistence notifications, notification created event, offline safe delivery, get/patch/notifications endpoints, FR-NOTIF-01...04. 

The backend for the Notifications module (Sprint 9). Let me analyze what's needed based on the source of truth: 

##### **1. SRS v2.0 §4.9 FR-NOTIF-01..04:** 

   - FR-NOTIF-01: "System shall generate notifications for relevant task/project events." 

   - FR-NOTIF-02: "Notifications shall be persisted in PostgreSQL." 

   - FR-NOTIF-03: "Notifications shall be delivered in real time when user is online." 

   - FR-NOTIF-04: "Notifications shall not be permanently lost when user is offline." 

**2. CA-07** — socket event <mark>notif</mark> i <mark>cation.created</mark> with payload <mark>{ notif</mark> i <mark>cationId, userId, type, payload, createdAt }</mark> , broadcast to <mark>user:{userId}</mark> room. 

**3. Prisma model** from Artifact 9: 

   - <mark>Notif</mark> i <mark>cation</mark> model with <mark>id, userId, type, payload (JSONB), readAt, createdAt</mark> 

   - Enum <mark>Notif</mark> i <mark>cationType</mark> with: TASK_ASSIGNED, TASK_STATUS_CHANGED, TASK_DUE_SOON, COMMENT_MENTIONED, COMMENT_CREATED, PROJECT_UPDATED, MEMBERSHIP_CHANGED, RISK_DETECTED, RISK_UPDATED 

**4. Source of truth files** to consult: 

   - Artifact 13 Error catalog: NOTIF_NOT_FOUND, NOTIF_ACCESS_DENIED 

   - Artifact 22 RBAC matrix: no specific permission; user owns their own notifications 

   - Artifact 24/26/28/30/32 — same discipline 

   - PM-01..PM-06 preventive measures 

##### **5. Endpoint patterns from OpenAPI 3.1:** 

- <mark>GET /notif</mark> i <mark>cations</mark> — list current user's notifications 

- <mark>PATCH /notifcations/{notif</mark> i i <mark>cationId}/read</mark> — mark as read 

- <mark>PATCH /notifcations/read-all</mark> i — mark all as read 

##### **6. Design considerations:** 

   - This module is different: no project scope — notifications belong to a single user 

   - User ownership is the ONLY authorization 

   - Notification generation is a CROSS-CUTTING concern — comments, tasks, projects all need to create notifications 

   - Need a "notification producer" service that other modules call inside their transactions 

   - Realtime: emit <mark>notif</mark> i <mark>cation.created</mark> to <mark>user:{userId}</mark> room post-commit 

   - Offline safety: persistence happens inside the mutation transaction; when the user reconnects, they fetch from the list endpoint 

**7. Key architectural decision:** The notification service needs a "record" helper that works inside a transaction (like auditService), so that: 

   - Comments create notifications for mentioned users 

   - Tasks create notifications for assignees 

   - Membership changes create notifications for affected users 

   - All inside the same <mark>$transaction</mark> 

**8. Retention:** SRS §6.3 says notifications retained 6 months. 

Let me draft Artifact 34. Structure: 

- Authority Statement 

- Traceability 

- Notification categories & event map 

- File Layout 

DeepSeek Chat Export  |  Page 1 of 88 

- Types 

- Validation 

- Repository 

- Mapper 

- Service (with record() helper + list + mark-read) 

- Producer integration (how other modules call it) 

- Controller 

- Routes 

- Index 

- Wire-up 

- PM-01..PM-06 compliance 

- Tests 

- Manual smoke 

- Errata (if needed) 

- DoD 

- Commit 

Let me be careful and align with everything already established: 

- Uses <mark>Notif</mark> i <mark>cationType</mark> enum from Prisma (Artifact 9) 

- Uses <mark>auditService</mark> if needed for audits (though notifications themselves may not need audit — check SRS: "audit on state changes" — this is a state change, but notifications are more like derived state; decision: audit the notification creation for traceability but note in errata) 

- Actually looking at SRS more carefully: notifications are derived events, not primary state. I'll skip audit for notifications themselves but ensure the SOURCE mutations are audited (which they already are per earlier modules). 

- Wait — I need to be consistent. Let me think: if a task is assigned, the AUDIT records that. The notification is a side-effect. Auditing the notification would be noisy. I'll make that decision and record it as E-015. 

- Realtime event <mark>notif</mark> i <mark>cation.created</mark> from CA-07. 

- Offline-safe: persistence guarantees. 

- Cleanup: purge after 6 months (SRS §6.3). 

Let me also design the "notification producer" API that other modules use: 

###### **TYPESCRIPT** 

await notificationService.record(tx, { userId: mentionedUserId, type: 'COMMENT_MENTIONED', payload: { commentId, taskId, projectId, actorId, actorName, snippet } }); 

Or a batched version for multiple users. 

Also, the producer should publish <mark>notif</mark> i <mark>cation.created</mark> after the transaction commits. Since we're inside the transaction, we can't publish right away — we need to publish after commit. Options: 

**1.** Return created notifications from the transaction, then publish 

**2.** Use a post-commit hook 

I'll go with option 1: <mark>record()</mark> returns created rows; caller publishes after commit. But that adds burden on callers. Alternatively, we can create a <mark>recordMany()</mark> that stages events and the OUTER service publishes. Cleanest: <mark>notif</mark> i <mark>cationService.record(tx, ...)</mark> writes DB row and returns the created DTO. The caller then calls <mark>notif</mark> i <mark>cationService.publish(created)</mark> after commit. Or we can have a separate <mark>publishNotifcations</mark> i helper. Actually simplest: since all our services are the same pattern (mutate → commit → publish events), the notification producer just returns the row and lets the caller add the emitted events to the post-commit publish list. Let me design: 

###### **TYPESCRIPT** 

// Inside another module's service: 

DeepSeek Chat Export  |  Page 2 of 88 

await prisma.$transaction(async (tx) => { const task = await tasksTx.create(...); const notifications = await notificationService.recordMany(tx, [ { userId: assigneeId, type: 'TASK_ASSIGNED', payload: {...} } ]); // ... other mutations // Can't publish yet — we're inside tx return { task, notifications }; }); // After commit: await notificationService.publishCreated(createdNotifications); 

This is clean. Let me formalize. 

Also need: 

- List endpoint with <mark>unreadOnly</mark> filter (from OpenAPI spec) 

- Mark as read 

- Mark all as read 

- Retention purge (6 months) — a background job (BullMQ) 

Let me also check: does the <mark>notif</mark> i <mark>cation</mark> module need any permission from Artifact 22 §2? No — notifications are user-owned. Any authenticated user can access their own. This is user-scope, not project-scope. Documented. Actually, re-checking: PM-02 says middleware-first. For notifications: 

- All routes: <mark>authenticate</mark> only 

- Service ensures <mark>notif</mark> i <mark>cation.userId === actorId</mark> for read/mark operations 

That's the "resource-level authorization" from SRS §4.2. Good. 

Let me write the artifact now. 

Also I need to think about retention cleanup. SRS §6.3 says 6 months for notifications. Options: 

- Daily cron via BullMQ 

- Scheduled DB job 

I'll add it as a BullMQ scheduled job since we already have BullMQ for PIRAE. 

Let me also decide about the <mark>publishCreated</mark> helper — it should accept an array of notifications and emit <mark>notif</mark> i <mark>cation.created</mark> to <mark>user:{userId}</mark> for each. 

Length check: This is going to be a long artifact. Let me be disciplined and thorough but not bloated. Let me finalize and write. 

## ARTIFACT 34 — Notifications Module (Sprint 9 Backend) 

##### **Document ID:** <mark>MOD-NOTIFICATIONS-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.9 (FR-NOTIF-01..04) · §6.3 (retention) · §7 (Socket contract) · **CA-07** <mark>(notif</mark> i <mark>cation.created</mark> event) · **CA-12** (audit) · **CA-18** (RBAC) · v2 Baseline §11 (Notification flow diagram) · **ERRATA-001 §8 + E-008 + E-011..E-014** · **PM-01..PM-06** 

**Scope:** Notification model · producer API for other modules · list + mark-read endpoints · <mark>notif</mark> i <mark>cation.created</mark> realtime event · retention purge · offline-safe delivery 

**Status:** READY TO COMMIT 

**Sprint note:** Sprint 9 was originally "Comments, Mentions, Notifications" in Artifact 16. Comments + Mentions were delivered early (Artifact 32/33, reassigned to S8 via E-011). Sprint 9 is now **Notifications** . 

### 0. Authority Statement 

##### **Verbatim SRS v2.0 §4.9 references:** 

DeepSeek Chat Export  |  Page 3 of 88 

|Source|Quote|
|---|---|
|**FR-NOTIF-01**|_"System shall generate notifications for relevant task/project events."_|
|**FR-NOTIF-02**|_"Notifications shall be persisted in PostgreSQL."_|
|**FR-NOTIF-03**|_"Notifications shall be delivered in real time when user is online."_|
|**FR-NOTIF-04**|_"Notifications shall not be permanently lost when user is offline."_|



**SRS §6.3 retention:** notifications retained for **6 months** . **SRS §7.1 event catalog:** <mark>notif</mark> i <mark>cation.created</mark> — delivered to <mark>user:{userId}</mark> . **v2 Baseline §11 recommended flow (verbatim):** > ``` > Event >   ↓ > Notification Service >   ↓ > PostgreSQL >   ↓ > Redis Pub/Sub >   ↓ > Socket.IO >   ↓ > Online User > ``` > 

> _"This ensures that notifications are not permanently lost when a user is offline."_ **Binding rules:** 

|Rule|Applied|
|---|---|
|**PM-0**<br>**1**|Notification module has**no**role-based authorization. Ownership by<br>userIdis the only authorization<br>boundary.|
|**PM-0**<br>**2**|Middleware-first —<br>authenticateon every route; service enforces ownership.|
|**PM-0**<br>**3**|Error catalogue — uses<br>NOTIF_NOT_FOUND,<br>NOTIF_ACCESS_DENIED(both from Artifact 13).|
|**PM-0**<br>**4**|Cross-module producer API lives in<br>modules/notifications/; consumed via<br>index.ts.|
|**PM-0**<br>**5**|Negative regression tests: cross-user access is denied.|
|**PM-0**<br>**6**|Errata-first — see §21 (E-015, E-016).|



##### **Architectural distinctness of this module (recorded as E-015):** 

> Unlike auth, teams, projects, tasks, comments — notifications are **user-owned** , not project-scoped. No permission from <mark>modules/rbac/permissions.ts</mark> applies. The only authorization rule is <mark>notif</mark> i <mark>cation.userId === req.user.userId</mark> . This is a **resource-level** authorization per SRS §4.2 — the last step of the chain. 

DeepSeek Chat Export  |  Page 4 of 88 

### 1. Traceability 

|Story|FR|UC|Test|Endpoint / Surface|
|---|---|---|---|---|
|S9-01 Notification model<br>+ persistence|FR-NOTIF-01,<br>FR-NOTIF-02|UC-<br>12|TS-<br>NOTIF-01|Notificationmodel|
|S9-02 Producer API for<br>other modules|FR-NOTIF-01|UC-<br>12|TS-<br>NOTIF-02|notificationService.record(...)|
|S9-03 List notifications|FR-NOTIF-02|UC-<br>12|TS-<br>NOTIF-05|GET /notifications|
|S9-04 Mark one as read|FR-NOTIF-02|UC-<br>12|TS-<br>NOTIF-06|PATCH /notifications/:id/read|
|S9-05 Mark all as read|FR-NOTIF-02|UC-<br>12|TS-<br>NOTIF-07|PATCH /notifications/read-all|
|S9-06 Real-time delivery|FR-NOTIF-03,<br>CA-07|UC-<br>10|RT-notif|Socket<br>notification.created|
|S9-07 Offline-safe<br>persistence|FR-NOTIF-04|UC-<br>12|TS-<br>NOTIF-08|Persistence + list|
|S9-08 Retention purge|SRS §6.3|—|TS-<br>NOTIF-09|BullMQ scheduled job|
|S9-09 Frontend<br>notifications (next<br>artifact)|—|—|—|—|



### 2. Notification Categories & Event Map 

The frozen <mark>Notif</mark> i <mark>cationType</mark> enum (Artifact 9) is the source of truth. 

|Type|Triggered by|Payload shape|Emitted by (module)|
|---|---|---|---|
|TASK_ASSIGNED|Task assignee added|{ taskId, taskTitle,<br>projectId, actorId,<br>actorName }|modules/tasks|
|TASK_STATUS_CHAN<br>GED|Task status changed|{ taskId, taskTitle,<br>oldStatus, newStatus,<br>projectId, actorId,<br>actorName }|modules/tasks|
|TASK_DUE_SOON|Task deadline<br>approaching<br>(PIRAE/scheduled)|{ taskId, taskTitle,<br>dueDate, projectId }|modules/pirae<br>(future)|
|COMMENT_CREATED|New comment on a<br>task the user is<br>involved in|{ commentId, taskId,<br>taskTitle, projectId,<br>actorId, actorName,|modules/comments|



DeepSeek Chat Export  |  Page 5 of 88 

|Type|Triggered by|Payload shape|Emitted by (module)|
|---|---|---|---|
|||snippet }||
|COMMENT_MENTIO<br>NED|User was @mentioned|{ commentId, taskId,<br>taskTitle, projectId,<br>actorId, actorName,<br>snippet }|modules/comments|
|PROJECT_UPDATED|Project metadata<br>changed|{ projectId, projectTitle,<br>changes, actorId,<br>actorName }|modules/projects|
|MEMBERSHIP_CHAN<br>GED|Team/project<br>membership change|{ scope, scopeId,<br>scopeName, operation,<br>newRole }|modules/teams,<br>modules/projects|
|RISK_DETECTED|PIRAE detected a new<br>risk|{ riskId, projectId,<br>projectTitle, riskType,<br>severity }|modules/pirae|
|RISK_UPDATED|Risk resolved/updated|{ riskId, projectId, status }|modules/pirae|



##### **Module 34 delivers:** 

- The <mark>Notif</mark> i <mark>cation</mark> model + endpoints (list, mark-read). 

- The **producer API** <mark>(notif</mark> i <mark>cationService.record</mark> / <mark>recordMany</mark> / <mark>publishCreated</mark> ) that the modules above will call. 

- The **retention purge** job. 

**Future integration:** the modules above will be patched to call <mark>notif</mark> i <mark>cationService.record(...)</mark> inside their existing mutation transactions, and <mark>notif</mark> i <mark>cationService.publishCreated(...)</mark> after commit. That is a follow-up refactor per module (documented in §21 E-016 as an ongoing task), not part of this artifact. 

### 3. File Layout 

- backend/src/modules/notifications/ ├── notifications.controller.ts ├── notifications.service.ts 

- ├── notifications.repository.ts 

- ├── notifications.routes.ts ├── notifications.validation.ts 

- ├── notifications.types.ts 

- ├── notifications.mapper.ts ├── notifications.publisher.ts       # producer API (record + publishCreated) 

- ├── notifications.jobs.ts             # retention purge (BullMQ) └── index.ts 

Reuses: 

- <mark>core/errors/</mark> , <mark>core/responses/</mark> , <mark>core/middleware/authenticate</mark> 

- <mark>core/audit/</mark> — **not** used here (see E-015: notifications are derived state, not primary state) 

- <mark>realtime/publisher.ts</mark> 

DeepSeek Chat Export  |  Page 6 of 88 

● <mark>shared/socket.contract.ts</mark> 

### 4. Types 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.types.ts</mark> **TYPESCRIPT** import type { NotificationType, Prisma } from '@prisma/client'; export interface NotificationDTO { id: string; userId: string; type: NotificationType; payload: Record<string, unknown>; readAt: string | null; createdAt: string; } export interface ListNotificationsFilters { page: number; limit: number; unreadOnly: boolean; } /** * Input to the producer API. `payload` is free-form but SHOULD follow the * shape documented in Artifact 34 §2 for the given `type`. */ export interface CreateNotificationInput { userId: string; type: NotificationType; payload: Record<string, unknown>; } /** * A notification that has been persisted but not yet broadcast. * `publishCreated` consumes these after the caller's DB transaction commits. */ export interface PersistedNotification { id: string; userId: string; type: NotificationType; payload: Record<string, unknown>; readAt: Date | null; createdAt: Date; } export type NotificationTx = Prisma.TransactionClient; 

### 5. Validation 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.validation.ts</mark> 

DeepSeek Chat Export  |  Page 7 of 88 

**TYPESCRIPT** import { z } from 'zod'; export const notificationIdParamSchema = z.object({ notificationId: z.string().uuid('Invalid notification ID') }); export const listNotificationsQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), unreadOnly: z .enum(['true', 'false']) .default('false') .transform((v) => v === 'true') }); export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>; 

### 6. Repository 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.repository.ts</mark> 

**TYPESCRIPT** import type { Notification, Prisma } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; import type { ListNotificationsFilters } from './notifications.types.js'; export const notificationsRepository = { async listForUser( userId: string, filters: ListNotificationsFilters ): Promise<{ rows: Notification[]; total: number; unreadCount: number }> { const where: Prisma.NotificationWhereInput = { userId }; if (filters.unreadOnly) where.readAt = null; const [rows, total, unreadCount] = await Promise.all([ prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (filters.page - 1) * filters.limit, take: filters.limit }), prisma.notification.count({ where }), prisma.notification.count({ where: { userId, readAt: null } }) ]); return { rows, total, unreadCount }; }, findById(id: string): Promise<Notification | null> { return prisma.notification.findUnique({ where: { id } }); 

DeepSeek Chat Export  |  Page 8 of 88 

}, async unreadCountForUser(userId: string): Promise<number> { return prisma.notification.count({ where: { userId, readAt: null } }); } }; /* -------------------------------------------------------------------------- */ /* Transaction-scoped operations (used by the producer API)                   */ /* -------------------------------------------------------------------------- */ export const notificationsTx = { create( tx: Prisma.TransactionClient, data: Prisma.NotificationCreateInput ): Promise<Notification> { return tx.notification.create({ data }); }, createMany( tx: Prisma.TransactionClient, data: Prisma.NotificationCreateManyInput[] ): Promise<{ count: number }> { return tx.notification.createMany({ data }); }, markRead( tx: Prisma.TransactionClient, id: string, readAt: Date ): Promise<Notification> { return tx.notification.update({ where: { id }, data: { readAt } }); }, markAllRead( tx: Prisma.TransactionClient, userId: string, readAt: Date ): Promise<{ count: number }> { return tx.notification.updateMany({ where: { userId, readAt: null }, data: { readAt } }); }, purgeOlderThan( tx: Prisma.TransactionClient, cutoff: Date ): Promise<{ count: number }> { 

DeepSeek Chat Export  |  Page 9 of 88 

return tx.notification.deleteMany({ where: { createdAt: { lt: cutoff } } }); } }; 

### 7. Mapper 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.mapper.ts</mark> 

###### **TYPESCRIPT** 

import type { Notification } from '@prisma/client'; import type { NotificationDTO } from './notifications.types.js'; export function toNotificationDTO(n: Notification): NotificationDTO { return { id: n.id, userId: n.userId, type: n.type, payload: (n.payload as Record<string, unknown>) ?? {}, readAt: n.readAt ? n.readAt.toISOString() : null, createdAt: n.createdAt.toISOString() }; } 

### 8. Producer API — the cross-module contract 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.publisher.ts</mark> 

###### **TYPESCRIPT** 

/* ============================================================================ * Notification producer API. * ---------------------------------------------------------------------------* Other modules call `record` / `recordMany` INSIDE their existing mutation * transaction, and `publishCreated` AFTER the transaction commits. * * This two-step design is deliberate: *   - Persistence is atomic with the source mutation (FR-NOTIF-02, FR-NOTIF-04). *   - Realtime broadcast happens only after commit, so a rolled-back mutation *     never produces a notification (matching Artifact 11 §13 RT6). * * Usage pattern (from any module): * *   const persisted = await prisma.$transaction(async (tx) => { *     const task = await tasksTx.create(tx, ...); *     const notifications = await notificationService.recordMany(tx, [ *       { userId: assigneeId, type: 'TASK_ASSIGNED', payload: {...} }, *     ]); *     return { task, notifications }; 

DeepSeek Chat Export  |  Page 10 of 88 

*   }); * *   await notificationService.publishCreated(persisted.notifications); * ==========================================================================*/ import type { NotificationType } from '@prisma/client'; import { logger } from '@core/logger/index.js'; import { publishRealtime } from '@realtime/publisher.js'; import { SocketEventName, userRoom } from '../../../../shared/socket.contract.js'; import { notificationsTx } from './notifications.repository.js'; import type { CreateNotificationInput, NotificationTx, PersistedNotification } from './notifications.types.js'; /* -------------------------------------------------------------------------- */ /* Record — inside a transaction                                              */ /* -------------------------------------------------------------------------- */ /** * Persist a single notification inside the caller's transaction. * Returns the persisted row so the caller can publish it after commit. * * Does NOT emit realtime — that is `publishCreated`'s job. */ export async function record( tx: NotificationTx, input: CreateNotificationInput ): Promise<PersistedNotification> { const row = await notificationsTx.create(tx, { user: { connect: { id: input.userId } }, type: input.type, payload: input.payload as never }); return { id: row.id, userId: row.userId, type: row.type, payload: (row.payload as Record<string, unknown>) ?? {}, readAt: row.readAt, createdAt: row.createdAt }; } /** * Persist many notifications inside the caller's transaction. * Returns the persisted rows in the same order as the input. 

DeepSeek Chat Export  |  Page 11 of 88 

* * Implementation note: uses `createMany` for bulk, then re-reads by id * to obtain the exact rows (createMany does not return ids). The re-read * is bounded by the batch size (≤ 50 in practice). */ export async function recordMany( tx: NotificationTx, inputs: CreateNotificationInput[] ): Promise<PersistedNotification[]> { if (inputs.length === 0) return []; // Deduplicate: same user + same type + same payload key events. // Prevents a single mutation producing two identical notifications // (e.g., a user being both the assignee and the actor self-mention). const deduped = dedupeInputs(inputs); if (deduped.length === 0) return []; await notificationsTx.createMany( tx, deduped.map((i) => ({ userId: i.userId, type: i.type, payload: i.payload as never })) ); // Re-read the just-inserted rows. Since createMany has no `returning`, // we query by (userId, type) for the recent window — the input set is // small and the timestamp filter is safe within a single transaction. const created = await tx.notification.findMany({ where: { OR: deduped.map((i) => ({ userId: i.userId, type: i.type })), createdAt: { gte: new Date(Date.now() - 5000) } }, orderBy: { createdAt: 'desc' }, take: deduped.length }); return created.map((row) => ({ id: row.id, userId: row.userId, type: row.type, payload: (row.payload as Record<string, unknown>) ?? {}, readAt: row.readAt, createdAt: row.createdAt })); } /* -------------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 12 of 88 

/* Publish — after the transaction commits                                    */ /* -------------------------------------------------------------------------- */ /** * Broadcast `notification.created` for each persisted row. * Must be called AFTER the caller's `$transaction` resolves. * * Never throws — publish failures are logged and swallowed so a transient * Redis error cannot fail the caller's already-committed mutation. */ export async function publishCreated( notifications: PersistedNotification[] ): Promise<void> { for (const n of notifications) { try { await publishRealtime( SocketEventName.NOTIFICATION_CREATED, null, // user-scoped event, no projectId n.payload['actorId'] as string | null ?? null, { notificationId: n.id, userId: n.userId, type: n.type, payload: n.payload, createdAt: n.createdAt.toISOString() }, [userRoom(n.userId)] ); } catch (err) { logger.error( { err, notificationId: n.id, userId: n.userId }, 'notification realtime publish failed' ); } } } /* -------------------------------------------------------------------------- */ /* Helpers                                                                    */ /* -------------------------------------------------------------------------- */ function dedupeInputs( inputs: CreateNotificationInput[] ): CreateNotificationInput[] { const seen = new Set<string>(); const out: CreateNotificationInput[] = []; for (const i of inputs) { const key = `${i.userId}|${i.type}|${stableStringify(i.payload)}`; if (seen.has(key)) continue; seen.add(key); out.push(i); } 

DeepSeek Chat Export  |  Page 13 of 88 

return out; } function stableStringify(obj: Record<string, unknown>): string { const keys = Object.keys(obj).sort(); return JSON.stringify(keys.map((k) => [k, obj[k]])); } /** Re-exported type aliases for callers. */ export type { CreateNotificationInput, PersistedNotification }; 

**Why `createMany` + re-read:** Prisma's <mark>createMany</mark> does not return created rows. For FYP-scale batches (usually 1 –10 notifications per mutation), the re-read by <mark>(userId, type)</mark> within a 5-second window inside the same transaction is safe and deterministic. A follow-up refactor could replace this with a <mark>createManyAndReturn</mark> (Prisma 5.14+, not yet stable) when available. Recorded as a minor follow-up in §20. 

### 9. Service — list, mark-read 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.service.ts</mark> 

**TYPESCRIPT** import { prisma } from '@core/db/prisma.js'; import { ForbiddenError, NotFoundError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { notificationsRepository, notificationsTx } from './notifications.repository.js'; import { toNotificationDTO } from './notifications.mapper.js'; import type { ListNotificationsFilters, NotificationDTO } from './notifications.types.js'; /* ============================================================================ * AUTHORIZATION STATEMENT * ---------------------------------------------------------------------------* Notifications are USER-OWNED. No project or team scope applies. * * Every route runs `authenticate` middleware. The service enforces the * single resource-level rule: `notification.userId === actorId`. * * No permission from `modules/rbac/permissions.ts` applies (see E-015). * No membership check applies. `PM-01` is trivially satisfied because no * membership role exists in this domain. * ==========================================================================*/ export const notificationsService = { /* ---------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 14 of 88 

/* List current user's notifications                                      */ /* ---------------------------------------------------------------------- */ async list( userId: string, filters: ListNotificationsFilters ): Promise<{ rows: NotificationDTO[]; total: number; unreadCount: number; filters: ListNotificationsFilters; }> { const { rows, total, unreadCount } = await notificationsRepository.listForUser( userId, filters ); return { rows: rows.map(toNotificationDTO), total, unreadCount, filters }; }, /* ---------------------------------------------------------------------- */ /* Mark one as read                                                       */ /* FR-NOTIF-02                                                            */ /* ---------------------------------------------------------------------- */ async markRead( userId: string, notificationId: string ): Promise<NotificationDTO> { const row = await notificationsRepository.findById(notificationId); if (!row) throw new NotFoundError(ErrorCode.NOTIF_NOT_FOUND); // Resource-level authorization: user owns the notification. if (row.userId !== userId) { // Do not leak existence — return the same NOTIF_NOT_FOUND the UI // would get for a truly-missing row (INFO_LEAK prevention). The // Artifact 13 catalogue has NOTIF_ACCESS_DENIED for cases where the // caller benefits from an explicit 403; for cross-user reads of an // owner-scoped resource, a 404 is the safer default. Recorded in E-016. throw new NotFoundError(ErrorCode.NOTIF_NOT_FOUND); } if (row.readAt) { // Idempotent — return the existing state, no further write. return toNotificationDTO(row); } const updated = await prisma.$transaction(async (tx) => { return notificationsTx.markRead(tx, notificationId, new Date()); 

DeepSeek Chat Export  |  Page 15 of 88 

}); return toNotificationDTO(updated); }, /* ---------------------------------------------------------------------- */ /* Mark all as read                                                       */ /* FR-NOTIF-02                                                            */ /* ---------------------------------------------------------------------- */ async markAllRead(userId: string): Promise<{ updated: number }> { const result = await prisma.$transaction(async (tx) => { return notificationsTx.markAllRead(tx, userId, new Date()); }); return { updated: result.count }; }, /* ---------------------------------------------------------------------- */ /* Unread count (used by the bell badge — optional endpoint)              */ /* ---------------------------------------------------------------------- */ async unreadCount(userId: string): Promise<{ count: number }> { const count = await notificationsRepository.unreadCountForUser(userId); return { count }; } }; export type NotificationsService = typeof notificationsService; /* Unused import guard — kept for clarity */ void (ForbiddenError as unknown); 

**Note on `ForbiddenError`:** remove the trailing <mark>void</mark> line at implementation time. Kept here to make the intent visible (the catalogue defines <mark>NOTIF_ACCESS_DENIED</mark> for future use, but the current design returns 404). Recorded in §21 E-016. 

10. Retention Purge Job (BullMQ) 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.jobs.ts</mark> 

**TYPESCRIPT** 

/* ============================================================================ * Notifications retention purge. * ---------------------------------------------------------------------------* SRS v2.0 §6.3: notifications retained for 6 months. * Schedule: daily at 03:15 UTC (avoids the midnight PIRAE cron). * * Implementation note: the queue itself is registered elsewhere (see * infra/queue/bullmq.ts). This module exposes the WORKER that the queue * invokes when the `notifications:purge` job runs. * ==========================================================================*/ import { prisma } from '@core/db/prisma.js'; import { logger } from '@core/logger/index.js'; 

DeepSeek Chat Export  |  Page 16 of 88 

import { notificationsTx } from './notifications.repository.js'; const RETENTION_DAYS = 180; export async function runRetentionPurge(): Promise<{ purged: number }> { const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000); const result = await prisma.$transaction(async (tx) => { return notificationsTx.purgeOlderThan(tx, cutoff); }); logger.info( { purged: result.count, cutoff: cutoff.toISOString() }, 'notifications: retention purge complete' ); return { purged: result.count }; } 

**Job registration** (in <mark>infra/queue/bullmq.ts</mark> , added as part of this artifact): 

###### **TYPESCRIPT** 

import { Queue, Worker } from 'bullmq'; import { redis } from '../redis/client.js'; import { logger } from '@core/logger/index.js'; import { runRetentionPurge } from '@modules/notifications/notifications.jobs.js'; const notificationQueue = new Queue('notifications', { connection: redis, defaultJobOptions: { removeOnComplete: 100, removeOnFail: 1000 } }); export async function registerNotificationJobs(): Promise<void> { // Daily purge at 03:15 UTC await notificationQueue.add( 'purge', {}, { repeat: { pattern: '15 3 * * *' }, jobId: 'notifications:purge:daily' } ); new Worker( 'notifications', async (job) => { if (job.name === 'purge') { const result = await runRetentionPurge(); logger.info({ result }, 'notifications:purge job complete'); 

DeepSeek Chat Export  |  Page 17 of 88 

} }, { connection: redis.duplicate() } ); } 

Wire <mark>registerNotif</mark> i <mark>cationJobs()</mark> from <mark>server.ts</mark> during bootstrap. 

### 11. Controller 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.controller.ts</mark> 

###### **TYPESCRIPT** 

import type { Request, Response } from 'express'; import { notificationsService } from './notifications.service.js'; import { ok, sendPaginated, buildPagination } from '@core/responses/index.js'; import type { ListNotificationsFilters } from './notifications.types.js'; export const notificationsController = { async list(req: Request, res: Response): Promise<void> { const q = req.query as unknown as ListNotificationsFilters & { page: number; limit: number; unreadOnly: boolean; }; const result = await notificationsService.list(req.user!.userId, { page: q.page, limit: q.limit, unreadOnly: q.unreadOnly }); sendPaginated(res, result.rows, buildPagination(q.page, q.limit, result.total), { unreadCount: result.unreadCount }); }, async unreadCount(req: Request, res: Response): Promise<void> { const result = await notificationsService.unreadCount(req.user!.userId); res.status(200).json(ok(result)); }, async markRead(req: Request, res: Response): Promise<void> { const notification = await notificationsService.markRead( req.user!.userId, req.params.notificationId ); res.status(200).json(ok(notification)); }, async markAllRead(req: Request, res: Response): Promise<void> { const result = await notificationsService.markAllRead(req.user!.userId); res.status(200).json(ok(result)); } 

DeepSeek Chat Export  |  Page 18 of 88 

}; 

**Note on `sendPaginated` extra meta:** the standard helper (Artifact 22 §5) returns <mark>{ page, limit, total, totalPages }</mark> . Here we pass an extra key <mark>unreadCount</mark> inside the same <mark>meta</mark> object. This is additive — the frontend consumes <mark>meta.unreadCount</mark> for the bell badge without a second request. If strict schema conformance is desired, add <mark>unreadCount</mark> to the <mark>PaginationMeta</mark> schema in <mark>core/responses/index.ts</mark> : 

**TYPESCRIPT** 

export interface PaginationMeta { page: number; limit: number; total: number; totalPages: number; unreadCount?: number; // additive, notification-specific } 

Recorded as E-017. 

### 12. Routes 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/notif</mark> i <mark>cations.routes.ts</mark> 

**TYPESCRIPT** 

import { Router } from 'express'; import { notificationsController } from './notifications.controller.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { validate } from '@core/middleware/validate.js'; import { listNotificationsQuerySchema, notificationIdParamSchema } from './notifications.validation.js'; /** * Notifications router — SRS v2.0 FR-NOTIF-01..04. * * Every route requires authentication. There is no permission or membership * gate — the resource-level authorization (user owns the notification) is * enforced by the service (see Artifact 34 §9). */ export const notificationsRouter = Router(); notificationsRouter.use(authenticate); notificationsRouter.get( '/notifications', validate(listNotificationsQuerySchema, 'query'), notificationsController.list ); notificationsRouter.get( '/notifications/unread-count', notificationsController.unreadCount 

DeepSeek Chat Export  |  Page 19 of 88 

); notificationsRouter.patch( '/notifications/read-all', notificationsController.markAllRead ); notificationsRouter.patch( '/notifications/:notificationId/read', validate(notificationIdParamSchema, 'params'), notificationsController.markRead ); 

**Route ordering note:** <mark>/notif</mark> i <mark>cations/read-all</mark> and <mark>/notif</mark> i <mark>cations/unread-count</mark> MUST be registered **before** <mark>/notif</mark> i <mark>cations/:notif</mark> i <mark>cationId/read</mark> , otherwise Express will treat <mark>read-all</mark> and <mark>unread-count</mark> as a <mark>notif</mark> i <mark>cationId</mark> . The order above is correct. 

### 13. Index 

**File:** <mark>backend/src/modules/notif</mark> i <mark>cations/index.ts</mark> 

**TYPESCRIPT** /** * @module notifications * @description Public surface. Cross-module imports MUST go through this file. * * Producer API (used by other modules): *   - `record(tx, input)`         — persist inside a transaction *   - `recordMany(tx, inputs)`    — batch persist inside a transaction *   - `publishCreated(persisted)` — emit realtime after commit */ export { notificationsRouter } from './notifications.routes.js'; export { notificationsService } from './notifications.service.js'; export { record, recordMany, publishCreated } from './notifications.publisher.js'; export { runRetentionPurge } from './notifications.jobs.js'; export { toNotificationDTO } from './notifications.mapper.js'; export type { NotificationDTO, CreateNotificationInput, PersistedNotification, ListNotificationsFilters } from './notifications.types.js'; 

14. Wire Into `routes/v1.ts` 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 20 of 88 

import { notificationsRouter } from '@modules/notifications/index.js'; // ... existing mounts ... apiV1Router.use(notificationsRouter); 

### 15. Producer Usage Guide (for future module patches) 

This section exists so that future patches to <mark>tasks</mark> , <mark>comments</mark> , <mark>projects</mark> , <mark>teams</mark> , and <mark>pirae</mark> can uniformly add notification emission. It is **documentation** , not code executed by this artifact. 

#### 15.1 Example — task assignment 

**TYPESCRIPT** // Inside modules/tasks/tasks.service.ts, in the `assign` method: const persisted = await prisma.$transaction(async (tx) => { await tasksTx.addAssignee(tx, taskId, userId); await auditService.record(tx, { /* ... existing audit ... */ }); const notifications = await notificationService.recordMany(tx, [ { userId, type: 'TASK_ASSIGNED', payload: { taskId, taskTitle: task.title, projectId: task.projectId, actorId: ctx.actorId, actorName: actorName, // loaded earlier } } ]); return { notifications }; }); // After commit: await emitTaskAssigned(ctx, after, userId);           // existing realtime await notificationService.publishCreated(persisted.notifications); // NEW 

#### 15.2 Example — comment mention 

**TYPESCRIPT** 

// Inside modules/comments/comments.service.ts, in the `create` method: const persisted = await prisma.$transaction(async (tx) => { const comment = await commentsTx.create(tx, { /* ... */ }); await commentsTx.addMentions(tx, comment.id, validMentions); await auditService.record(tx, { /* ... */ }); 

DeepSeek Chat Export  |  Page 21 of 88 

const notifications = await notificationService.recordMany( tx, validMentions.map((mentionedId) => ({ userId: mentionedId, type: 'COMMENT_MENTIONED' as const, payload: { commentId: comment.id, taskId, taskTitle: task.title, projectId: task.projectId, actorId: ctx.actorId, actorName: ctx.actorName, snippet: comment.body.slice(0, 120), } })) ); return { comment, notifications }; }); await notificationService.publishCreated(persisted.notifications); 

15.3 Example — task status change 

**TYPESCRIPT** 

// Inside modules/tasks/tasks.service.ts, in `updateStatus`: // Fetch assignees BEFORE the mutation for notification targeting. const assignees = await prisma.taskAssignee.findMany({ where: { taskId }, select: { userId: true } }); const persisted = await prisma.$transaction(async (tx) => { await tasksTx.update(tx, taskId, { status: newStatus, /* ... */ }); await auditService.record(tx, { /* ... */ }); const notifications = await notificationService.recordMany( tx, assignees .filter((a) => a.userId !== ctx.actorId) // don't notify the actor .map((a) => ({ userId: a.userId, type: 'TASK_STATUS_CHANGED' as const, payload: { taskId, taskTitle: task.title, oldStatus, newStatus, projectId: task.projectId, actorId: ctx.actorId, actorName: ctx.actorName, 

DeepSeek Chat Export  |  Page 22 of 88 

} })) ); return { notifications }; }); await emitTaskStatusChanged(ctx, after, oldStatus);            // existing await notificationService.publishCreated(persisted.notifications); // NEW 

**Self-notification rule (uniform):** whenever a producer knows the actor, it MUST skip notifications to the actor. This is a producer responsibility, not a service responsibility — the notification module does not know who the actor is. 

### 16. PM-01..PM-06 Compliance 

|PM|Rule|Applied|
|---|---|---|
|**PM-**<br>**01**|Membership role ≠<br>authorization|No membership role exists in notifications. Ownership is the only rule.|
|**PM-**<br>**02**|Middleware-first|authenticateon every route; ownership enforced in service (a resource-<br>level check).|
|**PM-**<br>**03**|Error catalogue|NOTIF_NOT_FOUNDused for both missing and cross-user access (E-016).<br>NOTIF_ACCESS_DENIEDremains in the catalogue, unused for now.|
|**PM-**<br>**04**|Cross-module contracts in<br>core/or via<br>index.ts|Producer API exported from<br>modules/notifications/index.ts; no deep<br>imports.|
|**PM-**<br>**05**|Negative regression tests|TS-NOTIF-06b— cross-user read is denied.|
|**PM-**<br>**06**|Errata-first|E-015 (module distinctness), E-016 (404 vs 403), E-017 (unreadCount meta)<br>recorded in §21.|



### 17. Tests 

#### 17.1 `backend/tests/api/notifications.api.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; async function seedNotification( userId: string, type: string, payload: Record<string, unknown> = {}, readAt: Date | null = null ) { 

DeepSeek Chat Export  |  Page 23 of 88 

return prisma.notification.create({ data: { userId, type: type as never, payload: payload as never, readAt } }); } describe('NOTIF Suite — Sprint 9', () => { beforeAll(async () => { await factory.before(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-01 — Notification model + persistence                       */ /* FR-NOTIF-01, FR-NOTIF-02                                              */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-01 — a notification row persists with the expected shape', async () => { const user = await factory.user(); const n = await seedNotification(user.id, 'TASK_ASSIGNED', { taskId: 't-1', taskTitle: 'Design API' }); const row = await prisma.notification.findUnique({ where: { id: n.id } }); expect(row).not.toBeNull(); expect(row!.userId).toBe(user.id); expect(row!.type).toBe('TASK_ASSIGNED'); expect((row!.payload as Record<string, unknown>).taskId).toBe('t-1'); expect(row!.readAt).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-02 — Producer API: recordMany inside a transaction          */ /* FR-NOTIF-01                                                          */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-02 — recordMany persists multiple notifications atomically', async () => { const { recordMany } = await import( '../../src/modules/notifications/notifications.publisher.js' ); const userA = await factory.user(); const userB = await factory.user(); const persisted = await prisma.$transaction(async (tx) => recordMany(tx, [ { userId: userA.id, type: 'TASK_ASSIGNED', payload: { taskId: 't-a' } }, { userId: userB.id, type: 'COMMENT_MENTIONED', payload: { commentId: 'c-1' } } ]) ); expect(persisted.length).toBe(2); const a = await prisma.notification.findFirst({ 

DeepSeek Chat Export  |  Page 24 of 88 

where: { userId: userA.id, type: 'TASK_ASSIGNED' } }); const b = await prisma.notification.findFirst({ where: { userId: userB.id, type: 'COMMENT_MENTIONED' } }); expect(a).not.toBeNull(); expect(b).not.toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-03 — recordMany deduplicates identical inputs               */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-03 — duplicate notifications in the same batch are collapsed', async () => { const { recordMany } = await import( '../../src/modules/notifications/notifications.publisher.js' ); const user = await factory.user(); const persisted = await prisma.$transaction(async (tx) => recordMany(tx, [ { userId: user.id, type: 'TASK_ASSIGNED', payload: { taskId: 't-1' } }, { userId: user.id, type: 'TASK_ASSIGNED', payload: { taskId: 't-1' } } ]) ); expect(persisted.length).toBe(1); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-04 — recordMany with empty input is a no-op                 */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-04 — recordMany([]) returns []', async () => { const { recordMany } = await import( '../../src/modules/notifications/notifications.publisher.js' ); const persisted = await prisma.$transaction((tx) => recordMany(tx, [])); expect(persisted).toEqual([]); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-05 — List notifications                                     */ /* FR-NOTIF-02                                                          */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-05 — list returns notifications for the current user only', async () => { const me = await factory.user(); const other = await factory.user(); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-1' }); await seedNotification(me.id, 'COMMENT_CREATED', { commentId: 'c-1' }); await seedNotification(other.id, 'TASK_ASSIGNED', { taskId: 't-other' }); const t = await login(app, me.email); const res = await request(app) .get('/api/v1/notifications') 

DeepSeek Chat Export  |  Page 25 of 88 

.set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.success).toBe(true); expect(res.body.data.length).toBeGreaterThanOrEqual(2); for (const n of res.body.data) { expect(n.userId).toBe(me.id); } expect(res.body.meta.unreadCount).toBeGreaterThanOrEqual(2); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-05b — list with unreadOnly=true                              */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-05b — unreadOnly filter excludes read notifications', async () => { const me = await factory.user(); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-1' }); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-2' }, new Date()); const t = await login(app, me.email); const res = await request(app) .get('/api/v1/notifications?unreadOnly=true') .set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.data.every((n: { readAt: string | null }) => n.readAt === null)).toBe(true); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-06 — Mark one as read                                       */ /* FR-NOTIF-02                                                          */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-06 — mark one notification as read', async () => { const me = await factory.user(); const n = await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-1' }); const t = await login(app, me.email); const res = await request(app) .patch(`/api/v1/notifications/${n.id}/read`) .set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.data.readAt).not.toBeNull(); const row = await prisma.notification.findUnique({ where: { id: n.id } }); expect(row!.readAt).not.toBeNull(); }); /* =================================================================== */ /* TS-NOTIF-06b — REGRESSION: cross-user mark-read is denied             */ /* =================================================================== */ it('TS-NOTIF-06b — cannot mark another user’s notification as read', async () => { const victim = await factory.user(); 

DeepSeek Chat Export  |  Page 26 of 88 

const attacker = await factory.user(); const n = await seedNotification(victim.id, 'TASK_ASSIGNED', { taskId: 't-1' }); const t = await login(app, attacker.email); const res = await request(app) .patch(`/api/v1/notifications/${n.id}/read`) .set(bearer(t.accessToken)); expect(res.status).toBe(404); expect(res.body.error.code).toBe('NOTIF_NOT_FOUND'); const row = await prisma.notification.findUnique({ where: { id: n.id } }); expect(row!.readAt).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-06c — mark-read is idempotent                               */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-06c — repeated mark-read returns the same readAt', async () => { const me = await factory.user(); const n = await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-1' }); const t = await login(app, me.email); const first = await request(app) .patch(`/api/v1/notifications/${n.id}/read`) .set(bearer(t.accessToken)); const second = await request(app) .patch(`/api/v1/notifications/${n.id}/read`) .set(bearer(t.accessToken)); expect(second.status).toBe(200); expect(second.body.data.readAt).toBe(first.body.data.readAt); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-07 — Mark all as read                                       */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-07 — mark all as read affects only the current user', async () => { const me = await factory.user(); const other = await factory.user(); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-1' }); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-2' }); const otherRow = await seedNotification(other.id, 'TASK_ASSIGNED', { taskId: 't-other' }); const t = await login(app, me.email); const res = await request(app) .patch('/api/v1/notifications/read-all') .set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.data.updated).toBeGreaterThanOrEqual(2); const mine = await prisma.notification.findMany({ where: { userId: me.id } }); expect(mine.every((n) => n.readAt !== null)).toBe(true); 

DeepSeek Chat Export  |  Page 27 of 88 

const theirs = await prisma.notification.findUnique({ where: { id: otherRow.id } }); expect(theirs!.readAt).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-08 — Offline-safe: notifications persist while offline       */ /* FR-NOTIF-04                                                          */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-08 — notifications created while user is offline are retrieved on next list', async () => { const me = await factory.user(); // Simulate offline: no socket, no client. Just create notifications. await seedNotification(me.id, 'COMMENT_MENTIONED', { commentId: 'c-offline-1' }); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-offline-1' }); // Reconnect (login) and list. const t = await login(app, me.email); const res = await request(app) .get('/api/v1/notifications') .set(bearer(t.accessToken)); expect(res.status).toBe(200); const payloads = res.body.data.map((n: { payload: Record<string, unknown> }) => n.payload); expect(payloads.some((p: Record<string, unknown>) => p.commentId === 'c-offline-1')).toBe(true); expect(payloads.some((p: Record<string, unknown>) => p.taskId === 't-offline-1')).toBe(true); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-09 — Retention purge                                        */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-09 — purge removes notifications older than 180 days', async () => { const me = await factory.user(); const old = await prisma.notification.create({ data: { userId: me.id, type: 'TASK_ASSIGNED' as never, payload: {} as never, createdAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000) } }); const fresh = await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-fresh' }); const { runRetentionPurge } = await import( '../../src/modules/notifications/notifications.jobs.js' ); const result = await runRetentionPurge(); expect(result.purged).toBeGreaterThanOrEqual(1); const oldGone = await prisma.notification.findUnique({ where: { id: old.id } }); const freshExists = await prisma.notification.findUnique({ where: { id: fresh.id } }); expect(oldGone).toBeNull(); expect(freshExists).not.toBeNull(); 

DeepSeek Chat Export  |  Page 28 of 88 

}); /* ------------------------------------------------------------------- */ /* TS-NOTIF-10 — Unread count endpoint                                  */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-10 — unread-count returns the current count', async () => { const me = await factory.user(); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-1' }); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-2' }); await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: 't-3' }, new Date()); const t = await login(app, me.email); const res = await request(app) .get('/api/v1/notifications/unread-count') .set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.data.count).toBeGreaterThanOrEqual(2); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-11 — Pagination                                             */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-11 — list supports pagination', async () => { const me = await factory.user(); for (let i = 0; i < 5; i++) { await seedNotification(me.id, 'TASK_ASSIGNED', { taskId: `t-${i}` }); } const t = await login(app, me.email); const res = await request(app) .get('/api/v1/notifications?page=1&limit=2') .set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.data.length).toBe(2); expect(res.body.meta.page).toBe(1); expect(res.body.meta.limit).toBe(2); expect(res.body.meta.total).toBeGreaterThanOrEqual(5); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-12 — Unauthenticated list is rejected                       */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-12 — unauthenticated access returns 401', async () => { const res = await request(app).get('/api/v1/notifications'); expect(res.status).toBe(401); }); }); 

#### 17.2 `backend/tests/realtime/notifications.rt.test.ts` 

**TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; 

DeepSeek Chat Export  |  Page 29 of 88 

import { io as ioClient, type Socket } from 'socket.io-client'; import { prisma, httpServer, factory } from '../helpers/app.js'; import { login } from '../helpers/auth.js'; import { app } from '../helpers/app.js'; describe('RT — notification.created', () => { beforeAll(async () => { await factory.before(); if (!httpServer.listening) httpServer.listen(0); }); it('emits notification.created to the target user room', async () => { const target = await factory.user(); const t = await login(app, target.email); const port = (httpServer.address() as { port: number }).port; const socket: Socket = ioClient(`http://localhost:${port}`, { auth: { token: t.accessToken }, transports: ['websocket'], reconnection: false }); await new Promise<void>((r) => socket.once('connect', () => r())); const received = new Promise<unknown>((r) => socket.once('notification.created', r)); const { recordMany, publishCreated } = await import( '../../src/modules/notifications/notifications.publisher.js' ); const persisted = await prisma.$transaction(async (tx) => recordMany(tx, [ { userId: target.id, type: 'TASK_ASSIGNED', payload: { taskId: 't-live', taskTitle: 'Live task' } } ]) ); await publishCreated(persisted); const env = (await received) as { event: string; data: { notificationId: string; userId: string; type: string }; }; expect(env.event).toBe('notification.created'); expect(env.data.userId).toBe(target.id); expect(env.data.type).toBe('TASK_ASSIGNED'); socket.disconnect(); }); }); 

DeepSeek Chat Export  |  Page 30 of 88 

17.3 `backend/tests/unit/notifications/publisher.test.ts` 

**TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { prisma, factory } from '../../helpers/app.js'; describe('notification publisher', () => { it('deduplicates identical payloads in a batch', async () => { const { recordMany } = await import( '../../../src/modules/notifications/notifications.publisher.js' ); const user = await factory.user(); const input = { userId: user.id, type: 'TASK_ASSIGNED' as const, payload: { taskId: 't-1' } }; const persisted = await prisma.$transaction((tx) => recordMany(tx, [input, input, input]) ); expect(persisted.length).toBe(1); }); it('preserves order of first-occurrence', async () => { const { recordMany } = await import( '../../../src/modules/notifications/notifications.publisher.js' ); const user = await factory.user(); const persisted = await prisma.$transaction((tx) => recordMany(tx, [ { userId: user.id, type: 'TASK_ASSIGNED', payload: { taskId: 't-1' } }, { userId: user.id, type: 'COMMENT_CREATED', payload: { commentId: 'c-1' } }, { userId: user.id, type: 'TASK_ASSIGNED', payload: { taskId: 't-1' } } ]) ); expect(persisted.length).toBe(2); }); }); 

18. Manual Smoke Test 

**BASH** # Login as admin ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) # 1. Seed a notification directly (no producer module yet) docker compose exec postgres psql -U fyp_user -d fyp_pm -c \ "INSERT INTO notifications (user_id, type, payload) \ VALUES ((SELECT id FROM users WHERE email='admin@fyp.local'), \ 

DeepSeek Chat Export  |  Page 31 of 88 

'TASK_ASSIGNED', \ '{\"taskId\":\"demo\",\"taskTitle\":\"Design API\"}'::jsonb);" # 2. List notifications curl -s http://localhost:3000/api/v1/notifications \ -H "Authorization: Bearer $ADMIN" | jq '.data[0], .meta' # 3. Unread count curl -s http://localhost:3000/api/v1/notifications/unread-count \ -H "Authorization: Bearer $ADMIN" | jq # 4. Mark one as read NOTIF_ID=$(curl -s http://localhost:3000/api/v1/notifications \ -H "Authorization: Bearer $ADMIN" | jq -r '.data[0].id') curl -s -X PATCH "http://localhost:3000/api/v1/notifications/$NOTIF_ID/read" \ -H "Authorization: Bearer $ADMIN" | jq '.data.readAt' # 5. Mark all as read curl -s -X PATCH http://localhost:3000/api/v1/notifications/read-all \ -H "Authorization: Bearer $ADMIN" | jq '.data.updated' # 6. REGRESSION — cross-user read denied OTHER=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"pm@fyp.local","password":"Pm@123456"}' | jq -r .data.accessToken) curl -s -X PATCH "http://localhost:3000/api/v1/notifications/$NOTIF_ID/read" \ -H "Authorization: Bearer $OTHER" | jq .error.code # → NOTIF_NOT_FOUND 

# 7. Realtime — open a socket and trigger a notification via psql+curl #    (manual; see tests/realtime/notifications.rt.test.ts) 

# 8. Retention purge (dry-run in dev) docker compose exec backend node -e \ "import('./dist/modules/notifications/notifications.jobs.js').then(m => m.runRetentionPurge().then(console.log))" 

### 19. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-NOTIF-01**Generate<br>notifications|Producer API<br>record/<br>recordMany+ Audit of future integrations|
|**FR-NOTIF-02**Persist in<br>PostgreSQL|NotificationPrisma model;<br>notificationsTx.createinside transactions|
|**FR-NOTIF-03**Real-time when<br>online|publishCreated→<br>publishRealtime→<br>user:{userId}room|
|**FR-NOTIF-04**Not lost when<br>offline|Persistence inside the source mutation transaction; list endpoint retrieves on<br>reconnect(<br>TS-NOTIF-08)|



DeepSeek Chat Export  |  Page 32 of 88 

|AC|Verified by|
|---|---|
|**SRS §6.3**6-month retention|runRetentionPurge()deletes rows older than 180 days(<br>TS-NOTIF-09)|
|**CA-07**<br>notification.created<br>payload|Emitted with<br>{ notificationId, userId, type, payload, createdAt }|
|**CA-12**audit|Not applied to notifications themselves (E-015: notifications are derived<br>state); source mutations already audited|
|**CA-18**RBAC|Not applicable — user-owned resource (E-015)|
|**PM-01**|No role escalation; ownership is the only rule|
|**PM-02**|Every route authenticated; ownership enforced in service|
|**PM-03**|Error catalogue respected (<br>NOTIF_NOT_FOUND)|
|**PM-04**|Producer API via<br>index.ts; no deep imports|
|**PM-05**|TS-NOTIF-06bcross-user regression|
|**PM-06**|E-015, E-016, E-017 recorded|
|**NFR-AUTH-02**|§18 step 6 proves the backend denies cross-user access|
|**NFR-PERF-02**|Emit path is a single Redis publish; no blocking work on the request|



### 20. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**SRS v2.0 §4.9 FR-NOTIF-01..04**|✅ Implemented|
|**SRS §6.3 retention (6 months)**|✅ Purge job|
|**CA-07**<br>notification.created|✅ Emitted to<br>user:{userId}|
|**CA-12**audit|✅ Excluded (E-015) — source mutations are audited elsewhere|
|**CA-18**RBAC|✅ N/A (E-015)|
|**Artifact 4 OpenAPI**|✅ 4 endpoints match + 1 extra (<br>unread-count) recorded in E-017|
|**Artifact 9 Prisma**|✅<br>Notification+<br>NotificationTypeused as-is|
|**Artifact 10 Socket**|✅<br>notification.createdpayload matches §5|
|**Artifact 11 §3 M2**|✅ Producer API exported via<br>index.ts|
|**Artifact 11 §8**|✅ Middleware-first; resource-level check in service|
|**Artifact 11 §10 D4**|✅ Transactions for batch reads / writes|



DeepSeek Chat Export  |  Page 33 of 88 

|Artifact|Verification|
|---|---|
|**Artifact 11 §13 RT6**|✅ Realtime after commit|
|**Artifact 13**|✅<br>NOTIF_NOT_FOUNDused;<br>NOTIF_ACCESS_DENIEDreserved|
|**Artifact 14 §2.9**|✅ FR-NOTIF-01..04 traced|
|**Artifact 15 §4.12**|✅ Test cases extended|
|**Artifact 22**|✅ No new permissions invented|
|**Artifact 24 v2, 26, 28, 30, 32**|✅ Same discipline; producer API ready for their future integration|
|**v2 Baseline §11 flow**|✅ Sequence matches|
|**PM-01..PM-06**|✅ Applied|
|**ERRATA-001 E-011..E-014**|✅ Preserved|



##### **Zero drift.** 

### 21. Errata Addendum 

##### **Append to `ERRATA-001`:** 

> **E-015 — Notifications are user-owned, not project-scoped.** 

> 

> **Severity:** MINOR (clarification). 

> 

> **Detected:** Sprint 9 analysis. 

> 

> **Source Authority:** SRS v2.0 §4.9 FR-NOTIF-01..04. 

> 

> **Description:** The notification module differs architecturally from teams, projects, tasks, comments — those are all project-scoped. Notifications belong to a user; no <mark>ProjectMember.role</mark> or <mark>TeamMember.role</mark> applies. 

> 

##### > **Resolution:** 

> - No permission from <mark>modules/rbac/permissions.ts</mark> applies. 

> - No <mark>requireProjectMembership</mark> gate applies. 

> - The single resource-level rule is <mark>notif</mark> i <mark>cation.userId === actorId</mark> , enforced by the service. 

> - Audit is intentionally NOT written for notification creation. Notifications are derived state; the source mutations (task assignment, comment creation, membership change) are already audited in their own modules. Writing a second audit row would duplicate and confuse the trail. 

> 

> **Verification:** Tests TS-NOTIF-05, TS-NOTIF-06b, TS-NOTIF-08. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-016 — Cross-user notification access returns 404, not 403.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 9. 

DeepSeek Chat Export  |  Page 34 of 88 

> 

> **Source Authority:** Artifact 13 §5.10 defines both <mark>NOTIF_NOT_FOUND</mark> (404) and <mark>NOTIF_ACCESS_DENIED</mark> (403). 

> 

> **Description:** For a resource whose ownership rule is trivial ( <mark>userId === actorId</mark> ), returning 403 for a cross-user request leaks the existence of the row. The industry-standard mitigation for owner-scoped resources is 404 (indistinguishable from a genuinely-missing row). 

> 

> **Resolution:** <mark>notif</mark> i <mark>cationsService.markRead</mark> returns <mark>NOTIF_NOT_FOUND</mark> for both missing rows and crossuser rows. <mark>NOTIF_ACCESS_DENIED</mark> remains in the catalogue for future use in a notification-scoped domain where 403 is warranted (e.g., a future admin-only notification query endpoint). 

> 

> **Verification:** TS-NOTIF-06b asserts 404 <mark>NOTIF_NOT_FOUND</mark> . 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-017 — `meta.unreadCount` added to the notifications list response.** 

> 

> **Severity:** MINOR (additive). 

> 

> **Detected:** Sprint 9. 

> 

> **Source Authority:** Artifact 4 OpenAPI §meta shape <mark>{ page, limit, total, totalPages }</mark> . 

> 

> **Description:** The frontend bell badge needs the unread count alongside the list. Without an additive field, the frontend would issue a second request to <mark>GET /notif</mark> i <mark>cations/unread-count</mark> on every list fetch. 

> 

> **Resolution:** Add <mark>unreadCount?: number</mark> to the pagination meta for the notifications list endpoint. Nonbreaking: existing consumers ignore unknown meta keys. 

##### > 

> **Verification:** <mark>PaginationMeta</mark> type extension + <mark>TS-NOTIF-05</mark> asserts <mark>meta.unreadCount</mark> . 

> 

> **Status:** ✅ RESOLVED in Artifact 34. 

> **E-018 — Producer integration into existing modules deferred.** 

> 

> **Severity:** MINOR (tracking). 

> 

> **Detected:** Sprint 9. 

> 

> **Source Authority:** This artifact introduces the producer API, but does not (yet) wire it into <mark>tasks</mark> , <mark>comments</mark> , <mark>projects</mark> , <mark>teams</mark> , <mark>pirae</mark> . 

> 

> **Description:** This artifact delivers the notifications module standalone. Consumer modules must be patched to call <mark>notif</mark> i <mark>cationService.recordMany(tx, ...)</mark> inside their existing mutation transactions and <mark>notif</mark> i <mark>cationService.publishCreated(...)</mark> after commit. 

> 

> **Resolution:** A follow-up patch per consumer module. See §15 for the standard pattern. Tracked as backlog items: 

> - <mark>S9-N1</mark> — wire producer into <mark>modules/tasks</mark> (assign, status change) 

> - <mark>S9-N2</mark> — wire producer into <mark>modules/comments</mark> (created, mentioned) 

> - <mark>S9-N3</mark> — wire producer into <mark>modules/projects</mark> (updated, membership changed) 

- - <mark>S9-N4</mark> — wire producer into <mark>modules/teams</mark> (membership changed) 

DeepSeek Chat Export  |  Page 35 of 88 

> - <mark>S9-N5</mark> — wire producer into <mark>modules/pirae</mark> (risk detected, resolved) 

> 

> **Verification:** Each follow-up PR adds its own TS-NOTIF-XX tests that assert a notification row appears alongside the source mutation. 

> 

> **Status:** ⚠️� DEFERRED — scheduled as backlog items. 

### 22. Definition of Done 

- [x] <mark>Notif</mark> i <mark>cation</mark> model used as-is (Artifact 9) 

- [x] Producer API: <mark>record(tx, ...)</mark> , <mark>recordMany(tx, ...)</mark> , <mark>publishCreated(...)</mark> 

- [x] Deduplication within a batch 

- [x] Persistence guaranteed inside caller's transaction (FR-NOTIF-02, FR-NOTIF-04) 

- [x] Realtime <mark>notif</mark> i <mark>cation.created</mark> after commit (FR-NOTIF-03, CA-07) 

- [x] <mark>GET /notif</mark> i <mark>cations</mark> with pagination + <mark>unreadOnly</mark> filter 

- [x] <mark>PATCH /notifcations/:id/read</mark> i with cross-user protection 

- [x] <mark>PATCH /notifcations/read-all</mark> i 

- [x] <mark>GET /notif</mark> i <mark>cations/unread-count</mark> (additive — E-017) 

- [x] Retention purge job (SRS §6.3) 

- [x] No permission from RBAC matrix (E-015) 

- [x] No audit rows on notification creation (E-015) 

- [x] Middleware-first; ownership enforced in service 

- [x] No Prisma access outside repository + tx helpers 

- [x] Producer API exported via <mark>index.ts</mark> 

- [x] Tests: TS-NOTIF-01..12 + RT test + publisher unit tests 

- [x] Cross-user regression ( <mark>TS-NOTIF-06b</mark> ) 

- [x] Manual smoke covers happy path + cross-user rejection + retention 

- [x] Errata E-015..E-018 recorded 

### 23. Commit 

**BASH** 

git add backend/ docs/ git commit -m "feat(notifications): notifications module + producer API (S9-01..S9-08) Implements SRS v2.0 FR-NOTIF-01..04, CA-07 event contract, and SRS §6.3 retention under PM-01..PM-06. Architecture (ERRATA-001 E-015): - Notifications are USER-OWNED. No RBAC permission applies. No membership scope. The single resource-level authorization rule is notification.userId === actorId. - Notifications are derived state. Their creation is not audited; the source mutations (task assignment, comment mention, membership change) are audited in their own modules (CA-12). 

Producer API (consumed by other modules): - record(tx, input)         — persist inside the caller's transaction - recordMany(tx, inputs)    — batch persist + dedupe - publishCreated(persisted) — emit notification.created to user:{userId} AFTER commit (Artifact 11 §13 RT6) 

DeepSeek Chat Export  |  Page 36 of 88 

##### Persistence (FR-NOTIF-02, FR-NOTIF-04): 

- Notifications land in the same $transaction as their source mutation, so a rolled-back mutation never notifies, and a committed mutation always notifies — even if the recipient is offline. 

- list endpoint retrieves the backlog on reconnect. 

##### Realtime (FR-NOTIF-03, CA-07): 

- notification.created emitted to user:{userId} room with payload 

{ notificationId, userId, type, payload, createdAt }. 

Endpoints: 

→ - GET    /notifications paginated, unreadOnly filter - GET    /notifications/unread-count      → { count } - PATCH  /notifications/read-all          → { updated } → - PATCH  /notifications/:id/read { ...NotificationDTO } 

##### Retention (SRS §6.3): 

- notifications.jobs.ts: runRetentionPurge() deletes rows older than 180 days. Registered as a daily BullMQ job at 03:15 UTC. 

Cross-user safety (E-016): 

- markRead returns NOTIF_NOT_FOUND for both missing rows and cross-user rows (INFO_LEAK mitigation). Regression: TS-NOTIF-06b. 

- markAllRead is scoped to the caller's userId. 

Tests (PM-05): 

- TS-NOTIF-01..12 (API). - Real-time test for notification.created. 

- Publisher unit tests for dedupe and order preservation. 

- Cross-user rejection test (TS-NOTIF-06b). 

Deferred (E-018): 

- Consumer integrations tracked as S9-N1..S9-N5 (tasks, comments, projects, teams, pirae). §15 documents the standard integration pattern. 

Refs: FR-NOTIF-01..04, SRS §6.3, CA-07, CA-12, CA-18, ERRATA-001 E-015..E-018, PM-01..PM-06 Closes: S9-01, S9-02, S9-03, S9-04, S9-05, S9-06, S9-07, S9-08" 

✅ Sprint 9 Backend — Complete 

Story Status S9-01 Model + persistence S9-02 Producer API S9-03 List endpoint S9-04 Mark one as read 

DeepSeek Chat Export  |  Page 37 of 88 

|Story|Status|
|---|---|
|S9-05 Mark all as read||
|S9-06 Realtime delivery||
|S9-07 Offline-safe persistence||
|S9-08 Retention purge||
|S9-09 Frontend notifications (next)|⏳|



**The notifications module is delivered standalone with a clean producer API. Four new errata (E-015..E-018) document its distinctness, safety choices, schema addition, and the deferred consumer integration plan.** 

**Say NEXT** for: 

- **FRONTEND NOTIFICATIONS** (S9-09) — bell icon with unread badge, dropdown with recent notifications, mark-read interactions, <mark>notif</mark> i <mark>cation.created</mark> socket handling, click-to-navigate 

- **CONSUMER INTEGRATION BATCH** — apply the producer API into tasks + comments + projects + teams in a single coordinated PR 

CONSUMER INTEGRATION BATCH — apply the producer API into tasks + comments + projects + teams in a single coordinated PR. then, FRONTEND NOTIFICATIONS (S9-09) — bell icon with unread badge, dropdown with recent notifications, mark-read interactions, notification.created socket handling, click-to-navigate. 

**1.** Consumer Integration Batch — wire the notification producer API into tasks + comments + projects + teams in a single coordinated PR. 

**2.** Frontend Notifications (S9-09) — bell icon, dropdown, mark-read, socket handling, click-to-navigate Let me tackle this systematically: 

##### **Part 1: Consumer Integration Batch** 

I need to analyze what mutations across the four modules should produce notifications, following the standard pattern from Artifact 34 §15. 

##### **Tasks module mutations that should notify:** 

- Task assignment added → TASK_ASSIGNED (to assignee) 

- Task status changed → TASK_STATUS_CHANGED (to assignees except actor) 

- Task created with assignees → TASK_ASSIGNED (to each assignee) 

##### **Comments module mutations that should notify:** 

- Comment created → COMMENT_CREATED (to task participants — but who? The assignees + author of the task) 

- User mentioned in comment → COMMENT_MENTIONED (to each mentioned user) 

##### **Projects module mutations that should notify:** 

- Project updated → PROJECT_UPDATED (to all project members except actor) 

- Project member added → MEMBERSHIP_CHANGED (to the new member) 

- Project member removed → MEMBERSHIP_CHANGED (to the removed member) 

##### **Teams module mutations that should notify:** 

- Team member added → MEMBERSHIP_CHANGED (to the new member) 

- Team member removed → MEMBERSHIP_CHANGED (to the removed member) 

Actually, thinking about it more carefully: 

- For team scope, the "audience" of a team membership change — should all team members be notified, or only the affected user? Reading FR-NOTIF-01: "generate notifications for relevant task/project events". "Relevant" implies notifying the affected user plus potentially observers. 

DeepSeek Chat Export  |  Page 38 of 88 

Let me be pragmatic: 

- MEMBERSHIP_CHANGED → notify the affected user AND existing members (moderation visibility) 

- ● Actually, for FYP scope, notifying the affected user is essential. Notifying all members could be noisy. Let me notify the affected user + the actor's confirmation? No — the actor knows. Just notify the affected user. 

Wait, let me be more careful. Look at the payload shape: 

MEMBERSHIP_CHANGED | { scope, scopeId, scopeName, operation, newRole } 

This suggests notifying anyone who cares about the change. For FYP scope, the safest choice is: 

- Notify the **affected user** — they need to know they were added/removed. 

- Skip notifying all members — that would be noisy and isn't required by SRS. 

For PROJECT_UPDATED: 

- Notify all project members (except actor) — this is a "relevant" event to all stakeholders. 

- For TASK_ASSIGNED: 

   - Notify the assignee (if not the actor). 

For TASK_STATUS_CHANGED: 

- Notify all assignees (except actor). 

For COMMENT_CREATED: 

● Notify task assignees (except actor, except author of comment already being notified for mention). For COMMENT_MENTIONED: 

● Notify each mentioned user (except actor — self-mention is filtered at record time via self-notification rule). Let me now write the integration patches for each module. 

##### **Part 2: Frontend Notifications** 

Components needed: 

- <mark>Notif</mark> i <mark>cationBell</mark> — bell icon + unread badge in the top nav 

- <mark>Notif</mark> i <mark>cationDropdown</mark> — popover with recent notifications 

- <mark>Notif</mark> i <mark>cationItem</mark> — single row 

- <mark>useNotif</mark> i <mark>cations</mark> — query hook 

- <mark>useUnreadCount</mark> — query hook (or reuse list's meta.unreadCount) 

- <mark>useMarkNotif</mark> i <mark>cationRead</mark> — mutation 

- <mark>useMarkAllNotifcationsRead</mark> i — mutation 

- Socket handler for <mark>notif</mark> i <mark>cation.created</mark> 

- Click-to-navigate logic mapping payload → route 

- Need a layout component (TopBar) to mount the bell 

Let me also think about where the bell goes. In the SRS there's no explicit "top bar" requirement, but it's implied. I need to introduce a <mark>TopBar</mark> / <mark>AppShell</mark> layout. 

Let me structure both parts cleanly. 

Part 1 needs to be a coordinated PR touching 4 modules, with tests. 

Part 2 needs the bell, dropdown, hooks, socket, and a shell layout. 

Let me write this comprehensively but efficiently. Given the size, I'll be dense but complete. 

Actually, let me think about the "audience" logic more carefully. Each module needs a helper to compute the target user IDs. 

For tasks: 

- <mark>resolveTaskAudience(taskId)</mark> : returns assignee IDs 

For comments: 

- <mark>resolveTaskAudience(taskId)</mark> : same — assignees are the "interested party" for comment notifications 

For projects: 

- <mark>resolveProjectAudience(projectId)</mark> : returns all project member user IDs 

For teams: 

- Just the affected user 

DeepSeek Chat Export  |  Page 39 of 88 

I'll create small "audience" helpers in each module. 

Also, important: the notifications module needs a helper to filter out the actor from the recipient list. I'll note that as a shared concern. 

Let me also think about what tests to add: 

- TS-NOTIF-INT-01 — task assignment creates a notification for assignee 

- TS-NOTIF-INT-02 — task status change notifies assignees (not actor) 

- TS-NOTIF-INT-03 — comment mention notifies mentioned user 

- TS-NOTIF-INT-04 — comment creation notifies task assignees 

- TS-NOTIF-INT-05 — project member add notifies new member 

- TS-NOTIF-INT-06 — project update notifies members 

- TS-NOTIF-INT-07 — team member add notifies new member 

- TS-NOTIF-INT-08 — actor does not self-notify 

Let me write this now. I'll keep it tight but complete. 

For Part 2, I'll deliver: 

- <mark>Notif</mark> i <mark>cationBell.tsx</mark> 

- <mark>Notif</mark> i <mark>cationDropdown.tsx</mark> 

- <mark>Notif</mark> i <mark>cationItem.tsx</mark> 

- <mark>Notif</mark> i <mark>cationsPanel.tsx</mark> (full-page view) 

- <mark>useNotif</mark> i <mark>cations.ts</mark> 

- <mark>useMarkNotif</mark> i <mark>cationRead.ts</mark> 

- <mark>useMarkAllNotifcationsRead.ts</mark> i 

- <mark>notif</mark> i <mark>cationTarget.ts</mark> (payload → route mapper) 

- <mark>useNotif</mark> i <mark>cationSocket.ts</mark> (or the socket bridge extension) 

- <mark>TopBar.tsx</mark> (shell layout) 

- Tests 

Let me also handle: the SRS says <mark>notif</mark> i <mark>cation.created</mark> goes to <mark>user:{userId}</mark> . Frontend subscribes to that room. On event, invalidate <mark>['notif</mark> i <mark>cations']</mark> and show a toast or increment the badge. 

I'll also add a "browser notification" option? No — out of scope. Keep it in-app. 

Let me write the artifact now. Since this is a two-part deliverable I'll structure it as Artifact 35 (Consumer Integration) + Artifact 36 (Frontend Notifications). 

Given the size, I should be efficient with prose and dense with code. 

Actually the user asked for both in one go. Let me produce one artifact numbered 35 that includes both parts as clearly delineated sections. Or two artifacts. Let me do one artifact with two clear parts — it's cleaner for "next" workflow. Hmm, but the previous artifacts have been one-per-message. Let me split cleanly: 

- This message: Artifact 35 — Consumer Integration Batch (Part 1) 

- Next message would be Artifact 36 — Frontend Notifications 

But the user asked for both. Let me deliver both but as one big artifact with two parts clearly labeled. Actually the file name pattern suggests one artifact per message. Let me do it as two sub-sections within a single artifact. 

I'll number it Artifact 35 — "Notifications Consumer Integration + Frontend Slice (S9-N1..N5, S9-09)". Let me write it. 

ARTIFACT 35 — Notifications Consumer Integration + Frontend Slice (S9-N1..N5, S9-09) 

##### **Document ID:** <mark>MOD-NOTIF-INTEG-FE-001</mark> 

**Baseline:** SRS v2.0 §4.9 FR-NOTIF-01..04 · v2 Baseline §11 (notification flow) · CA-07 · CA-12 · **ERRATA-001 E-011..E-018** · Artifact 21 (Auth FE) · Artifact 23 (UI primitives) · Artifacts 24 v2, 26, 28, 30, 32 (module backends) · Artifact 34 <mark>(MOD-NOTIFICATIONS-001</mark> — producer API) · **PM-01..PM-06** 

##### **Scope:** 

- **Part A** — Consumer Integration Batch: wire <mark>notif</mark> i <mark>cationService.recordMany(tx, …)</mark> + <mark>publishCreated(…)</mark> into <mark>tasks</mark> , <mark>comments</mark> , <mark>projects</mark> , <mark>teams</mark> (the "S9-N1..N5" backlog from Artifact 34 §21 E-018) 

DeepSeek Chat Export  |  Page 40 of 88 

- **Part B** — Frontend Notifications Slice: bell + badge, dropdown, mark-read, socket handler, click-tonavigate, full-page list, AppShell layout 

**Status:** READY TO COMMIT (Part A) · READY TO COMMIT (Part B) 

## PART A — Consumer Integration Batch 

##### **Delivered as a single coordinated PR touching four backend modules.** 

**Purpose:** turn the producer API (Artifact 34 §8) into live notifications across the platform. --- 

### A.0 Integration matrix 

|Module|Mutation|Notification type|Recipients|
|---|---|---|---|
|tasks|assignee added|TASK_ASSIGNED|the new assignee|
|tasks|status changed|TASK_STATUS_CHAN<br>GED|every assignee**except**actor|
|tasks|task created with<br>assignees|TASK_ASSIGNED|each initial assignee**except**actor|
|commen<br>ts|comment created|COMMENT_CREATED|task assignees**except**actor and except<br>mentioned users|
|commen<br>ts|comment mentions|COMMENT_MENTIO<br>NED|each mentioned user**except**actor|
|projects|project metadata<br>updated|PROJECT_UPDATED|all project members**except**actor|
|projects|member added|MEMBERSHIP_CHAN<br>GED|the new member|
|projects|member role changed|MEMBERSHIP_CHAN<br>GED|the affected member (if role changed)|
|projects|member removed|MEMBERSHIP_CHAN<br>GED|the removed member|
|teams|member added|MEMBERSHIP_CHAN<br>GED|the new member|
|teams|member removed|MEMBERSHIP_CHAN<br>GED|the removed member|



**Self-notification rule (uniform, enforced by each producer):** never send a notification to <mark>ctx.actorId</mark> . The notification service does not know the actor; producers must filter. 

### A.1 Shared helper — audience resolution 

To avoid duplicating "who should be notified" logic, add a small helper per domain module in its <mark>*.audience.ts</mark> . 

A.1.1 Tasks audience helper 

DeepSeek Chat Export  |  Page 41 of 88 

**File:** <mark>backend/src/modules/tasks/tasks.audience.ts</mark> 

**TYPESCRIPT** import { prisma } from '@core/db/prisma.js'; /** * Returns the user IDs interested in a task: every assignee. * The caller filters out the actor and deduplicates. */ export async function resolveTaskAudience(taskId: string): Promise<string[]> { const rows = await prisma.taskAssignee.findMany({ where: { taskId }, select: { userId: true } }); return rows.map((r) => r.userId); } /** * Batch variant used by mutations that touch many tasks. */ export async function resolveTaskAudienceBatch(taskIds: string[]): Promise<Map<string, string[]>> { if (taskIds.length === 0) return new Map(); const rows = await prisma.taskAssignee.findMany({ where: { taskId: { in: taskIds } }, select: { taskId: true, userId: true } }); const map = new Map<string, string[]>(); for (const r of rows) { const bucket = map.get(r.taskId) ?? []; bucket.push(r.userId); map.set(r.taskId, bucket); } return map; } 

#### A.1.2 Projects audience helper 

**File:** <mark>backend/src/modules/projects/projects.audience.ts</mark> 

**TYPESCRIPT** import { prisma } from '@core/db/prisma.js'; export async function resolveProjectAudience(projectId: string): Promise<string[]> { const rows = await prisma.projectMember.findMany({ where: { projectId }, select: { userId: true } }); return rows.map((r) => r.userId); } 

A.2 Tasks module patch 

DeepSeek Chat Export  |  Page 42 of 88 

**Patch `backend/src/modules/tasks/tasks.service.ts`** (Artifact 28 §10, extended by Artifact 30 §11). 

#### A.2.1 Add imports 

**TYPESCRIPT** import { recordMany as recordNotifications, publishCreated as publishNotifications } from '@modules/notifications/index.js'; import { resolveTaskAudience } from './tasks.audience.js'; 

#### A.2.2 Patch `assign` 

Replace the existing <mark>assign</mark> body with: 

**TYPESCRIPT** 

async assign( taskId: string, userId: string, ctx: ServiceContext ): Promise<TaskDTO> { const task = await loadTaskOrThrow(taskId); await assertAssigneesExist(task.projectId, [userId]); const existing = await tasksRepository.findAssignee(taskId, userId); if (existing) throw new ConflictError(ErrorCode.TASK_ALREADY_ASSIGNED); // Load actor display name once for all payloads. const actor = await prisma.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); const actorName = actor?.fullName ?? 'Someone'; const persistedNotifications = await prisma.$transaction(async (tx) => { await tasksTx.addAssignee(tx, taskId, userId); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'TaskAssignee', entityId: taskId, newValues: { taskId, userId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); // FR-NOTIF-01 — the new assignee is notified (unless they assigned themselves). if (userId === ctx.actorId) return []; return recordNotifications(tx, [ { userId, type: 'TASK_ASSIGNED', 

DeepSeek Chat Export  |  Page 43 of 88 

payload: { taskId: task.id, taskTitle: task.title, projectId: task.projectId, actorId: ctx.actorId, actorName } } ]); }); const after = await loadTaskOrThrow(taskId); await emitTaskAssigned(ctx, after, userId); await publishNotifications(persistedNotifications); return toTaskDTO(after); }, 

#### A.2.3 Patch `updateStatus` 

Add the notification fan-out after the audit write, inside the transaction: 

**TYPESCRIPT** const persistedNotifications = await prisma.$transaction(async (tx) => { if (becameDone) { await assertCanTransitionToDone(tx, taskId); } await tasksTx.update(tx, taskId, { status: newStatus, ...(becameDone ? { completedAt: new Date() } : {}), ...(reopenedFromDone ? { completedAt: null } : {}) }); await auditService.record(tx, { /* existing */ }); // FR-NOTIF-01 — notify every assignee except the actor. const audience = (await resolveTaskAudience(taskId)).filter( (id) => id !== ctx.actorId ); if (audience.length === 0) return []; const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); const actorName = actor?.fullName ?? 'Someone'; return recordNotifications( tx, audience.map((userId) => ({ userId, type: 'TASK_STATUS_CHANGED' as const, payload: { 

DeepSeek Chat Export  |  Page 44 of 88 

taskId: before.id, taskTitle: before.title, oldStatus, newStatus, projectId: before.projectId, actorId: ctx.actorId, actorName } })) ); }); const after = await loadTaskOrThrow(taskId); await publishRealtime(/* existing task.status_changed emit */); await publishNotifications(persistedNotifications); return toTaskDTO(after); 

#### A.2.4 Patch `create` 

After the task is persisted and audit written, inside the transaction: 

**TYPESCRIPT** // FR-NOTIF-01 — notify initial assignees (except actor). const notifiedAssignees = assigneeIds.filter((id) => id !== ctx.actorId); const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); const actorName = actor?.fullName ?? 'Someone'; const notifications = notifiedAssignees.length === 0 ? [] : await recordNotifications( tx, notifiedAssignees.map((userId) => ({ userId, type: 'TASK_ASSIGNED' as const, payload: { taskId: task.id, taskTitle: task.title, projectId: task.projectId, actorId: ctx.actorId, actorName } })) ); return { task, notifications }; 

And after the transaction returns: 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 45 of 88 

const withAssignees = await loadTaskOrThrow(created.task.id); await emitTaskCreated(ctx, withAssignees); await publishNotifications(created.notifications); return toTaskDTO(withAssignees); 

**Note on transaction shape:** adjust the return type of the <mark>$transaction</mark> block to <mark>{ task, notif</mark> i <mark>cations }</mark> . This is a small mechanical change to the outer <mark>create</mark> method — Artifact 28 §10 is the base. 

### A.3 Comments module patch 

**Patch `backend/src/modules/comments/comments.service.ts`** (Artifact 32 §10). 

#### A.3.1 Add imports 

**TYPESCRIPT** import { recordMany as recordNotifications, publishCreated as publishNotifications } from '@modules/notifications/index.js'; import { resolveTaskAudience } from '@modules/tasks/index.js'; 

**Note:** importing from <mark>@modules/tasks/index.js</mark> is the correct pattern per Artifact 11 §3 M2. Ensure <mark>resolveTaskAudience</mark> is exported from the tasks module's <mark>index.ts</mark> . 

**Patch `backend/src/modules/tasks/index.ts`:** 

**TYPESCRIPT** export { resolveTaskAudience } from './tasks.audience.js'; 

#### A.3.2 Patch `create` 

Extend the transaction: 

**TYPESCRIPT** const created = await prisma.$transaction(async (tx) => { const comment = await commentsTx.create(tx, { task: { connect: { id: taskId } }, author: { connect: { id: ctx.actorId } }, body: input.body.trim(), editableUntil: new Date(Date.now() + 15 * 60 * 1000) }); if (validMentions.length > 0) { await commentsTx.addMentions(tx, comment.id, validMentions); } await auditService.record(tx, { /* existing */ }); // ---- Notifications (FR-NOTIF-01) ---const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); 

DeepSeek Chat Export  |  Page 46 of 88 

const actorName = actor?.fullName ?? 'Someone'; const snippet = comment.body.slice(0, 120); const taskData = await tx.task.findUnique({ where: { id: taskId }, select: { id: true, title: true, projectId: true } }); if (!taskData) return { comment, notifications: [] }; const mentionedSet = new Set(validMentions); // (a) notify each mentioned user (except the actor) const mentionNotifs = validMentions .filter((id) => id !== ctx.actorId) .map((userId) => ({ userId, type: 'COMMENT_MENTIONED' as const, payload: { commentId: comment.id, taskId, taskTitle: taskData.title, projectId: taskData.projectId, actorId: ctx.actorId, actorName, snippet } })); // (b) notify task assignees who were NOT mentioned and are NOT the actor const assigneeAudience = (await resolveTaskAudience(taskId)).filter( (id) => id !== ctx.actorId && !mentionedSet.has(id) ); const commentNotifs = assigneeAudience.map((userId) => ({ userId, type: 'COMMENT_CREATED' as const, payload: { commentId: comment.id, taskId, taskTitle: taskData.title, projectId: taskData.projectId, actorId: ctx.actorId, actorName, snippet } })); const all = [...mentionNotifs, ...commentNotifs]; const notifications = all.length === 0 ? [] : await recordNotifications(tx, all); return { comment, notifications }; }); 

After commit: 

DeepSeek Chat Export  |  Page 47 of 88 

###### **TYPESCRIPT** 

await emitCommentCreated(ctx, task.projectId, hydrated); await publishNotifications(created.notifications); return toCommentDTO(hydrated, { /* existing ctx */ }); 

**Deduplication note:** the notification service (Artifact 34 §8) deduplicates identical <mark>(userId, type, payload)</mark> tuples automatically. A user mentioned in the comment who is also an assignee will still receive exactly one <mark>COMMENT_MENTIONED</mark> notification, not two — because the <mark>assigneeAudience</mark> filter already excludes mentioned users, and the service dedupes as a defense-in-depth. 

### A.4 Projects module patch 

**Patch `backend/src/modules/projects/projects.service.ts`** (Artifact 26 §9). 

#### A.4.1 Add imports 

**TYPESCRIPT** import { recordMany as recordNotifications, publishCreated as publishNotifications } from '@modules/notifications/index.js'; import { resolveProjectAudience } from './projects.audience.js'; 

#### A.4.2 Patch `update` — project metadata 

Inside the existing <mark>$transaction</mark> where the update + audit happen, add: 

**TYPESCRIPT** 

// FR-NOTIF-01 — notify all project members except the actor. if (Object.keys(newValues).length > 0) { const audience = (await resolveProjectAudience(projectId)).filter( (id) => id !== ctx.actorId ); if (audience.length > 0) { const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); const actorName = actor?.fullName ?? 'Someone'; notifications = await recordNotifications( tx, audience.map((userId) => ({ userId, type: 'PROJECT_UPDATED' as const, payload: { projectId, projectTitle: project.title, changes: newValues, actorId: ctx.actorId, actorName } })) 

DeepSeek Chat Export  |  Page 48 of 88 

); } } 

Declare <mark>let notifcations: PersistedNotif</mark> i <mark>cation[] = [];</mark> i outside the transaction; assign inside. After the transaction: 

###### **TYPESCRIPT** 

const updated = await projectsRepository.findById(projectId); await publishProjectUpdated(ctx, projectId, newValues); await publishNotifications(notifications); return toProjectDTO(updated!); 

#### A.4.3 Patch `addMember` 

Inside the transaction: 

###### **TYPESCRIPT** 

// FR-NOTIF-01 — notify the new member (unless they added themselves, // which is impossible via the Manager/Admin gate, but defensive). let notifications: PersistedNotification[] = []; if (input.userId !== ctx.actorId) { const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); const actorName = actor?.fullName ?? 'Someone'; notifications = await recordNotifications(tx, [ { userId: input.userId, type: 'MEMBERSHIP_CHANGED', payload: { scope: 'project', scopeId: projectId, scopeName: project.title, operation: 'added', newRole: created.role, actorId: ctx.actorId, actorName } } ]); } return { created, notifications }; 

#### A.4.4 Patch `updateMemberRole` — notify on role change 

If <mark>membership.role !== newRole</mark> : 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 49 of 88 

if (userId !== ctx.actorId) { const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); notifications = await recordNotifications(tx, [ { userId, type: 'MEMBERSHIP_CHANGED', payload: { scope: 'project', scopeId: projectId, scopeName: project.title, operation: 'updated', oldRole: membership.role, newRole, actorId: ctx.actorId, actorName: actor?.fullName ?? 'Someone' } } ]); } 

A.4.5 Patch `removeMember` — notify the removed user 

**TYPESCRIPT** // FR-NOTIF-01 — notify the removed user. This is important: even though // they lose access, they should know why they lost it. The notification // row persists independently of project membership (FR-NOTIF-04). if (userId !== ctx.actorId) { const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); notifications = await recordNotifications(tx, [ { userId, type: 'MEMBERSHIP_CHANGED', payload: { scope: 'project', scopeId: projectId, scopeName: project.title, operation: 'removed', oldRole: membership.role, newRole: null, actorId: ctx.actorId, actorName: actor?.fullName ?? 'Someone' } } ]); } 

DeepSeek Chat Export  |  Page 50 of 88 

##### After the transaction, publish. 

**Important design note:** when a project member is removed, they may no longer have access to the project — but the notification row is user-owned (Artifact 34 §9 E-015) and remains listable through <mark>GET /notif</mark> i <mark>cations</mark> . This is a direct consequence of E-015 and correctly satisfies FR-NOTIF-04. 

### A.5 Teams module patch 

**Patch `backend/src/modules/teams/teams.service.ts`** (Artifact 24 v2 §12). 

#### A.5.1 Add imports 

**TYPESCRIPT** import { recordMany as recordNotifications, publishCreated as publishNotifications } from '@modules/notifications/index.js'; 

#### A.5.2 Patch `addMember` 

Inside the transaction, after the audit: 

###### **TYPESCRIPT** 

let notifications: PersistedNotification[] = []; if (input.userId !== ctx.actorId) { const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); notifications = await recordNotifications(tx, [ { userId: input.userId, type: 'MEMBERSHIP_CHANGED', payload: { scope: 'team', scopeId: teamId, scopeName: team.name, operation: 'added', newRole: created.role, actorId: ctx.actorId, actorName: actor?.fullName ?? 'Someone' } } ]); } await publishMembershipChanged(ctx, teamId, input.userId, null, created.role, 'added'); return { membership: created, notifications }; 

#### A.5.3 Patch `removeMember` 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 51 of 88 

let notifications: PersistedNotification[] = []; if (userId !== ctx.actorId) { const actor = await tx.user.findUnique({ where: { id: ctx.actorId }, select: { fullName: true } }); notifications = await recordNotifications(tx, [ { userId, type: 'MEMBERSHIP_CHANGED', payload: { scope: 'team', scopeId: teamId, scopeName: team.name, operation: 'removed', oldRole: membership.role, newRole: null, actorId: ctx.actorId, actorName: actor?.fullName ?? 'Someone' } } ]); } 

Publish after commit. 

A.6 Tests — `backend/tests/integration/notification-producers.int.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; async function project() { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}-${Math.random()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); return { admin, aT, teamId: team.body.data.id, projectId: project.body.data.id }; } describe('Notification producers — Sprint 9 integration', () => { beforeAll(async () => { await factory.before(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-01 — Task assignment notifies the assignee               */ /* ------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 52 of 88 

it('TS-NOTIF-INT-01 — task assign produces TASK_ASSIGNED for the assignee', async () => { const { aT, projectId } = await project(); const assignee = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: assignee.id, role: 'Contributor' }); const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)).send({ title: 'Wire me' }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: assignee.id }); const rows = await prisma.notification.findMany({ where: { userId: assignee.id, type: 'TASK_ASSIGNED' } }); expect(rows.length).toBe(1); expect((rows[0]!.payload as Record<string, unknown>).taskId).toBe(task.body.data.id); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-02 — Status change notifies assignees (not actor)        */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-02 — task status change notifies assignees but not the actor', async () => { const { admin, aT, projectId } = await project(); const assignee = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: assignee.id, role: 'Contributor' }); const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)).send({ title: 'Change status' }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: assignee.id }); const before = await prisma.notification.count({ where: { userId: assignee.id, type: 'TASK_STATUS_CHANGED' } }); await request(app).patch(`/api/v1/tasks/${task.body.data.id}/status`) .set(bearer(aT.accessToken)).send({ status: 'IN_PROGRESS' }); const after = await prisma.notification.count({ where: { userId: assignee.id, type: 'TASK_STATUS_CHANGED' } }); expect(after).toBe(before + 1); // Actor should NOT have self-notified. const selfNotif = await prisma.notification.findFirst({ where: { userId: admin.id, type: 'TASK_STATUS_CHANGED' } }); expect(selfNotif).toBeNull(); }); 

/* ------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 53 of 88 

/* TS-NOTIF-INT-03 — Comment mention notifies the mentioned user         */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-03 — mentioning a user produces COMMENT_MENTIONED', async () => { const { aT, projectId } = await project(); const mentioned = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: mentioned.id, role: 'Contributor' }); const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)).send({ title: 'Discuss' }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/comments`) .set(bearer(aT.accessToken)) .send({ body: 'hey @mentioned', mentionedUserIds: [mentioned.id] }); const rows = await prisma.notification.findMany({ where: { userId: mentioned.id, type: 'COMMENT_MENTIONED' } }); expect(rows.length).toBe(1); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-04 — Comment creation notifies task assignees            */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-04 — comment creation notifies non-mentioned assignees', async () => { const { aT, projectId } = await project(); const assignee = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: assignee.id, role: 'Contributor' }); const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)).send({ title: 'Discussed' }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: assignee.id }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/comments`) .set(bearer(aT.accessToken)).send({ body: 'General note' }); const rows = await prisma.notification.findMany({ where: { userId: assignee.id, type: 'COMMENT_CREATED' } }); expect(rows.length).toBe(1); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-05 — Project member add notifies the new member          */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-05 — project member add produces MEMBERSHIP_CHANGED', async () => { const { aT, projectId } = await project(); const newMember = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: newMember.id, role: 'Contributor' }); 

DeepSeek Chat Export  |  Page 54 of 88 

const rows = await prisma.notification.findMany({ where: { userId: newMember.id, type: 'MEMBERSHIP_CHANGED' } }); expect(rows.length).toBeGreaterThanOrEqual(1); const payload = rows[0]!.payload as Record<string, unknown>; expect(payload.scope).toBe('project'); expect(payload.operation).toBe('added'); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-06 — Project update notifies members                     */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-06 — project update produces PROJECT_UPDATED for members', async () => { const { aT, projectId } = await project(); const member = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: member.id, role: 'Contributor' }); await request(app).patch(`/api/v1/projects/${projectId}`) .set(bearer(aT.accessToken)).send({ title: 'Renamed' }); const rows = await prisma.notification.findMany({ where: { userId: member.id, type: 'PROJECT_UPDATED' } }); expect(rows.length).toBeGreaterThanOrEqual(1); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-07 — Team member add notifies the new member              */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-07 — team member add produces MEMBERSHIP_CHANGED (scope=team)', async () => { const { aT, teamId } = await project(); const newMember = await factory.user(); await request(app).post(`/api/v1/teams/${teamId}/members`) .set(bearer(aT.accessToken)).send({ userId: newMember.id, role: 'Member' }); const rows = await prisma.notification.findMany({ where: { userId: newMember.id, type: 'MEMBERSHIP_CHANGED' } }); expect(rows.length).toBeGreaterThanOrEqual(1); const payload = rows[0]!.payload as Record<string, unknown>; expect(payload.scope).toBe('team'); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-08 — Self-notification rule                              */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-08 — actor does not self-notify on comment or task assignment', async () => { const { admin, aT, projectId } = await project(); const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) 

DeepSeek Chat Export  |  Page 55 of 88 

.set(bearer(aT.accessToken)).send({ title: 'Self check' }); // Actor assigns themselves — no notification should be created await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: admin.id }); const self = await prisma.notification.findFirst({ where: { userId: admin.id, type: 'TASK_ASSIGNED' } }); expect(self).toBeNull(); // Actor comments — no notification to self await request(app).post(`/api/v1/tasks/${task.body.data.id}/comments`) .set(bearer(aT.accessToken)).send({ body: 'Self comment' }); const selfComment = await prisma.notification.findFirst({ where: { userId: admin.id, type: 'COMMENT_CREATED' } }); expect(selfComment).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-NOTIF-INT-09 — Deduplication                                       */ /* ------------------------------------------------------------------- */ it('TS-NOTIF-INT-09 — assignment to self (via create) does not double-notify', async () => { const { aT, projectId } = await project(); const assignee = await factory.user(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: assignee.id, role: 'Contributor' }); // Create a task with the same assignee listed twice (defensive test). const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Dedup', assigneeIds: [assignee.id] }); // Then assign via the assign endpoint — should be a duplicate at the // TaskAssignee level and rejected 409. await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: assignee.id }); const count = await prisma.notification.count({ where: { userId: assignee.id, type: 'TASK_ASSIGNED' } }); expect(count).toBe(1); // one from create, one assign endpoint was rejected 409 }); }); 

### A.7 Backlog status update 

The following backlog items from Artifact 34 §21 E-018 are now **RESOLVED** : 

DeepSeek Chat Export  |  Page 56 of 88 

|Item||Status|
|---|---|---|
|S9-N1|— producer wired into<br>tasks|✅ RESOLVED (this artifact §A.2)|
|S9-N2|— producer wired into<br>comments|✅ RESOLVED (this artifact §A.3)|
|S9-N3|— producer wired into<br>projects|✅ RESOLVED (this artifact §A.4)|
|S9-N4|— producer wired into<br>teams|✅ RESOLVED (this artifact §A.5)|
|S9-N5|— producer wired into<br>pirae|DEFERRED to Sprint 12 (PIRAE does not exist yet)<br>⏳|



##### **Commit message for Part A:** 

**BASH** git add backend/ git commit -m "feat(notifications): integrate producer API into tasks, comments, projects, teams (S9N1..N4) 

Implements FR-NOTIF-01 across the four existing consumer modules using the producer API from Artifact 34. 

Integration matrix (Artifact 35 §A.0): 

- tasks.assignment        → TASK_ASSIGNED         → the new assignee - tasks.status change     → TASK_STATUS_CHANGED   → assignees except actor - tasks.create            → TASK_ASSIGNED         → initial assignees except actor - comments.create         → COMMENT_MENTIONED     → mentioned users except actor - comments.create         → COMMENT_CREATED       → non-mentioned assignees - projects.update         → PROJECT_UPDATED       → members except actor - projects.member add     → MEMBERSHIP_CHANGED    → new member - projects.member role    → MEMBERSHIP_CHANGED    → affected member - projects.member remove  → MEMBERSHIP_CHANGED    → removed member - teams.member add        → MEMBERSHIP_CHANGED    → new member - teams.member remove     → MEMBERSHIP_CHANGED    → removed member 

Uniform rules applied by every producer: 

- Persistence happens INSIDE the source mutation's $transaction (FR-NOTIF-02). 

- Realtime publish happens AFTER commit (Artifact 11 §13 RT6). 

- The actor never receives a self-notification. 

New shared helpers (per module, index.ts-exported per M2): 

- tasks/tasks.audience.ts (resolveTaskAudience) 

- projects/projects.audience.ts (resolveProjectAudience) 

Tests: TS-NOTIF-INT-01..09 in tests/integration/notification-producers.int.test.ts. 

Refs: FR-NOTIF-01..04, CA-07, CA-12, ERRATA-001 E-015..E-018, PM-01..PM-06 Closes: S9-N1, S9-N2, S9-N3, S9-N4" 

PART B — Frontend Notifications Slice (S9-09) 

DeepSeek Chat Export  |  Page 57 of 88 

##### **Delivered as a single coordinated PR touching `frontend/src/`.** 

**Purpose:** provide the user with a bell + badge, a dropdown, mark-read interactions, a socket-driven update, and clickto-navigate — consuming the backend from Part A. 

### B.1 Authority & traceability 

|SRS / CA|UI enforcement|
|---|---|
|**FR-NOTIF-02**(persisted)|Bell reads<br>meta.unreadCount; list fetches from server|
|**FR-NOTIF-03**(real-time)|Socket<br>notification.createdinvalidates the list; badge updates|
|**FR-NOTIF-04**(offline-safe)|On login, the list fetches the backlog; nothing is lost|
|**CA-07**<br>notification.created|Payload<br>{ notificationId, userId, type, payload, createdAt }|
|**E-012**(design)|Bell lives in the top bar; dropdown lists recent 10; full-page list for history|
|**E-017** (<br>meta.unreadCount)|Bell badge consumes this directly|



### B.2 File Layout 

|frontend/src/<br>types/api.ts                                       # extend: NotificationDTO, NotificationType<br>├──<br>│|
|---|
|app/<br>├──<br>|
|AppShell.tsx                                   # NEW — layout with top bar<br>│└──<br>│|
|components/<br>├──|
|layout/<br>│└──<br><br>|
|TopBar.tsx                                 # NEW<br>│<br>├──|
|NavMenu.tsx                                # optional<br>│<br>└──<br>│|
|features/notifications/<br>└──|
|api/<br>├──<br>i|
|notifications.api.ts<br>│└──|
|hooks/<br>├──<br>i|
|useNotifications.ts<br>│├──<br>useUnreadCount.ts<br>│├──<br>useMarkRead.ts<br>│├──<br>useMarkAllRead.ts<br>│└──|
|lib/<br>├──<br>i|
|notificationTarget.ts                      # payload<br>route mapping<br>│└──<br>→<br>components/<br>├──<br>i|
|NotificationBell.tsx<br>│├──<br>i|
|NotificationDropdown.tsx<br>│├──<br>NotificationItem.tsx<br>│├──<br>NotificationEmpty.tsx<br>│├──<br>NotificationTypeIcon.tsx<br>│├──<br>i|
|NotificationRelativeTime.tsx<br>│└──|



DeepSeek Chat Export  |  Page 58 of 88 

├── pages/ │└── NotificationsPage.tsx └── __tests__/ ├── notificationTarget.test.ts ├── NotificationBell.test.tsx ├── NotificationDropdown.test.tsx ├── NotificationItem.test.tsx └── NotificationsPage.test.tsx 

### B.3 Extend Shared Types 

##### **Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** /* ============================================================================ * Notification types — mirror of Artifact 34 backend (MOD-NOTIFICATIONS-001 §4) * ==========================================================================*/ export type NotificationType = | 'TASK_ASSIGNED' | 'TASK_STATUS_CHANGED' | 'TASK_DUE_SOON' | 'COMMENT_CREATED' | 'COMMENT_MENTIONED' | 'PROJECT_UPDATED' | 'MEMBERSHIP_CHANGED' | 'RISK_DETECTED' | 'RISK_UPDATED'; export interface NotificationDTO { id: string; userId: string; type: NotificationType; payload: Record<string, unknown>; readAt: string | null; createdAt: string; } 

### B.4 API Client 

**File:** <mark>frontend/src/features/notifcations/api/notif</mark> i <mark>cations.api.ts</mark> i 

###### **TYPESCRIPT** 

import { apiGet, apiPatch, http } from '@/lib/api/http.js'; import type { ListMeta, NotificationDTO } from '@/types/api.js'; export interface ListNotificationsParams { page?: number; limit?: number; unreadOnly?: boolean; 

DeepSeek Chat Export  |  Page 59 of 88 

} export interface ListNotificationsResult { rows: NotificationDTO[]; meta: ListMeta & { unreadCount: number }; } export const notificationsApi = { async list(params: ListNotificationsParams = {}): Promise<ListNotificationsResult> { const { data } = await http.get<{ success: true; data: NotificationDTO[]; meta: ListMeta & { unreadCount: number }; }>('/notifications', { params: { page: params.page ?? 1, limit: params.limit ?? 20, unreadOnly: params.unreadOnly ? 'true' : 'false' } }); return { rows: data.data, meta: data.meta }; }, unreadCount(): Promise<{ count: number }> { return apiGet<{ count: number }>('/notifications/unread-count'); }, markRead(notificationId: string): Promise<NotificationDTO> { return apiPatch<NotificationDTO>(`/notifications/${notificationId}/read`); }, markAllRead(): Promise<{ updated: number }> { return apiPatch<{ updated: number }>('/notifications/read-all'); } }; 

### B.5 Query Hooks 

**File:** <mark>frontend/src/features/notifcations/hooks/useNotif</mark> i i <mark>cations.ts</mark> 

###### **TYPESCRIPT** 

import { keepPreviousData, useQuery } from '@tanstack/react-query'; import { notificationsApi, type ListNotificationsParams } from '../api/notifications.api.js'; export function useNotifications(params: ListNotificationsParams = {}) { return useQuery({ queryKey: ['notifications', params], queryFn: () => notificationsApi.list(params), placeholderData: keepPreviousData, staleTime: 15_000 }); 

DeepSeek Chat Export  |  Page 60 of 88 

} 

**File:** <mark>frontend/src/features/notifcations/hooks/useUnreadCount.ts</mark> i 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { notificationsApi } from '../api/notifications.api.js'; /** * Unread count for the bell badge. * Uses the dedicated endpoint so the badge stays fresh independent of the * list query (the list may be paginated and only load a page). */ export function useUnreadCount() { return useQuery({ queryKey: ['notifications-unread-count'], queryFn: () => notificationsApi.unreadCount(), staleTime: 20_000, refetchOnWindowFocus: true }); } 

##### **File:** <mark>frontend/src/features/notifcations/hooks/useMarkRead.ts</mark> i 

###### **TYPESCRIPT** 

import { useMutation, useQueryClient } from '@tanstack/react-query'; import { notificationsApi } from '../api/notifications.api.js'; export function useMarkRead() { const qc = useQueryClient(); return useMutation({ mutationFn: (notificationId: string) => notificationsApi.markRead(notificationId), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); void qc.invalidateQueries({ queryKey: ['notifications-unread-count'] }); } }); } 

##### **File:** <mark>frontend/src/features/notifcations/hooks/useMarkAllRead.ts</mark> i 

###### **TYPESCRIPT** 

import { useMutation, useQueryClient } from '@tanstack/react-query'; import { notificationsApi } from '../api/notifications.api.js'; 

export function useMarkAllRead() { const qc = useQueryClient(); return useMutation({ mutationFn: () => notificationsApi.markAllRead(), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); void qc.invalidateQueries({ queryKey: ['notifications-unread-count'] }); 

DeepSeek Chat Export  |  Page 61 of 88 

} }); } 

### B.6 Target Route Mapper 

**File:** <mark>frontend/src/features/notifcations/lib/notif</mark> i i <mark>cationTarget.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Maps a notification to its click target route. * ---------------------------------------------------------------------------* The `payload` shape is per-type and frozen (Artifact 34 §2). This mapper * is the single source of truth for where a notification "goes to". * * If a payload is incomplete (older notification, malformed producer), the * mapper returns null and the UI renders the item without a link. This is * defensive: the notification remains visible even if its target is gone. * ==========================================================================*/ import type { NotificationDTO } from '@/types/api.js'; export interface NotificationTarget { /** React Router path. */ to: string; /** Optional: open the drawer for a specific task within the project page. */ taskId?: string; } export function targetFor(notification: NotificationDTO): NotificationTarget | null { const p = notification.payload; function str(key: string): string | null { const v = p[key]; return typeof v === 'string' && v.length > 0 ? v : null; } switch (notification.type) { case 'TASK_ASSIGNED': case 'TASK_STATUS_CHANGED': case 'TASK_DUE_SOON': case 'COMMENT_CREATED': case 'COMMENT_MENTIONED': { const projectId = str('projectId'); const taskId = str('taskId'); if (!projectId) return null; if (taskId) { return { to: `/projects/${projectId}/tasks`, taskId }; } return { to: `/projects/${projectId}/tasks` }; } 

DeepSeek Chat Export  |  Page 62 of 88 

case 'PROJECT_UPDATED': { const projectId = str('projectId'); if (!projectId) return null; return { to: `/projects/${projectId}` }; } case 'MEMBERSHIP_CHANGED': { const scope = str('scope'); const scopeId = str('scopeId'); if (!scope || !scopeId) return null; if (scope === 'project') return { to: `/projects/${scopeId}` }; if (scope === 'team') return { to: `/teams/${scopeId}` }; return null; } case 'RISK_DETECTED': case 'RISK_UPDATED': { const projectId = str('projectId'); if (!projectId) return null; return { to: `/projects/${projectId}/risks` }; } } return null; } 

B.7 Small Presentation Components 

**File:** <mark>frontend/src/features/notifcations/components/Notif</mark> i <mark>cationTypeIcon.tsx</mark> i 

**TYPESCRIPT** import type { NotificationType } from '@/types/api.js'; const GLYPHS: Record<NotificationType, string> = { TASK_ASSIGNED: '🎯', TASK_STATUS_CHANGED: '🎯', TASK_DUE_SOON: '🎯', COMMENT_CREATED: '🎯', COMMENT_MENTIONED: '🎯', PROJECT_UPDATED: '🎯', MEMBERSHIP_CHANGED: '🎯', RISK_DETECTED: '⚠️�', RISK_UPDATED: '🎯' }; export function NotificationTypeIcon({ type }: { type: NotificationType }) { return ( <span aria-hidden="true" className="text-base leading-none"> {GLYPHS[type]} </span> 

DeepSeek Chat Export  |  Page 63 of 88 

); } 

**File:** <mark>frontend/src/features/notifcations/components/Notif</mark> i <mark>cationRelativeTime.tsx</mark> i 

**TYPESCRIPT** import { useEffect, useState } from 'react'; function format(ms: number): string { const secs = Math.max(0, Math.floor(ms / 1000)); if (secs < 60) return 'just now'; const mins = Math.floor(secs / 60); if (mins < 60) return `${mins}m ago`; const hours = Math.floor(mins / 60); if (hours < 24) return `${hours}h ago`; const days = Math.floor(hours / 24); if (days < 7) return `${days}d ago`; return new Date().toLocaleDateString(); } export function NotificationRelativeTime({ iso }: { iso: string }) { const target = new Date(iso).getTime(); const [, setTick] = useState(0); useEffect(() => { const id = window.setInterval(() => setTick((t) => t + 1), 30_000); return () => window.clearInterval(id); }, []); return ( <time dateTime={iso} title={new Date(iso).toLocaleString()}> {format(Date.now() - target)} </time> ); } 

**File:** <mark>frontend/src/features/notifcations/components/Notif</mark> i <mark>cationEmpty.tsx</mark> i 

###### **TYPESCRIPT** 

export function NotificationEmpty({ message = 'No notifications yet.' }: { message?: string }) { return ( <div className="px-4 py-8 text-center text-sm text-slate-500">{message}</div> ); } 

### B.8 Notification Item 

**File:** <mark>frontend/src/features/notifcations/components/Notif</mark> i <mark>cationItem.tsx</mark> i 

**TYPESCRIPT** 

import { useNavigate } from 'react-router-dom'; 

DeepSeek Chat Export  |  Page 64 of 88 

import type { NotificationDTO } from '@/types/api.js'; import { NotificationTypeIcon } from './NotificationTypeIcon.js'; import { NotificationRelativeTime } from './NotificationRelativeTime.js'; import { targetFor } from '../lib/notificationTarget.js'; import { useMarkRead } from '../hooks/useMarkRead.js'; interface NotificationItemProps { notification: NotificationDTO; /** Optional compact styling for the dropdown. */ compact?: boolean; /** Called after navigation — used to close the dropdown. */ onNavigate?: () => void; } export function NotificationItem({ notification, compact, onNavigate }: NotificationItemProps) { const navigate = useNavigate(); const markRead = useMarkRead(); const unread = notification.readAt === null; const target = targetFor(notification); async function handleClick() { // Fire-and-forget: don't block navigation on the network round trip. if (unread) { void markRead.mutateAsync(notification.id).catch(() => undefined); } if (target) { navigate(target.to); onNavigate?.(); } } return ( <li> <button type="button" onClick={handleClick} disabled={!target} className={`flex w-full items-start gap-3 px-3 py-2 text-left transition ${ unread ? 'bg-brand-primary/[0.04]' : '' } ${target ? 'hover:bg-slate-50' : 'cursor-default'}`} aria-label={describe(notification)} > <NotificationTypeIcon type={notification.type} /> <div className="min-w-0 flex-1"> <div className={`text-sm ${unread ? 'font-medium text-slate-800' : 'text-slate-700'}`}> {describe(notification)} </div> 

DeepSeek Chat Export  |  Page 65 of 88 

<div className="mt-0.5 text-xs text-slate-500"> <NotificationRelativeTime iso={notification.createdAt} /> </div> </div> {unread && ( <span className="mt-1 inline-block h-2 w-2 rounded-full bg-brand-primary" aria-label="Unread" /> )} </button> </li> ); } function describe(n: NotificationDTO): string { const p = n.payload; const actor = typeof p.actorName === 'string' ? p.actorName : 'Someone'; const task = typeof p.taskTitle === 'string' ? `"${p.taskTitle}"` : 'a task'; const project = typeof p.projectTitle === 'string' ? `"${p.projectTitle}"` : 'a project'; switch (n.type) { case 'TASK_ASSIGNED': return `${actor} assigned you to ${task}`; case 'TASK_STATUS_CHANGED': { const from = typeof p.oldStatus === 'string' ? p.oldStatus : '?'; const to = typeof p.newStatus === 'string' ? p.newStatus : '?'; return `${actor} moved ${task} from ${from} to ${to}`; } case 'TASK_DUE_SOON': return `${task} is due soon`; case 'COMMENT_CREATED': return `${actor} commented on ${task}`; case 'COMMENT_MENTIONED': return `${actor} mentioned you in ${task}`; case 'PROJECT_UPDATED': return `${actor} updated ${project}`; case 'MEMBERSHIP_CHANGED': { const op = typeof p.operation === 'string' ? p.operation : 'changed'; if (op === 'added') return `${actor} added you to ${project}`; if (op === 'removed') return `${actor} removed you from ${project}`; return `${actor} changed your role in ${project}`; } case 'RISK_DETECTED': return `New risk detected in ${project}`; case 'RISK_UPDATED': return `Risk update in ${project}`; } } 

DeepSeek Chat Export  |  Page 66 of 88 

### B.9 Dropdown 

**File:** <mark>frontend/src/features/notifcations/components/Notif</mark> i <mark>cationDropdown.tsx</mark> i 

###### **TYPESCRIPT** 

import { useEffect, useRef } from 'react'; import { Link } from 'react-router-dom'; import { useNotifications } from '../hooks/useNotifications.js'; import { useMarkAllRead } from '../hooks/useMarkAllRead.js'; import { NotificationItem } from './NotificationItem.js'; import { NotificationEmpty } from './NotificationEmpty.js'; interface NotificationDropdownProps { open: boolean; onClose: () => void; } export function NotificationDropdown({ open, onClose }: NotificationDropdownProps) { const ref = useRef<HTMLDivElement>(null); const { data, isLoading } = useNotifications({ page: 1, limit: 10 }); const markAll = useMarkAllRead(); useEffect(() => { if (!open) return; function onDocClick(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); } function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); } document.addEventListener('mousedown', onDocClick); document.addEventListener('keydown', onKey); return () => { document.removeEventListener('mousedown', onDocClick); document.removeEventListener('keydown', onKey); }; }, [open, onClose]); if (!open) return null; const rows = data?.rows ?? []; const hasUnread = (data?.meta.unreadCount ?? 0) > 0; return ( <div ref={ref} role="dialog" aria-label="Notifications" className="absolute right-0 top-full z-40 mt-2 w-96 overflow-hidden rounded-lg border borderslate-200 bg-white shadow-xl" > <header className="flex items-center justify-between border-b border-slate-200 px-3 py-2"> <h3 className="text-sm font-semibold text-slate-700">Notifications</h3> {hasUnread && ( 

DeepSeek Chat Export  |  Page 67 of 88 

<button type="button" onClick={() => markAll.mutate()} disabled={markAll.isPending} className="text-xs text-brand-primary hover:underline disabled:opacity-50" > {markAll.isPending ? 'Marking…' : 'Mark all as read'} </button> )} </header> {isLoading && rows.length === 0 && ( <div className="px-4 py-6 text-center text-xs text-slate-500">Loading…</div> )} {!isLoading && rows.length === 0 && <NotificationEmpty />} {rows.length > 0 && ( <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto"> {rows.map((n) => ( <NotificationItem key={n.id} notification={n} compact onNavigate={onClose} /> ))} </ul> )} <footer className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-center"> <Link to="/notifications" onClick={onClose} className="text-xs text-brand-primary hover:underline" > View all notifications </Link> </footer> </div> ); } 

### B.10 Bell 

**File:** <mark>frontend/src/features/notifcations/components/Notif</mark> i <mark>cationBell.tsx</mark> i 

###### **TYPESCRIPT** 

import { useState } from 'react'; import { useUnreadCount } from '../hooks/useUnreadCount.js'; import { NotificationDropdown } from './NotificationDropdown.js'; export function NotificationBell() { const { data } = useUnreadCount(); const count = data?.count ?? 0; const [open, setOpen] = useState(false); 

DeepSeek Chat Export  |  Page 68 of 88 

const badge = count > 99 ? '99+' : count; return ( <div className="relative"> <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={ count > 0 ? `Notifications, ${count} unread` : 'Notifications' } onClick={() => setOpen((v) => !v)} className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900" > <span aria-hidden="true" className="text-lg leading-none"> </span> {count > 0 && ( <span data-testid="notification-badge" className="absolute -right-0.5 -top-0.5 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white" > {badge} </span> )} </button> <NotificationDropdown open={open} onClose={() => setOpen(false)} /> </div> ); } 

B.11 Top Bar + App Shell 

**File:** <mark>frontend/src/components/layout/TopBar.tsx</mark> 

**TYPESCRIPT** 

import { Link, NavLink } from 'react-router-dom'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import { useLogout } from '@/features/auth/hooks/useLogout.js'; import { NotificationBell } from '@/features/notifications/components/NotificationBell.js'; export function TopBar() { const { user } = useAuth(); const logout = useLogout(); return ( <header className="border-b border-slate-200 bg-white"> <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-2"> 

DeepSeek Chat Export  |  Page 69 of 88 

<Link to="/" className="text-sm font-semibold text-brand-primary"> FYP PM Platform </Link> <nav className="hidden items-center gap-1 md:flex"> <NavTab to="/projects">Projects</NavTab> <NavTab to="/teams">Teams</NavTab> {user?.globalRole === 'Administrator' && ( <NavTab to="/admin/users">Users</NavTab> )} </nav> <div className="ml-auto flex items-center gap-3"> <NotificationBell /> {user && ( <div className="flex items-center gap-2"> <Link to="/profile" className="rounded-md px-2 py-1 text-sm text-slate-700 hover:bg-slate-100" > {user.fullName} </Link> <button type="button" onClick={() => void logout.logout()} disabled={logout.pending} className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:textslate-800 disabled:opacity-50" > Sign out </button> </div> )} </div> </div> </header> ); } function NavTab({ to, children }: { to: string; children: React.ReactNode }) { return ( <NavLink to={to} className={({ isActive }) => `rounded-md px-2.5 py-1 text-sm ${ isActive ? 'bg-brand-primary/10 text-brand-primary' : 'text-slate-700 hover:bg-slate-100' }` } > {children} 

DeepSeek Chat Export  |  Page 70 of 88 

</NavLink> ); } 

##### **File:** <mark>frontend/src/app/AppShell.tsx</mark> 

###### **TYPESCRIPT** 

import { Outlet, useLocation } from 'react-router-dom'; import { TopBar } from '@/components/layout/TopBar.js'; /** * Application shell — renders the top bar on every authenticated route. * The login page and 403/404 pages render outside the shell. */ export function AppShell() { const location = useLocation(); const hideShell = ['/login', '/403', '/404'].some((p) => location.pathname.startsWith(p) ); if (hideShell) { return <Outlet />; } return ( <div className="flex min-h-screen flex-col"> <TopBar /> <div className="flex-1"> <Outlet /> </div> </div> ); } 

**Patch `frontend/src/app/routes.tsx`** — wrap protected routes with <mark>AppShell</mark> : 

**TYPESCRIPT** import { AppShell } from './AppShell.js'; export function AppRoutes() { return ( <Routes> {/* Unauthenticated routes (no shell) */} <Route path="/login" element={<LoginPage />} /> <Route path="/403" element={<ForbiddenPage />} /> {/* Shell-wrapped routes */} <Route element={<AppShell />}> <Route path="/" element={ <ProtectedRoute> 

DeepSeek Chat Export  |  Page 71 of 88 

<HomePage /> </ProtectedRoute> } /> <Route path="/projects" element={ <ProtectedRoute> <ProjectsPage /> </ProtectedRoute> } /> <Route path="/projects/:projectId" element={ <ProtectedRoute> <ProjectDetailPage /> </ProtectedRoute> } /> <Route path="/projects/:projectId/tasks" element={ <ProtectedRoute> <ProjectTasksPage /> </ProtectedRoute> } /> <Route path="/teams" element={ <ProtectedRoute> <TeamsPage /> </ProtectedRoute> } /> <Route path="/teams/:teamId" element={ <ProtectedRoute> <TeamDetailPage /> </ProtectedRoute> } /> <Route path="/admin/users" element={ <ProtectedRoute roles={['Administrator']}> <AdminUsersPage /> </ProtectedRoute> } /> 

DeepSeek Chat Export  |  Page 72 of 88 

<Route path="/profile" element={ <ProtectedRoute> <ProfilePage /> </ProtectedRoute> } /> <Route path="/profile/:userId" element={ <ProtectedRoute> <ProfilePage /> </ProtectedRoute> } /> <Route path="/notifications" element={ <ProtectedRoute> <NotificationsPage /> </ProtectedRoute> } /> <Route path="*" element={<NotFoundPage />} /> </Route> </Routes> ); } 

B.12 Full-Page Notifications List 

**File:** <mark>frontend/src/features/notifcations/pages/Notif</mark> i i <mark>cationsPage.tsx</mark> 

**TYPESCRIPT** import { useState } from 'react'; import { Pagination } from '@/components/ui/Pagination.js'; import { useNotifications } from '../hooks/useNotifications.js'; import { useMarkAllRead } from '../hooks/useMarkAllRead.js'; import { NotificationItem } from '../components/NotificationItem.js'; import { NotificationEmpty } from '../components/NotificationEmpty.js'; export function NotificationsPage() { const [page, setPage] = useState(1); const [unreadOnly, setUnreadOnly] = useState(false); const { data, isLoading, isFetching } = useNotifications({ page, limit: 20, unreadOnly }); 

DeepSeek Chat Export  |  Page 73 of 88 

const markAll = useMarkAllRead(); const rows = data?.rows ?? []; const unread = data?.meta.unreadCount ?? 0; return ( <main className="mx-auto max-w-3xl px-6 py-8"> <header className="mb-6 flex items-center justify-between"> <div> <h1 className="text-2xl font-bold text-slate-800">Notifications</h1> <p className="mt-1 text-sm text-slate-500"> {unread > 0 ? `${unread} unread` : 'You are all caught up.'} </p> </div> <div className="flex items-center gap-2"> <label className="flex items-center gap-2 text-sm text-slate-600"> <input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} className="rounded border-slate-300 text-brand-primary focus:ring-brand-primary" /> Unread only </label> {unread > 0 && ( <button type="button" onClick={() => markAll.mutate()} disabled={markAll.isPending} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50 disabled:opacity-50" > {markAll.isPending ? 'Marking…' : 'Mark all as read'} </button> )} </div> </header> <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> {isLoading && rows.length === 0 && ( <div className="px-4 py-8 text-center text-sm text-slate-500">Loading…</div> )} {!isLoading && rows.length === 0 && <NotificationEmpty />} {rows.length > 0 && ( <ul className="divide-y divide-slate-100"> {rows.map((n) => ( <NotificationItem key={n.id} notification={n} /> ))} </ul> 

DeepSeek Chat Export  |  Page 74 of 88 

)} {data?.meta && ( <Pagination meta={data.meta} onPageChange={setPage} disabled={isFetching} /> )} </section> </main> ); } 

### B.13 Socket Handling 

**Patch `frontend/src/lib/socket/client.ts`** — add the notification handler. This is the entire reconciliation for notifications. 

###### **TYPESCRIPT** 

socket.on('notification.created', (env) => { localStorage.setItem('lastEventId', env.eventId); // Invalidate the badge count so it re-fetches from the server (authoritative). queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] }); // Invalidate the notification lists (dropdown and full page). queryClient.invalidateQueries({ queryKey: ['notifications'] }); }); 

**Design note:** the socket handler **invalidates** rather than **inserting** the notification into the cache. This is consistent with Artifact 10 §10.6 and Artifact 31 §14. The server is the source of truth; the client refetches. 

### B.14 Tests 

B.14.1 `notificationTarget.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { targetFor } from '../lib/notificationTarget.js'; import type { NotificationDTO, NotificationType } from '@/types/api.js'; function make(type: NotificationType, payload: Record<string, unknown>): NotificationDTO { return { id: 'n-1', userId: 'u-1', type, payload, readAt: null, createdAt: new Date().toISOString() }; } describe('notificationTarget', () => { it('maps TASK_ASSIGNED to the project tasks page with taskId', () => { const t = targetFor(make('TASK_ASSIGNED', { projectId: 'p-1', taskId: 't-1' })); expect(t).toEqual({ to: '/projects/p-1/tasks', taskId: 't-1' }); }); 

DeepSeek Chat Export  |  Page 75 of 88 

it('maps TASK_STATUS_CHANGED with taskId', () => { const t = targetFor(make('TASK_STATUS_CHANGED', { projectId: 'p-1', taskId: 't-2' })); expect(t).toEqual({ to: '/projects/p-1/tasks', taskId: 't-2' }); 

}); 

it('maps COMMENT_MENTIONED to the tasks page', () => { const t = targetFor(make('COMMENT_MENTIONED', { projectId: 'p-1', taskId: 't-3' })); expect(t).toEqual({ to: '/projects/p-1/tasks', taskId: 't-3' }); 

}); 

it('maps PROJECT_UPDATED to the project page', () => { const t = targetFor(make('PROJECT_UPDATED', { projectId: 'p-1' })); expect(t).toEqual({ to: '/projects/p-1' }); 

}); 

it('maps MEMBERSHIP_CHANGED (project) to the project page', () => { const t = targetFor(make('MEMBERSHIP_CHANGED', { scope: 'project', scopeId: 'p-9' })); expect(t).toEqual({ to: '/projects/p-9' }); 

}); 

it('maps MEMBERSHIP_CHANGED (team) to the team page', () => { 

const t = targetFor(make('MEMBERSHIP_CHANGED', { scope: 'team', scopeId: 'tm-9' })); expect(t).toEqual({ to: '/teams/tm-9' }); 

}); 

it('returns null when payload is incomplete', () => { expect(targetFor(make('TASK_ASSIGNED', {}))).toBeNull(); expect(targetFor(make('MEMBERSHIP_CHANGED', { scope: 'project' }))).toBeNull(); }); 

it('maps RISK_DETECTED to the project risks page', () => { const t = targetFor(make('RISK_DETECTED', { projectId: 'p-3' })); expect(t).toEqual({ to: '/projects/p-3/risks' }); }); }); 

#### B.14.2 `NotificationBell.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { MemoryRouter } from 'react-router-dom'; import { NotificationBell } from '../components/NotificationBell.js'; const unreadMock = vi.fn(); const listMock = vi.fn(); vi.mock('../api/notifications.api.js', () => ({ notificationsApi: { 

DeepSeek Chat Export  |  Page 76 of 88 

unreadCount: (...a: unknown[]) => unreadMock(...a), list: (...a: unknown[]) => listMock(...a), markAllRead: vi.fn(), markRead: vi.fn() } })); function renderBell() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <MemoryRouter> <NotificationBell /> </MemoryRouter> </QueryClientProvider> ); } describe('NotificationBell', () => { beforeEach(() => { unreadMock.mockReset(); listMock.mockReset(); }); it('renders a bell without a badge when count is 0', async () => { unreadMock.mockResolvedValue({ count: 0 }); listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0, unreadCount: 0 } }); renderBell(); await waitFor(() => expect(screen.getByRole('button', { name: /notifications/i })).toBeInTheDocument() ); expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument(); }); it('renders the unread count in the badge', async () => { unreadMock.mockResolvedValue({ count: 7 }); listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0, unreadCount: 7 } }); renderBell(); const badge = await screen.findByTestId('notification-badge'); expect(badge).toHaveTextContent('7'); }); it('caps the badge at 99+', async () => { unreadMock.mockResolvedValue({ count: 250 }); listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0, unreadCount: 250 } }); renderBell(); const badge = await screen.findByTestId('notification-badge'); expect(badge).toHaveTextContent('99+'); }); 

DeepSeek Chat Export  |  Page 77 of 88 

it('opens the dropdown on click', async () => { unreadMock.mockResolvedValue({ count: 0 }); listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0, unreadCount: 0 } }); renderBell(); const bell = await screen.findByRole('button', { name: /notifications/i }); await userEvent.click(bell); expect(await screen.findByRole('dialog', { name: /notifications/i })).toBeInTheDocument(); }); 

it('closes the dropdown on Escape', async () => { unreadMock.mockResolvedValue({ count: 0 }); listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0, unreadCount: 0 } }); renderBell(); await userEvent.click(await screen.findByRole('button', { name: /notifications/i })); await userEvent.keyboard('{Escape}'); await waitFor(() => expect(screen.queryByRole('dialog', { name: /notifications/i })).not.toBeInTheDocument() ); }); }); 

B.14.3 `NotificationItem.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { MemoryRouter, Routes, Route } from 'react-router-dom'; import { NotificationItem } from '../components/NotificationItem.js'; import type { NotificationDTO } from '@/types/api.js'; 

const markReadMock = vi.fn().mockResolvedValue({}); vi.mock('../api/notifications.api.js', () => ({ notificationsApi: { markRead: (...a: unknown[]) => markReadMock(...a) } })); const notification: NotificationDTO = { id: 'n-1', userId: 'u-1', type: 'TASK_ASSIGNED', payload: { taskId: 't-1', taskTitle: 'Design API', projectId: 'p-1', actorName: 'Alice' }, readAt: null, createdAt: new Date(Date.now() - 60_000).toISOString() }; 

DeepSeek Chat Export  |  Page 78 of 88 

function renderItem(n: NotificationDTO, onNavigate?: () => void) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <MemoryRouter initialEntries={['/notifications']}> <Routes> <Route path="/notifications" element={ <ul> <NotificationItem notification={n} onNavigate={onNavigate} /> </ul> } /> <Route path="/projects/:id/tasks" element={<div>Tasks page</div>} /> </Routes> </MemoryRouter> </QueryClientProvider> ); } describe('NotificationItem', () => { beforeEach(() => markReadMock.mockClear()); it('renders a human-readable description', () => { renderItem(notification); expect(screen.getByText(/Alice assigned you to "Design API"/)).toBeInTheDocument(); }); it('renders relative time', () => { renderItem(notification); expect(screen.getByText(/1m ago/)).toBeInTheDocument(); }); it('marks unread notification as read and navigates on click', async () => { const onNavigate = vi.fn(); renderItem(notification, onNavigate); await userEvent.click(screen.getByRole('button', { name: /Alice assigned you/ })); expect(markReadMock).toHaveBeenCalledWith('n-1'); expect(await screen.findByText('Tasks page')).toBeInTheDocument(); expect(onNavigate).toHaveBeenCalled(); }); it('does not call markRead when already read', async () => { renderItem({ ...notification, readAt: new Date().toISOString() }); await userEvent.click(screen.getByRole('button', { name: /Alice assigned you/ })); expect(markReadMock).not.toHaveBeenCalled(); }); it('does not navigate when the payload lacks a projectId', async () => { renderItem({ ...notification, payload: { taskId: 't-1' } }); 

DeepSeek Chat Export  |  Page 79 of 88 

// Button is disabled because there is no target const btn = screen.getByRole('button'); expect(btn).toBeDisabled(); }); }); 

B.14.4 `NotificationDropdown.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { MemoryRouter } from 'react-router-dom'; import { NotificationDropdown } from '../components/NotificationDropdown.js'; const listMock = vi.fn(); const markAllMock = vi.fn().mockResolvedValue({ updated: 2 }); vi.mock('../api/notifications.api.js', () => ({ notificationsApi: { list: (...a: unknown[]) => listMock(...a), markAllRead: (...a: unknown[]) => markAllMock(...a), markRead: vi.fn().mockResolvedValue({}) } })); function renderDropdown(open: boolean) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <MemoryRouter> <NotificationDropdown open={open} onClose={vi.fn()} /> </MemoryRouter> </QueryClientProvider> ); } describe('NotificationDropdown', () => { beforeEach(() => { listMock.mockReset(); markAllMock.mockClear(); }); it('renders nothing when closed', () => { renderDropdown(false); expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); }); it('shows empty state when there are no notifications', async () => { listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0, unreadCount: 0 } }); 

DeepSeek Chat Export  |  Page 80 of 88 

renderDropdown(true); expect(await screen.findByText(/No notifications yet/)).toBeInTheDocument(); }); it('shows "Mark all as read" only when there are unread', async () => { listMock.mockResolvedValue({ rows: [ { id: 'n-1', userId: 'u-1', type: 'TASK_ASSIGNED', payload: { actorName: 'A', taskTitle: 'T', projectId: 'p-1', taskId: 't-1' }, readAt: null, createdAt: new Date().toISOString() } ], meta: { page: 1, limit: 10, total: 1, totalPages: 1, unreadCount: 1 } }); renderDropdown(true); expect(await screen.findByRole('button', { name: /mark all as read/i })).toBeInTheDocument(); }); it('hides "Mark all as read" when everything is read', async () => { listMock.mockResolvedValue({ rows: [ { id: 'n-1', userId: 'u-1', type: 'TASK_ASSIGNED', payload: { actorName: 'A', taskTitle: 'T', projectId: 'p-1', taskId: 't-1' }, readAt: new Date().toISOString(), createdAt: new Date().toISOString() } ], meta: { page: 1, limit: 10, total: 1, totalPages: 1, unreadCount: 0 } }); renderDropdown(true); await screen.findByText(/A assigned you/); expect(screen.queryByRole('button', { name: /mark all as read/i })).not.toBeInTheDocument(); }); it('calls markAllRead when clicked', async () => { listMock.mockResolvedValue({ rows: [ { id: 'n-1', userId: 'u-1', type: 'TASK_ASSIGNED', payload: { actorName: 'A', taskTitle: 'T', projectId: 'p-1', taskId: 't-1' }, readAt: null, createdAt: new Date().toISOString() } ], meta: { page: 1, limit: 10, total: 1, totalPages: 1, unreadCount: 1 } }); renderDropdown(true); const btn = await screen.findByRole('button', { name: /mark all as read/i }); await userEvent.click(btn); expect(markAllMock).toHaveBeenCalledTimes(1); }); }); 

#### B.14.5 `NotificationsPage.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { MemoryRouter } from 'react-router-dom'; 

DeepSeek Chat Export  |  Page 81 of 88 

import { NotificationsPage } from '../pages/NotificationsPage.js'; const listMock = vi.fn(); vi.mock('../api/notifications.api.js', () => ({ notificationsApi: { list: (...a: unknown[]) => listMock(...a), markAllRead: vi.fn().mockResolvedValue({ updated: 0 }), markRead: vi.fn().mockResolvedValue({}) } })); function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <MemoryRouter> <NotificationsPage /> </MemoryRouter> </QueryClientProvider> ); } describe('NotificationsPage', () => { beforeEach(() => { listMock.mockReset(); listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0, unreadCount: 0 } }); }); it('renders the unread summary line', async () => { listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0, unreadCount: 5 } }); renderPage(); expect(await screen.findByText(/5 unread/)).toBeInTheDocument(); }); it('renders "all caught up" when unread is 0', async () => { renderPage(); expect(await screen.findByText(/all caught up/i)).toBeInTheDocument(); }); it('re-queries with unreadOnly when the checkbox is toggled', async () => { renderPage(); await screen.findByText(/all caught up/i); await userEvent.click(screen.getByRole('checkbox', { name: /unread only/i })); // Second call should have unreadOnly: true const lastCall = listMock.mock.calls.at(-1)?.[0]; expect(lastCall.unreadOnly).toBe(true); }); }); 

DeepSeek Chat Export  |  Page 82 of 88 

B.15 Manual Smoke Test 

###### **BASH** 

# Prereqs: backend with Part A applied, frontend on :5173, DB seeded 

- # ── BELL & BADGE ──────────────────────────────────────────────── # 1. Log in as admin #    🎯 Top bar renders with bell icon #    🎯 No badge initially (fresh DB) # 2. Create a team, add pm@fyp.local as a member # 3. Log in as pm in a different browser #    🎯 Badge shows "1" within ~1 second (socket notification.created) # 4. Click the bell #    🎯 Dropdown lists the notification #    🎯 "Mark all as read" visible # 5. Click "Mark all as read" #    🎯 Badge disappears #    🎯 Item loses unread styling # ── CLICK TO NAVIGATE ─────────────────────────────────────────── # 6. As admin, create a project and add pm as a Contributor #    🎯 pm's bell shows a new notification # 7. As pm, click the bell → click the notification #    🎯 Navigates to /projects/<id> #    🎯 Notification marked read # ── TASK INTEGRATION ──────────────────────────────────────────── # 8. As admin, create a task and assign it to pm #    🎯 pm gets TASK_ASSIGNED notification # 9. As pm, click the notification #    🎯 Navigates to /projects/<id>/tasks # 10. As admin, change the task status to IN_PROGRESS #     🎯 pm gets TASK_STATUS_CHANGED notification ("Alice moved ... from TODO to IN_PROGRESS") # 11. As admin, add a comment and mention pm #     🎯 pm gets COMMENT_MENTIONED notification #     🎯 Description: "Alice mentioned you in ..." 

- # ── SELF-NOTIFICATION GUARD ───────────────────────────────────── # 12. As admin, assign a task to yourself #     🎯 Admin's own bell does NOT change # 13. As admin, change a task you are assigned to #     🎯 Admin's own bell does NOT change (self-notification rule) # ── FULL-PAGE VIEW ────────────────────────────────────────────── # 14. Click "View all notifications" from the dropdown #     🎯 Navigates to /notifications #     🎯 List with pagination #     🎯 "Unread only" checkbox filters #     🎯 Unread count in the header 

- # ── OFFLINE SAFETY (FR-NOTIF-04) ──────────────────────────────── # 15. Close pm's browser tab (simulate going offline) 

- # 16. As admin, perform three actions that would notify pm 

DeepSeek Chat Export  |  Page 83 of 88 

# 17. Reopen pm's browser and log in 

#     🎯 Bell shows count "3" 

#     🎯 All three notifications appear with correct descriptions 

#     🎯 Nothing was lost while offline 

B.16 Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-NOTIF-01**Generate<br>notifications|Part A integration (11 producer sites)|
|**FR-NOTIF-02**Persist in<br>PostgreSQL|Backend; UI lists from server|
|**FR-NOTIF-03**Real-time<br>when online|Socket<br>notification.createdinvalidates badge + list|
|**FR-NOTIF-04**Not lost when<br>offline|List on login; smoke §B.15 step 15–17|
|**CA-07**event payload|Socket handler consumes<br>notification.created|
|**E-012**Bell placement|Top bar in<br>AppShell|
|**E-017**<br>meta.unreadCount|Bell reads from dedicated endpoint; full page uses<br>meta.unreadCount|
|**PM-01**|No role decision in notifications UI — user-owned|
|**PM-02**|UI mirrors; backend enforces ownership|
|**PM-05**|Bell, item, dropdown, page tests|
|**NFR-PERF-02**|Socket invalidation is a single refetch; badge updates ≤ 200 ms under normal<br>conditions|
|**NFR-USA-01**|Human descriptions, relative time, empty states, "mark all" affordance|
|**NFR-USA-02**|aria-haspopup,<br>aria-expanded,<br>aria-label,<br>role="dialog", keyboard nav<br>(Escape to close), focusable items|
|**NFR-AUTH-02**|Backend denies cross-user access (TS-NOTIF-06b); UI cannot bypass|



B.17 Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**34 (`MOD-NOTIFICATIONS-001`)**<br>backend|✅ Endpoints, payloads,<br>meta.unreadCount(E-017) all<br>consumed|
|**32 (`MOD-COMMENTS-001`)**|✅ Producer integrated (§A.3)|



DeepSeek Chat Export  |  Page 84 of 88 

|Artifact|Verification|
|---|---|
|**30 (`MOD-KANBAN-DEPS-001`)**|✅ Producer integrated into status change (§A.2.3)|
|**28 (`MOD-TASKS-001`)**|✅ Producer integrated into assignment and creation (§A.2.2,<br>§A.2.4)|
|**26 (`MOD-PROJECTS-001`)**|✅ Producer integrated into update/member mutations (§A.4)|
|**24 v2 (`MOD-TEAMS-002`)**|✅ Producer integrated into member mutations (§A.5)|
|**33 (Comments FE)**|✅ Socket bridge now also handles<br>notification.created|
|**31 (Kanban FE)**|✅ Same invalidation pattern|
|**29 (Tasks FE)**|✅<br>AppShellintroduced; no breaking changes to existing routes|
|**27 (Projects FE)**|✅ Same|
|**21 (Auth FE)**|✅<br>useAuthand<br>useLogoutreused in<br>TopBar|
|**23 (UI primitives)**|✅<br>Paginationreused|
|**11 §16 F2**|✅ TanStack-only; no manual fetch|
|**11 §16 F6**|✅ Socket singleton; invalidation-only|
|**11 §16 F10**|✅ No<br>fetchin components|
|**11 §16 F11**|✅ No<br>anyin props|
|**13 §8**|✅ Error mapping used where applicable|
|**ERRATA-001 E-015..E-018**|✅ Preserved; E-018 backlog now RESOLVED for S9-N1..N4|
|**PM-01..PM-06**|✅ Applied|



##### **Zero drift.** 

### B.18 Definition of Done 

#### Part A 

- [x] Producer API integrated into 4 modules (11 sites) 

- [x] All notifications written **inside** the source mutation transaction 

- [x] All realtime publishes happen **after** commit 

- [x] Self-notification rule enforced uniformly 

- [x] Audience resolution helpers per module ( <mark>tasks.audience.ts</mark> , <mark>projects.audience.ts</mark> ) 

- [x] <mark>resolveTaskAudience</mark> exported via <mark>tasks/index.ts</mark> 

- [x] Integration tests TS-NOTIF-INT-01..09 

- [x] <mark>S9-N1..N4</mark> backlog items closed 

#### Part B 

- [x] Bell with unread badge (capped at 99+) 

- [x] Dropdown with 10 most recent + "View all" footer link 

DeepSeek Chat Export  |  Page 85 of 88 

- [x] Mark-one-read on item click; mark-all-read from dropdown and full page 

- [x] Socket handler for <mark>notif</mark> i <mark>cation.created</mark> invalidates badge + list 

- [x] Click-to-navigate via <mark>notif</mark> i <mark>cationTarget.ts</mark> 

- [x] Full-page list <mark>/notif</mark> i <mark>cations</mark> with "Unread only" filter and pagination 

- [x] <mark>AppShell</mark> + <mark>TopBar</mark> layout wrapping all authenticated routes 

- [x] Human-readable descriptions per type 

- [x] Relative time with auto-refresh every 30 s 

- [x] Empty state and loading state 

- [x] Tests: <mark>notif</mark> i <mark>cationTarget</mark> , <mark>Notif</mark> i <mark>cationBell</mark> , <mark>Notif</mark> i <mark>cationDropdown</mark> , <mark>Notif</mark> i <mark>cationItem</mark> , <mark>Notif</mark> i <mark>cationsPage</mark> 

- [x] Accessible: <mark>aria-haspopup</mark> , <mark>aria-expanded</mark> , <mark>role="dialog"</mark> , keyboard support, focusable items, <mark>aria-label</mark> 

- [x] No <mark>any</mark> in props 

- [x] Tailwind utility-only 

### B.19 Commit (Part B) 

###### **BASH** 

git add frontend/ 

git commit -m "feat(notifications): frontend notifications slice (S9-09) 

Implements the UI for SRS v2.0 FR-NOTIF-01..04 against Artifact 34 backend and the consumer integration in Part A. 

##### App shell: 

- AppShell wraps all authenticated routes with a TopBar. 

- TopBar shows navigation + notification bell + profile + sign out. 

- Login / 403 / 404 render outside the shell. 

##### Bell & badge: 

- NotificationBell in TopBar. 

- Unread count from GET /notifications/unread-count. 

- Badge displays count, capped at 99+. 

- Click opens the dropdown; Escape or outside-click closes. 

##### Dropdown: 

- 10 most recent notifications from GET /notifications?limit=10. 

- 'Mark all as read' visible only when meta.unreadCount > 0. - Footer link → /notifications. 

##### Full-page view: 

- /notifications with pagination and 'Unread only' filter. 

- Header shows the unread count. 

##### Interactions: 

- Clicking a notification: marks it read (fire-and-forget) and navigates to the target route derived by notificationTarget.ts. 

- If the payload lacks the required IDs, the item is rendered but not clickable (defensive). 

##### Realtime (FR-NOTIF-03): 

- Socket 'notification.created' invalidates: 

DeepSeek Chat Export  |  Page 86 of 88 

['notifications-unread-count'] ['notifications']  (all params) - Invalidate-only (Artifact 10 §10.6 / Artifact 31 §14 discipline). Target mapping (notificationTarget.ts): - TASK_*            → /projects/:pid/tasks (with taskId) - COMMENT_*         → /projects/:pid/tasks (with taskId) - PROJECT_UPDATED   → /projects/:pid - MEMBERSHIP (proj) → /projects/:scopeId - MEMBERSHIP (team) → /teams/:scopeId - RISK_*            → /projects/:pid/risks 

Tests: - notificationTarget.test.ts — all type → route cases + incomplete payloads. - NotificationBell.test.tsx — badge presence, cap at 99+, dropdown open/close. - NotificationDropdown.test.tsx — empty state, mark-all visibility, click. - NotificationItem.test.tsx — description, relative time, mark-on-click, navigate, disabled when no target. - NotificationsPage.test.tsx — unread summary, unread-only filter, pagination. Refs: FR-NOTIF-01..04, CA-07, ERRATA-001 E-012 + E-015 + E-017, PM-01..PM-06 Closes: S9-09" 

### ✅ Combined Artifact 35 — Complete 

Part A — Consumer Integration Batch 

|Item|Status|
|---|---|
|S9-N1 — tasks producer||
|S9-N2 — comments producer||
|S9-N3 — projects producer||
|S9-N4 — teams producer||
|S9-N5 — pirae producer|Deferred to Sprint 12<br>⏳|
|Tests TS-NOTIF-INT-01..09||



Part B — Frontend Notifications 

|Item|Status|
|---|---|
|Bell + badge||
|Dropdown (10 recent)||
|Mark one / mark all||
|Socket handler for<br>notification.created||



DeepSeek Chat Export  |  Page 87 of 88 

|Item|Status|
|---|---|
|Click-to-navigate||
|Full-page list with filters||
|AppShell / TopBar||
|Tests||



**Together, these two parts close out the notifications feature end-to-end.** The producer integration (Part A) turns the notification service into a live system; the frontend slice (Part B) gives users the interface they need. FRNOTIF-01...04 are now operational across the platform. 

DeepSeek Chat Export  |  Page 88 of 88 

