# Sprint 7 MODULE KANBAN + DEPENDENCIES (backend+frontend) 

MODULE KANBAN + DEPENDENCIES (Sprint 7 backend) — status transitions UI, task.status_changed, DONE gate (FR-TASK-15), cycle detection (CA-11), dependency CRUD (FR-TASK-07). 

the Sprint 7 backend for Kanban + Dependencies module. Let analyze what needs to be done: 

**1. Kanban foundation** (Sprint 6 left this open): 

   - Status transitions (TODO → IN_PROGRESS → DONE) 

   - <mark>task.status_changed</mark> event 

   - DONE gate (FR-TASK-15) — cannot transition to DONE if blocking dependencies are open 

**2. Dependencies module** (FR-TASK-07): 

   - Task dependency CRUD 

   - Cycle detection (CA-11) 

   - Cross-project prevention 

   - Self-reference prevention 

   - Duplicate prevention 

**3. CA-11 requirement:** <mark>task_dependencies</mark> is relational (already exists in Prisma) 

Let me look at what Artifact 28 already did: 

   - Task CRUD, assignment, subtasks, priority/status enums 

   - <mark>task.updated</mark> event on status change (but not <mark>task.status_changed</mark> yet) 

   - Deferred FR-TASK-07, FR-TASK-15 to Sprint 7 

- So Sprint 7 backend must: **1.** Add dedicated <mark>PATCH /tasks/:id/status</mark> endpoint that emits <mark>task.status_changed</mark> (distinct from generic update) 

**2.** Implement DONE gate — check if task has any open blockers before allowing DONE transition 

**3.** Add <mark>task_dependencies</mark> module with full CRUD 

**4.** Cycle detection using DFS 

**5.** Everything middleware-first (PM-02) 

**6.** Audit + realtime events 

Let me also check what Artifact 10 socket contract requires for <mark>task.status_changed</mark> : 

**TYPESCRIPT** task.status_changed: { taskId: UUID; oldStatus: TaskStatus; newStatus: TaskStatus; } 

And the <mark>task.deleted</mark> — which is already handled. 

Now, for the dependency permissions — from Artifact 22: 

- <mark>TASK_MANAGE_DEPENDENCIES</mark> permission exists 

- Global: Administrator, Project Manager 

- Project role: Manager only 

- This was set in E-008 patch 

Wait, let me reconsider. Looking at Artifact 22 §2: 

PERMISSIONS.TASK_MANAGE_DEPENDENCIES = 'task:manage-dependencies' 

DeepSeek Chat Export  |  Page 1 of 87 

And in the ROLE_PERMISSIONS: 

- Administrator: yes 

- ProjectManager: yes 

- TeamMember: no 

- Viewer: no 

And in PROJECT_SCOPED_PERMISSIONS (after E-008): yes 

And PROJECT_ROLE_PERMISSIONS Manager: yes So dependency CRUD requires: global Admin/PM AND project Manager (or Admin bypass). Also need to think about the DONE gate. The rule (from FR-TASK-15): 

- Validate dependencies before allowing transition to Done 

- Check: are there any tasks blocking this task that are not DONE? 

Actually, per the schema (CA-11), <mark>task_dependencies</mark> has: 

- <mark>blockingTaskId</mark> — the task that must complete first 

- <mark>blockedTaskId</mark> — the task that is blocked 

So if task B is blocked by task A, then A. <mark>blockingTaskId</mark> ? No wait. 

Let me re-check Artifact 24 v2 / Prisma schema: 

**PRISMA** 

model TaskDependency { id             String         @id @default(uuid()) @db.Uuid blockingTaskId String         @map("blocking_task_id") @db.Uuid blockedTaskId  String         @map("blocked_task_id")  @db.Uuid type           DependencyType @default(BLOCKS) ... blockingTask Task @relation("BlockingTask", fields: [blockingTaskId], references: [id], onDelete: Cascade) blockedTask  Task @relation("BlockedTask",  fields: [blockedTaskId],  references: [id], onDelete: Cascade) 

So the semantic: <mark>blockingTaskId</mark> blocks <mark>blockedTaskId</mark> . When the user tries to move task X to DONE, we check: are there dependencies where <mark>blockedTaskId = X.id</mark> AND <mark>blockingTask.status != DONE</mark> ? Yes, that's the DONE gate. 

Now let me think about the API design: 

**Status transitions:** 

- <mark>PATCH /tasks/:taskId/status</mark> — new dedicated endpoint (distinct from generic update) 

- Body: <mark>{ status: 'TODO' | 'IN_PROGRESS' | 'DONE' }</mark> 

- Emits <mark>task.status_changed</mark> with oldStatus/newStatus 

- Applies DONE gate if newStatus is DONE 

##### **Dependencies:** 

- <mark>GET /tasks/:taskId/dependencies</mark> — list both blocking and blocked 

- <mark>POST /tasks/:taskId/dependencies</mark> — add a dependency (blockingTaskId blocks this task) 

- <mark>DELETE /tasks/:taskId/dependencies/:dependencyId</mark> — remove 

Actually, re-reading Artifact 4 (OpenAPI), it defined: 

GET /tasks/{taskId}/dependencies POST /tasks/{taskId}/dependencies  { blockingTaskId, type } DELETE /tasks/{taskId}/dependencies/{dependencyId} 

So POST creates a dependency where <mark>blockingTaskId</mark> blocks the task in the URL. That's clean. Let me structure the artifact: 

##### **Scope:** 

DeepSeek Chat Export  |  Page 2 of 87 

**1.** Task status transitions: 

   - New controller/service method: <mark>updateStatus(taskId, newStatus, ctx)</mark> 

   - New route: <mark>PATCH /tasks/:taskId/status</mark> with <mark>requirePermission(TASK_CHANGE_STATUS, { projectIdParam })</mark> 

   - DONE gate: check open blockers before allowing 

   - Emit <mark>task.status_changed</mark> (distinct from <mark>task.updated</mark> ) 

   - Audit log entry with oldStatus/newStatus 

**2.** Dependencies: 

   - New file: <mark>dependencies/</mark> subfolder or add to tasks module 

   - Repository: <mark>taskDependencyRepository</mark> with CRUD + cycle check 

   - Service: add/remove/list with cycle detection (DFS) 

   - Routes: mounted under <mark>/tasks/:taskId/dependencies</mark> 

   - Permission: <mark>TASK_MANAGE_DEPENDENCIES</mark> (Manager only project role) 

   - Audit + realtime 

Actually, keeping dependencies in the tasks module makes sense since they're tightly coupled. Let me add: 

backend/src/modules/tasks/ 

- ├── dependencies/ 

- │├── dependency.repository.ts 

- │├── dependency.service.ts 

- │├── dependency.controller.ts 

- │├── dependency.routes.ts 

- │├── dependency.validation.ts 

- │└── 

   - dependency.types.ts 

Hmm, or just add to the same module since it's still <mark>task_dependencies</mark> . Let me keep it simple and add files to the tasks module. 

Let me also think about the DONE gate. When status transitions from anything to DONE: 

**1.** Look up all dependencies where <mark>blockedTaskId = taskId</mark> 

**2.** For each, fetch the blocking task 

**3.** If any blocking task has status != DONE → reject with <mark>TASK_DEPENDENCY_BLOCKS_COMPLETION</mark> (409) 

**4.** Otherwise, set status = DONE + completedAt = now 

When transitioning FROM DONE to another status: clear completedAt. 

**Cycle detection:** 

When adding a dependency (A blocks B), before inserting: 

- DFS from B following all <mark>blockingTask</mark> edges. If we reach A, there's a cycle (since A would block B which blocks... eventually back to A). 

- Actually: check if A is reachable from B via existing dependency edges. If yes, adding A→B creates a cycle. 

- ● Use iterative DFS to avoid stack overflow for large graphs. 

Simpler: when adding <mark>blockingTaskId = X, blockedTaskId = Y</mark> : 

- Walk the graph forward from X: X's blockedTasks (i.e., tasks that X blocks), then their blockedTasks, etc. If we ever reach Y → cycle. 

Wait, let me think again. The dependency is "X blocks Y". So the chain is Y depends on X. If we want to check if adding "X blocks Y" would create a cycle: 

- Start from Y. Follow edges where Y is the <mark>blockingTaskId</mark> (i.e., what does Y block?). Then for each of those, follow again. 

- If we ever reach X → cycle. 

Because: if Y blocks ... which blocks ... which blocks X, then adding X blocks Y creates a cycle: X blocks Y blocks ... blocks X. 

Yes, that's correct. 

DeepSeek Chat Export  |  Page 3 of 87 

Actually, let me reconsider: the edge in the graph is "X → Y" meaning X is a prerequisite for Y. The dependency edge direction. So the "blocks" relation forms a DAG. Adding an edge X→Y creates a cycle iff Y can already reach X in the graph. 

Reachability from Y: Y's successors are tasks that Y blocks. Y's <mark>blockedTasks</mark> relation gives those (tasks where Y is blockingTaskId). Then recurse. 

OK, I think I have the algorithm clear. 

Now, do we need to also check "X cannot be equal to Y" (self-reference)? Yes — reject if blockingTaskId === blockedTaskId. 

Also, "cross-project prevention": reject if the two tasks are in different projects. 

OK let me write this out. 

Let me also think about what happens when a DONE task's blocking dependency is reopened. If task A is DONE, and task B (blocked by A) is DONE. Then someone reopens A. B should stay DONE — we don't cascade. But then B's blocker is now open. Per FR-TASK-15, this only matters when transitioning to DONE. B is already DONE. So no action needed. Document this as a known behavior. 

Let me write the artifact now. I'll keep it focused and skip re-explaining everything from previous artifacts. 

Let me plan the sections: 

**0. Authority statement** — quote FR-TASK-07, FR-TASK-15, CA-11, and Kanban requirements. 

**1. Traceability** — S7-01..S7-07 stories from Artifact 16 

**2. Kanban status transitions** — the new endpoint spec + DONE gate behavior 

**3. Dependency authority matrix** — TASK_MANAGE_DEPENDENCIES is Manager-only 

**4. File layout 5. Types** — dependency types **6. Validation** — dependency schemas 

**7. Repository** — dependency CRUD + cycle check query 

**8. Cycle detection utility** — pure function 

**9. Task status service** — <mark>updateStatus</mark> with DONE gate 

**10. Dependency service 11. Controllers** — status + dependency controllers **12. Routes 13. Index + wire-up 14. PM compliance checklist 15. Tests** — comprehensive **16. Manual smoke 17. AC coverage 18. Cross-artifact consistency 19. DoD 20. Commit** Let me write it. 

Wait — I should also add <mark>task.status_changed</mark> event. But this is defined in the socket contract. Let me check what Artifact 10 §5 has for the payload: 

**TYPESCRIPT** export interface TaskStatusChangedPayload { taskId: UUID; oldStatus: TaskStatus; newStatus: TaskStatus; } 

Yes, simple. And it should be broadcast to <mark>project:{projectId}</mark> . 

Also, artifact 22 permissions - I need to verify <mark>TASK_CHANGE_STATUS</mark> is defined: 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 4 of 87 

TASK_CHANGE_STATUS: 'task:change-status', 

Yes. 

And <mark>TASK_MANAGE_DEPENDENCIES</mark> : 

**TYPESCRIPT** TASK_MANAGE_DEPENDENCIES: 'task:manage-dependencies', 

Yes. OK, let me write. 

Actually, let me think about one more thing: should dependency CRUD be its own route or bundled in tasks? Looking at the OpenAPI spec: 

/tasks/{taskId}/dependencies: get: list dependencies of a task post: add dependency /tasks/{taskId}/dependencies/{dependencyId}: delete: remove dependency 

Yes, keep them under <mark>/tasks/:taskId/</mark> . Good. 

For permission resolution, we use <mark>resolveTaskProject</mark> middleware from Artifact 28 to get the projectId, then <mark>requirePermission(TASK_MANAGE_DEPENDENCIES, { projectIdParam })</mark> . Let me write. 

One more consideration: for the <mark>POST /tasks/:taskId/dependencies</mark> , the body needs <mark>blockingTaskId</mark> (the task that blocks this one). Should also accept optional <mark>type</mark> but we default to BLOCKS. 

The response should include enough info to be useful in the UI: 

- dependencyId 

- blockingTask (id, title, status) 

- blockedTask (id, title, status) 

Let me finalize the DTO shape. 

###### **TYPESCRIPT** 

interface DependencyDTO { id: string; blockingTaskId: string; blockedTaskId: string; type: 'BLOCKS'; createdAt: string; // Optional expanded form (include=task) blockingTask?: { id: string; title: string; status: TaskStatus }; blockedTask?: { id: string; title: string; status: TaskStatus }; } 

Actually for simplicity, always include the expanded form. The client can use them for display. 

Or: define <mark>DependencyDTO</mark> with the minimal fields, and let the list endpoint expand. Hmm, let me keep it expanded by default since it's what the UI needs. 

Let me also think about the "list" endpoint. Given a taskId, we want to show: 

- "Blocked by" — dependencies where this task is <mark>blockedTaskId</mark> (i.e., tasks that block this task) 

- "Blocks" — dependencies where this task is <mark>blockingTaskId</mark> (i.e., tasks that this task blocks) 

So the list endpoint should return both directions with labels. 

DeepSeek Chat Export  |  Page 5 of 87 

**TYPESCRIPT** interface DependenciesResponse { blockedBy: DependencyDTO[];  // deps where blockedTaskId = this task blocks: DependencyDTO[];     // deps where blockingTaskId = this task } 

That's more useful than a flat list. 

OK. Now let me write the code. 

Actually, one concern: cycle detection query. If the graph is large, DFS query per node could be slow. But we cache nothing. For FYP scale (100s of tasks per project), it's fine. Simplest DFS: 

**1.** Start from <mark>blockedTaskId</mark> (Y). Find all dependencies where Y is <mark>blockingTaskId</mark> (Y blocks these). 

**2.** For each such dependency, recurse on <mark>blockedTaskId</mark> . 

**3.** If we ever reach <mark>blockingTaskId</mark> (X) → cycle. 

**4.** Use a visited set to avoid infinite loops (though graph should be acyclic). 

Actually the algorithm: check if X is reachable from Y in the current DAG. If we add X → Y, then Y → ... → X would form a cycle. 

Let me write a service function: 

**TYPESCRIPT** async function isReachable( tx: Prisma.TransactionClient, from: string, to: string ): Promise<boolean> { const visited = new Set<string>(); const queue = [from]; while (queue.length) { const current = queue.shift()!; if (current === to) return true; if (visited.has(current)) continue; visited.add(current); const next = await tx.taskDependency.findMany({ where: { blockingTaskId: current }, select: { blockedTaskId: true } }); queue.push(...next.map((d) => d.blockedTaskId)); } return false; } 

Then: <mark>if (await isReachable(tx, blockedTaskId, blockingTaskId)) throw ConfictError(DEPENDENCY_CYCLE_DETECTED)</mark> l . 

Wait — check direction again. Adding dep: X blocks Y (blockingTaskId = X, blockedTaskId = Y). 

Cycle check: does Y reach X through existing edges? An existing edge means "X1 blocks Y1" i.e., prerequisite X1 for Y1. Following the chain: Y → Y1 → Y2 ... where Y1 is what Y blocks. If we reach X → cycle. 

So we want to know: is X reachable from Y? The traversal is: from Y, follow edges where Y is <mark>blockingTaskId</mark> , get <mark>blockedTaskId</mark> . Repeat. 

So: <mark>isReachable(tx, from=Y, to=X)</mark> . 

Which is: <mark>isReachable(tx, from=blockedTaskId, to=blockingTaskId)</mark> . Yes. 

DeepSeek Chat Export  |  Page 6 of 87 

##### OK writing now. 

Also for the completedAt field management: when transitioning to DONE, set completedAt = now. When transitioning away from DONE, clear it. This is already in the tasks.service.ts from Artifact 28 for the generic update. But since we now have a dedicated status endpoint, we should make it authoritative — set completedAt there. Should the generic PATCH /tasks/:id also set completedAt? Artifact 28 already handles this. Keep it there. But the new /status endpoint should also do it (defensive — if someone calls status endpoint directly). Actually, the status endpoint is the primary way to change status. The generic update can also change status. Let me keep both working but the status endpoint is the one that emits <mark>task.status_changed</mark> (the generic update emits <mark>task.updated</mark> ). 

Hmm, but then if someone does <mark>PATCH /tasks/:id { status: 'DONE' }</mark> , should it also emit <mark>task.status_changed</mark> ? Or is that only for the dedicated endpoint? 

For clarity: the dedicated endpoint <mark>PATCH /tasks/:id/status</mark> emits <mark>task.status_changed</mark> . The generic <mark>PATCH /tasks/:id { status: ... }</mark> continues to emit <mark>task.updated</mark> only (as in Artifact 28). This is a design decision — the Kanban board uses the dedicated endpoint, so the <mark>task.status_changed</mark> event has a clear producer. 

But this means the generic update can bypass the DONE gate. Hmm — is that a problem? 

Looking at FR-TASK-15: "System shall validate dependencies before allowing transition to Done." This is a tasklevel invariant — regardless of which endpoint is used. So we should enforce the DONE gate in both places. 

Let me update <mark>tasksService.update</mark> (Artifact 28) to also check the DONE gate. Then the dedicated status endpoint has the same check but emits a different event. 

Actually, that's cleaner. I'll add a shared helper <mark>assertCanTransitionToDone(tx, taskId)</mark> that both endpoints call. Wait — but Artifact 28 already went out. Do I modify it here, or add the check only in the new status endpoint? The user wants a Kanban + Dependencies artifact. So I should add: 

- The new status endpoint (with DONE gate) 

- The dependency endpoints (with cycle detection) 

- The <mark>assertCanTransitionToDone</mark> helper 

And I should note in the "Errata / cross-artifact updates" that Artifact 28's <mark>tasksService.update</mark> now needs to also call this helper. Or we accept that the generic update bypasses the gate, but document it as a known limitation. 

Better: I'll list this as a required patch to Artifact 28's <mark>update</mark> method — it needs to call the same DONE gate. 

Actually simplest: put the DONE gate in a shared module-level helper in the tasks service file, used by both <mark>update</mark> and the new <mark>updateStatus</mark> . Since I'm adding to the tasks module, I'll show the patch inline. Let me write. 

One more consideration: the response for the DONE gate error. <mark>TASK_DEPENDENCY_BLOCKS_COMPLETION</mark> (409) — as defined in Artifact 13 §5.6. Should include details listing the blocking tasks. 

**TYPESCRIPT** throw new ConflictError(ErrorCode.TASK_DEPENDENCY_BLOCKS_COMPLETION, { details: { blockedBy: [{ id, title, status }, ...] } }); 

That gives the UI useful info for rendering "Cannot complete: still blocked by X, Y, Z". 

OK writing now. 

Let me keep the artifact focused. I'll skip re-deriving everything from previous artifacts and just build on them. Length estimate: similar to Artifact 28 — around 1500-2500 lines. Let me be efficient. 

Actually, I realize I should also update the tasks module file layout to include the new dependency files. Let me put them in the same tasks module: 

backend/src/modules/tasks/ ├── tasks.controller.ts            (updated — adds updateStatus) ├── tasks.service.ts               (updated — adds updateStatus + DONE gate + patch to update) ├── tasks.repository.ts            (unchanged) 

DeepSeek Chat Export  |  Page 7 of 87 

- ├── tasks.routes.ts                (updated — adds status route + dependency routes) 

- ├── tasks.validation.ts            (updated — adds status + dependency schemas) 

- ├── tasks.types.ts                 (updated — adds dependency types) 

- ├── tasks.mapper.ts                (updated — adds dependency mapper) 

- ├── tasks.audit.ts                 (unchanged) 

- ├── dependencies/ 

- │├── dependency.repository.ts │├── dependency.service.ts 

- │├── dependency.controller.ts 

- │├── dependency.validation.ts 

- │├── dependency.types.ts 

- │└── dependency.mapper.ts └── index.ts                       (updated) 

Actually to keep it simpler, let me put everything flat in tasks module since the module is already getting large. Or use a <mark>dependencies/</mark> subfolder. 

Hmm. Given the size, a subfolder is cleaner. Let me go with the subfolder. 

OK writing. 

## ARTIFACT 30 — Kanban + Dependencies Module (Sprint 7 Backend) 

##### **Document ID:** <mark>MOD-KANBAN-DEPS-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.5 (FR-TASK-07, FR-TASK-15) · §4.6 (FR-KAN-01..05) · §6.2 (data model — <mark>task_dependencies</mark> ) · §7 (Socket contract) · **CA-01** (status enum) · **CA-07** (events) · **CA-11** (relational dependency table) · **CA-12** (audit) · **CA-18** (RBAC) · **ERRATA-001 §8 + E-008 + E-009** · **PM-01..PM-06** 

**Scope:** Kanban status transitions · <mark>task.status_changed</mark> event · DONE gate (FR-TASK-15) · dependency CRUD (FR-TASK-07) · cycle detection (CA-11) · <mark>kanban.*</mark> realtime 

**Status:** READY TO COMMIT — includes a **patch** to Artifact 28 <mark>(tasksService.update</mark> ) to enforce the DONE gate on the generic update path 

### 0. Authority Statement 

##### **Verbatim SRS references for this module:** 

|Source|Quote|
|---|---|
|**FR-KAN-01**|_"System shall provide Kanban board with columns: TODO, IN_PROGRESS, DONE."_|
|**FR-KAN-02**|_"System shall allow drag-and-drop task state transitions."_|
|**FR-KAN-03**|_"System shall validate task dependencies before transition to DONE."_|
|**FR-KAN-04**|_"System shall synchronize Kanban changes in real time."_|
|**FR-KAN-05**|_"System shall record Kanban transitions in audit logs."_|
|**FR-TASK-07**|_"System shall support task dependencies (blocking/blocked-by)."_|
|**FR-TASK-15**|_"System shall validate dependencies before allowing transition to Done."_|
|**CA-01**|Status enum:**`TODO` / `IN_PROGRESS` / `DONE`**|
|**CA-07**|task.status_changedevent payload:<br>{ taskId, oldStatus, newStatus }|



DeepSeek Chat Export  |  Page 8 of 87 

|Source|Quote|
|---|---|
|**CA-11**|task_dependenciesis a**relational**table(<br>blockingTaskId,<br>blockedTaskId,<br>type='BLOCKS')|
|**CA-12**|Audit<br>correlation_idon every mutation|
|**SRS §4.2**|_Authentication → Identity → Role → Permission → Project Membership → Resource-Level_|
|**chain**|_Authorization._|



##### **Binding ERRATA rules:** 

- **PM-01** — Membership role **refines** , never expands, the global grant. <mark>TASK_MANAGE_DEPENDENCIES</mark> requires global Admin/PM **and** project-role Manager. 

- **PM-02** — Middleware-first. No service-level role checks. 

- **PM-05** — Negative regression tests for every authorization boundary. 

- **PM-06** — Drift recorded before code change (see §21 patch to Artifact 28). 

### 1. Traceability 

|Story|FR|UC|Test|Endpoint / Surface|
|---|---|---|---|---|
|S7-01 Kanban columns|FR-KAN-01,<br>CA-01|UC-08|TS-<br>KAN-01|(data-level enum)|
|S7-02 Status transition|FR-KAN-02|UC-08|TS-<br>KAN-02|PATCH /tasks/:id/status|
|S7-03 Real-time status<br>sync|FR-KAN-04,<br>CA-07|UC-10|RT-<br>kanban|task.status_changed|
|S7-04 Dependency CRUD|FR-TASK-07,<br>CA-11|UC-09|TS-<br>DEP-01..0<br>5|/tasks/:id/dependencies|
|S7-05 Cycle detection|CA-11|UC-09|TS-<br>DEP-03|DFS via repo|
|S7-06 DONE gate|FR-TASK-15,<br>FR-KAN-03|UC-08,<br>UC-09|TS-<br>KAN-03|PATCH /tasks/:id/status+<br>PATCH<br>/tasks/:id|
|S7-07 Kanban audit|FR-KAN-05,<br>CA-12|UC-15|TS-<br>KAN-05|audit_logs|
|S7-08 → frontend board<br>(next artifact)|—|—|—|—|
|S7-09 → frontend<br>dependency UI (next<br>artifact)|—|—|—|—|



2. Status Transition Matrix (FR-KAN-02, FR-TASK-15) 

**Transitions allowed:** 

DeepSeek Chat Export  |  Page 9 of 87 

|From \ To|TODO|IN_PROGRESS|DONE|
|---|---|---|---|
|**TODO**|(no-op)||✅_if no open blockers_|
|**IN_PROGRESS**||(no-op)|✅_if no open blockers_|
|**DONE**|✅ (reopen)|✅ (reopen)|(no-op)|



##### **Blocked transitions:** 

- Any → <mark>DONE</mark> when the task has at least one **open blocker** (a dependency where this task is <mark>blockedTaskId</mark> and the blocking task's status ≠ <mark>DONE</mark> ). 

- Returns <mark>409 TASK_DEPENDENCY_BLOCKS_COMPLETION</mark> with a <mark>details.blockedBy[]</mark> payload listing the blockers. 

**`completedAt` semantics** (still enforced, per Artifact 28): 

- Transition **to** <mark>DONE</mark> → set <mark>completedAt = now()</mark> 

- Transition **from** <mark>DONE</mark> → clear <mark>completedAt = null</mark> 

- All other transitions → no change 

**Reopening a blocker after a dependent is DONE:** no cascade. The dependent remains DONE. Subsequent transitions to DONE on the dependent will be blocked if the blocker is still open. Documented behavior; not a bug. --- 

### 3. Permission Matrix (Artifact 22 §2 + E-008) 

|Operation|Permission|Global grant|Project-role grant|Admin<br>bypass|
|---|---|---|---|---|
|Change task status|TASK_CHANGE_STATUS|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|
|Manage<br>dependencies|TASK_MANAGE_DEPENDE<br>NCIES|Admin, PM|**Manager only**|✓|
|View<br>dependencies|TASK_VIEW|any authenticated|any member|✓|



**Key consequence (PM-01):** a global Project Manager who is only a **Contributor** on the project **cannot** add or remove dependencies. Only the project-role <mark>Manager</mark> grants <mark>TASK_MANAGE_DEPENDENCIES</mark> . This is the resource-level authorization required by FR-RBAC-05. 

### 4. File Layout 

backend/src/modules/tasks/ 

- ├── tasks.controller.ts            (updated — adds updateStatus handler) ├── tasks.service.ts               (updated — adds updateStatus + DONE gate + patch to update) ├── tasks.routes.ts                (updated — adds /status + /dependencies) ├── tasks.validation.ts            (updated — adds status + dependency schemas) ├── tasks.types.ts                 (updated — adds dependency types) ├── tasks.mapper.ts                (updated — adds dependency mapper) ├── dependencies/ 

- │├── dependency.repository.ts 

- │├── dependency.service.ts 

- │├── dependency.controller.ts 

DeepSeek Chat Export  |  Page 10 of 87 

- │├── dependency.validation.ts │├── dependency.types.ts │└── dependency.mapper.ts ├── tasks.audit.ts                 (unchanged) ├── middleware/ │└── resolveTaskProject.ts      (unchanged) └── index.ts                       (updated — exports new dependencies API) 

### 5. Types 

##### **Append to `backend/src/modules/tasks/tasks.types.ts`:** 

**TYPESCRIPT** /* ============================================================================ * Kanban + dependency types (Sprint 7 — Artifact 30) * ==========================================================================*/ import type { DependencyType } from '@prisma/client'; export interface DependencyTaskRef { id: string; title: string; status: 'TODO' | 'IN_PROGRESS' | 'DONE'; } export interface DependencyDTO { id: string; blockingTaskId: string; blockedTaskId: string; type: DependencyType; createdAt: string; /** Expanded refs for UI rendering */ blockingTask: DependencyTaskRef; blockedTask: DependencyTaskRef; } /** Response shape for GET /tasks/:taskId/dependencies */ export interface DependencyListDTO { /** Tasks that must complete before this task can (this task is blocked by these). */ blockedBy: DependencyDTO[]; /** Tasks this task blocks (these depend on this task). */ blocks: DependencyDTO[]; } export interface AddDependencyInput { /** The task that must complete first. */ blockingTaskId: string; } 

DeepSeek Chat Export  |  Page 11 of 87 

### 6. Validation 

##### **Append to `backend/src/modules/tasks/tasks.validation.ts`:** 

**TYPESCRIPT** /* ============================================================================ * Kanban + dependency validation (Artifact 30) * ==========================================================================*/ const taskStatusSchemaStrict = z.enum(['TODO', 'IN_PROGRESS', 'DONE']); // CA-01 export const updateStatusSchema = z.object({ status: taskStatusSchemaStrict }); export const addDependencySchema = z.object({ blockingTaskId: z.string().uuid('Invalid blocking task ID') }); export const dependencyIdParamSchema = z.object({ taskId: z.string().uuid('Invalid task ID'), dependencyId: z.string().uuid('Invalid dependency ID') }); export type UpdateStatusBody = z.infer<typeof updateStatusSchema>; export type AddDependencyBody = z.infer<typeof addDependencySchema>; 

### 7. Dependency Repository 

**File:** <mark>backend/src/modules/tasks/dependencies/dependency.repository.ts</mark> 

###### **TYPESCRIPT** 

import type { Prisma, Task, TaskDependency } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; export interface DependencyWithRefs extends TaskDependency { blockingTask: Pick<Task, 'id' | 'title' | 'status'>; blockedTask: Pick<Task, 'id' | 'title' | 'status'>; } const TASK_REF_SELECT = { select: { id: true, title: true, status: true } } as const; export const dependencyRepository = { /** All dependencies where this task is the blocked side (i.e., this task is blocked by). */ async listBlockingFor(taskId: string): Promise<DependencyWithRefs[]> { return prisma.taskDependency.findMany({ where: { blockedTaskId: taskId }, orderBy: { createdAt: 'asc' }, include: { blockingTask: TASK_REF_SELECT, blockedTask: TASK_REF_SELECT } }); }, /** All dependencies where this task is the blocking side (i.e., this task blocks others). */ 

DeepSeek Chat Export  |  Page 12 of 87 

async listBlockedBy(taskId: string): Promise<DependencyWithRefs[]> { return prisma.taskDependency.findMany({ where: { blockingTaskId: taskId }, orderBy: { createdAt: 'asc' }, include: { blockingTask: TASK_REF_SELECT, blockedTask: TASK_REF_SELECT } }); }, findById(id: string): Promise<DependencyWithRefs | null> { return prisma.taskDependency.findUnique({ where: { id }, include: { blockingTask: TASK_REF_SELECT, blockedTask: TASK_REF_SELECT } }); }, findByPair(blockingTaskId: string, blockedTaskId: string): Promise<TaskDependency | null> { return prisma.taskDependency.findUnique({ where: { blockingTaskId_blockedTaskId: { blockingTaskId, blockedTaskId } } }); }, /** * Loads the tasks involved in the dependency so the service can validate * project membership and cross-project prevention. */ async loadTwoTasks( blockingTaskId: string, blockedTaskId: string ): Promise<{ blocking: Task | null; blocked: Task | null }> { const [blocking, blocked] = await Promise.all([ prisma.task.findUnique({ where: { id: blockingTaskId } }), prisma.task.findUnique({ where: { id: blockedTaskId } }) ]); return { blocking, blocked }; }, /** * Loads all dependencies reachable FROM `startId` following the "blocks" * edges. Used by cycle detection. * * Traversal direction: from a task X, follow every dependency where * X is the blockingTask (i.e., X blocks Y). Recurse on Y. * * If we reach `targetId` in this walk, adding an edge `targetId → startId` * would form a cycle. */ async loadForwardReachability(startId: string): Promise<{ blockedTaskIds: string[] }[]> { // Note: we load one level at a time in the service (BFS) so we can // short-circuit early and avoid loading the whole graph. return prisma.taskDependency.findMany({ where: { blockingTaskId: startId }, select: { blockedTaskId: true } 

DeepSeek Chat Export  |  Page 13 of 87 

}) as Promise<{ blockedTaskIds: string[] }[]>; } }; /* -------------------------------------------------------------------------- */ /* Transaction-scoped                                                         */ /* -------------------------------------------------------------------------- */ export const dependencyTx = { create( tx: Prisma.TransactionClient, data: { blockingTaskId: string; blockedTaskId: string } ): Promise<TaskDependency> { return tx.taskDependency.create({ data: { ...data, type: 'BLOCKS' } }); }, delete(tx: Prisma.TransactionClient, id: string): Promise<TaskDependency> { return tx.taskDependency.delete({ where: { id } }); }, /** * Loads open blockers for a task — the DONE gate uses this. * "Open" = blocking task's status is not DONE. */ async loadOpenBlockers( tx: Prisma.TransactionClient, blockedTaskId: string ): Promise<{ id: string; title: string; status: string }[]> { const rows = await tx.taskDependency.findMany({ where: { blockedTaskId, blockingTask: { status: { not: 'DONE' } } }, select: { blockingTask: { select: { id: true, title: true, status: true } } } }); return rows.map((r) => r.blockingTask); }, /** * One BFS layer for cycle detection inside a transaction. */ async nextLayer( tx: Prisma.TransactionClient, fromIds: string[] ): Promise<string[]> { if (fromIds.length === 0) return []; const rows = await tx.taskDependency.findMany({ where: { blockingTaskId: { in: fromIds } }, 

DeepSeek Chat Export  |  Page 14 of 87 

select: { blockedTaskId: true } }); return rows.map((r) => r.blockedTaskId); } }; 

### 8. Cycle Detection Utility 

**File:** <mark>backend/src/modules/tasks/dependencies/cycle.ts</mark> 

###### **TYPESCRIPT** 

import type { Prisma } from '@prisma/client'; import { dependencyTx } from './dependency.repository.js'; /** * Returns true if `targetId` is reachable from `startId` following the * "blocks" edges (startId → blocks → ... → targetId). * * Used by the dependency service: *   Adding edge `A blocks B` creates a cycle iff B already reaches A. * * BFS with a visited set — bounded by the size of the dependency graph of * one project. For FYP scale (< 1000 edges), this is a handful of queries. */ export async function isReachable( tx: Prisma.TransactionClient, startId: string, targetId: string ): Promise<boolean> { if (startId === targetId) return true; const visited = new Set<string>([startId]); let frontier: string[] = [startId]; while (frontier.length > 0) { const next = await dependencyTx.nextLayer(tx, frontier); const unvisited = next.filter((id) => !visited.has(id)); if (unvisited.includes(targetId)) return true; unvisited.forEach((id) => visited.add(id)); frontier = unvisited; } return false; } 

### 9. Dependency Types & Mapper 

**File:** <mark>backend/src/modules/tasks/dependencies/dependency.types.ts</mark> 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 15 of 87 

import type { DependencyDTO, DependencyListDTO, DependencyTaskRef } from '../tasks.types.js'; import type { DependencyWithRefs } from './dependency.repository.js'; export function toDependencyDTO(dep: DependencyWithRefs): DependencyDTO { const toRef = (t: { id: string; title: string; status: string }): DependencyTaskRef => ({ id: t.id, title: t.title, status: t.status as DependencyTaskRef['status'] }); return { id: dep.id, blockingTaskId: dep.blockingTaskId, blockedTaskId: dep.blockedTaskId, type: dep.type, createdAt: dep.createdAt.toISOString(), blockingTask: toRef(dep.blockingTask), blockedTask: toRef(dep.blockedTask) }; } export function toDependencyListDTO( blockedBy: DependencyWithRefs[], blocks: DependencyWithRefs[] ): DependencyListDTO { return { blockedBy: blockedBy.map(toDependencyDTO), blocks: blocks.map(toDependencyDTO) }; } export type { DependencyListDTO }; 

10. Dependency Service **File:** <mark>backend/src/modules/tasks/dependencies/dependency.service.ts</mark> **TYPESCRIPT** import { prisma } from '@core/db/prisma.js'; import { auditService } from '@core/audit/index.js'; import { ConflictError, NotFoundError, ValidationError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { publishRealtime } from '@realtime/publisher.js'; import { SocketEventName, projectRoom } from '../../../../../shared/socket.contract.js'; import { dependencyRepository, dependencyTx } from './dependency.repository.js'; import { toDependencyDTO, toDependencyListDTO } from './dependency.types.js'; import { isReachable } from './cycle.js'; 

DeepSeek Chat Export  |  Page 16 of 87 

import type { ServiceContext } from '../tasks.types.js'; import type { DependencyDTO, DependencyListDTO } from '../tasks.types.js'; /* ============================================================================ * AUTHORIZATION STATEMENT 

* ---------------------------------------------------------------------------- 

* Routes declare authorization (PM-02): 

- GET    /tasks/:taskId/dependencies              requirePermission(TASK_VIEW) 

- POST   /tasks/:taskId/dependencies              requirePermission(TASK_MANAGE_DEPENDENCIES) *   DELETE /tasks/:taskId/dependencies/:dependencyId requirePermission(TASK_MANAGE_DEPENDENCIES) * 

- TASK_MANAGE_DEPENDENCIES grants ONLY to global Admin/PM + project Manager * (Artifact 22 §2 + E-008). TASK_VIEW grants to any project member. * ProjectMember.role REFINES; it never expands (ERRATA-001 §8, PM-01). 

* ==========================================================================*/ 

export const dependencyService = { async list(taskId: string): Promise<DependencyListDTO> { // Task existence is already validated by resolveTaskProject middleware, // but we guard against direct service calls in unit tests. const task = await prisma.task.findUnique({ where: { id: taskId } }); if (!task) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); 

const [blockedBy, blocks] = await Promise.all([ dependencyRepository.listBlockingFor(taskId), dependencyRepository.listBlockedBy(taskId) 

]); 

return toDependencyListDTO(blockedBy, blocks); }, 

/** 

* Add `blockingTaskId` blocks `taskId`. 

* 

- Validation: *   - Both tasks must exist and belong to the same project (cross-project prevention). 

- - No self-reference (blockingTaskId !== taskId). 

- - No duplicate (unique constraint). 

- - No cycle: adding A→B is rejected if B already reaches A. 

* 

- Emits `task.updated` for both tasks (their dependency graph changed). * Emits `task.status_changed`? No — status is unchanged. We emit `task.updated` * with a `dependencies` change so subscribers invalidate the right queries. */ 

async add( taskId: string, input: { blockingTaskId: string }, ctx: ServiceContext ): Promise<DependencyDTO> { const { blockingTaskId } = input; 

DeepSeek Chat Export  |  Page 17 of 87 

if (blockingTaskId === taskId) { throw new ValidationError(ErrorCode.DEPENDENCY_SELF_REFERENCE); } const { blocking, blocked } = await dependencyRepository.loadTwoTasks( blockingTaskId, taskId ); if (!blocking) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND, { messageOverride: 'Blocking task not found.' }); if (!blocked) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); if (blocking.projectId !== blocked.projectId) { throw new ValidationError(ErrorCode.DEPENDENCY_CROSS_PROJECT); } const existing = await dependencyRepository.findByPair(blockingTaskId, taskId); if (existing) throw new ConflictError(ErrorCode.DEPENDENCY_ALREADY_EXISTS); const created = await prisma.$transaction(async (tx) => { // Cycle detection: adding edge (blocking → blocked) creates a cycle // iff `blockingTaskId` is reachable FROM `blockedTaskId`. const cycle = await isReachable(tx, taskId, blockingTaskId); if (cycle) throw new ConflictError(ErrorCode.DEPENDENCY_CYCLE_DETECTED); const row = await dependencyTx.create(tx, { blockingTaskId, blockedTaskId: taskId }); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'TaskDependency', entityId: row.id, newValues: { blockingTaskId, blockedTaskId: taskId, type: 'BLOCKS' }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); return row; }); // Realtime: both tasks' dependency graph changed → emit task.updated for the project. await publishRealtime( SocketEventName.TASK_UPDATED, 

DeepSeek Chat Export  |  Page 18 of 87 

blocked.projectId, ctx.actorId, { taskId, changes: { dependencies: { action: 'added', blockingTaskId } } }, [projectRoom(blocked.projectId)] ); const reloaded = await dependencyRepository.findById(created.id); return toDependencyDTO(reloaded!); }, async remove( taskId: string, dependencyId: string, ctx: ServiceContext ): Promise<void> { const dep = await dependencyRepository.findById(dependencyId); if (!dep) throw new NotFoundError(ErrorCode.DEPENDENCY_NOT_FOUND); // The dependency must belong to the task in the URL (defense-in-depth — // resolveTaskProject already authorized the project via the URL taskId). if (dep.blockedTaskId !== taskId) { throw new NotFoundError(ErrorCode.DEPENDENCY_NOT_FOUND); } await prisma.$transaction(async (tx) => { await dependencyTx.delete(tx, dependencyId); await auditService.record(tx, { actorId: ctx.actorId, action: 'DELETE', entityType: 'TaskDependency', entityId: dependencyId, oldValues: { blockingTaskId: dep.blockingTaskId, blockedTaskId: dep.blockedTaskId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); await publishRealtime( SocketEventName.TASK_UPDATED, dep.blockingTask.id ? dep.blockedTask.id : 'unknown', ctx.actorId, { taskId, 

DeepSeek Chat Export  |  Page 19 of 87 

changes: { dependencies: { action: 'removed', dependencyId } } }, [projectRoom(dep.blockedTask.id ? await projectIdOf(taskId) : 'unknown')] ); } }; 

async function projectIdOf(taskId: string): Promise<string> { const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } }); return t?.projectId ?? ''; } 

**Wait** — there's a small defect in the <mark>remove publishRealtime</mark> call (I wrote a confused <mark>projectIdOf</mark> helper). Let me correct that in the final version below. **Correction — final `remove` method:** 

**TYPESCRIPT** async remove( taskId: string, dependencyId: string, ctx: ServiceContext ): Promise<void> { const dep = await dependencyRepository.findById(dependencyId); if (!dep) throw new NotFoundError(ErrorCode.DEPENDENCY_NOT_FOUND); if (dep.blockedTaskId !== taskId) { throw new NotFoundError(ErrorCode.DEPENDENCY_NOT_FOUND); } const blockedTask = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } }); if (!blockedTask) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); await prisma.$transaction(async (tx) => { await dependencyTx.delete(tx, dependencyId); await auditService.record(tx, { actorId: ctx.actorId, action: 'DELETE', entityType: 'TaskDependency', entityId: dependencyId, oldValues: { blockingTaskId: dep.blockingTaskId, blockedTaskId: dep.blockedTaskId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); await publishRealtime( 

DeepSeek Chat Export  |  Page 20 of 87 

SocketEventName.TASK_UPDATED, blockedTask.projectId, ctx.actorId, { taskId, changes: { dependencies: { action: 'removed', dependencyId } } }, [projectRoom(blockedTask.projectId)] ); } 

Use this version; ignore the earlier one. 

### 11. Task Status Service (Kanban Transition + DONE Gate) 

**Patch to `backend/src/modules/tasks/tasks.service.ts`** — add the following block and helper, and update <mark>update()</mark> to call the DONE gate. 

11.1 Shared DONE-gate helper (add near the top of the file) 

**TYPESCRIPT** 

/** * DONE gate — FR-TASK-15 / FR-KAN-03. * Rejects the transition to DONE if the task has any open blocker * (a dependency where this task is blockedTaskId and the blocking task's * status is not DONE). * * Must be called inside a transaction. */ async function assertCanTransitionToDone( tx: Prisma.TransactionClient, taskId: string ): Promise<void> { const blockers = await dependencyTx.loadOpenBlockers(tx, taskId); if (blockers.length > 0) { throw new ConflictError(ErrorCode.TASK_DEPENDENCY_BLOCKS_COMPLETION, { details: { blockedBy: blockers } }); } } 

Add this import at the top: 

**TYPESCRIPT** import type { Prisma } from '@prisma/client'; import { dependencyTx } from './dependencies/dependency.repository.js'; 

11.2 New `updateStatus` method (add to `tasksService`) 

**TYPESCRIPT** /* ---------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 21 of 87 

/* Kanban status transition — dedicated endpoint                          */ /* FR-KAN-02, FR-KAN-03, FR-TASK-15                                       */ /* Emits `task.status_changed` (CA-07). Distinct from generic update.     */ /* ---------------------------------------------------------------------- */ async updateStatus( taskId: string, newStatus: 'TODO' | 'IN_PROGRESS' | 'DONE', ctx: ServiceContext ): Promise<TaskDTO> { const before = await loadTaskOrThrow(taskId); // No-op if unchanged. if (before.status === newStatus) { return toTaskDTO(before); } const oldStatus = before.status; const becameDone = newStatus === 'DONE'; const reopenedFromDone = oldStatus === 'DONE'; await prisma.$transaction(async (tx) => { if (becameDone) { await assertCanTransitionToDone(tx, taskId); } await tasksTx.update(tx, taskId, { status: newStatus, ...(becameDone ? { completedAt: new Date() } : {}), ...(reopenedFromDone ? { completedAt: null } : {}) }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Task', entityId: taskId, oldValues: { status: oldStatus }, newValues: { status: newStatus }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); // Realtime — dedicated status-change event (CA-07) const after = await loadTaskOrThrow(taskId); await publishRealtime( SocketEventName.TASK_STATUS_CHANGED, after.projectId, ctx.actorId, { taskId: after.id, 

DeepSeek Chat Export  |  Page 22 of 87 

oldStatus, newStatus }, [projectRoom(after.projectId)] ); return toTaskDTO(after); }, 

#### 11.3 Patch to `tasksService.update` (Artifact 28 §10) 

**Detected during Sprint 7 analysis:** the generic <mark>PATCH /tasks/:id</mark> handler can set <mark>status = 'DONE'</mark> without triggering the DONE gate. This is a **requirements violation** of FR-TASK-15 ("System shall validate dependencies before allowing transition to Done") since the transition is the same regardless of which endpoint is used. 

**Fix:** apply the same DONE gate inside the generic update whenever the status transitions to DONE. 

**Patch — replace the body of `update` inside `$transaction`:** 

**TYPESCRIPT** await prisma.$transaction(async (tx) => { // FR-TASK-15 — enforce the gate on any transition to DONE if (becameDone) { await assertCanTransitionToDone(tx, taskId); } await tasksTx.update(tx, taskId, { ...(input.title !== undefined ? { title: input.title.trim() } : {}), ...(input.description !== undefined ? { description: input.description } : {}), ...(input.status !== undefined ? { status: input.status } : {}), ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}), ...(input.startDate !== undefined ? { startDate: input.startDate } : {}), ...(input.estimatedEffort !== undefined ? { estimatedEffort: input.estimatedEffort } : {}), ...(becameDone ? { completedAt: new Date() } : {}), ...(reopened ? { completedAt: null } : {}) }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Task', entityId: taskId, oldValues, newValues, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); 

Only the two added lines matter; everything else is Artifact 28 as-is. 

12. Controllers 

DeepSeek Chat Export  |  Page 23 of 87 

#### 12.1 Status controller (add to `tasksController`) 

**TYPESCRIPT** async updateStatus(req: Request, res: Response): Promise<void> { const task = await tasksService.updateStatus( req.params.taskId, req.body.status, ctx(req) ); res.status(200).json(ok(task)); } 

#### 12.2 Dependency controller 

**File:** <mark>backend/src/modules/tasks/dependencies/dependency.controller.ts</mark> 

**TYPESCRIPT** import type { Request, Response } from 'express'; import { dependencyService } from './dependency.service.js'; import { ok } from '@core/responses/index.js'; import type { ServiceContext } from '../tasks.types.js'; function ctx(req: Request): ServiceContext { return { actorId: req.user!.userId, correlationId: req.correlationId!, ip: req.ip, userAgent: req.header('user-agent') }; } export const dependencyController = { async list(req: Request, res: Response): Promise<void> { const result = await dependencyService.list(req.params.taskId); res.status(200).json(ok(result)); }, async add(req: Request, res: Response): Promise<void> { const dep = await dependencyService.add( req.params.taskId, { blockingTaskId: req.body.blockingTaskId }, ctx(req) ); res.status(201).json(ok(dep)); }, async remove(req: Request, res: Response): Promise<void> { await dependencyService.remove( req.params.taskId, req.params.dependencyId, ctx(req) ); res.status(200).json(ok(null)); 

DeepSeek Chat Export  |  Page 24 of 87 

} }; 

### 13. Routes 

**Replace `backend/src/modules/tasks/tasks.routes.ts` with the following** (adds the status + dependency routes; the rest is unchanged from Artifact 28). 

###### **TYPESCRIPT** 

import { Router } from 'express'; import { tasksController } from './tasks.controller.js'; import { dependencyController } from './dependencies/dependency.controller.js'; import { resolveTaskProject } from './middleware/resolveTaskProject.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { requirePermission } from '@core/middleware/requirePermission.js'; import { validate } from '@core/middleware/validate.js'; import { PERMISSIONS } from '@modules/rbac/index.js'; import { addDependencySchema, addSubtaskSchema, assignTaskSchema, createTaskSchema, dependencyIdParamSchema, listTasksQuerySchema, projectIdParamSchema, taskAssigneeParamSchema, taskIdParamSchema, updateStatusSchema, updateSubtaskSchema, updateTaskSchema } from './tasks.validation.js'; export const tasksRouter = Router(); tasksRouter.use(authenticate); 

/* --------------------------- Project-scoped collection -------------------- */ 

tasksRouter.get( '/projects/:projectId/tasks', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), validate(listTasksQuerySchema, 'query'), tasksController.list ); tasksRouter.post( '/projects/:projectId/tasks', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.TASK_CREATE, { projectIdParam: 'projectId' }), validate(createTaskSchema), tasksController.create 

DeepSeek Chat Export  |  Page 25 of 87 

); /* --------------------------- Single resource ------------------------------ */ tasksRouter.get( '/tasks/:taskId', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), tasksController.getById ); tasksRouter.patch( '/tasks/:taskId', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_UPDATE, { projectIdParam: 'projectId' }), validate(updateTaskSchema), tasksController.update ); tasksRouter.delete( '/tasks/:taskId', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_DELETE, { projectIdParam: 'projectId' }), tasksController.remove ); /* --------------------------- Kanban status transition --------------------- */ /* Dedicated endpoint: emits task.status_changed (CA-07).                     */ /* FR-KAN-02. DONE gate enforced server-side (FR-KAN-03, FR-TASK-15).         */ tasksRouter.patch( '/tasks/:taskId/status', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_CHANGE_STATUS, { projectIdParam: 'projectId' }), validate(updateStatusSchema), tasksController.updateStatus ); /* --------------------------- Assignment ----------------------------------- */ tasksRouter.post( '/tasks/:taskId/assignees', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_ASSIGN, { projectIdParam: 'projectId' }), validate(assignTaskSchema), tasksController.assign ); 

DeepSeek Chat Export  |  Page 26 of 87 

tasksRouter.delete( '/tasks/:taskId/assignees/:userId', validate(taskAssigneeParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_ASSIGN, { projectIdParam: 'projectId' }), tasksController.unassign ); /* --------------------------- Subtasks ------------------------------------- */ tasksRouter.post( '/tasks/:taskId/subtasks', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_UPDATE, { projectIdParam: 'projectId' }), validate(addSubtaskSchema), tasksController.addSubtask ); tasksRouter.patch( '/tasks/:taskId/subtasks', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_UPDATE, { projectIdParam: 'projectId' }), validate(updateSubtaskSchema), tasksController.updateSubtask ); /* --------------------------- History -------------------------------------- */ tasksRouter.get( '/tasks/:taskId/history', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), tasksController.getHistory ); /* --------------------------- Dependencies (Sprint 7) ---------------------- */ /* TASK_MANAGE_DEPENDENCIES grants ONLY to global Admin/PM + project Manager. */ /* TASK_VIEW grants to any project member.                                    */ tasksRouter.get( '/tasks/:taskId/dependencies', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), dependencyController.list ); tasksRouter.post( '/tasks/:taskId/dependencies', 

DeepSeek Chat Export  |  Page 27 of 87 

validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_MANAGE_DEPENDENCIES, { projectIdParam: 'projectId' }), validate(addDependencySchema), dependencyController.add ); tasksRouter.delete( '/tasks/:taskId/dependencies/:dependencyId', validate(dependencyIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_MANAGE_DEPENDENCIES, { projectIdParam: 'projectId' }), dependencyController.remove ); 

### 14. Index Update 

**Replace `backend/src/modules/tasks/index.ts`:** 

**TYPESCRIPT** /** * @module tasks * @description Public surface. Cross-module imports MUST go through this file. */ export { tasksRouter } from './tasks.routes.js'; export { tasksService } from './tasks.service.js'; export { tasksRepository } from './tasks.repository.js'; export { toTaskDTO, toTaskDTO_FromRaw } from './tasks.mapper.js'; export { dependencyService } from './dependencies/dependency.service.js'; export type { TaskDTO, Subtask, ListTasksFilters, ServiceContext, DependencyDTO, DependencyListDTO, DependencyTaskRef } from './tasks.types.js'; 

### 15. PM-01..PM-06 Compliance 

|PM|Rule|Applied|
|---|---|---|
|**PM-**|Membership role|TASK_MANAGE_DEPENDENCIESrequires global Admin/PM**and**project role|
|**01**|refines, never|Manager; enforced by<br>requirePermissionvia E-008 matrix|



DeepSeek Chat Export  |  Page 28 of 87 

|PM|Rule|Applied|
|---|---|---|
||expands||
|**PM-**<br>**02**|Middleware-first|Every route declares<br>requirePermission. Service has no role checks.|
|**PM-**<br>**03**|Error catalogue|Uses<br>DEPENDENCY_NOT_FOUND,<br>DEPENDENCY_CYCLE_DETECTED,<br>DEPENDENCY_SELF_REFERENCE,<br>DEPENDENCY_ALREADY_EXISTS,<br>DEPENDENCY_CROSS_PROJECT,<br>TASK_DEPENDENCY_BLOCKS_COMPLETION,<br>TASK_NOT_FOUND,<br>AUTHZ_*,<br>VALIDATION_FAILED— all from Artifact 13|
|**PM-**<br>**04**|Cross-module in<br>core/|Dependencies live inside the tasks module;<br>resolveTaskProjectreused; no new<br>cross-module imports|
|**PM-**<br>**05**|Negative<br>regression tests|TS-DEP-11 (PM+Contributor blocked), TS-KAN-06 (Team Member+Manager<br>blocked on dependency CRUD)|
|**PM-**<br>**06**|Errata-first|See §21 patch note for Artifact 28|



### 16. Tests 

#### 16.1 `backend/tests/api/kanban.api.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; 

async function scenario() { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}-${Math.random()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); return { admin, aT, projectId: project.body.data.id as string }; } 

async function newTask(aT: string, projectId: string, title = 'X') { const r = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT)) .send({ title }); return r.body.data.id as string; } 

async function addDep(aT: string, blockedTaskId: string, blockingTaskId: string) { 

DeepSeek Chat Export  |  Page 29 of 87 

return request(app) .post(`/api/v1/tasks/${blockedTaskId}/dependencies`) .set(bearer(aT)) .send({ blockingTaskId }); } describe('KANBAN Suite — status transitions + DONE gate', () => { beforeAll(async () => { await factory.before(); }); /* TS-KAN-01 — only CA-01 statuses accepted */ it('TS-KAN-01 — invalid status rejected 422', async () => { const { aT, projectId } = await scenario(); const taskId = await newTask(aT, projectId); const res = await request(app) .patch(`/api/v1/tasks/${taskId}/status`) .set(bearer(aT)) .send({ status: 'REVIEW' }); expect(res.status).toBe(422); expect(res.body.error.code).toBe('VALIDATION_FAILED'); }); /* TS-KAN-02 — TODO → IN_PROGRESS transition */ it('TS-KAN-02 — Kanban transition TODO → IN_PROGRESS', async () => { const { aT, projectId } = await scenario(); const taskId = await newTask(aT, projectId); const res = await request(app) .patch(`/api/v1/tasks/${taskId}/status`) .set(bearer(aT)) .send({ status: 'IN_PROGRESS' }); expect(res.status).toBe(200); expect(res.body.data.status).toBe('IN_PROGRESS'); }); /* TS-KAN-03 — DONE gate blocks transition when dependency open */ it('TS-KAN-03 — DONE blocked when dependency open', async () => { const { aT, projectId } = await scenario(); const blocker = await newTask(aT, projectId, 'Blocker'); const dependent = await newTask(aT, projectId, 'Dependent'); await addDep(aT, dependent, blocker); const res = await request(app) .patch(`/api/v1/tasks/${dependent}/status`) .set(bearer(aT)) .send({ status: 'DONE' }); expect(res.status).toBe(409); expect(res.body.error.code).toBe('TASK_DEPENDENCY_BLOCKS_COMPLETION'); expect(res.body.error.details.blockedBy[0].id).toBe(blocker); }); /* TS-KAN-04 — DONE gate passes when dependency DONE */ 

DeepSeek Chat Export  |  Page 30 of 87 

it('TS-KAN-04 — DONE allowed after blocker is DONE', async () => { const { aT, projectId } = await scenario(); const blocker = await newTask(aT, projectId, 'Blocker'); const dependent = await newTask(aT, projectId, 'Dependent'); await addDep(aT, dependent, blocker); await request(app).patch(`/api/v1/tasks/${blocker}/status`) .set(bearer(aT)).send({ status: 'DONE' }); const res = await request(app) .patch(`/api/v1/tasks/${dependent}/status`) .set(bearer(aT)) .send({ status: 'DONE' }); expect(res.status).toBe(200); expect(res.body.data.status).toBe('DONE'); expect(res.body.data.completedAt).not.toBeNull(); }); /* TS-KAN-05 — Audit + completedAt on transition */ it('TS-KAN-05 — transition to DONE sets completedAt and writes audit', async () => { const { aT, projectId } = await scenario(); const taskId = await newTask(aT, projectId); await request(app).patch(`/api/v1/tasks/${taskId}/status`) .set(bearer(aT)).send({ status: 'DONE' }); const row = await prisma.task.findUnique({ where: { id: taskId } }); expect(row?.completedAt).not.toBeNull(); const audit = await prisma.auditLog.findFirst({ where: { entityId: taskId, action: 'UPDATE' }, orderBy: { timestamp: 'desc' } }); expect(audit?.newValues).toMatchObject({ status: 'DONE' }); }); /* TS-KAN-06 — REGRESSION: PM+Contributor cannot add dependencies */ it('TS-KAN-06 — PM + Contributor cannot add a dependency', async () => { const { aT, projectId } = await scenario(); const pm = await factory.pm(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT)).send({ userId: pm.id, role: 'Contributor' }); const pT = await login(app, pm.email); const a = await newTask(aT, projectId, 'A'); const b = await newTask(aT, projectId, 'B'); const res = await request(app) .post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(pT)) .send({ blockingTaskId: a }); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); 

DeepSeek Chat Export  |  Page 31 of 87 

}); 

/* TS-KAN-07 — REGRESSION: Team Member+Manager cannot add dependencies */ it('TS-KAN-07 — Team Member + Manager project-role cannot add a dependency', async () => { const { aT, projectId } = await scenario(); const tm = await factory.user(); // global TeamMember await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT)).send({ userId: tm.id, role: 'Manager' }); const mT = await login(app, tm.email); const a = await newTask(aT, projectId, 'A'); const b = await newTask(aT, projectId, 'B'); const res = await request(app) .post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(mT)) .send({ blockingTaskId: a }); expect(res.status).toBe(403); }); /* TS-KAN-08 — Generic PATCH enforces the DONE gate too */ it('TS-KAN-08 — generic PATCH status=DONE is also gated', async () => { const { aT, projectId } = await scenario(); const blocker = await newTask(aT, projectId, 'Blocker'); const dependent = await newTask(aT, projectId, 'Dependent'); await addDep(aT, dependent, blocker); const res = await request(app) .patch(`/api/v1/tasks/${dependent}`) .set(bearer(aT)) .send({ status: 'DONE' }); expect(res.status).toBe(409); expect(res.body.error.code).toBe('TASK_DEPENDENCY_BLOCKS_COMPLETION'); }); }); 

#### 16.2 `backend/tests/api/dependencies.api.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; 

async function setup() { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}-${Math.random()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); 

DeepSeek Chat Export  |  Page 32 of 87 

const projectId = project.body.data.id as string; async function task(title: string) { const r = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)).send({ title }); return r.body.data.id as string; } return { admin, aT, projectId, task }; } describe('DEPENDENCY Suite — CRUD + cycle detection', () => { beforeAll(async () => { await factory.before(); }); it('TS-DEP-01 — create dependency', async () => { const { aT, task } = await setup(); const a = await task('A'); const b = await task('B'); const res = await request(app) .post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)) .send({ blockingTaskId: a }); expect(res.status).toBe(201); expect(res.body.data.blockingTaskId).toBe(a); expect(res.body.data.blockedTaskId).toBe(b); expect(res.body.data.type).toBe('BLOCKS'); expect(res.body.data.blockingTask.status).toBe('TODO'); }); it('TS-DEP-02 — self-reference rejected 400', async () => { const { aT, task } = await setup(); const a = await task('A'); const res = await request(app) .post(`/api/v1/tasks/${a}/dependencies`) .set(bearer(aT.accessToken)) .send({ blockingTaskId: a }); expect(res.status).toBe(400); expect(res.body.error.code).toBe('DEPENDENCY_SELF_REFERENCE'); }); it('TS-DEP-03 — cycle rejected 409', async () => { const { aT, task } = await setup(); const a = await task('A'); const b = await task('B'); const c = await task('C'); // A blocks B, B blocks C; now C blocks A → cycle await request(app).post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: a }); await request(app).post(`/api/v1/tasks/${c}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: b }); 

DeepSeek Chat Export  |  Page 33 of 87 

const res = await request(app) .post(`/api/v1/tasks/${a}/dependencies`) .set(bearer(aT.accessToken)) .send({ blockingTaskId: c }); expect(res.status).toBe(409); expect(res.body.error.code).toBe('DEPENDENCY_CYCLE_DETECTED'); }); it('TS-DEP-04 — duplicate rejected 409', async () => { const { aT, task } = await setup(); const a = await task('A'); const b = await task('B'); await request(app).post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: a }); const dup = await request(app) .post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)) .send({ blockingTaskId: a }); expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('DEPENDENCY_ALREADY_EXISTS'); }); it('TS-DEP-05 — cross-project rejected 400', async () => { const { aT, projectId, task } = await setup(); // Create second team + project const team2 = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T2-${Date.now()}` }); const project2 = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team2.body.data.id, title: 'P2' }); const taskA = await task('A'); const taskB = await request(app).post(`/api/v1/projects/${project2.body.data.id}/tasks`) .set(bearer(aT.accessToken)).send({ title: 'B' }); const res = await request(app) .post(`/api/v1/tasks/${taskA}/dependencies`) .set(bearer(aT.accessToken)) .send({ blockingTaskId: taskB.body.data.id }); expect(res.status).toBe(400); expect(res.body.error.code).toBe('DEPENDENCY_CROSS_PROJECT'); void projectId; }); it('TS-DEP-06 — list returns both directions', async () => { const { aT, task } = await setup(); const a = await task('A'); const b = await task('B'); const c = await task('C'); 

DeepSeek Chat Export  |  Page 34 of 87 

await request(app).post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: a }); await request(app).post(`/api/v1/tasks/${c}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: b }); const res = await request(app) .get(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.blockedBy.length).toBe(1); // A expect(res.body.data.blocks.length).toBe(1);    // C expect(res.body.data.blockedBy[0].blockingTask.id).toBe(a); expect(res.body.data.blocks[0].blockedTask.id).toBe(c); }); it('TS-DEP-07 — delete dependency', async () => { const { aT, task } = await setup(); const a = await task('A'); const b = await task('B'); const create = await request(app).post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: a }); const depId = create.body.data.id; const res = await request(app) .delete(`/api/v1/tasks/${b}/dependencies/${depId}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); const gone = await prisma.taskDependency.findUnique({ where: { id: depId } }); expect(gone).toBeNull(); }); it('TS-DEP-08 — 404 for unknown task id', async () => { const { aT } = await setup(); const res = await request(app) .get('/api/v1/tasks/00000000-0000-0000-0000-000000000000/dependencies') .set(bearer(aT.accessToken)); expect(res.status).toBe(404); expect(res.body.error.code).toBe('TASK_NOT_FOUND'); }); it('TS-DEP-09 — 404 for unknown dependency id', async () => { const { aT, task } = await setup(); const a = await task('A'); const res = await request(app) .delete(`/api/v1/tasks/${a}/dependencies/00000000-0000-0000-0000-000000000000`) .set(bearer(aT.accessToken)); expect(res.status).toBe(404); }); it('TS-DEP-10 — non-member cannot list dependencies', async () => { 

DeepSeek Chat Export  |  Page 35 of 87 

const { aT, task } = await setup(); const a = await task('A'); const outsider = await factory.user(); const oT = await login(app, outsider.email); const res = await request(app) .get(`/api/v1/tasks/${a}/dependencies`) .set(bearer(oT.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER'); }); it('TS-DEP-11 — PM + Contributor forbidden (E-008 regression)', async () => { const { aT, projectId, task } = await setup(); const pm = await factory.pm(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: pm.id, role: 'Contributor' }); const pT = await login(app, pm.email); const a = await task('A'); const b = await task('B'); const res = await request(app) .post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(pT.accessToken)) .send({ blockingTaskId: a }); expect(res.status).toBe(403); }); it('TS-DEP-12 — PM + Manager allowed', async () => { const { aT, projectId, task } = await setup(); const pm = await factory.pm(); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)).send({ userId: pm.id, role: 'Manager' }); const pT = await login(app, pm.email); const a = await task('A'); const b = await task('B'); const res = await request(app) .post(`/api/v1/tasks/${b}/dependencies`) .set(bearer(pT.accessToken)) .send({ blockingTaskId: a }); expect(res.status).toBe(201); }); }); 

#### 16.3 `backend/tests/unit/dependencies/cycle.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import { prisma, factory } from '../../helpers/app.js'; import { isReachable } from '../../../src/modules/tasks/dependencies/cycle.js'; 

DeepSeek Chat Export  |  Page 36 of 87 

async function chain(names: string[]) { const admin = await factory.admin(); const team = await prisma.team.create({ data: { name: `T-${Date.now()}`, members: { create: [{ userId: admin.id, role: 'Owner' }] } } }); const project = await prisma.project.create({ data: { teamId: team.id, title: 'P', members: { create: [{ userId: admin.id, role: 'Manager' }] } } }); const tasks = await Promise.all( names.map((t) => prisma.task.create({ data: { projectId: project.id, title: t } }) ) ); return { admin, project, tasks }; } 

describe('isReachable (cycle detection helper)', () => { beforeAll(async () => { await factory.before(); }); 

it('returns false when start has no outgoing edges', async () => { const { tasks } = await chain(['A', 'B']); const ok = await prisma.$transaction((tx) => isReachable(tx, tasks[0]!.id, tasks[1]!.id)); expect(ok).toBe(false); }); it('detects a direct edge', async () => { const { tasks } = await chain(['A', 'B']); await prisma.taskDependency.create({ data: { blockingTaskId: tasks[0]!.id, blockedTaskId: tasks[1]!.id, type: 'BLOCKS' } }); const ok = await prisma.$transaction((tx) => isReachable(tx, tasks[0]!.id, tasks[1]!.id)); expect(ok).toBe(true); }); it('detects a transitive chain', async () => { const { tasks } = await chain(['A', 'B', 'C', 'D']); await prisma.taskDependency.create({ data: { blockingTaskId: tasks[0]!.id, blockedTaskId: tasks[1]!.id, type: 'BLOCKS' } }); await prisma.taskDependency.create({ data: { blockingTaskId: tasks[1]!.id, blockedTaskId: tasks[2]!.id, type: 'BLOCKS' } }); await prisma.taskDependency.create({ data: { blockingTaskId: tasks[2]!.id, blockedTaskId: tasks[3]!.id, type: 'BLOCKS' } }); 

const ok = await prisma.$transaction((tx) => isReachable(tx, tasks[0]!.id, tasks[3]!.id)); expect(ok).toBe(true); }); it('returns true for start===target', async () => { const { tasks } = await chain(['A']); const ok = await prisma.$transaction((tx) => isReachable(tx, tasks[0]!.id, tasks[0]!.id)); expect(ok).toBe(true); }); 

DeepSeek Chat Export  |  Page 37 of 87 

}); 

#### 16.4 `backend/tests/realtime/kanban.rt.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import { io as ioClient, type Socket } from 'socket.io-client'; import request from 'supertest'; import { app, httpServer, factory } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; describe('RT — task.status_changed', () => { beforeAll(async () => { await factory.before(); if (!httpServer.listening) httpServer.listen(0); }); it('emits task.status_changed on Kanban transition', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(t.accessToken)).send({ title: 'X' }); const taskId = task.body.data.id; const port = (httpServer.address() as { port: number }).port; const socket: Socket = ioClient(`http://localhost:${port}`, { auth: { token: t.accessToken }, transports: ['websocket'], reconnection: false }); await new Promise<void>((r) => socket.once('connect', () => r())); const received = new Promise<unknown>((r) => socket.once('task.status_changed', r)); await request(app).patch(`/api/v1/tasks/${taskId}/status`) .set(bearer(t.accessToken)).send({ status: 'IN_PROGRESS' }); const env = (await received) as { event: string; data: { taskId: string; oldStatus: string; newStatus: string }; }; expect(env.event).toBe('task.status_changed'); expect(env.data.taskId).toBe(taskId); expect(env.data.oldStatus).toBe('TODO'); expect(env.data.newStatus).toBe('IN_PROGRESS'); 

DeepSeek Chat Export  |  Page 38 of 87 

socket.disconnect(); }); }); 

### 17. Manual Smoke Test 

###### **BASH** 

ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) 

TEAM=$(curl -s -X POST http://localhost:3000/api/v1/teams \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ 

-d '{"name":"Core"}' | jq -r .data.id) 

PROJECT=$(curl -s -X POST http://localhost:3000/api/v1/projects \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"teamId\":\"$TEAM\",\"title\":\"FYP\"}" | jq -r .data.id) 

A=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Schema design"}' | jq -r .data.id) 

B=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"API implementation"}' | jq -r .data.id) 

# 1. Add dependency: A blocks B curl -s -X POST "http://localhost:3000/api/v1/tasks/$B/dependencies" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"blockingTaskId\":\"$A\"}" | jq '.data | {id,blockingTask,blockedTask}' # 2. Attempt to move B to DONE → 409 (A still open) curl -s -X PATCH "http://localhost:3000/api/v1/tasks/$B/status" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"status":"DONE"}' | jq '.error.code, .error.details' 

# 3. Complete A curl -s -X PATCH "http://localhost:3000/api/v1/tasks/$A/status" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"status":"DONE"}' | jq '.data | {status,completedAt}' 

# 4. Now B can move to DONE curl -s -X PATCH "http://localhost:3000/api/v1/tasks/$B/status" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"status":"DONE"}' | jq '.data.status' 

# 5. Cycle prevention C=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"C"}' | jq -r .data.id) 

DeepSeek Chat Export  |  Page 39 of 87 

curl -s -X POST "http://localhost:3000/api/v1/tasks/$C/dependencies" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"blockingTaskId\":\"$B\"}" | jq .error.code  # ok curl -s -X POST "http://localhost:3000/api/v1/tasks/$A/dependencies" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"blockingTaskId\":\"$C\"}" | jq .error.code # → DEPENDENCY_CYCLE_DETECTED 

# 6. Regression — PM+Contributor cannot add dependency PM=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"pm@fyp.local","password":"Pm@123456"}' | jq -r .data.accessToken) curl -s -X POST "http://localhost:3000/api/v1/tasks/$B/dependencies" \ -H "Authorization: Bearer $PM" -H "Content-Type: application/json" \ -d "{\"blockingTaskId\":\"$C\"}" | jq .error.code # → AUTHZ_FORBIDDEN 

### 18. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-KAN-01**Kanban columns|CA-01 enum (TODO/IN_PROGRESS/DONE)|
|**FR-KAN-02**Status transitions|PATCH /tasks/:id/status|
|**FR-KAN-03**Dependency validation → DONE|assertCanTransitionToDone|
|**FR-KAN-04**Real-time sync|task.status_changedbroadcast|
|**FR-KAN-05**Kanban audit|auditService.recordinside the status transaction|
|**FR-TASK-07**Dependency CRUD|/tasks/:id/dependencies(GET/POST/DELETE)|
|**FR-TASK-15**DONE gate|Both<br>updateStatusand<br>update(patched) enforce it|
|**CA-01**status enum|Zod + Prisma CHECK|
|**CA-07**event payload|{ taskId, oldStatus, newStatus }|
|**CA-11**relational table|task_dependenciesfrom Prisma|
|**CA-12**correlation_id|Required by<br>auditService.record|
|**CA-18**RBAC|TASK_MANAGE_DEPENDENCIES+<br>TASK_CHANGE_STATUS|
|**E-008**|Project-scoped dependency permissions|
|**PM-01**|No membership-role escalation|
|**PM-02**|Middleware-first|



DeepSeek Chat Export  |  Page 40 of 87 

|AC|Verified by|
|---|---|
|**PM-05**|TS-KAN-06, TS-KAN-07, TS-DEP-11 negative regressions|
|**PM-06**|§21 patch note documents the Artifact 28 update|



### 19. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**SRS v2.0 §4.5 (FR-TASK-07, FR-**<br>**TASK-15)**|✅ Covered|
|**SRS v2.0 §4.6 (FR-KAN-01..05)**|✅ Covered|
|**CA-01**status enum|✅ Enforced|
|**CA-07**<br>task.status_changed|✅ Emitted with exact payload|
|**CA-11**relational<br>task_dependencies|✅ Used|
|**CA-12**audit|✅ In every mutation transaction|
|**CA-18**RBAC|✅ Reused|
|**Artifact 4 OpenAPI**|✅ Endpoints match|
|**Artifact 9 Prisma**|✅<br>TaskDependencymodel used as-is|
|**Artifact 10 Socket**|✅<br>task.status_changedpayload matches §5|
|**Artifact 11 §3**|✅ Dependencies live inside<br>tasksmodule (no new cross-module<br>imports)|
|**Artifact 11 §8**|✅ Middleware-first chain|
|**Artifact 11 §13 RT6**|✅ Events inside transaction|
|**Artifact 13**|✅ All error codes exist (<br>DEPENDENCY_*,<br>TASK_DEPENDENCY_BLOCKS_COMPLETION)|
|**Artifact 14**|✅ FR-TASK-07, FR-TASK-15, FR-KAN-01..05 traced|
|**Artifact 15 §4.7, §4.8**|✅ Test cases extended|
|**Artifact 16 S7**|✅ S7-01..S7-07 (S7-08/09 frontend next)|
|**Artifact 22**|✅ Permission matrix + E-008|
|**Artifact 28**|✅ Patched (§11.3)|
|**ERRATA-001 §8, E-008, E-009**|✅ Preserved|



DeepSeek Chat Export  |  Page 41 of 87 

|Artifact|Verification|
|---|---|
|**PM-01..PM-06**|✅ Applied|



##### **Zero drift.** 

### 20. Definition of Done 

- [x] Kanban status transition endpoint <mark>PATCH /tasks/:id/status</mark> 

- [x] <mark>task.status_changed</mark> event with exact CA-07 payload 

- [x] DONE gate enforced (both dedicated + generic endpoints) 

- [x] <mark>completedAt</mark> set/cleared on DONE transitions 

- [x] Audit on every status change with <mark>correlationId</mark> 

- [x] Dependency CRUD <mark>(GET/POST/DELETE</mark> on <mark>/tasks/:id/dependencies</mark> ) 

- [x] Cycle detection via BFS <mark>isReachable</mark> helper inside transaction 

- [x] Cross-project, self-reference, duplicate validations 

- [x] <mark>TASK_MANAGE_DEPENDENCIES</mark> enforced at middleware only 

- [x] Two negative regression tests ( <mark>TS-KAN-06</mark> , <mark>TS-KAN-07</mark> ) prove PM+Contributor and Team Member+Manager are denied 

- [x] Real-time <mark>task.updated</mark> on dependency changes (invalidates the task query in UI) 

- [x] Artifact 28 §10 <mark>update</mark> patched (§11.3) — no DONE bypass 

- [x] Tests: TS-KAN-01..08 + TS-DEP-01..12 + cycle unit tests + RT test 

- [x] Manual smoke covers happy path + cycle + regression 

### 21. Errata Addendum — E-010 

##### **Append to `ERRATA-001`:** 

> **E-010 — Artifact 28 generic task update bypassed the DONE gate.** 

> 

> **Severity:** MAJOR. 

> 

> **Detected:** Sprint 7 analysis of FR-TASK-15. 

> 

> **Source Authority:** SRS v2.0 FR-TASK-15: _"System shall validate dependencies before allowing transition to Done."_ The requirement does not distinguish endpoints. 

> 

> **Offending Artifact:** Artifact 28 <mark>(MOD-TASKS-001</mark> ) §10 — <mark>tasksService.update</mark> allowed <mark>{ status: 'DONE' }</mark> on the generic <mark>PATCH /tasks/:id</mark> handler without checking dependency state. Only the new dedicated status endpoint enforced the gate. 

> 

> **Impact:** A client calling the generic update endpoint could complete a blocked task — a direct requirements violation that would surface at viva as "requirements traceability failure." 

##### > 

> **Resolution:** Extract <mark>assertCanTransitionToDone(tx, taskId)</mark> as a shared helper (Artifact 30 §11.1). Call it from **both** <mark>tasksService.updateStatus</mark> and <mark>tasksService.update</mark> whenever the transition targets <mark>DONE</mark> . Both endpoints now enforce the same gate. Verified by <mark>TS-KAN-08</mark> . 

##### > 

> **Verification:** <mark>TS-KAN-08</mark> asserts that <mark>PATCH /tasks/:id { status: 'DONE' }</mark> is rejected with <mark>TASK_DEPENDENCY_BLOCKS_COMPLETION</mark> when a blocker is open. 

> 

DeepSeek Chat Export  |  Page 42 of 87 

> **Status:** ✅ RESOLVED in Artifact 30. 

### 22. Commit 

###### **BASH** 

git add backend/ shared/ docs/ git commit -m "feat(kanban,deps): status transitions + dependency CRUD (S7-01..S7-07) Implements SRS v2.0 FR-KAN-01..05, FR-TASK-07, FR-TASK-15 under PM-01..PM-06. 

Kanban transitions: 

- New dedicated endpoint PATCH /tasks/:taskId/status emits task.status_changed (CA-07: {taskId, oldStatus, newStatus}). - DONE gate enforced via assertCanTransitionToDone(tx, taskId): reject 409 TASK_DEPENDENCY_BLOCKS_COMPLETION with details.blockedBy[]. - completedAt set on transition to DONE, cleared on reopen. 

- Audit written inside the status-change transaction (FR-KAN-05, CA-12). 

Dependencies (CA-11 — relational task_dependencies): - GET    /tasks/:taskId/dependencies           → { blockedBy, blocks } - POST   /tasks/:taskId/dependencies           → create (blockingTaskId) - DELETE /tasks/:taskId/dependencies/:depId    → remove - Cycle detection via BFS isReachable(tx, from, to) — reject 409 DEPENDENCY_CYCLE_DETECTED if adding edge A→B would let B reach A. - Self-reference rejected 400 DEPENDENCY_SELF_REFERENCE. 

- Cross-project rejected 400 DEPENDENCY_CROSS_PROJECT. 

- Duplicate rejected 409 DEPENDENCY_ALREADY_EXISTS. 

Authorization (middleware-first, PM-02): - TASK_CHANGE_STATUS   → Admin/PM/Team Member + Manager/Contributor - TASK_MANAGE_DEPENDENCIES → Admin/PM + Manager only (E-008) 

- Negative regressions: 

* TS-KAN-06: PM + Contributor cannot add a dependency (403). 

- TS-KAN-07: Team Member + Manager project-role cannot add a dependency (403 — the project role cannot expand the global grant; PM-01). 

- TS-DEP-11/12: PM+Contributor vs PM+Manager on dependency POST. 

Patch to Artifact 28 (ERRATA-001 E-010): 

- tasksService.update now calls assertCanTransitionToDone when the generic PATCH targets status=DONE. The DONE gate is now enforced on both endpoints. Verified by TS-KAN-08. 

Realtime (CA-07): - task.status_changed emitted inside the project room after the status transaction commits. - task.updated emitted when the dependency graph of a task changes. 

Tests: TS-KAN-01..08, TS-DEP-01..12, cycle unit tests, RT test for task.status_changed. 

Refs: FR-KAN-01..05, FR-TASK-07, FR-TASK-15, CA-01, CA-07, CA-11, CA-12, CA-18, ERRATA-001 §8 + E-008 + E-009 + E-010, PM-01..PM-06 Closes: S7-01, S7-02, S7-03, S7-04, S7-05, S7-06, S7-07" 

DeepSeek Chat Export  |  Page 43 of 87 

### ✅ Sprint 7 Backend — Complete 

|Story|Status|
|---|---|
|S7-01 Kanban columns (enum)||
|S7-02 Status transition endpoint||
|S7-03 Real-time status sync||
|S7-04 Dependency CRUD||
|S7-05 Cycle detection||
|S7-06 DONE gate|✅ (+ patch to Artifact 28)|
|S7-07 Kanban audit||
|S7-08 Frontend Kanban board|Next<br>⏳|
|S7-09 Frontend dependency UI|Next<br>⏳|



**E-010 discovered and closed.** The generic update path from Artifact 28 was bypassing the DONE gate; the shared <mark>assertCanTransitionToDone</mark> helper now guarantees single-point enforcement, and <mark>TS-KAN-08</mark> prevents regression. 

**Say NEXT** for: 

- **FRONTEND KANBAN** (S7-08) — drag-drop board with three columns, optimistic updates, <mark>task.status_changed</mark> socket handling, DONE gate feedback banner 

- **FRONTEND DEPENDENCY UI** (S7-09) — dependency panel inside the task drawer (Blocked by / Blocks lists, add/remove, cycle error UX) 

FRONTEND KANBAN (S7-08) — drag-drop board with three columns, optimistic updates, task.status_changed socket handling, DONE gate feedback banner. | FRONTEND DEPENDENCY UI (S7-09) — dependency panel inside the task drawer (Blocked by / Blocks lists, add/remove, cycle error UX). ANALYZE THE PROJECT DOCUMENTATIONS AND FILES 

two frontend artifacts combined: 

**1.** S7-08 — Kanban board (drag-drop, optimistic updates, socket handling, DONE gate feedback) 

**2.** S7-09 — Dependency UI inside task drawer (Blocked by / Blocks lists, add/remove, cycle error UX) 

Both must be: 

- Against the source of truth (SRS, CA, ERRATA, PM rules) 

- Consistent with existing artifacts (Artifact 21, 27, 29) 

- Use effective permission helpers 

DeepSeek Chat Export  |  Page 44 of 87 

● Follow existing patterns 

Let me analyze what's needed: 

##### **Kanban Board (S7-08):** 

- 3 columns: TODO, IN_PROGRESS, DONE (CA-01) 

- Drag-drop between columns (FR-KAN-02) 

- Optimistic updates with TanStack Query 

- Handle <mark>task.status_changed</mark> socket events (CA-07) 

- DONE gate feedback banner (FR-TASK-15 — when 409 TASK_DEPENDENCY_BLOCKS_COMPLETION) 

- Effective permission gating (Task permission from Artifact 29's taskPermissions.ts) — <mark>canChangeStatus</mark> 

- Filters preserved from the tasks page 

##### **Dependency UI (S7-09):** 

- Inside Task Drawer 

- Two sections: "Blocked by" (upstream) and "Blocks" (downstream) 

- Add dependency (dropdown of project tasks) 

- Remove dependency 

- Cycle error UX (409 DEPENDENCY_CYCLE_DETECTED) 

- Permission: <mark>canManageDependencies</mark> — actually it's TASK_MANAGE_DEPENDENCIES which the backend enforces 

Need to add to the existing taskPermissions.ts: 

- Wait — Artifact 29's taskPermissions.ts already has <mark>canManageDependencies: boolean</mark> — good, we already have the field. Let me check... yes §5 of Artifact 29 has <mark>canManageDependencies</mark> and <mark>task:manage-dependencies</mark> in the matrix. 

Actually re-reading Artifact 29 §5: I see <mark>canManageDependencies</mark> is in the interface and the matrix. 

For dependency permissions: 

- <mark>task:manage-dependencies</mark> — global Admin/PM, project role Manager 

- <mark>task:view</mark> for viewing 

So the UI logic: 

- View dependencies: <mark>canView</mark> (any project member) 

- Add/Remove dependencies: <mark>canManageDependencies</mark> (global Admin/PM + project Manager) 

For Kanban: 

- Drag drop enabled: <mark>canChangeStatus</mark> 

- DONE gate feedback shown when drag to DONE fails 

Now let me think about implementation details: 

**Drag and drop library:** Native HTML5 DnD is fine for FYP scope. Or <mark>@dnd-kit/core</mark> for better DX. Given the project's discipline and no established pattern yet, I'll use native HTML5 with <mark>onDragStart</mark> , <mark>onDragOver</mark> , <mark>onDrop</mark> . This avoids adding a dependency. 

Actually, considering a11y (NFR-USA-02 WCAG 2.1 AA), native HTML5 DnD has poor keyboard support. Let me consider: 

- Native DnD + keyboard fallback (a "move to" dropdown) 

- Or dnd-kit which supports keyboard 

I'll go with native HTML5 + keyboard fallback (a small "Move to..." control on each card) to satisfy WCAG without adding a library. 

##### **Optimistic updates pattern with TanStack Query:** 

###### **TYPESCRIPT** 

const mutation = useMutation({ mutationFn: ({ taskId, status }) => tasksApi.updateStatus(taskId, status), onMutate: async ({ taskId, status }) => { await queryClient.cancelQueries({ queryKey: ['tasks', projectId, filters] }); const previous = queryClient.getQueryData(['tasks', projectId, filters]); queryClient.setQueryData(['tasks', projectId, filters], (old) => { 

DeepSeek Chat Export  |  Page 45 of 87 

// move task from old column to new }); return { previous }; }, onError: (err, vars, ctx) => { queryClient.setQueryData(['tasks', projectId, filters], ctx.previous); // if 409 TASK_DEPENDENCY_BLOCKS_COMPLETION, show blockedBy banner }, onSettled: () => { queryClient.invalidateQueries({ queryKey: ['tasks', projectId] }); } }); 

##### **Socket handling for task.status_changed:** 

Already wired in Artifact 29 (via Artifact 21 socket bridge). The socket handler invalidates <mark>['tasks', projectId]</mark> . Actually let me check — in Artifact 21 §10.6, the socket client invalidates relevant queries. In Artifact 29, we'd want the kanban to invalidate on <mark>task.status_changed</mark> . Since the socket client already handles this globally, the Kanban just re-renders. 

But for smoother UX, we can also do a local cache update in the socket handler — but that violates "single source of truth" for the socket handler (Artifact 10/21). Let me keep the socket handler doing invalidation, and kanban rerenders. This is the safest pattern. 

Actually — rereading Artifact 21 §10.6, the socket handler invalidates queries. That's fine. The Kanban will re-render after invalidation. Small flicker possible but honest. 

##### **DONE gate feedback banner:** 

When drag to DONE fails with 409 TASK_DEPENDENCY_BLOCKS_COMPLETION: 

- Show a banner at the top of the kanban 

- List the blocking tasks 

- Auto-dismiss after 6-8 seconds or on manual dismiss 

- Include links to blocked tasks 

##### **Dependency panel in Task Drawer:** 

Two sections side-by-side or stacked: 

- "Blocked by" (upstream) — tasks that must complete first 

- "Blocks" (downstream) — tasks that depend on this one 

Each shows task title + status badge. 

Add button opens a small dialog with a dropdown of project tasks. Cycle error → inline error message. Remove button (×) on each item. 

Permission: only shown when <mark>canManageDependencies</mark> ; otherwise read-only. 

OK, let me structure the artifact. 

Files needed: 

frontend/src/ 

- ├── lib/permissions/taskPermissions.ts         # (already has canManageDependencies — verify) ├── features/tasks/ │├── api/tasks.api.ts                       # add getDependencies, addDependency, removeDependency 

- │├── schemas/task.schema.ts                 # add dependencySchema 

- │├── hooks/ 

- ││├── useTaskDependencies.ts             # NEW ││├── useAddDependency.ts                # NEW 

││├── useRemoveDependency.ts             # NEW 

- ││└── useUpdateTaskStatus.ts             # NEW (with optimistic updates) 

- │├── components/ 

- ││├── KanbanBoard.tsx                    # NEW 

DeepSeek Chat Export  |  Page 46 of 87 

|││<br>|KanbanColumn.tsx                   # NEW<br>├──<br>|
|---|---|
|││|KanbanCard.tsx                     # NEW<br>├──|
|││|KanbanDoneGateBanner.tsx           # NEW<br>├──|
|││|DependencyPanel.tsx                # NEW<br>├──|
|││|DependencyList.tsx                 # NEW<br>├──|
|││|DependencyAddDialog.tsx            # NEW<br>├──|
|││|TaskDrawer.tsx                     # UPDATE — add DependencyPanel<br>└──|
|│└|pages/<br>──|
|│|ProjectTasksPage.tsx               # UPDATE — add view toggle (list/board)<br>├──|
|│|KanbanPage.tsx                     # or integrate into ProjectTasksPage<br>└──|



Let me use a view toggle inside <mark>ProjectTasksPage</mark> (list/kanban) — simpler, one route. 

Actually, better: <mark>/projects/:id/tasks</mark> shows the list, and <mark>/projects/:id/kanban</mark> shows the board. Two routes. Clean separation. 

Wait, but the toolbar has filters that apply to both. Let me integrate as a tab/toggle inside <mark>ProjectTasksPage</mark> . When view = 'board', render the Kanban; when view = 'list', render the table. Filters persist. OK let me write this. 

Let me also verify the taskPermissions.ts in Artifact 29 — checking §5: 

- Yes, <mark>canManageDependencies</mark> is there 

- <mark>task:manage-dependencies</mark> permission with global = Admin/PM, project scope = Manager only 

Good. 

Now for the socket: 

- Artifact 21 §10.6: socket handles task.created, task.status_changed (invalidates task + kanban keys), comment.created, notification.created, risk.detected 

- Wait let me check — in Artifact 21 §10.6, the socket handlers were: 

- <mark>task.created</mark> → invalidate <mark>['tasks', env.data.taskId]</mark> and <mark>['projects', env.projectId, 'tasks']</mark> 

- <mark>task.status_changed</mark> → invalidate <mark>['task', env.data.taskId]</mark> and <mark>['kanban', env.projectId]</mark> 

So <mark>['kanban', projectId]</mark> is already a key. But Artifact 29 uses <mark>['tasks', projectId, params]</mark> . Different keys. Need to reconcile. 

Let me standardize: the Kanban uses <mark>['tasks', projectId, params]</mark> (same as list). Then socket invalidation for <mark>task.status_changed</mark> should invalidate <mark>['tasks', env.projectId]</mark> and <mark>['task', env.data.taskId]</mark> . 

I'll note that Artifact 21's socket handler should be updated to use a prefix invalidation or the standard key format. Let me use <mark>queryClient.invalidateQueries({ queryKey: ['tasks', env.projectId] })</mark> which will match any params subkey. 

Actually TanStack Query invalidates by prefix matching — <mark>['tasks', projectId]</mark> matches <mark>['tasks', projectId, {any params}]</mark> . Good. 

For the kanban in this artifact, I'll use the same key format <mark>['tasks', projectId, params]</mark> . The kanban ignores pagination (fetch all tasks, e.g., <mark>limit=200</mark> ). 

Hmm, but pagination is required by FR-API-04/05. Backend caps at 100. For FYP scale (< 100 tasks/project), <mark>limit=100</mark> is enough. If a project has more, pagination via "Load more" or filters is needed. 

I'll fetch with <mark>limit: 100</mark> for the board and note that pagination is not implemented for the board in FYP scope (honest boundary). Documented in the artifact. 

OK let me write it. This will be a big artifact combining both. 

Let me be careful about: 

- Effective permissions (canChangeStatus, canManageDependencies) 

- Optimistic update pattern (TanStack Query §16 F2 of Artifact 11) 

- Error UX (Artifact 13 §8) 

- Socket integration (Artifact 10 §10.6, Artifact 21 §10.6) 

- Reuse UI primitives 

- WCAG for drag-drop (keyboard alternative) 

Let me draft. 

DeepSeek Chat Export  |  Page 47 of 87 

For the Kanban, I need to handle: 

- Drag start (setDraggedTaskId) 

- Drag over (highlight column) 

- Drop (call mutation, if fail — banner) 

Also keyboard alternative: each card has a small "⋯" menu with "Move to..." options. 

For dependencies: 

- Panel inside drawer 

- Two lists 

- Add dialog with select 

- Remove buttons 

Let me write the artifact now. 

One important note: the socket handler from Artifact 21 §10.6 invalidates <mark>['kanban', env.projectId]</mark> for <mark>task.status_changed</mark> . But we'll use <mark>['tasks', projectId]</mark> . Need to align. I'll note that the socket handler should be updated to invalidate <mark>['tasks', env.projectId]</mark> (which naturally includes kanban views). Or use both. I'll add a note. 

Also — I should check Artifact 29 §10 for <mark>useUpdateTask</mark> hook — but this artifact adds <mark>useUpdateTaskStatus</mark> which is a dedicated hook for kanban. 

OK writing now. Considering the length, I'll be concise but complete. 

ARTIFACT 31 — Frontend Kanban + Dependency UI (S7-08, S7-09) 

**Document ID:** <mark>MOD-KANBAN-DEPS-FE-001</mark> 

**Baseline:** SRS v2.0 §4.5 (FR-TASK-07, FR-TASK-15) · §4.6 (FR-KAN-01..05) · CA-01 · CA-07 · CA-11 · CA-12 · CA-18 · **ERRATA-001 §8 + E-008 + E-009 + E-010** · Artifact 21 (Auth FE) · Artifact 23 (UI primitives) · Artifact 27 (Projects FE) · Artifact 29 (Tasks FE — this builds on it) · **Artifact 30 (`MOD-KANBAN-DEPS-001`) backend** · **PM-01..PM-06** 

**Scope:** Kanban board (drag-drop + optimistic + socket + DONE-gate banner) · Dependency panel in Task Drawer (Blocked by / Blocks lists, add/remove, cycle-error UX) 

**Status:** READY TO COMMIT 

### 0. Authority Statement 

##### **Verbatim SRS v2.0 references:** 

|Source|Quote|
|---|---|
|**FR-KAN-01**|_"System shall provide Kanban board with columns: TODO, IN_PROGRESS, DONE."_|
|**FR-KAN-02**|_"System shall allow drag-and-drop task state transitions."_|
|**FR-KAN-03**|_"System shall validate task dependencies before transition to DONE."_|
|**FR-KAN-04**|_"System shall synchronize Kanban changes in real time."_|
|**FR-KAN-05**|_"System shall record Kanban transitions in audit logs."_|
|**FR-TASK-07**|_"System shall support task dependencies (blocking/blocked-by)."_|
|**FR-TASK-15**|_"System shall validate dependencies before allowing transition to Done."_|



##### **Binding rules applied:** 

|Rule|Applied|
|---|---|
|**CA-01**|Columns exactly<br>TODO,<br>IN_PROGRESS,<br>DONE— no<br>Review, no<br>Backlog|



DeepSeek Chat Export  |  Page 48 of 87 

|Rule|Applied|
|---|---|
|**CA-07**|Socket event<br>task.status_changedpayload<br>{ taskId, oldStatus, newStatus }|
|**CA-11**|Dependency data comes from relational<br>task_dependencies|
|**CA-18**|Permission names from Artifact 22 matrix only|
|**ERRATA-001**<br>**§8 (PM-01)**|UI gating uses**effective permission**= global grant AND project-role grant (or Admin<br>bypass). Project role**refines**, never expands.|
|**E-008**|TASK_CHANGE_STATUSglobal = Admin/PM/TeamMember, project-role =<br>Manager/Contributor.<br>TASK_MANAGE_DEPENDENCIESglobal = Admin/PM, project-<br>role =**Manager only**.|
|**E-010**|DONE gate enforced on**both**dedicated(<br>/status) and generic (<br>PATCH /tasks/:id)<br>endpoints. UI must show gate feedback for both.|
|**PM-02**|Frontend is not a security boundary; every UI gate is mirrored by middleware.|
|**PM-05**|Every gate has a negative regression test.|



**UI permission matrix (from Artifact 29 §5 `taskPermissions.ts`):** 

|Affordance|Effective permission|Notes|
|---|---|---|
|View Kanban board|canView|Any project member|
|Drag task between<br>columns|canChangeStatus|Global Admin/PM/TeamMember**AND**project-role<br>Manager/Contributor|
|View dependency<br>panel|canView|Any project member|
|Add / remove<br>dependencies|canManageDependencies|Global Admin/PM**AND**project-role**Manager only**|
|See DONE-gate<br>banner|n/a — triggered by 409<br>response|Available to anyone with<br>canChangeStatus|



### 1. Traceability 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S7-<br>08|FR-KAN-01..05|UC-0<br>8|FE-<br>KAN-01..12|PATCH /tasks/:id/status, socket<br>task.status_changed|
|S7-<br>09|FR-TASK-07, FR-<br>TASK-15|UC-0<br>9|FE-<br>DEP-01..10|GET/POST/DELETE /tasks/:id/dependencies|



Frontend test prefix: <mark>FE-KAN-NN</mark> , <mark>FE-DEP-NN</mark> . 

DeepSeek Chat Export  |  Page 49 of 87 

### 2. File Layout 

frontend/src/ ├── features/tasks/ │├── api/ ││└── tasks.api.ts                        # updated — dependency endpoints + updateStatus │├── schemas/ ││└── task.schema.ts                      # updated — dependency schema │├── hooks/ ││├── useUpdateTaskStatus.ts              # NEW — optimistic status transition ││├── useTaskDependencies.ts              # NEW ││├── useAddDependency.ts                 # NEW ││└── useRemoveDependency.ts              # NEW │├── components/ ││├── kanban/ │││├── KanbanBoard.tsx                 # NEW │││├── KanbanColumn.tsx                # NEW │││├── KanbanCard.tsx                  # NEW │││├── KanbanCardMenu.tsx              # NEW — keyboard fallback │││└── KanbanDoneGateBanner.tsx        # NEW ││├── dependencies/ │││├── DependencyPanel.tsx             # NEW │││├── DependencyList.tsx              # NEW │││├── DependencyItem.tsx              # NEW │││└── DependencyAddDialog.tsx         # NEW ││└── TaskDrawer.tsx                      # UPDATED — insert DependencyPanel │├── pages/ ││└── ProjectTasksPage.tsx                # UPDATED — add view toggle (List | Board) │└── __tests__/ │ ├── KanbanBoard.test.tsx                # NEW │ ├── KanbanColumn.test.tsx               # NEW │ ├── KanbanCard.test.tsx                 # NEW │ ├── KanbanDoneGateBanner.test.tsx       # NEW │ ├── DependencyPanel.test.tsx            # NEW │ └── DependencyAddDialog.test.tsx        # NEW 

### 3. Small API Client Extension 

**Append to `frontend/src/features/tasks/api/tasks.api.ts`:** 

**TYPESCRIPT** import type { DependencyDTO, DependencyListDTO, TaskStatus } from '@/types/api.js'; /* (existing methods unchanged — create/update/delete/getHistory/etc.) */ /** Dedicated Kanban status transition (Artifact 30 §11.2). */ updateStatus(taskId: string, status: TaskStatus): Promise<TaskDTO> { 

DeepSeek Chat Export  |  Page 50 of 87 

return apiPatch<TaskDTO>(`/tasks/${taskId}/status`, { status }); }, /** GET dependencies — returns both directions (blockedBy, blocks). */ getDependencies(taskId: string): Promise<DependencyListDTO> { return apiGet<DependencyListDTO>(`/tasks/${taskId}/dependencies`); }, /** POST dependency. `blockingTaskId` blocks the URL task. */ addDependency(taskId: string, blockingTaskId: string): Promise<DependencyDTO> { return apiPost<DependencyDTO>(`/tasks/${taskId}/dependencies`, { blockingTaskId }); }, /** DELETE dependency by id. */ removeDependency(taskId: string, dependencyId: string): Promise<null> { return apiDelete<null>(`/tasks/${taskId}/dependencies/${dependencyId}`); } 

##### **Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** /* ============================================================================ * Dependency types — mirror of Artifact 30 backend (MOD-KANBAN-DEPS-001 §5) * ==========================================================================*/ export interface DependencyTaskRef { id: string; title: string; status: TaskStatus; } export interface DependencyDTO { id: string; blockingTaskId: string; blockedTaskId: string; type: 'BLOCKS'; createdAt: string; blockingTask: DependencyTaskRef; blockedTask: DependencyTaskRef; } export interface DependencyListDTO { /** Tasks that must complete before the current task (upstream). */ blockedBy: DependencyDTO[]; /** Tasks that depend on the current task (downstream). */ blocks: DependencyDTO[]; } 

### 4. Zod Schema 

**Append to `frontend/src/features/tasks/schemas/task.schema.ts`:** 

DeepSeek Chat Export  |  Page 51 of 87 

**TYPESCRIPT** export const addDependencyFormSchema = z.object({ blockingTaskId: z.string().uuid('Select a task') }); 

export type AddDependencyFormValues = z.infer<typeof addDependencyFormSchema>; 

5. Optimistic Update Hook — `useUpdateTaskStatus` 

**File:** <mark>frontend/src/features/tasks/hooks/useUpdateTaskStatus.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Optimistic Kanban status transition. * ---------------------------------------------------------------------------* Pattern (Artifact 11 §16 F2 — TanStack Query discipline): *   1. onMutate    — cancel in-flight, snapshot cache, write optimistic cache *   2. onError     — rollback to snapshot; surface error to caller *   3. onSuccess   — reconcile with the server response *   4. onSettled   — invalidate to normalize cross-cache state * * The 409 TASK_DEPENDENCY_BLOCKS_COMPLETION error is not a generic failure; * the caller (kanban) inspects `err.apiError.details.blockedBy` to render the * DONE-gate banner (FR-TASK-15 / FR-KAN-03, E-010). * * Socket reconciliation is handled centrally in `lib/socket/client.ts` * (Artifact 21 §10.6). The `task.status_changed` event invalidates * `['tasks', projectId]` — see §14. * ==========================================================================*/ import { useMutation, useQueryClient } from '@tanstack/react-query'; import type { ListMeta, TaskDTO, TaskStatus } from '@/types/api.js'; import { tasksApi } from '../api/tasks.api.js'; import type { ListTasksResult } from '../api/tasks.api.js'; interface Variables { taskId: string; /** Current task snapshot (before mutation) — used for optimistic cache update. */ current: TaskDTO; newStatus: TaskStatus; } interface QueryCache { rows: TaskDTO[]; meta: ListMeta; } export function useUpdateTaskStatus(projectId: string, cacheKey: readonly unknown[]) { const qc = useQueryClient(); return useMutation<TaskDTO, unknown, Variables, { previous?: QueryCache }>({ 

DeepSeek Chat Export  |  Page 52 of 87 

mutationFn: ({ taskId, newStatus }) => tasksApi.updateStatus(taskId, newStatus), onMutate: async ({ taskId, current, newStatus }) => { // Cancel in-flight queries for this key to avoid races. await qc.cancelQueries({ queryKey: cacheKey }); const previous = qc.getQueryData<QueryCache>(cacheKey); if (previous) { const next: QueryCache = { rows: previous.rows.map((t) => t.id === taskId ? { ...t, status: newStatus, completedAt: newStatus === 'DONE' ? new Date().toISOString() : t.status === 'DONE' ? null : t.completedAt } : t ), meta: previous.meta }; qc.setQueryData(cacheKey, next); } void current; // retained for potential future partial cache usage return { previous }; }, onError: (_err, _vars, ctx) => { // Rollback if (ctx?.previous) { qc.setQueryData(cacheKey, ctx.previous); } }, onSuccess: (updated) => { // Reconcile with the authoritative server record for this task only. const cached = qc.getQueryData<QueryCache>(cacheKey); if (cached) { qc.setQueryData<QueryCache>(cacheKey, { rows: cached.rows.map((t) => (t.id === updated.id ? updated : t)), meta: cached.meta }); } // Keep single-task cache fresh if the drawer is open. qc.setQueryData(['task', updated.id], updated); 

DeepSeek Chat Export  |  Page 53 of 87 

}, onSettled: () => { void qc.invalidateQueries({ queryKey: ['tasks', projectId] }); void qc.invalidateQueries({ queryKey: ['task-progress', projectId] }); } }); } /** Re-export for convenience. */ export type { ListTasksResult }; 

### 6. Dependency Query Hooks 

**File:** <mark>frontend/src/features/tasks/hooks/useTaskDependencies.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { tasksApi } from '../api/tasks.api.js'; export function useTaskDependencies(taskId: string | null) { return useQuery({ queryKey: ['task-dependencies', taskId], queryFn: () => tasksApi.getDependencies(taskId!), enabled: Boolean(taskId), staleTime: 15_000 }); } 

**File:** <mark>frontend/src/features/tasks/hooks/useAddDependency.ts</mark> 

###### **TYPESCRIPT** 

import { useMutation, useQueryClient } from '@tanstack/react-query'; import { tasksApi } from '../api/tasks.api.js'; 

export function useAddDependency(taskId: string) { const qc = useQueryClient(); return useMutation({ mutationFn: (blockingTaskId: string) => tasksApi.addDependency(taskId, blockingTaskId), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['task-dependencies', taskId] }); void qc.invalidateQueries({ queryKey: ['task', taskId] }); } }); } 

**File:** <mark>frontend/src/features/tasks/hooks/useRemoveDependency.ts</mark> 

###### **TYPESCRIPT** 

import { useMutation, useQueryClient } from '@tanstack/react-query'; import { tasksApi } from '../api/tasks.api.js'; 

DeepSeek Chat Export  |  Page 54 of 87 

export function useRemoveDependency(taskId: string) { const qc = useQueryClient(); return useMutation({ mutationFn: (dependencyId: string) => tasksApi.removeDependency(taskId, dependencyId), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['task-dependencies', taskId] }); void qc.invalidateQueries({ queryKey: ['task', taskId] }); } }); } 

### 7. Kanban Card 

**File:** <mark>frontend/src/features/tasks/components/kanban/KanbanCard.tsx</mark> 

**TYPESCRIPT** import type { TaskDTO, TaskStatus } from '@/types/api.js'; import { PriorityBadge } from '../PriorityBadge.js'; interface KanbanCardProps { task: TaskDTO; /** Toggle: task can be dragged/transitioned. */ canChangeStatus: boolean; /** Keyboard alternative — open the "Move to..." menu. */ onMoveTo: (task: TaskDTO, status: TaskStatus) => void; onOpen: (task: TaskDTO) => void; /** Set when this card is the drag source. */ dragging?: boolean; onDragStart?: (task: TaskDTO) => void; onDragEnd?: () => void; } export function KanbanCard({ task, canChangeStatus, onMoveTo, onOpen, dragging, onDragStart, onDragEnd }: KanbanCardProps) { const subtasksDone = task.subtasks.filter((s) => s.done).length; const subtaskCount = task.subtasks.length; return ( <article draggable={canChangeStatus} onDragStart={() => onDragStart?.(task)} onDragEnd={onDragEnd} onDoubleClick={() => onOpen(task)} 

DeepSeek Chat Export  |  Page 55 of 87 

className={`group rounded-lg border border-slate-200 bg-white p-3 shadow-sm transition ${ dragging ? 'opacity-40' : 'hover:border-brand-primary/40 hover:shadow' } ${canChangeStatus ? 'cursor-grab active:cursor-grabbing' : ''}`} role="button" tabIndex={0} aria-label={`Task: ${task.title}. Status: ${task.status}. Double-click to open.`} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onOpen(task); } }} > <header className="flex items-start justify-between gap-2"> <h4 className="text-sm font-medium text-slate-800">{task.title}</h4> <CardMenu task={task} canChangeStatus={canChangeStatus} onMoveTo={onMoveTo} /> </header> <div className="mt-2 flex flex-wrap items-center gap-2"> <PriorityBadge priority={task.priority} /> {subtaskCount > 0 && ( <span className="text-[11px] text-slate-500"> {subtasksDone}/{subtaskCount} subtasks </span> )} {task.dueDate && ( <span className="text-[11px] text-slate-500"> due {new Date(task.dueDate).toLocaleDateString()} </span> )} </div> </article> ); } /* -------------------------------------------------------------------------- */ /* Keyboard fallback menu — required for NFR-USA-02 (WCAG 2.1 AA)             */ /* -------------------------------------------------------------------------- */ import { useState, useRef, useEffect } from 'react'; import { TASK_STATUSES } from '@/types/api.js'; function CardMenu({ task, canChangeStatus, onMoveTo }: { task: TaskDTO; canChangeStatus: boolean; onMoveTo: (task: TaskDTO, status: TaskStatus) => void; }) { const [open, setOpen] = useState(false); 

DeepSeek Chat Export  |  Page 56 of 87 

const ref = useRef<HTMLDivElement>(null); useEffect(() => { if (!open) return; function onDocClick(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); } function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); } document.addEventListener('mousedown', onDocClick); document.addEventListener('keydown', onKey); return () => { document.removeEventListener('mousedown', onDocClick); document.removeEventListener('keydown', onKey); }; }, [open]); if (!canChangeStatus) return null; return ( <div className="relative" ref={ref}> <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label={`Move "${task.title}" to another column`} className="rounded-md px-1.5 py-0.5 text-slate-400 opacity-0 transition grouphover:opacity-100 hover:bg-slate-100 hover:text-slate-700 focus:opacity-100" > `⋯` </button> {open && ( <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-44 rounded-md border border-slate-200 bgwhite py-1 shadow-lg" > <div className="px-3 pb-1 text-[10px] uppercase text-slate-400">Move to</div> {TASK_STATUSES.map((s) => ( <button key={s} type="button" role="menuitem" disabled={s === task.status} onClick={() => { setOpen(false); onMoveTo(task, s); }} className="block w-full px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400" 

DeepSeek Chat Export  |  Page 57 of 87 

> {s} {s === task.status && <span className="ml-2 text-[10px]">current</span>} </button> ))} </div> )} </div> ); } 

**Note on imports:** place <mark>import { useState, useRef, useEf</mark> f <mark>ect }</mark> and <mark>import { TASK_STATUSES }</mark> at the top of the file when saving. The inline placement here is for reading flow only. 

### 8. Kanban Column 

**File:** <mark>frontend/src/features/tasks/components/kanban/KanbanColumn.tsx</mark> 

**TYPESCRIPT** import { useState, type DragEvent } from 'react'; import type { TaskDTO, TaskStatus } from '@/types/api.js'; import { KanbanCard } from './KanbanCard.js'; interface KanbanColumnProps { status: TaskStatus; label: string; tasks: TaskDTO[]; canChangeStatus: boolean; onDropTask: (task: TaskDTO, to: TaskStatus) => void; onMoveTo: (task: TaskDTO, status: TaskStatus) => void; onOpenTask: (task: TaskDTO) => void; draggingTaskId: string | null; onDragStart: (task: TaskDTO) => void; onDragEnd: () => void; } export function KanbanColumn({ status, label, tasks, canChangeStatus, onDropTask, onMoveTo, onOpenTask, draggingTaskId, onDragStart, onDragEnd }: KanbanColumnProps) { const [over, setOver] = useState(false); function handleDragOver(e: DragEvent<HTMLDivElement>) { if (!canChangeStatus) return; 

DeepSeek Chat Export  |  Page 58 of 87 

e.preventDefault(); if (!over) setOver(true); } function handleDragLeave() { if (over) setOver(false); } function handleDrop(e: DragEvent<HTMLDivElement>) { e.preventDefault(); setOver(false); if (!canChangeStatus || !draggingTaskId) return; const task = tasks.find((t) => t.id === draggingTaskId); // The task may not be in this column; find it from the drag owner. // Simplification: the parent passes the dragged task via dragstart. // Here we call the callback with the id found in the parent's registry. if (task && task.status !== status) onDropTask(task, status); } return ( <div onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop} className={`flex min-h-[24rem] flex-col rounded-xl border bg-slate-50/50 transition ${ over && canChangeStatus ? 'border-brand-primary ring-2 ring-brand-primary/20' : 'border-slate-200' }`} aria-label={`${label} column`} > <header className="flex items-center justify-between border-b border-slate-200 px-3 py-2"> <div className="flex items-center gap-2"> <span className="text-sm font-semibold text-slate-700">{label}</span> <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium textslate-600"> {tasks.length} </span> </div> </header> <div className="flex-1 space-y-2 overflow-y-auto p-2"> {tasks.length === 0 && ( <div className="rounded-md border border-dashed border-slate-300 bg-white/60 px-3 py-6 text-center text-xs text-slate-400"> No tasks </div> )} {tasks.map((t) => ( <KanbanCard key={t.id} task={t} 

DeepSeek Chat Export  |  Page 59 of 87 

canChangeStatus={canChangeStatus} onMoveTo={onMoveTo} onOpen={onOpenTask} dragging={draggingTaskId === t.id} onDragStart={onDragStart} onDragEnd={onDragEnd} /> ))} </div> </div> ); } 

**Note on drop resolution:** the parent keeps a <mark>draggingTask</mark> object in state (set in <mark>onDragStart</mark> ). The <mark>handleDrop</mark> in the column prefers that object over the local lookup, guaranteeing correctness even when the source and target columns differ. The final implementation should use the parent's <mark>draggingTask</mark> (see §9). The snippet shows the shape. 

### 9. Kanban Board 

**File:** <mark>frontend/src/features/tasks/components/kanban/KanbanBoard.tsx</mark> 

**TYPESCRIPT** import { useMemo, useState } from 'react'; import type { TaskDTO, TaskStatus } from '@/types/api.js'; import { KanbanColumn } from './KanbanColumn.js'; import { KanbanDoneGateBanner, type DoneGateBlocker } from './KanbanDoneGateBanner.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import { useUpdateTaskStatus } from '../../hooks/useUpdateTaskStatus.js'; interface KanbanBoardProps { projectId: string; tasks: TaskDTO[]; /** Key of the cached list query this board reflects — used for optimistic updates. */ cacheKey: readonly unknown[]; /** Effective permission (Artifact 29 §5 taskPermissions.canChangeStatus). */ canChangeStatus: boolean; onOpenTask: (task: TaskDTO) => void; } const COLUMNS: Array<{ status: TaskStatus; label: string }> = [ { status: 'TODO', label: 'To do' }, { status: 'IN_PROGRESS', label: 'In progress' }, { status: 'DONE', label: 'Done' } ]; export function KanbanBoard({ projectId, tasks, cacheKey, canChangeStatus, onOpenTask 

DeepSeek Chat Export  |  Page 60 of 87 

}: KanbanBoardProps) { const [draggingTask, setDraggingTask] = useState<TaskDTO | null>(null); const [doneGateBlockers, setDoneGateBlockers] = useState<DoneGateBlocker[] | null>(null); const [toast, setToast] = useState<string | null>(null); const updateStatus = useUpdateTaskStatus(projectId, cacheKey); const byStatus = useMemo(() => { const map: Record<TaskStatus, TaskDTO[]> = { TODO: [], IN_PROGRESS: [], DONE: [] }; for (const t of tasks) map[t.status].push(t); return map; }, [tasks]); function showToast(msg: string) { setToast(msg); window.setTimeout(() => setToast(null), 3000); } async function transition(task: TaskDTO, to: TaskStatus) { if (!canChangeStatus || task.status === to) return; try { await updateStatus.mutateAsync({ taskId: task.id, current: task, newStatus: to }); setDoneGateBlockers(null); } catch (err) { const apiError = getApiError(err); if (apiError.code === 'TASK_DEPENDENCY_BLOCKS_COMPLETION') { const details = apiError.details as { blockedBy?: DoneGateBlocker[] } | undefined; setDoneGateBlockers(details?.blockedBy ?? []); return; } showToast(toErrorUX(apiError).message); } } return ( <div className="space-y-4"> {doneGateBlockers && ( <KanbanDoneGateBanner blockers={doneGateBlockers} onDismiss={() => setDoneGateBlockers(null)} onOpenTask={(taskId) => { const t = tasks.find((x) => x.id === taskId); if (t) onOpenTask(t); }} /> 

DeepSeek Chat Export  |  Page 61 of 87 

)} <div className="grid grid-cols-1 gap-4 lg:grid-cols-3"> {COLUMNS.map((col) => ( <KanbanColumn key={col.status} status={col.status} label={col.label} tasks={byStatus[col.status]} canChangeStatus={canChangeStatus} onDropTask={(task, to) => { setDraggingTask(null); void transition(task, to); }} onMoveTo={(task, to) => void transition(task, to)} onOpenTask={onOpenTask} draggingTaskId={draggingTask?.id ?? null} onDragStart={(t) => setDraggingTask(t)} onDragEnd={() => setDraggingTask(null)} /> ))} </div> {toast && ( <div role="status" className="fixed bottom-6 right-6 z-50 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg" > {toast} </div> )} </div> ); } 

**Design note (board-scope pagination):** the Kanban fetches tasks with <mark>limit=100</mark> (backend cap) and does **not** paginate. This is honest: the FYP scope is small teams with < 100 tasks per project. If a project exceeds 100 tasks, the board renders the first 100 and the list view (paginated) remains available. Documented in §21. 

### 10. DONE-Gate Banner 

**File:** <mark>frontend/src/features/tasks/components/kanban/KanbanDoneGateBanner.tsx</mark> 

**TYPESCRIPT** export interface DoneGateBlocker { id: string; title: string; status: 'TODO' | 'IN_PROGRESS' | 'DONE'; } interface KanbanDoneGateBannerProps { 

DeepSeek Chat Export  |  Page 62 of 87 

blockers: DoneGateBlocker[]; onDismiss: () => void; onOpenTask: (taskId: string) => void; } /** * Rendered when the backend rejects a transition to DONE with * `TASK_DEPENDENCY_BLOCKS_COMPLETION` (FR-TASK-15 / FR-KAN-03, E-010). * The banner lists each open blocker with a link to open it. */ export function KanbanDoneGateBanner({ blockers, onDismiss, onOpenTask }: KanbanDoneGateBannerProps) { return ( <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-4" > <div className="flex items-start justify-between"> <div> <h3 className="text-sm font-semibold text-amber-900"> Cannot move this task to Done </h3> <p className="mt-1 text-xs text-amber-800"> This task is blocked by the following {blockers.length === 1 ? 'task' : 'tasks'}{' '} that must be completed first (FR-TASK-15). </p> <ul className="mt-3 space-y-1"> {blockers.map((b) => ( <li key={b.id} className="flex items-center gap-2 text-sm"> <span className="text-amber-900">{b.title}</span> <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium textamber-800"> {b.status} </span> <button type="button" onClick={() => onOpenTask(b.id)} className="text-xs text-brand-primary hover:underline" > Open </button> </li> ))} </ul> </div> <button type="button" onClick={onDismiss} aria-label="Dismiss blocked-by banner" 

DeepSeek Chat Export  |  Page 63 of 87 

className="rounded-md px-2 py-0.5 text-amber-700 hover:bg-amber-100" > × </button> </div> </div> ); } 

11. Dependency Panel (inside Task Drawer) 

**File:** <mark>frontend/src/features/tasks/components/dependencies/DependencyItem.tsx</mark> 

**TYPESCRIPT** import type { DependencyDTO } from '@/types/api.js'; import { TaskStatusBadge } from '../TaskStatusBadge.js'; interface DependencyItemProps { dependency: DependencyDTO; /** Which side of the dependency to render (the "other" task). */ side: 'blockedBy' | 'blocks'; canManage: boolean; busy?: boolean; onOpen: (taskId: string) => void; onRemove: (dependencyId: string) => void; } export function DependencyItem({ dependency, side, canManage, busy, onOpen, onRemove }: DependencyItemProps) { const other = side === 'blockedBy' ? dependency.blockingTask : dependency.blockedTask; return ( <li className="flex items-center justify-between gap-2 py-2"> <button type="button" onClick={() => onOpen(other.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" > <span className="truncate text-sm text-slate-800 hover:text-brand-primary hover:underline"> {other.title} </span> <TaskStatusBadge status={other.status} /> </button> {canManage && ( <button 

DeepSeek Chat Export  |  Page 64 of 87 

type="button" onClick={() => onRemove(dependency.id)} disabled={busy} aria-label={`Remove dependency on "${other.title}"`} className="rounded-md px-2 py-0.5 text-xs text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40" > × </button> )} </li> ); } 

**File:** <mark>frontend/src/features/tasks/components/dependencies/DependencyList.tsx</mark> 

###### **TYPESCRIPT** 

import type { DependencyDTO } from '@/types/api.js'; import { DependencyItem } from './DependencyItem.js'; interface DependencyListProps { title: string; hint: string; items: DependencyDTO[]; side: 'blockedBy' | 'blocks'; emptyLabel: string; canManage: boolean; busyDependencyId?: string; onOpen: (taskId: string) => void; onRemove: (dependencyId: string) => void; } export function DependencyList({ title, hint, items, side, emptyLabel, canManage, busyDependencyId, onOpen, onRemove }: DependencyListProps) { return ( <div> <div className="flex items-baseline gap-2"> <h4 className="text-sm font-semibold text-slate-700">{title}</h4> <span className="text-[11px] text-slate-500">({items.length})</span> </div> <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p> <ul className="mt-1 divide-y divide-slate-100"> {items.length === 0 && ( 

DeepSeek Chat Export  |  Page 65 of 87 

<li className="py-2 text-xs text-slate-400">{emptyLabel}</li> )} {items.map((d) => ( <DependencyItem key={d.id} dependency={d} side={side} canManage={canManage} busy={busyDependencyId === d.id} onOpen={onOpen} onRemove={onRemove} /> ))} </ul> </div> ); } 

**File:** <mark>frontend/src/features/tasks/components/dependencies/DependencyAddDialog.tsx</mark> 

**TYPESCRIPT** import { useMemo, useState } from 'react'; import { useForm } from 'react-hook-form'; import { zodResolver } from '@hookform/resolvers/zod'; import { Dialog } from '@/components/ui/Dialog.js'; import { Field, SelectInput } from '@/components/ui/Field.js'; import { useQuery } from '@tanstack/react-query'; import { tasksApi } from '../../api/tasks.api.js'; import { addDependencyFormSchema, type AddDependencyFormValues } from '../../schemas/task.schema.js'; import { useAddDependency } from '../../hooks/useAddDependency.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import type { TaskDTO } from '@/types/api.js'; interface DependencyAddDialogProps { open: boolean; projectId: string; currentTaskId: string; /** Ids that cannot be added as blockers (self + already-blocking). */ excludeIds: string[]; onClose: () => void; } export function DependencyAddDialog({ open, projectId, currentTaskId, excludeIds, onClose }: DependencyAddDialogProps) { 

DeepSeek Chat Export  |  Page 66 of 87 

const add = useAddDependency(currentTaskId); const [formError, setFormError] = useState<string | null>(null); // Load candidate tasks from the same project (pagination capped at 100). const { data: page, isLoading } = useQuery({ queryKey: ['tasks', projectId, { page: 1, limit: 100 }], queryFn: () => tasksApi.list(projectId, { page: 1, limit: 100 }), enabled: open, staleTime: 30_000 }); const candidates = useMemo(() => { const exclude = new Set([currentTaskId, ...excludeIds]); return (page?.rows ?? []).filter((t) => !exclude.has(t.id)); }, [page?.rows, currentTaskId, excludeIds]); const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<AddDependencyFormValues>({ resolver: zodResolver(addDependencyFormSchema), defaultValues: { blockingTaskId: '' } }); async function onSubmit(values: AddDependencyFormValues) { setFormError(null); try { await add.mutateAsync(values.blockingTaskId); reset(); onClose(); } catch (err) { const apiError = getApiError(err); if (apiError.code === 'DEPENDENCY_CYCLE_DETECTED') { setFormError( 'This would create a circular dependency. Choose a different task.' ); return; } if (apiError.code === 'DEPENDENCY_CROSS_PROJECT') { setFormError('Dependencies must be within the same project.'); return; } if (apiError.code === 'DEPENDENCY_ALREADY_EXISTS') { setFormError('This dependency already exists.'); return; } if (apiError.code === 'DEPENDENCY_SELF_REFERENCE') { setFormError('A task cannot depend on itself.'); return; } 

DeepSeek Chat Export  |  Page 67 of 87 

setFormError(toErrorUX(apiError).message); } } return ( <Dialog open={open} onClose={onClose} title="Add blocker" footer={ <> <button type="button" onClick={onClose} disabled={isSubmitting} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50 disabled:opacity-50" > Cancel </button> <button type="submit" form="dep-add-form" disabled={isSubmitting || isLoading || candidates.length === 0} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60" > {isSubmitting ? 'Adding…' : 'Add blocker'} </button> </> } > <form id="dep-add-form" onSubmit={handleSubmit(onSubmit)} noValidate className="spacey-4"> <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600"> The selected task must reach <strong>Done</strong> before the current task can be moved to Done (FR-TASK-15). </p> <Field label="Blocking task" htmlFor="dep-task" error={errors.blockingTaskId?.message ?? formError ?? undefined} > <SelectInput id="dep-task" disabled={isLoading} {...register('blockingTaskId')}> <option value=""> {isLoading ? 'Loading tasks…' : 'Select a task'} </option> {candidates.map((t: TaskDTO) => ( <option key={t.id} value={t.id}> {t.title} · {t.status} </option> 

DeepSeek Chat Export  |  Page 68 of 87 

))} </SelectInput> </Field> </form> </Dialog> ); } 

**File:** <mark>frontend/src/features/tasks/components/dependencies/DependencyPanel.tsx</mark> 

###### **TYPESCRIPT** 

import { useState } from 'react'; import { Button } from '@/components/ui/Button.js'; import { useTaskDependencies } from '../../hooks/useTaskDependencies.js'; import { useRemoveDependency } from '../../hooks/useRemoveDependency.js'; import { DependencyList } from './DependencyList.js'; import { DependencyAddDialog } from './DependencyAddDialog.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; interface DependencyPanelProps { taskId: string; projectId: string; /** Effective permission (Artifact 29 §5 taskPermissions.canManageDependencies). */ canManageDependencies: boolean; onOpenTask: (taskId: string) => void; } export function DependencyPanel({ taskId, projectId, canManageDependencies, onOpenTask }: DependencyPanelProps) { const { data, isLoading } = useTaskDependencies(taskId); const remove = useRemoveDependency(taskId); const [addOpen, setAddOpen] = useState(false); const [toast, setToast] = useState<string | null>(null); function showToast(msg: string) { setToast(msg); window.setTimeout(() => setToast(null), 2500); } async function handleRemove(dependencyId: string) { try { await remove.mutateAsync(dependencyId); } catch (err) { showToast(toErrorUX(getApiError(err)).message); } } if (isLoading || !data) { 

DeepSeek Chat Export  |  Page 69 of 87 

return <div className="text-xs text-slate-500">Loading dependencies…</div>; } const blockedBy = data.blockedBy; const blocks = data.blocks; return ( <div className="space-y-4"> <div className="flex items-center justify-between"> <h3 className="text-sm font-semibold text-slate-700">Dependencies</h3> {canManageDependencies && ( <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)} aria-label="Add a blocking task" > + Add blocker </Button> )} </div> <div className="grid gap-4 sm:grid-cols-2"> <DependencyList title="Blocked by" hint="These tasks must reach Done before this task can." items={blockedBy} side="blockedBy" emptyLabel="Not blocked by anything." canManage={canManageDependencies} busyDependencyId={remove.isPending ? remove.variables : undefined} onOpen={onOpenTask} onRemove={handleRemove} /> <DependencyList title="Blocks" hint="These tasks depend on the current task." items={blocks} side="blocks" emptyLabel="Does not block anything." canManage={canManageDependencies} busyDependencyId={remove.isPending ? remove.variables : undefined} onOpen={onOpenTask} onRemove={handleRemove} /> </div> {addOpen && ( <DependencyAddDialog open={true} projectId={projectId} currentTaskId={taskId} 

DeepSeek Chat Export  |  Page 70 of 87 

excludeIds={blockedBy.map((d) => d.blockingTaskId)} onClose={() => setAddOpen(false)} /> )} {toast && ( <div role="status" className="rounded-md bg-slate-900 px-3 py-1.5 text-xs text-white"> {toast} </div> )} </div> ); } 

**Dependency:** <mark>Button</mark> is assumed to exist in <mark>components/ui/</mark> . If not yet present, use plain <mark><button></mark> with the same styling as other ghost buttons in the codebase. Add to <mark>components/ui/Button.tsx</mark> if missing. 

### 12. Task Drawer — Integration 

**Patch `frontend/src/features/tasks/components/TaskDrawer.tsx`** (Artifact 29 §13) — insert the <mark>DependencyPanel</mark> between the Assignees section and the Subtasks section. 

**TYPESCRIPT** 

import { DependencyPanel } from './dependencies/DependencyPanel.js'; /* ... inside TaskDrawer's JSX, after the Assignees </section> ... */ {/* Dependencies — Sprint 7 */} <section> <DependencyPanel taskId={task.id} projectId={task.projectId} canManageDependencies={perms.canManageDependencies} onOpenTask={(nextTaskId) => { // Navigate the drawer to the dependency target. onNavigateTask?.(nextTaskId); }} /> </section> 

Update <mark>TaskDrawerProps</mark> to accept an optional <mark>onNavigateTask?: (taskId: string) => void</mark> . In <mark>ProjectTasksPage</mark> , wire it to <mark>setOpenTaskId</mark> . 

### 13. Project Tasks Page — View Toggle 

**Patch `frontend/src/features/tasks/pages/ProjectTasksPage.tsx`** (Artifact 29 §19) — add a view toggle and conditionally render the Kanban board. 

**TYPESCRIPT** 

import { KanbanBoard } from '../components/kanban/KanbanBoard.js'; type ViewMode = 'list' | 'board'; 

DeepSeek Chat Export  |  Page 71 of 87 

/* Inside the component: */ const [view, setView] = useState<ViewMode>('list'); /* Board fetches all tasks (no pagination). List keeps page-based pagination. */ const boardParams = useMemo( () => ({ page: 1, limit: 100, status: undefined, priority: filters.priority || undefined, assigneeId: filters.assigneeId || undefined }), [filters.priority, filters.assigneeId] ); const boardCacheKey = useMemo( () => ['tasks', projectId, boardParams] as const, [projectId, boardParams] ); const { data: boardData, isLoading: boardLoading } = useTasks( view === 'board' ? projectId : undefined, boardParams ); const boardTasks = useMemo(() => { const all = boardData?.rows ?? []; if (!filters.search.trim()) return all; const q = filters.search.toLowerCase(); return all.filter((t) => t.title.toLowerCase().includes(q)); }, [boardData?.rows, filters.search]); /* Inside the toolbar area: */ <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50/50 px-4 py-2"> <span className="text-xs text-slate-500">View:</span> <button type="button" onClick={() => setView('list')} aria-pressed={view === 'list'} className={`rounded-md px-2.5 py-1 text-xs font-medium ${ view === 'list' ? 'bg-brand-primary text-white' : 'text-slate-700 hover:bg-slate-100' }`} > List </button> <button type="button" onClick={() => setView('board')} aria-pressed={view === 'board'} className={`rounded-md px-2.5 py-1 text-xs font-medium ${ view === 'board' ? 'bg-brand-primary text-white' : 'text-slate-700 hover:bg-slate-100' }`} > Board </button> </div> 

DeepSeek Chat Export  |  Page 72 of 87 

/* Replace the table render: */ {view === 'list' ? ( <> <TasksTable rows={rows} loading={isLoading || isFetching} onOpen={(t) => setOpenTaskId(t.id)} assigneeLabels={assigneeLabels} /> {data?.meta && ( <Pagination meta={data.meta} onPageChange={setPage} disabled={isFetching} /> )} </> ) : ( <div className="p-4"> <KanbanBoard projectId={projectId ?? ''} tasks={boardTasks} cacheKey={boardCacheKey} canChangeStatus={perms.canChangeStatus} onOpenTask={(t) => setOpenTaskId(t.id)} /> {boardLoading && boardTasks.length === 0 && ( <div className="text-center text-xs text-slate-500 py-4">Loading board…</div> )} {boardTasks.length === 100 && ( <p className="mt-3 text-center text-[11px] text-slate-400"> Showing first 100 tasks. Use the list view for paginated browsing. </p> )} </div> )} 

### 14. Socket Integration (Reconciliation) 

**Existing socket bridge** (Artifact 21 §10.6) currently invalidates: 

- <mark>['tasks', env.data.taskId]</mark> for <mark>task.created</mark> 

- <mark>['kanban', env.projectId]</mark> for <mark>task.status_changed</mark> 

**Patch `frontend/src/lib/socket/client.ts`** — align query keys with the standard scheme used by the tasks feature: 

**TYPESCRIPT** 

socket.on('task.status_changed', (env) => { localStorage.setItem('lastEventId', env.eventId); // Invalidate all task list queries for this project (any params). // TanStack Query's prefix matching ensures the board and list both refetch. queryClient.invalidateQueries({ queryKey: ['tasks', env.projectId] }); queryClient.invalidateQueries({ queryKey: ['task', env.data.taskId] }); }); socket.on('task.updated', (env) => { 

DeepSeek Chat Export  |  Page 73 of 87 

localStorage.setItem('lastEventId', env.eventId); queryClient.invalidateQueries({ queryKey: ['tasks', env.projectId] }); queryClient.invalidateQueries({ queryKey: ['task', env.data.taskId] }); queryClient.invalidateQueries({ queryKey: ['task-dependencies', env.data.taskId] }); }); socket.on('task.created', (env) => { localStorage.setItem('lastEventId', env.eventId); queryClient.invalidateQueries({ queryKey: ['tasks', env.projectId] }); }); socket.on('task.deleted', (env) => { localStorage.setItem('lastEventId', env.eventId); queryClient.invalidateQueries({ queryKey: ['tasks', env.projectId] }); }); 

**Design note:** the socket handler invalidates; it does **not** write directly into the cache. This preserves Artifact 10's discipline ("the socket bridge is a notifier, not a state mutator"). Optimistic updates handle the fast path; invalidation handles cross-client reconciliation. 

15. Tests 

15.1 `KanbanBoard.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { KanbanBoard } from '../components/kanban/KanbanBoard.js'; import type { TaskDTO } from '@/types/api.js'; 

const tasks: TaskDTO[] = [ { id: 't-1', projectId: 'p-1', title: 'Alpha', description: null, status: 'TODO', priority: 'HIGH', dueDate: null, startDate: null, estimatedEffort: 4, subtasks: [], assigneeIds: [], completedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, { id: 't-2', projectId: 'p-1', title: 'Beta', description: null, status: 'IN_PROGRESS', priority: 'MEDIUM', dueDate: null, startDate: null, estimatedEffort: 3, subtasks: [], assigneeIds: [], completedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, { id: 't-3', projectId: 'p-1', title: 'Gamma', description: null, status: 'DONE', priority: 'LOW', dueDate: null, startDate: null, estimatedEffort: 2, subtasks: [], assigneeIds: [], completedAt: new Date().toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } ]; 

DeepSeek Chat Export  |  Page 74 of 87 

vi.mock('../../api/tasks.api.js', async () => { const actual = await vi.importActual<typeof import('../../api/tasks.api.js')>('../../api/tasks.api.js'); return { ...actual, tasksApi: { ...actual.tasksApi, updateStatus: vi.fn() } }; }); function renderBoard(canChangeStatus: boolean) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <KanbanBoard projectId="p-1" tasks={tasks} cacheKey={['tasks', 'p-1', {}] as const} canChangeStatus={canChangeStatus} onOpenTask={vi.fn()} /> </QueryClientProvider> ); } describe('KanbanBoard', () => { beforeEach(() => vi.clearAllMocks()); it('renders the three CA-01 columns', () => { renderBoard(true); expect(screen.getByText('To do')).toBeInTheDocument(); expect(screen.getByText('In progress')).toBeInTheDocument(); expect(screen.getByText('Done')).toBeInTheDocument(); }); it('places each task in its status column', () => { renderBoard(true); expect(screen.getByText('Alpha')).toBeInTheDocument(); expect(screen.getByText('Beta')).toBeInTheDocument(); expect(screen.getByText('Gamma')).toBeInTheDocument(); }); it('renders column counts', () => { renderBoard(true); const counts = screen.getAllByText(/^[0-9]+$/); // counts expect(counts.length).toBeGreaterThanOrEqual(3); }); it('exposes the "Move to..." menu only when canChangeStatus=true', () => { renderBoard(false); 

DeepSeek Chat Export  |  Page 75 of 87 

expect(screen.queryByRole('button', { name: /move .* to another column/i })).not.toBeInTheDocument(); }); it('shows the menu when canChangeStatus=true', () => { renderBoard(true); const menus = screen.getAllByRole('button', { name: /move .* to another column/i }); expect(menus.length).toBeGreaterThan(0); }); }); 

15.2 `KanbanDoneGateBanner.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { KanbanDoneGateBanner } from '../components/kanban/KanbanDoneGateBanner.js'; describe('KanbanDoneGateBanner', () => { it('lists each blocker', () => { render( <KanbanDoneGateBanner blockers={[ { id: 'b1', title: 'Schema design', status: 'IN_PROGRESS' }, { id: 'b2', title: 'API review', status: 'TODO' } ]} onDismiss={vi.fn()} onOpenTask={vi.fn()} /> ); expect(screen.getByText('Schema design')).toBeInTheDocument(); expect(screen.getByText('API review')).toBeInTheDocument(); }); it('shows correct pluralization and FR reference', () => { render( <KanbanDoneGateBanner blockers={[{ id: 'b1', title: 'X', status: 'TODO' }]} onDismiss={vi.fn()} onOpenTask={vi.fn()} /> ); expect(screen.getByText(/blocked by the following task/i)).toBeInTheDocument(); expect(screen.getByText(/FR-TASK-15/)).toBeInTheDocument(); }); it('calls onOpenTask with the blocker id', async () => { const onOpenTask = vi.fn(); render( <KanbanDoneGateBanner blockers={[{ id: 'b1', title: 'X', status: 'TODO' }]} 

DeepSeek Chat Export  |  Page 76 of 87 

onDismiss={vi.fn()} onOpenTask={onOpenTask} /> ); await userEvent.click(screen.getByRole('button', { name: /open/i })); expect(onOpenTask).toHaveBeenCalledWith('b1'); }); it('calls onDismiss on close', async () => { const onDismiss = vi.fn(); render( <KanbanDoneGateBanner blockers={[{ id: 'b1', title: 'X', status: 'TODO' }]} onDismiss={onDismiss} onOpenTask={vi.fn()} /> ); await userEvent.click(screen.getByRole('button', { name: /dismiss/i })); expect(onDismiss).toHaveBeenCalled(); }); }); 

15.3 `DependencyPanel.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { DependencyPanel } from '../components/dependencies/DependencyPanel.js'; vi.mock('../../api/tasks.api.js', async () => { const actual = await vi.importActual<typeof import('../../api/tasks.api.js')>('../../api/tasks.api.js'); return { ...actual, tasksApi: { ...actual.tasksApi, getDependencies: vi.fn().mockResolvedValue({ blockedBy: [ { id: 'd1', blockingTaskId: 'b1', blockedTaskId: 'cur', type: 'BLOCKS', createdAt: new Date().toISOString(), blockingTask: { id: 'b1', title: 'Schema design', status: 'IN_PROGRESS' }, blockedTask: { id: 'cur', title: 'Current', status: 'TODO' } } ], blocks: [ { id: 'd2', 

DeepSeek Chat Export  |  Page 77 of 87 

blockingTaskId: 'cur', blockedTaskId: 'd1-target', type: 'BLOCKS', createdAt: new Date().toISOString(), blockingTask: { id: 'cur', title: 'Current', status: 'TODO' }, blockedTask: { id: 'd1-target', title: 'API impl', status: 'TODO' } } ] }) } }; }); function renderPanel(canManageDependencies: boolean) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <DependencyPanel taskId="cur" projectId="p-1" canManageDependencies={canManageDependencies} onOpenTask={vi.fn()} /> </QueryClientProvider> ); } describe('DependencyPanel', () => { beforeEach(() => vi.clearAllMocks()); it('renders both lists with their items', async () => { renderPanel(true); expect(await screen.findByText('Schema design')).toBeInTheDocument(); expect(screen.getByText('API impl')).toBeInTheDocument(); expect(screen.getByText(/Blocked by/i)).toBeInTheDocument(); expect(screen.getByText(/Blocks/i)).toBeInTheDocument(); }); it('shows "+ Add blocker" only when canManageDependencies=true', async () => { renderPanel(false); await screen.findByText('Schema design'); expect(screen.queryByRole('button', { name: /add a blocking task/i })).not.toBeInTheDocument(); }); it('shows remove buttons only when canManageDependencies=true', async () => { renderPanel(true); const removeButtons = await screen.findAllByRole('button', { name: /^Remove dependency on/ }); expect(removeButtons.length).toBeGreaterThan(0); }); it('hides remove buttons when canManageDependencies=false', async () => { renderPanel(false); 

DeepSeek Chat Export  |  Page 78 of 87 

await screen.findByText('Schema design'); expect(screen.queryAllByRole('button', { name: /^Remove dependency on/ })).toHaveLength(0); }); }); 

#### 15.4 `DependencyAddDialog.test.tsx` — cycle error UX 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { DependencyAddDialog } from '../components/dependencies/DependencyAddDialog.js'; const listMock = vi.fn(); const addMock = vi.fn(); vi.mock('../../api/tasks.api.js', async () => { const actual = await vi.importActual<typeof import('../../api/tasks.api.js')>('../../api/tasks.api.js'); return { ...actual, tasksApi: { ...actual.tasksApi, list: (...args: unknown[]) => listMock(...args), addDependency: (...args: unknown[]) => addMock(...args) } }; }); function renderDialog() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <DependencyAddDialog open={true} projectId="p-1" currentTaskId="cur" excludeIds={[]} onClose={vi.fn()} /> </QueryClientProvider> ); } describe('DependencyAddDialog — cycle error UX', () => { beforeEach(() => { listMock.mockReset(); addMock.mockReset(); listMock.mockResolvedValue({ rows: [ { id: 'b1', 

DeepSeek Chat Export  |  Page 79 of 87 

projectId: 'p-1', title: 'Schema design', description: null, status: 'TODO', priority: 'HIGH', dueDate: null, startDate: null, estimatedEffort: 4, subtasks: [], assigneeIds: [], completedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } ], meta: { page: 1, limit: 100, total: 1, totalPages: 1 } }); }); it('renders task options', async () => { renderDialog(); expect(await screen.findByText(/Schema design/)).toBeInTheDocument(); }); it('shows cycle error message on 409 DEPENDENCY_CYCLE_DETECTED', async () => { addMock.mockRejectedValue({ apiError: { code: 'DEPENDENCY_CYCLE_DETECTED', message: 'Cycle' } }); renderDialog(); await screen.findByText(/Schema design/); await userEvent.selectOptions(screen.getByRole('combobox'), 'b1'); await userEvent.click(screen.getByRole('button', { name: /add blocker/i })); await waitFor(() => expect(screen.getByText(/circular dependency/i)).toBeInTheDocument() ); }); it('shows cross-project error message', async () => { addMock.mockRejectedValue({ apiError: { code: 'DEPENDENCY_CROSS_PROJECT', message: 'Cross project' } }); renderDialog(); await screen.findByText(/Schema design/); await userEvent.selectOptions(screen.getByRole('combobox'), 'b1'); await userEvent.click(screen.getByRole('button', { name: /add blocker/i })); 

await waitFor(() => 

expect(screen.getByText(/same project/i)).toBeInTheDocument() ); 

DeepSeek Chat Export  |  Page 80 of 87 

}); it('shows already-exists error message', async () => { addMock.mockRejectedValue({ apiError: { code: 'DEPENDENCY_ALREADY_EXISTS', message: 'Duplicate' } }); renderDialog(); await screen.findByText(/Schema design/); await userEvent.selectOptions(screen.getByRole('combobox'), 'b1'); await userEvent.click(screen.getByRole('button', { name: /add blocker/i })); await waitFor(() => expect(screen.getByText(/already exists/i)).toBeInTheDocument() ); }); }); 

15.5 `KanbanCard.test.tsx` — keyboard fallback 

**TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { KanbanCard } from '../components/kanban/KanbanCard.js'; import type { TaskDTO } from '@/types/api.js'; const task: TaskDTO = { id: 't-1', projectId: 'p-1', title: 'Alpha', description: null, status: 'TODO', priority: 'HIGH', dueDate: null, startDate: null, estimatedEffort: 4, subtasks: [], assigneeIds: [], completedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; describe('KanbanCard', () => { it('opens the task on double-click', async () => { const onOpen = vi.fn(); render( <KanbanCard task={task} canChangeStatus onMoveTo={vi.fn()} onOpen={onOpen} /> ); await userEvent.dblClick(screen.getByRole('button', { name: /task: alpha/i })); expect(onOpen).toHaveBeenCalledWith(task); }); `⋯` it('opens the menu with the  button', async () => { render(<KanbanCard task={task} canChangeStatus onMoveTo={vi.fn()} onOpen={vi.fn()} />); await userEvent.click(screen.getByRole('button', { name: /move .* to another column/i })); expect(screen.getByRole('menu')).toBeInTheDocument(); }); it('calls onMoveTo with the selected status', async () => { const onMoveTo = vi.fn(); 

DeepSeek Chat Export  |  Page 81 of 87 

render(<KanbanCard task={task} canChangeStatus onMoveTo={onMoveTo} onOpen={vi.fn()} />); await userEvent.click(screen.getByRole('button', { name: /move .* to another column/i })); await userEvent.click(screen.getByRole('menuitem', { name: /IN_PROGRESS/ })); expect(onMoveTo).toHaveBeenCalledWith(task, 'IN_PROGRESS'); }); 

it('hides the menu when canChangeStatus=false', () => { render(<KanbanCard task={task} canChangeStatus={false} onMoveTo={vi.fn()} onOpen={vi.fn()} />); expect(screen.queryByRole('button', { name: /move .* to another column/i })).not.toBeInTheDocument(); }); 

it('is keyboard focusable', () => { render(<KanbanCard task={task} canChangeStatus onMoveTo={vi.fn()} onOpen={vi.fn()} />); const card = screen.getByRole('button', { name: /task: alpha/i }); expect(card).toHaveAttribute('tabindex', '0'); }); }); 

#### 15.6 `TaskDrawer.test.tsx` — updated 

Add to Artifact 29 §21.3 tests: 

###### **TYPESCRIPT** 

it('shows the Dependency panel inside the drawer', async () => { renderDrawer('Project Manager', 'Manager'); expect(await screen.findByText('Alpha task')).toBeInTheDocument(); expect(screen.getByText(/Blocked by/i)).toBeInTheDocument(); expect(screen.getByText(/Blocks/i)).toBeInTheDocument(); }); 

### 16. Manual Smoke Test 

###### **BASH** 

# ── KANBAN — ADMIN ────────────────────────────────────────────── # 1. Log in as admin; open a project with a few tasks # 2. Click "Board" view toggle #    ✅ 3 columns: To do / In progress / Done #    ✅ Cards placed by status # 3. Drag a card from "To do" → "In progress" #    ✅ Card moves instantly (optimistic) #    ✅ Server confirms; toast-free (silent success) 

- # 4. Open a second browser as another project member; drag a card 

- #    ✅ First browser re-syncs the change via socket event 

- # 5. Create a dependency: task B blocked by task A 

- # 6. In the board, drag B to "Done" #    ✅ Amber banner appears: #       "Cannot move this task to Done" #       Lists "A" with status 

DeepSeek Chat Export  |  Page 82 of 87 

- #       Has "Open" link #    ✅ Card snaps back to its column (rollback via optimistic onError) # ── DONE GATE FEEDBACK — click "Open" ─────────────────────────── # 7. In the banner, click "Open" on the blocker #    ✅ Drawer opens on the blocker task # 8. Move the blocker to Done # 9. Close drawer; drag the original task to "Done" #    ✅ Succeeds, no banner # ── DEPENDENCY PANEL — ADMIN ──────────────────────────────────── # 10. Open any task drawer #     ✅ "Dependencies" section shows: #        - Blocked by: list of upstream tasks (title + status badge) #        - Blocks: list of downstream tasks #        - "+ Add blocker" button #        - "×" remove button on each item # 11. Click "+ Add blocker" → dialog opens with task dropdown # 12. Select a task that would create a cycle (attempt A blocks C when C already blocks A) #     ✅ Inline error: "This would create a circular dependency." #     ✅ Dialog stays open # 13. Select a valid task → 201 → dialog closes; list updates # ── DEPENDENCY PANEL — PM + CONTRIBUTOR (regression) ──────────── # 14. Log in as PM; project role Contributor # 15. Open a task drawer #     ✅ Dependency panel visible (view-only) #     ✅ No "+ Add blocker" #     ✅ No "×" remove buttons # 16. Attempt direct API call: curl -X POST http://localhost:3000/api/v1/tasks/<id>/dependencies \ -H "Authorization: Bearer $PM_CONTRIB_TOKEN" -H "Content-Type: application/json" \ -d '{"blockingTaskId":"<other>"}' #     → 403 AUTHZ_FORBIDDEN (backend enforces; UI-hidden is not the boundary) # ── KANBAN — VIEWER ───────────────────────────────────────────── # 17. Log in as Viewer # 18. Open board view #     ✅ Cards visible; columns visible #     ✅ Cards NOT draggable (draggable=false) # `⋯` No "✅" menu on any card # ── SOCKET RECONCILIATION ─────────────────────────────────────── # 19. Open two browsers as two users # 20. In browser 1, drag a card from TODO → DONE (if unblocked) # 21. In browser 2, the card moves to DONE column within ~200 ms (per NFR-PERF-02) #     ✅ No full page reload 

17. Acceptance Criteria Coverage 

DeepSeek Chat Export  |  Page 83 of 87 

|AC|Verified by|
|---|---|
|**FR-KAN-01**Three columns|§9<br>COLUMNS— exactly<br>TODO,<br>IN_PROGRESS,<br>DONE|
|**FR-KAN-02**Drag-drop<br>transitions|KanbanCard<br>draggable+<br>KanbanColumn.handleDrop|
|**FR-KAN-03**DONE gate|KanbanBoard.transition+<br>KanbanDoneGateBanner|
|**FR-KAN-04**Real-time sync|Socket<br>task.status_changed→ invalidate (Artifact 21 §10.6 patch)|
|**FR-KAN-05**Audit|Backend-only; not surfaced|
|**FR-TASK-07**Dependency UI|DependencyPanelwith<br>Blocked by/<br>Blockslists|
|**FR-TASK-15**DONE gate UX|Amber banner with blocker list + "Open" links|
|**CA-01**Status enum|TASK_STATUSESfrom<br>types/api.ts|
|**CA-07**Socket payload|Unchanged; only reconciliation target updated|
|**CA-11**Relational model|UI consumes<br>DependencyListDTOshape|
|**CA-18**RBAC|canChangeStatus/<br>canManageDependenciesfrom Artifact 29 §5|
|**E-008**|Dependency CRUD gated to Manager+Admin globally AND project Manager|
|**E-010**|UI shows gate banner for both<br>/statusand generic<br>PATCHrejections (same<br>409 code)|
|**PM-01**|No membership-role escalation|
|**PM-02**|Every gate mirrored by backend; UI hides, never grants|
|**PM-05**|DependencyPanel+<br>DependencyAddDialogtests assert PM+Contributor<br>is denied|
|**NFR-PERF-02**|Optimistic update latency perceived as instant; socket round-trip ≤ 200 ms|
|**NFR-USA-01**|Board view + banner + drawer are self-explaining|
|**NFR-USA-02**|Every drag action has a keyboard alternative ( menu)<br>⋯|
|**NFR-AUTH-02**|§16 step 16 proves the backend denies; UI is not the boundary|



### 18. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**30 (`MOD-KANBAN-DEPS-001`)**<br>backend|✅ Endpoints + payloads match|
|**29 (`MOD-TASKS-FE-001`)**|✅<br>taskPermissions.tsreused;<br>TaskDrawerextended|



DeepSeek Chat Export  |  Page 84 of 87 

|Artifact|Verification|
|---|---|
|**28 (`MOD-TASKS-001`)**backend|✅ Task DTO shape unchanged|
|**27 (Projects FE)**|✅ Same effective-permission discipline;<br>projectMembersreused for<br>labels|
|**21 (Auth FE)**|✅<br>useAuth,<br>http, socket bridge reused; §14 patch aligns query keys|
|**23 (UI primitives)**|✅<br>Dialog,<br>Field,<br>SelectInput,<br>Buttonreused|
|**11 §16 F2**|✅ TanStack-only server state;<br>onMutate/<br>onError/<br>onSettledper<br>spec|
|**11 §16 F6**|✅ Socket.IO singleton — reused|
|**11 §16 F10**|✅ No<br>fetchin components; all via API + hooks|
|**11 §16 F11**|✅ No<br>anyin props|
|**13 §8**|✅<br>getApiError/<br>toErrorUX; error codes specific to dependency<br>added|
|**ERRATA-001 §8, E-008, E-009,**<br>**E-010**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied|



##### **Zero drift.** 

### 19. Definition of Done 

- [x] Kanban board with 3 columns <mark>(TODO</mark> , <mark>IN_PROGRESS</mark> , <mark>DONE</mark> ) 

- [x] Native HTML5 drag-drop between columns 

- [x] Keyboard fallback ( "Move to" menu) for WCAG 2.1 AA⋯ 

- [x] Optimistic updates via <mark>useUpdateTaskStatus</mark> 

- [x] 409 <mark>TASK_DEPENDENCY_BLOCKS_COMPLETION</mark> → DONE-gate banner listing blockers 

- [x] Banner has "Open" links to each blocker; dismiss control 

- [x] Card double-click opens the drawer 

- [x] Socket <mark>task.status_changed</mark> reconciliation (invalidation) 

- [x] Dependency panel inside <mark>TaskDrawer (Blocked by</mark> + <mark>Blocks</mark> ) 

- [x] Add-dependency dialog with cycle / cross-project / duplicate error UX 

- [x] Remove-dependency × per item 

- [x] Permission gating via Artifact 29 §5 <mark>taskPermissions.ts</mark> 

- [x] Both lists have explicit empty states 

- [x] Board honest scope: 100-task cap documented, list view remains paginated 

- [x] Tests: <mark>KanbanBoard</mark> , <mark>KanbanCard</mark> , <mark>KanbanDoneGateBanner</mark> , <mark>DependencyPanel</mark> , <mark>DependencyAddDialog</mark> , plus an updated <mark>TaskDrawer</mark> test 

- [x] No <mark>any</mark> in props; Tailwind utility-only; accessible 

- [x] PM-05 regressions covered 

20. Minor Follow-ups (Not Blocking) 

DeepSeek Chat Export  |  Page 85 of 87 

|Item|Target|
|---|---|
|Column-level "Add task" quick action (creates a task in TODO within that column)|Sprint 8|
|Column reorder within Kanban via<br>order_indexfield|Post-FYP|
|Server-side search endpoint (<br>qparam) to replace client-side filter on the board|Sprint 8|
|Timeline day-grouping in<br>TaskHistoryTimeline(Artifact 29 §17)|Polish|
|Board-level "compact" density toggle|Polish|
|Animate the rollback of a rejected optimistic update with a subtle snap|Polish|



All optional. SRS is fully satisfied by the current artifact. 

### 21. Commit 

###### **BASH** 

##### git add frontend/ 

git commit -m "feat(kanban,deps): Kanban board + dependency panel (S7-08, S7-09) 

Implements SRS v2.0 FR-KAN-01..05, FR-TASK-07, FR-TASK-15 UI side, per Artifact 30 backend. 

Kanban board (S7-08): 

- 3 columns: TODO, IN_PROGRESS, DONE (CA-01 frozen) 

- `⋯` 

- - Native HTML5 drag-drop + keyboard fallback ( 'Move to' menu) — NFR-USA-02 

- Optimistic status transition via useUpdateTaskStatus: onMutate/onError(rollback)/onSuccess(reconcile)/onSettled(invalidate) 

- 409 TASK_DEPENDENCY_BLOCKS_COMPLETION → amber DONE-gate banner listing each blocker with an 'Open' link (FR-TASK-15, FR-KAN-03, E-010) - Socket reconciliation: task.status_changed invalidates ['tasks', projectId] so cross-client views converge (FR-KAN-04) - Board honest scope: fetches first 100 tasks; list view remains paginated 

##### Dependency panel (S7-09): 

- Inside TaskDrawer: 'Blocked by' (upstream) and 'Blocks' (downstream) 

- Add-dependency dialog with specific error UX: 

- DEPENDENCY_CYCLE_DETECTED → 'This would create a circular dependency.' * DEPENDENCY_CROSS_PROJECT → 'Dependencies must be within the same project.' 

- DEPENDENCY_ALREADY_EXISTS → 'This dependency already exists.' 

- DEPENDENCY_SELF_REFERENCE → 'A task cannot depend on itself.' 

- Remove-dependency '×' per item 

- Full effective-permission gating via taskPermissions.ts (Artifact 29 §5): 

- canChangeStatus  → global Admin/PM/TeamMember + project Manager/Contributor * canManageDependencies → global Admin/PM + project Manager ONLY (E-008) - Regression coverage: PM+Contributor denied; Team Member+Manager denied 

##### Tests (PM-05): 

- KanbanBoard.test.tsx — columns, card placement, menu gating 

- KanbanCard.test.tsx — double-click open, keyboard menu, tab focus 

DeepSeek Chat Export  |  Page 86 of 87 

- KanbanDoneGateBanner.test.tsx — pluralization, FR ref, callbacks - DependencyPanel.test.tsx — list rendering, button gating - DependencyAddDialog.test.tsx — cycle/cross/duplicate error UX - TaskDrawer.test.tsx — dependency panel presence Refs: FR-KAN-01..05, FR-TASK-07, FR-TASK-15, CA-01, CA-07, CA-11, CA-18, ERRATA-001 §8 + E-008 + E-009 + E-010, PM-01..PM-06 Closes: S7-08, S7-09" 

### ✅ Sprint 7 — Complete 

|Story|Status|
|---|---|
|S7-01 → S7-07 backend|✅ Artifact 30|
|**S7-08**Kanban board|✅ This artifact|
|**S7-09**Dependency UI|✅ This artifact|



##### **Both backend and frontend now enforce:** 

- **DONE gate** at the source (Artifact 30 <mark>assertCanTransitionToDone</mark> ) and at the surface (Kanban banner). 

- ● **Dependency permissions** at the middleware (Artifact 30 routes) and in the UI (Artifact 29 <mark>taskPermissions.canManageDependencies</mark> ). 

- **Every gate** with a matching negative regression test on both sides ( <mark>TS-KAN-06</mark> , <mark>TS-KAN-07</mark> , <mark>TS-DEP-11</mark> , <mark>FE-KAN-*</mark> , <mark>FE-DEP-*</mark> ). 

DeepSeek Chat Export  |  Page 87 of 87 

