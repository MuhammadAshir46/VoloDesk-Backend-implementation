# PHASE 7 — COMMENTS + MENTIONS: DEFINITION OF DONE

**Document ID:** PHASE-7-DOD-001
**Phase:** 7 (Comments + Mentions — MVP, Tier 1)
**Status:** CLOSED (pending local Docker test execution verification)
**Date:** 2026-11-27
**Chunks:** 7A (foundation), 7B (service + events + hook + parser),
            7C (controller + routes + mount), 7D (unit tests),
            7E (API integration tests), 7F (realtime + smoke + DoD + OpenAPI + D8)

---

## 1. Executive Summary

Phase 7 delivers the full **Comments + Mentions** surface (`FR-COMM-01`..`05`) as a Tier-1 flat comment model per SRS v3.0 §4.8 and §6.2:
- Full CRUD (`POST`, `GET` list/single, `PATCH`, `DELETE`) mounted at `/api/v1/tasks/:taskId/comments`.
- Strict **author-only edit** within the 15-minute creation window (`FR-COMM-03` / `BR-COL-02`; `403 COMMENT_EDIT_WINDOW_EXPIRED` after expiry, `403 COMMENT_NOT_AUTHOR` for non-authors including Managers/Administrators).
- **Option A delete authority** (`Author` OR project `Manager` OR global `Administrator` per SRS Appendix A + Sprint 8 E-012), enforced behind route contributor gates (`requireProjectContributor`).
- **Two-stage mention validation** (`MENTION_INVALID_USER` -> `MENTION_NOT_PROJECT_MEMBER`) persisted atomically in `comment_mentions`.
- **3 frozen realtime events** (`comment.created`, `comment.updated`, `comment.deleted`) emitted post-commit via `rt:events` to `project:${projectId}`.
- **Phase 8 notification hook** frozen as a transactional no-op stub (`noOpCommentNotificationHook`).

**Test coverage added:** **88 automated tests** (`30` unit in 7D + `47` API integration in 7E + `11` Socket.IO wire in 7F) plus **13 E2E smoke steps** (`npm run smoke:phase-7`).

**Test suite total reconciliation after Phase 7:**
- **Relative to Phase 5.2 DoD baseline (`724`):** `724 + 88 = 812 tests`.
- **Direct repository `it()` inventory:** `729` pre-Phase 7 (`387` unit + `320` API + `22` realtime; 5 hardening tests added outside Phase 5.2 DoD) + `88` Phase 7 = **817 tests** (`417` unit + `367` API + `33` realtime).

**Suite health:** In the cloud sandbox (where PostgreSQL and Redis are not running), `npm run typecheck` (`tsc --noEmit`, exit `0`), `npm run lint` (`eslint . --max-warnings 0`, exit `0`), and `npx vitest run tests/unit/comments/` (`30/30` passed) succeed cleanly. Zero `vi.mock()`, zero `vi.fn()`, zero `.skip()`, zero `any`, zero `as unknown as`, zero `@ts-ignore`. DB-, Redis-, and Socket.IO-backed tests (`tests/api/comments.api.test.ts`, `tests/realtime/comments.rt.test.ts`, and `npm run smoke:phase-7`) require the local Docker environment (`127.0.0.1:5433` Postgres + `127.0.0.1:6379` Redis + port `3000`).

---

## 2. Delivered Artifacts (Chunks 7A–7F)

| Chunk | Deliverable | LOC | Tests |
|---|---|---|---|
| 7A | Foundation — `MENTION_INVALID_USER`/`MENTION_NOT_PROJECT_MEMBER` in `codes.ts`, `comments.types.ts`, `comments.validation.ts`, `comments.repository.ts`, `comments.mapper.ts` | ~515 | 0 |
| 7B | `comments.service.ts`, `comments.events.ts`, `comments.notifications.hook.ts`, `comments.mentions.parser.ts`, repo `loadCommentTaskContext` | ~667 | 0 |
| 7C | `comments.controller.ts`, `comments.routes.ts` (`mergeParams: true`), `index.ts` barrel, `src/routes/v1.ts` mount, `commentIdParamSchema` restore | ~293 | 0 |
| 7D | Unit tests (`comments.validation.test.ts`, `comments.mentions.parser.test.ts`, `comments.mapper.test.ts`) | 480 | 30 |
| 7E | API integration tests (`tests/api/comments.api.test.ts` + `tests/api/helpers/comments-events.helper.ts`) | 1,333 | 47 |
| 7F | Socket.IO tests (`tests/realtime/comments.rt.test.ts`), smoke (`scripts/smoke/phase-7.smoke.ts`), `openapi-comments-patch.json`, `package.json`, `PHASE_5_DOD.md` D8, this DoD | ~1,900 | 11 (+13 smoke steps) |
| **Total** | | **~5,188** | **88** |

---

## 3. SRS Coverage Matrix

| Req | Description | Delivered | Tested by |
|---|---|---|---|
| **FR-COMM-01** | Add comment to task | ✅ 7B `createComment` | 7E POST (13), 7F RT (`comment.created`), Smoke `[F]` |
| **FR-COMM-02** | Retrieve task comments (list + single) | ✅ 7B `listComments` / `getComment` | 7E GET (13), 7F RT read-only, Smoke `[E]` |
| **FR-COMM-03** | Edit own comment within 15 minutes (`BR-COL-02`) | ✅ 7B `updateComment` + `editableUntil` | 7D mapper, 7E PATCH (10), 7F RT (`comment.updated`), Smoke `[G]`–`[H]` |
| **FR-COMM-04** | Delete comment (Author / Manager / Admin) | ✅ 7B `deleteComment` (Option A) | 7E DELETE (9), 7F RT (`comment.deleted`), Smoke `[K]`–`[L]` |
| **FR-COMM-05** | Mentions validated against project membership | ✅ 7B two-stage validation + `CommentMention` | 7D parser, 7E mention tests, Smoke `[F]`, `[I]` |
| **FR-RBAC-04** | Project membership verification | ✅ 7C `resolveTaskProject` + `requireProjectMember` | 7E cross-project + outsider tests, Smoke `[J]` |
| **FR-RBAC-05** | Resource-level authorization | ✅ 7B `isAuthor` / `isManager` / `isAdmin` | 7E PATCH/DELETE RBAC matrix |
| **CA-07** | 3 frozen comment realtime events (`project:${id}`) | ✅ 7B `comments.events.ts` | 7E Redis `rt:events`, 7F Socket.IO wire (11) |
| **CA-12** | Audit `correlation_id` on mutations | ✅ 7B inline `tx.auditLog.create` | 7E audit assertions (`CREATE`/`UPDATE`/`DELETE`), Smoke `[F]`, `[K]`, `[L]` |
| **CA-18** | Unified RBAC matrix | ✅ 7C `authorize(...)` + project middleware | 7E Viewer/PM/TM/Admin tests, Smoke `[J]` |

**Errata closed / reconciled this phase:**
- **E-011 / E-012 candidate:** Dedicated `COMMENT_UPDATE`/`COMMENT_DELETE` permission strings were not added; authorization follows the frozen middleware-first RBAC pattern (`authorize` + `requireProjectMember` + `requireProjectContributor`) paired with service-layer ownership checks (`D4` below, consistent with Phase 5 `D2`/`D3`).

---

## 4. Test Inventory

| File | Tests | Coverage |
|---|---|---|
| `tests/unit/comments/comments.validation.test.ts` | 12 | All 5 `.strict()` Zod schemas (`taskIdParam`, `commentIdParam`, `createComment`, `updateComment`, `listCommentsQuery`) |
| `tests/unit/comments/comments.mentions.parser.test.ts` | 9 | `normalizeMentionIds` + `extractMentionHandles` |
| `tests/unit/comments/comments.mapper.test.ts` | 9 | `computeEditableUntil` (`+15m`), `toCommentDTO`, `toCommentListDTO` |
| `tests/api/comments.api.test.ts` | 47 | `POST` (13) + `GET list` (8) + `GET single` (5) + `PATCH` (10) + `DELETE` (9) + Cross-project isolation (2) + Redis `rt:events` + `audit_logs` |
| `tests/realtime/comments.rt.test.ts` | 11 | Socket.IO wire delivery (`comment.created`/`updated`/`deleted`), multi-socket fan-out, room & project isolation, unsubscribe, envelope shape, validation/GET non-emission, handshake auth gates |
| **Total added** | **88** | |

**Smoke:** `npm run smoke:phase-7` — 13 steps `[A]`–`[M]` covering health/env guard, seeded multi-role auth, provisioning, Socket.IO subscription, empty list, create+mention+`comment.created`, edit+`comment.updated`, 16m backdated edit expiry, two-stage mention errors, RBAC guardrails, author delete+`comment.deleted`, Manager delete, and cleanup.

**Test suite after Phase 7:** **817** tests (`729` pre-Phase 7 repo `it()` count + `88` Phase 7; `812` relative to Phase 5.2 DoD's `724` baseline).

---

## 5. Known Deviations (Documented & Accepted)

### D1 — Field naming: `body` (not `content`), `mentions` (not `mentionedUserIds`)
**Situation:** Initial Phase 7 task prompts referenced `content` + `mentionedUserIds`. The Phase 0 Prisma schema (`Comment` / `CommentMention`), SRS §6.2, OpenAPI 3.1, and `shared/socket.contract.ts` all use `body` + `mentions`.
**Resolution:** Chunk 7A aligned types, validation, mappers, and repository with the existing schema. Zero schema migration required.
**Viva defense:** "Three authoritative sources (SRS §6.2, OpenAPI, and `socket.contract.ts`) all specify `body` and `mentions`. Aligning to the frozen schema prevented drift and avoided an unnecessary migration."

### D2 — `commentIdParamSchema` 7A simplification restored in 7C
**Situation:** Chunk 7A initially generated `commentIdParamSchema` with `{ commentId }` only, which under Express `Router({ mergeParams: true })` would reject nested `/tasks/:taskId/comments/:commentId` params.
**Resolution:** Chunk 7C pre-flight caught the mismatch and restored `{ taskId, commentId }.strict()` matching Phase 5 `dependencyIdParamSchema`.
**Viva defense:** "Caught during 7C pre-flight before route mounting. All 5 nested endpoints validate `:taskId` cleanly alongside `mergeParams: true`."

### D3 — Mount location: `src/routes/v1.ts` (not `tasks.routes.ts`)
**Situation:** Phase 5 mounted dependencies inside `tasks.routes.ts`, whereas Phase 7 mounted `commentsRouter` directly in `src/routes/v1.ts` at `/tasks/:taskId/comments`.
**Resolution:** `src/routes/v1.ts:65` already held the Phase 7 placeholder for `/comments`, while `tasks.routes.ts` remained frozen.
**Viva defense:** "Honored the pre-existing `v1.ts` placeholder while keeping `tasks.routes.ts` frozen and untouched."

### D4 — No `COMMENT_UPDATE` / `COMMENT_DELETE` permissions
**Situation:** Reference notes mentioned permission constants `COMMENT_UPDATE`/`COMMENT_DELETE`. The codebase implements middleware-first RBAC (`authorize(...)` + `requireProjectMember` + `requireProjectContributor`) plus service-layer resource ownership checks.
**Resolution:** No new permission table entries or constants introduced; reused existing middleware gates matching Tasks, Dependencies, and Kanban.
**Viva defense:** "SRS Appendix A defines comment grants by role and ownership. Middleware enforces role gates cleanly while the service enforces author/manager/admin rules."

### D5 — `COMMENT_NOT_AUTHOR` reused (no `COMMENT_UNAUTHORIZED_MUTATION`)
**Situation:** Early design notes referenced `COMMENT_UNAUTHORIZED_MUTATION`, while `src/core/errors/codes.ts` already defined `COMMENT_NOT_AUTHOR`.
**Resolution:** Reused `COMMENT_NOT_AUTHOR` across both non-author `PATCH` and unauthorized `DELETE`.
**Viva defense:** "Follows Phase 5 D2/D3 canonical error-code discipline — one canonical code instead of synonym proliferation."

### D6 — Two-stage mention validation with distinct error codes
**Situation:** Mention failures could arise from either non-existent/inactive user UUIDs or valid active users outside the project.
**Resolution:** Chunk 7B performs two-stage validation inside the transaction: Stage 1 (`filterExistingActiveUsers`) throws `422 MENTION_INVALID_USER` (`details.invalidUserIds`); Stage 2 (`filterProjectMembers`) throws `422 MENTION_NOT_PROJECT_MEMBER` (`details.nonMemberUserIds`).
**Viva defense:** "Separating invalid/inactive user IDs from non-project-members gives clients actionable error semantics and utilizes both frozen error codes with zero dead code."

### D7 — Edit-window expiry returns HTTP `403` (not `400`/`422`)
**Situation:** Editing after the 15-minute window (`BR-COL-02`) could arguably map to `400`, `422`, or `403`.
**Resolution:** `updateComment` throws `AppError(..., 403, ERROR_CODES.COMMENT_EDIT_WINDOW_EXPIRED)`.
**Viva defense:** "The payload is syntactically valid (`422` does not apply); the caller's edit authorization expired at `createdAt + 15m`, which is an authorization (`403`) failure."

### D8 — No Manager/Admin edit override
**Situation:** `DELETE` permits `Manager` and `Administrator` moderation (Option A), raising the question of whether `PATCH` should allow the same override.
**Resolution:** Denied — `PATCH` is strictly author-only (`FR-COMM-03`); even non-author `Manager` and `Administrator` callers receive `403 COMMENT_NOT_AUTHOR`.
**Viva defense:** "Editing alters authored content while deletion is moderation. SRS §4.8 and Appendix A separate those authorities to preserve authorship integrity."

### D9 — Downgraded project-role `Viewer` author blocked at middleware on `DELETE`
**Situation:** `comments.service.ts` evaluates `isAuthor` regardless of current project role (defense-in-depth), whereas `comments.routes.ts` mounts `requireProjectContributor` on `DELETE`.
**Resolution:** Documented as expected middleware-first behavior: a `Team Member` whose `projectRole` was downgraded to `"Viewer"` receives `403 AUTHZ_FORBIDDEN` from `requireProjectContributor` before reaching `commentsService.deleteComment`.
**Viva defense:** "Middleware-first enforcement is SRS-compliant because `Viewer` holds zero write permissions in Appendix A. The service `isAuthor` check remains valid defense-in-depth for direct internal service callers."

### D10 — `extractMentionHandles` email false-positive
**Situation:** In `comments.mentions.parser.ts`, the regex `/@([a-zA-Z0-9._%+-]+(?:@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})?)/g` matches `["domain.com"]` inside `"email@domain.com"`.
**Resolution:** Documented explicitly in 7D unit tests. Runtime comment creation uses the client-supplied `mentions` UUID array per the OpenAPI contract; `extractMentionHandles` is unused at runtime in Phase 7.
**Viva defense:** "MVP comment mentions rely on explicit UUID arrays validated against project membership. Handle extraction is prepared for Phase 8 and will add a negative lookbehind assertion when handle-to-user routing is enabled."

### D11 — Split realtime verification across 7E (Redis bus) and 7F (Socket.IO wire)
**Situation:** Realtime delivery spans two boundaries: service post-commit publish to Redis `rt:events` and gateway Socket.IO room broadcast.
**Resolution:** Phase 7E (`comments-events.helper.ts`) asserts `rt:events` payloads directly; Phase 7F (`comments.rt.test.ts`) asserts end-to-end Socket.IO client wire delivery and room isolation.
**Viva defense:** "Independently testing both the Redis horizontal scaling bus and the Socket.IO wire gateway ensures bugs cannot hide at either boundary."

---

## 6. Codebase Discoveries (Documented for Future Phases)

### Discovery 1 — `Comment` and `CommentMention` tables pre-existed from Phase 0
`prisma/schema.prisma` (`Comment` lines 181–197, `CommentMention` lines 199–209) was already provisioned in Phase 0. Phase 7 required zero database schema migrations.

### Discovery 2 — `createApp()` factory exported (not `app` singleton)
`src/app.ts` exports `createApp(): Express`. All integration and realtime suites instantiate Express per suite via `createApp()`.

### Discovery 3 — Redis connection uses split `env` vars (no `REDIS_URL`)
`src/config/env.ts` and `src/infra/redis/client.ts` connect `ioredis` using `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`, and `REDIS_TLS`. Test subscribers must use these same fields rather than `process.env.REDIS_URL`.

### Discovery 4 — `RedisBusMessageSchema` enforces runtime validation on `rt:events`
`src/realtime/bus-message.schema.ts` validates `{ targetRoom, envelope }` envelopes with Zod (`RedisBusMessageSchema.safeParse`), providing type-safe validation without unsafe casts.

### Discovery 5 — `AUTHZ_FORBIDDEN` vs `AUTHZ_NOT_PROJECT_MEMBER` are distinct codes
`requireProjectMember` throws `AUTHZ_NOT_PROJECT_MEMBER` (`403`) for non-members, whereas `authorize(...)` and `requireProjectContributor` throw `AUTHZ_FORBIDDEN` (`403`) for insufficient roles.

### Discovery 6 — No Express rate-limiter middleware is currently mounted
`src/app.ts` and `src/routes/v1.ts` do not mount rate-limiting middleware despite `RATE_LIMIT_*` config constants and OpenAPI `429 RateLimited` response declarations. High-volume test suites run without hitting HTTP `429`.

---

## 7. Deferred to Phase 8 (Notifications)

- Replace `noOpCommentNotificationHook` stub with real transactional `Notification` creation (`FR-NOTIF-01`..`04`).
- Emit `notification.created` to `user:${userId}` personal rooms post-commit.
- Mention handle-to-user resolution and refined `extractMentionHandles` boundary regex (`D10`).
- User notification preference filtering (`NotificationPreference`).

---

## 8. Deferred to Phase 13 (Future Polish)

- Threaded comment replies (explicitly excluded from SRS v3.0 Tier-1 scope).
- Cursor-based comment pagination for tasks with very large discussion threads.
- Express rate-limiter middleware wiring matching OpenAPI `429 RateLimited` docs (`Discovery 6`).
- Optional alignment of `DELETE` `audit_logs.newValues` (`{}` vs `null`) across modules.

---

## 9. Known Limitations

- **Local Docker requirement:** `tests/api/comments.api.test.ts`, `tests/realtime/comments.rt.test.ts`, and `npm run smoke:phase-7` require local Docker PostgreSQL (`127.0.0.1:5433` / configured `DATABASE_URL`) + Redis (`127.0.0.1:6379`); the cloud sandbox executes typecheck, lint, and pure unit tests only.
- **Smoke prerequisites:** `npm run smoke:phase-7` requires a running server on port `3000`, seeded users (`npm run prisma:seed`), and `NODE_ENV !== "production"`.
- **Test count baseline note:** Phase 5.2 DoD recorded `724` tests, whereas the repository `it()` inventory pre-Phase 7 totals `729` (reconciled explicitly in §1 and §4).
- **`extractMentionHandles` email pattern:** Documented in `D10`; unused at runtime in Phase 7.

---

## 10. Phase 8 Readiness

Phase 7 closes the **Comments + Mentions** module. Phase 8 (**Notifications**, `FR-NOTIF-01`..`04`) is ready to start:
- `CommentNotificationHook` & `noOpCommentNotificationHook` signature frozen in `src/modules/comments/`.
- `notification.created` event contract already defined in `shared/socket.contract.ts`.
- `Notification` and `NotificationPreference` tables already present in `prisma/schema.prisma`.
- Phase 7 introduced **ZERO** new realtime events (13-event freeze intact), **ZERO** DB schema changes, **ZERO** new RBAC permissions, and **2** error codes (`MENTION_INVALID_USER`, `MENTION_NOT_PROJECT_MEMBER`).

---

## 11. Sign-Off Checklist

- [ ] Chunks 7A, 7B, 7C, 7D, 7E, 7F committed to `main`
- [ ] `git tag phase-7-closed` created and pushed
- [ ] Test suite: `30` (7D) + `47` (7E) + `11` (7F realtime) = `88` new tests (`817` total / `812` vs 5.2 DoD baseline), 100% passing locally against Docker
- [x] `npm run typecheck` -> 0 errors
- [x] `npm run lint` -> 0 errors, 0 warnings
- [ ] `npm run smoke:phase-1` through `smoke:phase-5.2` all green (regression)
- [ ] `npm run smoke:phase-7` -> 13/13 steps green
- [x] All 11 deviations (`D1`–`D11`) documented in §5
- [x] All 6 codebase discoveries documented in §6
- [x] OpenAPI patch fragment (`docs/api/openapi-comments-patch.json`) created
- [x] Phase 5 DoD `D8` footnote added (`docs/PHASE_5_DOD.md`)
- [x] `FR-COMM-01`..`05` marked DELIVERED
- [ ] Phase 8 planning begun

**PHASE 7 — CLOSED (pending local Docker test execution verification)**
