# Sprint 11 MODULE ANALYTICS (backend + frontend) 

MODULE ANALYTICS (Sprint 11 backend) — project completion %, overdue count, status distribution, priority distribution, workload per member, cycle time, dependency blocking metrics, risk trends (FR-AN-01..10). By analyzing entire project documentations files. 

Analytics module backend for Sprint 11. I need to analyze the entire project documentation and produce a comprehensive backend artifact for FR-AN-01..10. 

Let me look at what the SRS says about analytics: FR-AN-01: System shall calculate project completion percentage. FR-AN-02: System shall count overdue tasks. FR-AN-03: System shall provide task status distribution. FR-AN-04: System shall provide priority distribution. FR-AN-05: System shall provide workload per member. FR-AN-06: System shall base analytics on actual stored data. FR-AN-07: System shall calculate cycle time where feasible. FR-AN-08: System shall calculate completion trends. FR-AN-09: System shall calculate dependency-related blocking. FR-AN-10: System shall calculate project risk trends. 

From the v2 Baseline §13, the formulas are documented: 

- completion_percentage = completed_tasks / total_tasks × 100 

- Overdue: due_date < current_time AND status != DONE 

- Status distribution: TODO, IN_PROGRESS, DONE 

- Priority distribution: LOW, MEDIUM, HIGH, CRITICAL 

- Workload per member: active task count, estimated remaining effort, overdue count, high-priority active task count 

- Extended: cycle time, completion trends, dependency-related blocking, project risk trends 

The Analytics module is a **read-only** module. This is important — it doesn't mutate anything, so: 

- No audit trail (nothing to audit) 

- No realtime events (no CA-07 event for analytics) 

- No permission mutations 

But it IS project-scoped. Permissions from Artifact 22: 

- ANALYTICS_VIEW_BASIC: granted to Admin (all), PM (all), Team Member (all via global), Viewer (all) 

- ● Actually looking at Artifact 22: ANALYTICS_VIEW_BASIC is granted to all 4 roles globally but is NOT in PROJECT_SCOPED_PERMISSIONS. So it's a global permission. 

Wait, let me check Artifact 22 carefully: 

   - ADMIN: ANALYTICS_VIEW_BASIC ✓ 

   - PM: ANALYTICS_VIEW_BASIC ✓ 

   - TeamMember: ANALYTICS_VIEW_BASIC ✓ 

   - Viewer: ANALYTICS_VIEW_BASIC ✓ 

- And in PROJECT_SCOPED_PERMISSIONS from Artifact 22 + E-008 patch: 

   - TASK_CREATE, TASK_UPDATE, TASK_DELETE, TASK_ASSIGN, TASK_CHANGE_STATUS, TASK_MANAGE_DEPENDENCIES, COMMENT_ADD, COMMENT_MENTION, ATTACHMENT_UPLOAD 

   - PROJECT_VIEW, PROJECT_UPDATE, PROJECT_DELETE, PROJECT_MANAGE_MEMBERS 

ANALYTICS_VIEW_BASIC is NOT in the project-scoped list. So it's a global permission. 

DeepSeek Chat Export  |  Page 1 of 105 

But wait — should we still require project membership? Absolutely yes. Because the SRS §4.2 chain says "Project/Team Membership" is a step. So we should add <mark>requireProjectMembership</mark> middleware on top of <mark>requirePermission(ANALYTICS_VIEW_BASIC)</mark> . 

Actually looking more carefully at what Artifact 27 did with project scopes — the pattern is: <mark>requirePermission(PERMISSIONS.X, { projectIdParam: 'projectId' })</mark> which internally calls membershipService.getProjectContext. If the permission is project-scoped, it also checks the project role. For ANALYTICS_VIEW_BASIC which is NOT project-scoped, we could: 

**1.** Just use <mark>requirePermission(PERMISSIONS.ANALYTICS_VIEW_BASIC)</mark> — but this doesn't check membership 

**2.** Use <mark>requireProjectMembership('projectId')</mark> after — checks membership only 

Since the frontend Analytics tests should be gated by "any project member sees analytics", and the SRS says viewer should see basic analytics... let's check. 

From Artifact 22 matrix: 

- Admin: View basic analytics ✓ 

- PM: View basic analytics ✓ 

- Team Member: View basic analytics ✓* 

- Viewer: View basic analytics ✓* 

(* = may be restricted further by project membership) 

From v2 Baseline §4.2 same pattern. 

So the correct approach: <mark>requirePermission(ANALYTICS_VIEW_BASIC)</mark> + <mark>requireProjectMembership('projectId')</mark> . Two separate middlewares. 

Hmm, but actually there's a subtle point. If we run <mark>requireProjectMembership</mark> , the <mark>projectContext</mark> is attached, and we could also use that to check viewer's project role if we want. But ANALYTICS_VIEW_BASIC is not in PROJECT_ROLE_GRANTS in <mark>rbac.service.ts</mark> from Artifact 22, so it doesn't need project role refinement. 

OK so: <mark>authenticate</mark> → <mark>resolveProjectProject</mark> (projectId is already in URL so no resolver needed) → <mark>requirePermission(ANALYTICS_VIEW_BASIC)</mark> → <mark>requireProjectMembership('projectId')</mark> . 

Wait, <mark>requireProjectMembership</mark> calls <mark>membershipService.getProjectContext</mark> and also checks that the user is a member. But <mark>requirePermission</mark> with <mark>projectIdParam</mark> already does the same. So to avoid double work, use one of them. 

Actually looking at Artifact 22's <mark>requirePermission</mark> code: 

if (options.projectIdParam) { const projectId = req.params[options.projectIdParam]; const ctx = await membershipService.getProjectContext(req.user.userId, projectId); if (!ctx) throw new ForbiddenError(AUTHZ_NOT_PROJECT_MEMBER); projectRole = ctx.projectRole; req.projectContext = ctx; } 

So <mark>requirePermission(PERMISSIONS.ANALYTICS_VIEW_BASIC, { projectIdParam: 'projectId' })</mark> already does the membership check. Great — just use this. 

But wait — ANALYTICS_VIEW_BASIC is not in PROJECT_SCOPED_PERMISSIONS. So <mark>hasPermission</mark> will check: 

const globalGranted = GLOBAL_GRANTS[permission].has(globalRole); if (!globalGranted) return false; const scope = PROJECT_ROLE_GRANTS[permission];  // undefined if (!scope) return true; // no project-scope restriction 

Yes, so it just checks the global role. But membership is still enforced by the middleware via <mark>projectIdParam</mark> . Perfect. 

Now for the endpoints. From Artifact 4 OpenAPI: 

DeepSeek Chat Export  |  Page 2 of 105 

- <mark>GET /analytics/projects/{projectId}</mark> → project analytics 

- <mark>GET /analytics/projects/{projectId}/workload</mark> → workload 

- <mark>GET /analytics/projects/{projectId}/overdue</mark> → overdue 

I should also consider adding: 

- <mark>GET /analytics/projects/{projectId}/trends</mark> → completion trends 

- <mark>GET /analytics/projects/{projectId}/dependencies</mark> → dependency blocking 

- <mark>GET /analytics/projects/{projectId}/risks</mark> → risk trends (this is basically the same as /risks endpoint from PIRAE, but consolidated) 

Actually the risk trends might be better served by reusing the PIRAE <mark>/risks</mark> endpoint. But FR-AN-10 says "System shall calculate project risk trends", so it belongs in the analytics module. 

Let me plan the endpoints: 

**1.** <mark>GET /analytics/projects/:projectId</mark> — everything in one payload (the "kitchen sink" endpoint the OpenAPI describes as <mark>getProjectAnalytics</mark> ) 

**2.** <mark>GET /analytics/projects/:projectId/workload</mark> — per-member breakdown 

**3.** <mark>GET /analytics/projects/:projectId/overdue</mark> — list of overdue tasks 

**4.** <mark>GET /analytics/projects/:projectId/trends</mark> — completion over time 

**5.** <mark>GET /analytics/projects/:projectId/dependencies</mark> — blocking metrics 

**6.** <mark>GET /analytics/projects/:projectId/risks</mark> — risk trend data 

Actually the OpenAPI already specifies 3 endpoints. Let me stick with those 3 primary + add the trends/dependencies/risks as extended endpoints. 

Hmm, but I should be careful — the OpenAPI spec (Artifact 4) is a source of truth. If I add more endpoints, that's an additive change. Let me add them as additive (like E-020 did for attachments). 

Let me finalize the endpoint design: 

- <mark>GET /analytics/projects/:projectId</mark> — main dashboard (includes FR-AN-01, 02, 03, 04, 06) 

- <mark>GET /analytics/projects/:projectId/workload</mark> — FR-AN-05 

- <mark>GET /analytics/projects/:projectId/overdue</mark> — FR-AN-02 detail (list view) 

- <mark>GET /analytics/projects/:projectId/trends</mark> — FR-AN-08 (additive, E-025) 

- <mark>GET /analytics/projects/:projectId/dependencies</mark> — FR-AN-09 (additive, E-025) 

- <mark>GET /analytics/projects/:projectId/risks</mark> — FR-AN-10 (additive, E-025) 

For FR-AN-07 cycle time: it goes into the main dashboard as an average, and per-task cycle time can be derived from <mark>completedAt - createdAt</mark> . 

Now let me think about the SQL queries. Most of these are aggregate queries on tasks, task_assignees, users, risk_assessments, task_dependencies. 

For performance, we should: 

- Use indexed columns (idx_tasks_project_status, idx_tasks_project_priority, etc.) 

- Use raw SQL where Prisma aggregates are awkward (e.g., conditional sums) 

Actually Prisma has <mark>_count</mark> , <mark>groupBy</mark> , and raw queries. Let me use <mark>prisma.task.groupBy</mark> for distributions and raw queries for the more complex aggregations. 

Let me draft the code: 

**TYPESCRIPT** // Main dashboard async projectSummary(projectId: string) { const [total, done, byStatus, byPriority] = await Promise.all([ prisma.task.count({ where: { projectId } }), prisma.task.count({ where: { projectId, status: 'DONE' } }), 

prisma.task.groupBy({ by: ['status'], where: { projectId }, _count: true }), 

- prisma.task.groupBy({ by: ['priority'], where: { projectId }, _count: true }) ]); 

const completionPercentage = total === 0 ? 0 : (done / total) * 100; 

DeepSeek Chat Export  |  Page 3 of 105 

// Overdue count const now = new Date(); const overdue = await prisma.task.count({ where: { projectId, status: { not: 'DONE' }, dueDate: { lt: now } } }); 

// Cycle time (average over DONE tasks with completedAt) const cycleTimeResult = await prisma.task.aggregate({ where: { projectId, status: 'DONE', completedAt: { not: null } }, _avg: { ... } // hmm can't average date diff directly in Prisma }); // Need raw for cycle time const cycleTimeRows = await prisma.$queryRaw<{ avg_hours: number }[]>` SELECT AVG(EXTRACT(EPOCH FROM (completed_at - created_at)) / 3600)::float AS avg_hours FROM tasks WHERE project_id = ${projectId}::uuid AND status = 'DONE' AND completed_at IS NOT NULL `; ... } 

OK let me now structure the whole artifact. This is going to be a substantial artifact. 

Let me also think about permission edge cases: 

- Should VIEWER see analytics? Yes per Artifact 22 matrix. 

- Should VIEWER see workload per member? The Artifact 22 matrix shows "View basic analytics" ✓* for Viewer. That's the basic analytics. FR-AN-05 "workload per member" — is that "basic analytics"? Looking at the SRS §4.11: 

- FR-AN-01 to FR-AN-06 are MVP 

- FR-AN-07 to FR-AN-10 are Extended 

So basic = FR-AN-01..06, extended = FR-AN-07..10. Viewer sees basic. 

But the Artifact 22 §2 doesn't have a separate permission for extended analytics. So we have a choice: 

**1.** Use ANALYTICS_VIEW_BASIC for both basic and extended 

**2.** Invent ANALYTICS_VIEW_ADVANCED (violates PM-01 — but this is a new permission, not a role-escalation) Hmm, this is a design decision. Let me check the SRS §2.7 phase apportioning: 

- FR-AN-01..06 → MVP 

- FR-AN-07..10 → Extended 

But that doesn't say anything about roles. 

Looking at Artifact 22 §2 more carefully, we only have <mark>ANALYTICS_VIEW_BASIC</mark> . The name says "BASIC" which implies there could be an advanced tier. But there isn't one defined. 

The cleanest approach: 

- Keep ANALYTICS_VIEW_BASIC as-is, use for ALL analytics endpoints 

- Document the decision as E-025 or E-026 

Actually wait — should I add a permission? PM-01 says "membership roles refine, never expand" — this is about project roles. Adding a new permission is about extending the RBAC matrix. That's a design decision. Given Artifact 22 §2 is the frozen matrix (CA-18), adding a permission would be a CA-18 amendment. 

For simplicity: use ANALYTICS_VIEW_BASIC for all endpoints. The "basic vs advanced" distinction in the SRS refers to phase apportioning (MVP vs Extended), not to authorization tiers. 

OK let me write the artifact now. 

Also — file structure. Since analytics is read-only and doesn't touch business state: 

DeepSeek Chat Export  |  Page 4 of 105 

- No audit service needed 

- No realtime publisher needed 

- Just repository + service + controller + routes + validation + types + mapper 

Let me be pragmatic: 

- <mark>analytics.repository.ts</mark> — pure SQL/prisma queries 

- <mark>analytics.service.ts</mark> — orchestrates queries, computes derived metrics 

- <mark>analytics.controller.ts</mark> — HTTP layer 

- <mark>analytics.routes.ts</mark> — routes 

- <mark>analytics.validation.ts</mark> — query/param schemas 

- <mark>analytics.types.ts</mark> — DTOs 

- <mark>analytics.mapper.ts</mark> — mostly a passthrough 

- <mark>analytics.formulas.ts</mark> — pure formula functions (testable) 

- <mark>index.ts</mark> 

Formulas module makes sense because FR-AN-01, 07, 08 involve non-trivial computations that should be unit-tested independently. 

Let me draft. 

For workload per member: 

For each user with at least one active task: activeTaskCount = count of tasks assigned to user where status != DONE estimatedActiveHours = sum of estimated_effort for active tasks configuredCapacityHours = user.configured_capacity_hours workloadRatio = estimatedActiveHours / capacity overdueCount = count of active tasks where due_date < now highPriorityActiveCount = count of active tasks where priority in (HIGH, CRITICAL) 

Workload severity thresholds (matching PIRAE CA-14): 

- ≤ 0.70 → Low 

- 0.71–0.90 → Medium 

- 0.91–1.20 → High 

- > 1.20 → Critical 

Hmm, should analytics use the same thresholds as PIRAE? Yes — they should be consistent. Otherwise users would see conflicting signals. Document as E-026. 

For completion trends: 

- Group by week (or day), count tasks created and completed per bucket 

- Last 12 weeks by default 

For cycle time: 

- Average completedAt - createdAt in hours for DONE tasks 

For dependency blocking: 

- Tasks with at least one open blocker (blocking task not DONE) 

- Count of such tasks 

- List of such tasks (top 20) 

For risk trends: 

- Group risk_assessments by week and risk_type 

- Count of open vs resolved 

Let me write it all out. 

I should keep the artifact concise but complete. Let me structure it similar to previous artifacts. 

For the response format, I'll use the standard <mark>{ success, data }</mark> envelope. 

Let me start. 

Actually one more consideration: performance. Analytics queries can be expensive on large datasets. For FYP scale (< 1000 tasks per project), this is fine. But I should: 

DeepSeek Chat Export  |  Page 5 of 105 

- Add sensible indexes (most already exist — idx_tasks_project_status, idx_tasks_project_priority, etc.) 

- Optionally cache results in Redis with short TTL (30s? 60s?) 

Should I add caching? Given Artifact 34 delivered Redis infrastructure, caching analytics for 30s would be reasonable. But it adds complexity. Let me skip caching for now and document as a follow-up. 

Now writing. 

For the completion trends bucketing, I'll use <mark>date_trunc('week', created_at)</mark> in Postgres. Prisma doesn't support this directly, so I'll use raw SQL. 

Similar for risk trends. 

Let me draft the code carefully. 

For validation: 

- <mark>projectId</mark> UUID 

- <mark>weeks</mark> for trends (1-52, default 12) 

- Standard pagination for list endpoints (overdue) 

For the main dashboard, the SRS lists: 

- FR-AN-01 completion % 

- FR-AN-02 overdue count 

- FR-AN-03 status distribution 

- FR-AN-04 priority distribution 

- FR-AN-06 based on stored data (validation, not a metric) 

- Optionally include cycle time avg 

For workload endpoint: 

- FR-AN-05 workload per member 

For overdue endpoint: 

- FR-AN-02 detail — list 

For trends endpoint: 

- FR-AN-08 completion trends 

For dependencies endpoint: 

- FR-AN-09 dependency blocking 

For risks endpoint: 

- FR-AN-10 risk trends 

Let me write. 

Actually for the main dashboard, I should include everything the SRS §4.11 says is "basic analytics" plus cycle time. Let me make the main endpoint comprehensive. 

I'll now write the artifact. 

For types, key DTOs: 

- <mark>ProjectAnalyticsDTO</mark> 

- <mark>WorkloadEntryDTO</mark> 

- <mark>OverdueTaskDTO</mark> 

- <mark>TrendBucketDTO</mark> 

- <mark>DependencyBlockingDTO</mark> 

- <mark>RiskTrendDTO</mark> 

Let me also think about the shape of the trend buckets: 

{ periodStart: ISO, periodEnd: ISO, createdCount: number, completedCount: number, cumulativeCompleted: number } 

DeepSeek Chat Export  |  Page 6 of 105 

For dependencies blocking: 

{ totalBlockedTasks: number, blockedTasks: [{ id, title, status, blockedBy: [...] }], averageBlockingDelayHours: number  // how long tasks have been blocked } 

Average blocking delay is tricky — need to compute for each blocked task: now - (time it became blocked). But task_dependencies doesn't have a "blocked_at" timestamp beyond created_at. So we can approximate: for a blocked task, the delay is now - dependency.created_at (the time the blocker relation was established). Not perfect, but documented. 

Actually simpler: for each blocked task, look at the oldest blocker's created_at and use that. Or use the task's own created_at. 

Hmm, let me simplify: just report the count and the list. Skip average blocking delay (or compute it as the age of the dependency). 

OK writing now. 

For risk trends: 

- { 

buckets: [{ periodStart, WORKLOAD, DELAY, DEPENDENCY, PRIORITY, total }], currentOpenBySeverity: { Low, Medium, High, Critical }, currentOpenByType: { WORKLOAD, DELAY, DEPENDENCY, PRIORITY } 

} 

Alright, let me write the whole artifact. I'll be complete but efficient. 

Actually — let me reconsider whether to include all endpoints. The OpenAPI (Artifact 4) has exactly 3 analytics endpoints: 

**1.** <mark>GET /analytics/projects/{projectId}</mark> 

**2.** <mark>GET /analytics/projects/{projectId}/workload</mark> 

**3.** <mark>GET /analytics/projects/{projectId}/overdue</mark> 

But FR-AN-08 (trends), FR-AN-09 (dependencies), FR-AN-10 (risks) need endpoints. Options: 

a. Add them as separate endpoints (additive, E-025) 

b. Bundle them into the main dashboard 

c. Exclude and mark as deferred 

Given the SRS lists them as requirements and CA-18 says don't invent permissions (but doesn't say don't invent endpoints), I'll go with (a) — additive endpoints documented as E-025. 

Actually, re-reading FR-AN-08/09/10 carefully: 

- FR-AN-08: "System shall calculate completion trends" — could go into the main dashboard as a nested object 

- FR-AN-09: "System shall calculate dependency-related blocking" — could go into the main dashboard 

- FR-AN-10: "System shall calculate project risk trends" — a separate concern 

I'll go with a hybrid: 

- Main dashboard includes everything (completion, overdue, status dist, priority dist, cycle time, dependency blocking summary, risk trend summary) 

- Separate endpoints exist for drill-down (workload, overdue-list) 

- Trends endpoints are separate for the completion-over-time chart 

Endpoints: 

**1.** <mark>GET /analytics/projects/:projectId</mark> — comprehensive dashboard 

**2.** <mark>GET /analytics/projects/:projectId/workload</mark> — per-member 

**3.** <mark>GET /analytics/projects/:projectId/overdue</mark> — overdue list (paginated) 

**4.** <mark>GET /analytics/projects/:projectId/trends</mark> — time-series (additive) 

DeepSeek Chat Export  |  Page 7 of 105 

**5.** <mark>GET /analytics/projects/:projectId/dependencies</mark> — dependency blocking detail (additive) 

**6.** <mark>GET /analytics/projects/:projectId/risks</mark> — risk trends (additive) 

OK, writing now. Let me be efficient with tokens — the artifact should be substantial but not overly verbose in comments. 

## ARTIFACT 38 — Analytics Module (Sprint 11 Backend) 

##### **Document ID:** <mark>MOD-ANALYTICS-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.11 (FR-AN-01..10) · §2.7 (phase apportioning) · §6.2 (data model) · v2 Baseline §13 (analytics formulas) · **CA-01** (status enum) · **CA-09** (priority enum) · **CA-14** (workload thresholds) · **CA-18** (RBAC) · **ERRATA-001 §8 + E-008 + E-011..E-024** · **PM-01..PM-06** 

**Scope:** Read-only aggregation module — project summary, workload, overdue, completion trends, dependency blocking, risk trends 

**Status:** READY TO COMMIT 

### 0. Authority Statement 

##### **Verbatim SRS v2.0 §4.11 references:** 

|Source|Quote|
|---|---|
|**FR-AN-01**|_"System shall calculate project completion percentage."_|
|**FR-AN-02**|_"System shall count overdue tasks."_|
|**FR-AN-03**|_"System shall provide task status distribution."_|
|**FR-AN-04**|_"System shall provide priority distribution."_|
|**FR-AN-05**|_"System shall provide workload per member."_|
|**FR-AN-06**|_"System shall base analytics on actual stored data."_|
|**FR-AN-07**|_"System shall calculate cycle time where feasible."_|
|**FR-AN-08**|_"System shall calculate completion trends."_|
|**FR-AN-09**|_"System shall calculate dependency-related blocking."_|
|**FR-AN-10**|_"System shall calculate project risk trends."_|



##### **v2 Baseline §13 canonical formulas (verbatim):** 

|Metric|Formula|
|---|---|
|Completion percentage|completed_tasks / total_tasks × 100|
|Overdue tasks|due_date < current_time AND status != DONE|
|Status distribution|TODO / IN_PROGRESS / DONEcounts|
|Priority distribution|LOW / MEDIUM / HIGH / CRITICALcounts|
|Workload ratio|estimated_active_hours / configured_capacity_hours|



**Binding rules:** 

DeepSeek Chat Export  |  Page 8 of 105 

|Rule|Applied|
|---|---|
|**CA-01**|Status enum frozen to<br>TODO/<br>IN_PROGRESS/<br>DONE|
|**CA-09**|Priority enum frozen to<br>LOW/<br>MEDIUM/<br>HIGH/<br>CRITICAL|
|**CA-14**|Workload thresholds (4-level) reused for consistency with PIRAE|
|**CA-18**|Uses<br>ANALYTICS_VIEW_BASICfrom Artifact 22 §2 — no new permission invented|
|**PM-01**|Project role refines, never expands, the global grant|
|**PM-02**|Middleware-first — one<br>requirePermission(...)per route|
|**PM-05**|Negative regression tests for cross-project access|
|**PM-06**|Errata E-025..E-027 recorded in §21|



##### **Architectural distinctness (recorded as E-025):** 

Analytics is **read-only** . It does not mutate any state, so: 

- No audit trail written (CA-12 does not apply — nothing to audit) 

- No realtime events (CA-07 has no analytics event) 

- No transactions needed (pure reads) 

- No service-level authorization fallback (PM-02 strictly satisfied) 

### 1. Traceability 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S11-01 Project<br>summary|FR-<br>AN-01..0<br>4, 06|UC-<br>14|TS-<br>AN-01..<br>05|GET /analytics/projects/:projectId|
|S11-02<br>Workload per<br>member|FR-<br>AN-05|UC-<br>14|TS-<br>AN-06|GET /analytics/projects/:projectId/workload|
|S11-03 Overdue<br>list|FR-<br>AN-02|UC-<br>14|TS-<br>AN-07|GET /analytics/projects/:projectId/overdue|
|S11-04 Cycle<br>time|FR-<br>AN-07|UC-<br>14|TS-<br>AN-08|(in summary)|
|S11-05<br>Completion<br>trends|FR-<br>AN-08|UC-<br>14|TS-<br>AN-09|GET /analytics/projects/:projectId/trends(E-025)|
|S11-06<br>Dependency<br>blocking|FR-<br>AN-09|UC-<br>14|TS-<br>AN-10|GET /analytics/projects/:projectId/dependencies<br>(E-025)|
|S11-07 Risk<br>trends|FR-<br>AN-10|UC-<br>14|TS-<br>AN-11|GET /analytics/projects/:projectId/risks(E-025)|
|S11-08 Frontend|—|—|—|—|



DeepSeek Chat Export  |  Page 9 of 105 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|(next artifact)|||||



### 2. Permission & Scope 

**Permission:** <mark>ANALYTICS_VIEW_BASIC</mark> (Artifact 22 §2). 

|Role|Global grant|Notes|
|---|---|---|
|Administrator|✓|bypasses project-scope|
|Project Manager|✓|needs project membership (not project role)|
|Team Member|✓|needs project membership|
|Viewer|✓|needs project membership|



**Project membership is enforced separately** by passing <mark>{ projectIdParam: 'projectId' }</mark> to <mark>requirePermission</mark> . The middleware invokes <mark>membershipService.getProjectContext</mark> , which throws <mark>AUTHZ_NOT_PROJECT_MEMBER</mark> if the actor is not a member (or is an Admin). 

**Not covered by `PROJECT_SCOPED_PERMISSIONS`** (Artifact 22 §2 + E-008): all four roles can view analytics in a project they belong to, regardless of their project role. A <mark>Viewer</mark> project role is sufficient. 

**Rationale:** SRS §4.11 lists analytics as a read-only monitoring concern; restricting it by project role would break the Viewer use case ("view progress, analytics") documented in v2 Baseline §2.4. 

### 3. File Layout 

backend/src/modules/analytics/ 

- ├── analytics.controller.ts ├── analytics.service.ts 

- ├── analytics.repository.ts 

- ├── analytics.routes.ts 

- ├── analytics.validation.ts 

- ├── analytics.types.ts 

- ├── analytics.mapper.ts 

- ├── analytics.formulas.ts            # pure functions (unit-testable) └── index.ts 

**No** audit, **no** realtime, **no** transactions, **no** middleware resolvers (projectId is already a URL param). 

### 4. Types 

**File:** <mark>backend/src/modules/analytics/analytics.types.ts</mark> 

**TYPESCRIPT** 

import type { Priority, TaskStatus } from '@prisma/client'; /* -------------------------------------------------------------------------- */ /* FR-AN-01..04, 06 — Project summary                                         */ 

DeepSeek Chat Export  |  Page 10 of 105 

/* -------------------------------------------------------------------------- */ export interface StatusDistribution { TODO: number; IN_PROGRESS: number; DONE: number; } export interface PriorityDistribution { LOW: number; MEDIUM: number; HIGH: number; CRITICAL: number; } export interface CycleTimeSummary { /** Number of DONE tasks that had a completed_at timestamp. */ sampleSize: number; /** Average cycle time in hours (null if sampleSize === 0). */ averageHours: number | null; /** Median cycle time in hours (null if sampleSize === 0). */ medianHours: number | null; } export interface DependencyBlockingSummary { /** Number of tasks with at least one open blocker. */ blockedTaskCount: number; /** Total number of open blocker edges for this project. */ openBlockerEdgeCount: number; /** Average age (hours) of open dependency edges — how long they have been open. */ averageOpenEdgeAgeHours: number | null; } export interface RiskSummary { totalOpen: number; totalResolved: number; openBySeverity: { Low: number; Medium: number; High: number; Critical: number; }; openByType: { WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; }; } export interface ProjectAnalyticsDTO { projectId: string; 

DeepSeek Chat Export  |  Page 11 of 105 

generatedAt: string; /* FR-AN-01 */ completionPercentage: number; totalTasks: number; completedTasks: number; /* FR-AN-02 */ overdueTasks: number; /* FR-AN-03 */ statusDistribution: StatusDistribution; /* FR-AN-04 */ priorityDistribution: PriorityDistribution; /* FR-AN-07 */ cycleTime: CycleTimeSummary; /* FR-AN-09 (summary — detail at /dependencies) */ dependencyBlocking: DependencyBlockingSummary; /* FR-AN-10 (summary — detail at /risks) */ riskSummary: RiskSummary; } /* -------------------------------------------------------------------------- */ /* FR-AN-05 — Workload per member                                             */ /* -------------------------------------------------------------------------- */ export type WorkloadSeverity = 'Low' | 'Medium' | 'High' | 'Critical'; export interface WorkloadEntryDTO { userId: string; fullName: string; email: string; configuredCapacityHours: number; /** Tasks assigned to this user with status != DONE. */ activeTaskCount: number; /** Sum of estimated_effort for active tasks. */ estimatedActiveHours: number; /** Sum of estimated_effort for DONE tasks (contextual). */ estimatedCompletedHours: number; /** Active tasks past their due date. */ overdueCount: number; /** Active tasks with priority  {HIGH, CRITICAL}. */∈ highPriorityActiveCount: number; /** workload_ratio = estimatedActiveHours / configuredCapacityHours. */ workloadRatio: number; /** CA-14 4-level classification. */ severity: WorkloadSeverity; } 

DeepSeek Chat Export  |  Page 12 of 105 

/* -------------------------------------------------------------------------- */ /* FR-AN-02 detail — Overdue list                                             */ /* -------------------------------------------------------------------------- */ export interface OverdueTaskDTO { id: string; title: string; status: TaskStatus; priority: Priority; dueDate: string; /** Whole days past due (positive). */ daysOverdue: number; assigneeIds: string[]; } /* -------------------------------------------------------------------------- */ /* FR-AN-08 — Completion trends                                               */ /* -------------------------------------------------------------------------- */ export interface TrendBucketDTO { /** ISO-8601 UTC at the start of the week. */ periodStart: string; /** ISO-8601 UTC at the end of the week. */ periodEnd: string; /** Tasks whose created_at falls in [periodStart, periodEnd). */ createdCount: number; /** Tasks whose completed_at falls in [periodStart, periodEnd). */ completedCount: number; /** Cumulative DONE count at periodEnd. */ cumulativeCompleted: number; } export interface TrendsDTO { projectId: string; /** Weeks back from now (inclusive of the current partial week). */ weeks: number; buckets: TrendBucketDTO[]; } /* -------------------------------------------------------------------------- */ /* FR-AN-09 detail — Dependency blocking                                      */ /* -------------------------------------------------------------------------- */ export interface BlockedTaskDTO { taskId: string; taskTitle: string; taskStatus: TaskStatus; /** Blockers that are not yet DONE. */ openBlockers: Array<{ taskId: string; title: string; status: TaskStatus; 

DeepSeek Chat Export  |  Page 13 of 105 

/** Hours since the dependency edge was created. */ ageHours: number; }>; } export interface DependenciesAnalyticsDTO { projectId: string; blockedTaskCount: number; openBlockerEdgeCount: number; averageOpenEdgeAgeHours: number | null; /** Top N blocked tasks, sorted by number of open blockers desc. */ blockedTasks: BlockedTaskDTO[]; } /* -------------------------------------------------------------------------- */ /* FR-AN-10 detail — Risk trends                                              */ /* -------------------------------------------------------------------------- */ export interface RiskTrendBucketDTO { periodStart: string; periodEnd: string; WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; total: number; } export interface RiskTrendsDTO { projectId: string; weeks: number; buckets: RiskTrendBucketDTO[]; currentOpenBySeverity: { Low: number; Medium: number; High: number; Critical: number; }; currentOpenByType: { WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; }; } /* -------------------------------------------------------------------------- */ /* Service context — read-only, no audit trail                                */ /* -------------------------------------------------------------------------- */ export interface ServiceContext { actorId: string; 

DeepSeek Chat Export  |  Page 14 of 105 

correlationId: string; } 

### 5. Formulas (pure, unit-testable) 

**File:** <mark>backend/src/modules/analytics/analytics.formulas.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Analytics formulas — pure functions. * ---------------------------------------------------------------------------* Extracted so they can be unit-tested without a database. * Traces to v2 Baseline §13 (canonical formulas) and CA-14 (workload levels). * ==========================================================================*/ 

import type { WorkloadSeverity } from './analytics.types.js'; /* -------------------------------------------------------------------------- */ /* FR-AN-01 — completion percentage                                           */ /* -------------------------------------------------------------------------- */ export function completionPercentage(total: number, completed: number): number { if (total <= 0) return 0; const pct = (completed / total) * 100; // Round to 2 decimals — stable JSON output, adequate precision. return Math.round(pct * 100) / 100; } /* -------------------------------------------------------------------------- */ /* FR-AN-07 — cycle time                                                      */ /* -------------------------------------------------------------------------- */ 

/** − * Cycle time = completed_at created_at, in hours. * Only DONE tasks with a completed_at timestamp are eligible. */ export function cycleTimeHours(createdAt: Date, completedAt: Date): number { const ms = completedAt.getTime() - createdAt.getTime(); return Math.max(0, ms / 3_600_000); } export function averageHours(samples: number[]): number | null { if (samples.length === 0) return null; const sum = samples.reduce((acc, x) => acc + x, 0); return Math.round((sum / samples.length) * 100) / 100; } export function medianHours(samples: number[]): number | null { if (samples.length === 0) return null; const sorted = [...samples].sort((a, b) => a - b); const mid = Math.floor(sorted.length / 2); 

DeepSeek Chat Export  |  Page 15 of 105 

const value = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!; return Math.round(value * 100) / 100; } /* -------------------------------------------------------------------------- */ /* FR-AN-05 — workload severity (CA-14 — 4 levels)                            */ /* -------------------------------------------------------------------------- */ /** * Workload severity from ratio. Identical thresholds to PIRAE (CA-14) so the * dashboard and the risk engine never disagree. */ export function workloadSeverity(ratio: number): WorkloadSeverity { if (ratio <= 0.70) return 'Low'; if (ratio <= 0.90) return 'Medium'; if (ratio <= 1.20) return 'High'; return 'Critical'; } export function workloadRatio( estimatedActiveHours: number, configuredCapacityHours: number ): number { if (configuredCapacityHours <= 0) return 0; return Math.round((estimatedActiveHours / configuredCapacityHours) * 100) / 100; } /* -------------------------------------------------------------------------- */ /* FR-AN-02 — overdue days                                                    */ /* -------------------------------------------------------------------------- */ export function daysOverdue(dueDate: Date, now: Date): number { const ms = now.getTime() - dueDate.getTime(); if (ms <= 0) return 0; return Math.floor(ms / 86_400_000); } 

### 6. Validation 

**File:** <mark>backend/src/modules/analytics/analytics.validation.ts</mark> 

**TYPESCRIPT** import { z } from 'zod'; export const projectIdParamSchema = z.object({ projectId: z.string().uuid('Invalid project ID') }); 

DeepSeek Chat Export  |  Page 16 of 105 

export const overdueQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }); export const trendsQuerySchema = z.object({ /** Number of weeks back from now. 1–52, default 12. */ weeks: z.coerce.number().int().min(1).max(52).default(12) }); export const dependenciesQuerySchema = z.object({ /** Max number of blocked tasks returned in the detail list. */ limit: z.coerce.number().int().min(1).max(100).default(20) }); export const riskTrendsQuerySchema = z.object({ weeks: z.coerce.number().int().min(1).max(52).default(12) }); 

### 7. Repository 

**File:** <mark>backend/src/modules/analytics/analytics.repository.ts</mark> **TYPESCRIPT** import type { Prisma, Priority, TaskStatus } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; /* -------------------------------------------------------------------------- */ /* FR-AN-01, 02, 03, 04, 06 — status + priority aggregates                    */ /* -------------------------------------------------------------------------- */ export interface StatusCountRow { status: TaskStatus; count: number; } export interface PriorityCountRow { priority: Priority; count: number; } export const analyticsRepository = { /** Project existence guard — 404 before any aggregation. */ async projectExists(projectId: string): Promise<boolean> { const n = await prisma.project.count({ where: { id: projectId } }); return n > 0; }, /* ---------------------------------------------------------------------- */ /* FR-AN-03 / FR-AN-04 — distributions                                    */ /* ---------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 17 of 105 

async statusDistribution(projectId: string): Promise<StatusCountRow[]> { const rows = await prisma.task.groupBy({ by: ['status'], where: { projectId }, _count: { _all: true } }); return rows.map((r) => ({ status: r.status, count: r._count._all })); }, async priorityDistribution(projectId: string): Promise<PriorityCountRow[]> { const rows = await prisma.task.groupBy({ by: ['priority'], where: { projectId }, _count: { _all: true } }); return rows.map((r) => ({ priority: r.priority, count: r._count._all })); }, /* ---------------------------------------------------------------------- */ /* FR-AN-01 — completion                                                  */ /* ---------------------------------------------------------------------- */ async taskCountsByStatus( projectId: string ): Promise<{ total: number; done: number }> { const [total, done] = await Promise.all([ prisma.task.count({ where: { projectId } }), prisma.task.count({ where: { projectId, status: 'DONE' } }) ]); return { total, done }; }, /* ---------------------------------------------------------------------- */ /* FR-AN-02 — overdue count (aggregate)                                   */ /* ---------------------------------------------------------------------- */ async overdueCount(projectId: string, now: Date): Promise<number> { return prisma.task.count({ where: { projectId, status: { not: 'DONE' }, dueDate: { lt: now } } }); }, /* ---------------------------------------------------------------------- */ /* FR-AN-07 — cycle time                                                  */ /* ---------------------------------------------------------------------- */ /** * Fetch (created_at, completed_at) pairs for DONE tasks with a completed_at. * Raw query because Prisma does not expose EXTRACT / interval arithmetic. * Indexed via idx_tasks_project_status (project_id, status). */ 

DeepSeek Chat Export  |  Page 18 of 105 

async cycleTimePairs( projectId: string ): Promise<Array<{ createdAt: Date; completedAt: Date }>> { const rows = await prisma.$queryRaw< Array<{ created_at: Date; completed_at: Date }> >` SELECT created_at, completed_at FROM tasks WHERE project_id = ${projectId}::uuid AND status = 'DONE' AND completed_at IS NOT NULL `; return rows.map((r) => ({ createdAt: r.created_at, completedAt: r.completed_at })); }, /* ---------------------------------------------------------------------- */ /* FR-AN-05 — workload per member                                         */ /* ---------------------------------------------------------------------- */ /** * Returns one row per user who is assigned to at least one task in this * project. Uses raw SQL because the aggregation spans task_assignees, * tasks, and users with conditional sums. */ async workloadRows(projectId: string, now: Date): Promise< Array<{ userId: string; fullName: string; email: string; configuredCapacityHours: number; activeTaskCount: number; estimatedActiveHours: number; estimatedCompletedHours: number; overdueCount: number; highPriorityActiveCount: number; }> > { const rows = await prisma.$queryRaw< Array<{ user_id: string; full_name: string; email: string; configured_capacity_hours: number; active_task_count: bigint; estimated_active_hours: string | null; estimated_completed_hours: string | null; overdue_count: bigint; high_priority_active_count: bigint; }> >` SELECT u.id                                        AS user_id, 

DeepSeek Chat Export  |  Page 19 of 105 

u.full_name                                 AS full_name, u.email                                     AS email, u.configured_capacity_hours                 AS configured_capacity_hours, COUNT(t.id) FILTER (WHERE t.status <> 'DONE')::bigint           AS active_task_count, COALESCE(SUM(t.estimated_effort) FILTER (WHERE t.status <> 'DONE'), 0)::text AS estimated_active_hours, COALESCE(SUM(t.estimated_effort) FILTER (WHERE t.status = 'DONE'), 0)::text  AS estimated_completed_hours, COUNT(t.id) FILTER ( WHERE t.status <> 'DONE' AND t.due_date IS NOT NULL AND t.due_date < ${now} )::bigint                                   AS overdue_count, COUNT(t.id) FILTER ( WHERE t.status <> 'DONE' AND t.priority IN ('HIGH','CRITICAL') )::bigint                                   AS high_priority_active_count FROM users u INNER JOIN task_assignees ta ON ta.user_id = u.id INNER JOIN tasks t ON t.id = ta.task_id WHERE t.project_id = ${projectId}::uuid AND u.is_active = true GROUP BY u.id, u.full_name, u.email, u.configured_capacity_hours ORDER BY active_task_count DESC, u.full_name ASC `; return rows.map((r) => ({ userId: r.user_id, fullName: r.full_name, email: r.email, configuredCapacityHours: r.configured_capacity_hours, activeTaskCount: Number(r.active_task_count), estimatedActiveHours: Number(r.estimated_active_hours ?? '0'), estimatedCompletedHours: Number(r.estimated_completed_hours ?? '0'), overdueCount: Number(r.overdue_count), highPriorityActiveCount: Number(r.high_priority_active_count) })); }, /* ---------------------------------------------------------------------- */ /* FR-AN-02 detail — overdue tasks (paginated)                            */ /* ---------------------------------------------------------------------- */ async overdueTasks( projectId: string, now: Date, skip: number, take: number ): Promise< Array<{ id: string; title: string; status: TaskStatus; priority: Priority; dueDate: Date; 

DeepSeek Chat Export  |  Page 20 of 105 

assignees: Array<{ userId: string }>; }> > { const rows = await prisma.task.findMany({ where: { projectId, status: { not: 'DONE' }, dueDate: { lt: now } }, orderBy: [{ dueDate: 'asc' }], skip, take, select: { id: true, title: true, status: true, priority: true, dueDate: true, assignees: { select: { userId: true } } } }); return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, priority: r.priority, dueDate: r.dueDate!, assignees: r.assignees })); }, overdueTasksCount(projectId: string, now: Date): Promise<number> { return prisma.task.count({ where: { projectId, status: { not: 'DONE' }, dueDate: { lt: now } } }); }, /* ---------------------------------------------------------------------- */ /* FR-AN-08 — completion trends (weekly buckets)                          */ /* ---------------------------------------------------------------------- */ async completionTrends( projectId: string, weeks: number ): Promise< Array<{ periodStart: Date; periodEnd: Date; createdCount: number; completedCount: number; }> > { const rows = await prisma.$queryRaw< Array<{ period_start: Date; period_end: Date; 

DeepSeek Chat Export  |  Page 21 of 105 

created_count: bigint; completed_count: bigint; }> >` WITH buckets AS ( SELECT generate_series( date_trunc('week', now()) - (${weeks - 1} || ' weeks')::interval, date_trunc('week', now()), '1 week'::interval ) AS period_start ) SELECT b.period_start                                              AS period_start, b.period_start + '1 week'::interval                         AS period_end, COUNT(t.id) FILTER ( WHERE t.created_at >= b.period_start AND t.created_at < b.period_start + '1 week'::interval )::bigint                                                   AS created_count, COUNT(t.id) FILTER ( WHERE t.completed_at >= b.period_start AND t.completed_at < b.period_start + '1 week'::interval )::bigint                                                   AS completed_count FROM buckets b LEFT JOIN tasks t ON t.project_id = ${projectId}::uuid GROUP BY b.period_start ORDER BY b.period_start ASC `; return rows.map((r) => ({ periodStart: r.period_start, periodEnd: r.period_end, createdCount: Number(r.created_count), completedCount: Number(r.completed_count) })); }, /** Cumulative DONE count at a given instant. */ completedCountUpTo(projectId: string, upTo: Date): Promise<number> { return prisma.task.count({ where: { projectId, status: 'DONE', completedAt: { lte: upTo, not: null } } }); }, /* ---------------------------------------------------------------------- */ /* FR-AN-09 — dependency blocking                                         */ /* ---------------------------------------------------------------------- */ async dependencyBlockingSummary(projectId: string): Promise<{ blockedTaskCount: number; 

DeepSeek Chat Export  |  Page 22 of 105 

openBlockerEdgeCount: number; averageOpenEdgeAgeHours: number | null; }> { const rows = await prisma.$queryRaw< Array<{ blocked_task_count: bigint; open_edge_count: bigint; average_age_hours: number | null; }> >` SELECT COUNT(DISTINCT blocked.id)::bigint                       AS blocked_task_count, COUNT(*)::bigint                                         AS open_edge_count, AVG(EXTRACT(EPOCH FROM (now() - dep.created_at)) / 3600.0)::float8 AS average_age_hours FROM task_dependencies dep INNER JOIN tasks blocked ON blocked.id = dep.blocked_task_id INNER JOIN tasks blocking ON blocking.id = dep.blocking_task_id WHERE blocked.project_id = ${projectId}::uuid AND blocking.status <> 'DONE' `; const r = rows[0]; if (!r) return { blockedTaskCount: 0, openBlockerEdgeCount: 0, averageOpenEdgeAgeHours: null }; return { blockedTaskCount: Number(r.blocked_task_count), openBlockerEdgeCount: Number(r.open_edge_count), averageOpenEdgeAgeHours: r.average_age_hours === null ? null : Math.round(r.average_age_hours * 100) / 100 }; }, async blockedTasksDetail( projectId: string, limit: number ): Promise< Array<{ taskId: string; taskTitle: string; taskStatus: TaskStatus; openBlockers: Array<{ taskId: string; title: string; status: TaskStatus; ageHours: number; }>; }> > { const rows = await prisma.$queryRaw< Array<{ task_id: string; task_title: string; 

DeepSeek Chat Export  |  Page 23 of 105 

task_status: TaskStatus; blocker_id: string; blocker_title: string; blocker_status: TaskStatus; age_hours: number; }> >` SELECT blocked.id                                              AS task_id, blocked.title                                           AS task_title, blocked.status                                          AS task_status, blocking.id                                             AS blocker_id, blocking.title                                          AS blocker_title, blocking.status                                         AS blocker_status, EXTRACT(EPOCH FROM (now() - dep.created_at)) / 3600.0   AS age_hours FROM task_dependencies dep INNER JOIN tasks blocked ON blocked.id = dep.blocked_task_id INNER JOIN tasks blocking ON blocking.id = dep.blocking_task_id WHERE blocked.project_id = ${projectId}::uuid AND blocking.status <> 'DONE' ORDER BY blocked.id, dep.created_at ASC `; // Group by blocked task, preserve insertion order, cap to top N by blocker count. const byTask = new Map< string, { taskId: string; taskTitle: string; taskStatus: TaskStatus; openBlockers: Array<{ taskId: string; title: string; status: TaskStatus; ageHours: number; }>; } >(); for (const r of rows) { const bucket = byTask.get(r.task_id) ?? { taskId: r.task_id, taskTitle: r.task_title, taskStatus: r.task_status, openBlockers: [] }; bucket.openBlockers.push({ taskId: r.blocker_id, title: r.blocker_title, status: r.blocker_status, ageHours: Math.round(r.age_hours * 100) / 100 

DeepSeek Chat Export  |  Page 24 of 105 

}); byTask.set(r.task_id, bucket); } return Array.from(byTask.values()) .sort((a, b) => b.openBlockers.length - a.openBlockers.length) .slice(0, limit); }, /* ---------------------------------------------------------------------- */ /* FR-AN-10 — risk trends                                                 */ /* ---------------------------------------------------------------------- */ async riskTrends( projectId: string, weeks: number ): Promise< Array<{ periodStart: Date; periodEnd: Date; WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; }> > { const rows = await prisma.$queryRaw< Array<{ period_start: Date; period_end: Date; workload: bigint; delay: bigint; dependency: bigint; priority: bigint; }> >` WITH buckets AS ( SELECT generate_series( date_trunc('week', now()) - (${weeks - 1} || ' weeks')::interval, date_trunc('week', now()), '1 week'::interval ) AS period_start ) SELECT b.period_start                                              AS period_start, b.period_start + '1 week'::interval                         AS period_end, COUNT(r.id) FILTER (WHERE r.risk_type = 'WORKLOAD')::bigint   AS workload, COUNT(r.id) FILTER (WHERE r.risk_type = 'DELAY')::bigint      AS delay, COUNT(r.id) FILTER (WHERE r.risk_type = 'DEPENDENCY')::bigint AS dependency, COUNT(r.id) FILTER (WHERE r.risk_type = 'PRIORITY')::bigint   AS priority FROM buckets b 

DeepSeek Chat Export  |  Page 25 of 105 

LEFT JOIN risk_assessments r ON r.project_id = ${projectId}::uuid AND r.generated_at >= b.period_start AND r.generated_at < b.period_start + '1 week'::interval GROUP BY b.period_start ORDER BY b.period_start ASC `; return rows.map((r) => ({ periodStart: r.period_start, periodEnd: r.period_end, WORKLOAD: Number(r.workload), DELAY: Number(r.delay), DEPENDENCY: Number(r.dependency), PRIORITY: Number(r.priority) })); }, /** Current open/resolved counts and per-severity/per-type breakdown. */ async riskCurrentBreakdown(projectId: string): Promise<{ totalOpen: number; totalResolved: number; openBySeverity: { Low: number; Medium: number; High: number; Critical: number }; openByType: { WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number }; }> { const [open, resolved] = await Promise.all([ prisma.riskAssessment.count({ where: { projectId, status: 'Open' } }), prisma.riskAssessment.count({ where: { projectId, status: 'Resolved' } }) ]); const sevRows = await prisma.riskAssessment.groupBy({ by: ['severity'], where: { projectId, status: 'Open' }, _count: { _all: true } }); const typeRows = await prisma.riskAssessment.groupBy({ by: ['riskType'], where: { projectId, status: 'Open' }, _count: { _all: true } }); const openBySeverity = { Low: 0, Medium: 0, High: 0, Critical: 0 }; for (const r of sevRows) { openBySeverity[r.severity as keyof typeof openBySeverity] = r._count._all; } const openByType = { WORKLOAD: 0, DELAY: 0, DEPENDENCY: 0, PRIORITY: 0 }; for (const r of typeRows) { openByType[r.riskType as keyof typeof openByType] = r._count._all; } return { totalOpen: open, totalResolved: resolved, openBySeverity, openByType }; } 

DeepSeek Chat Export  |  Page 26 of 105 

} as const; export type AnalyticsRepository = typeof analyticsRepository; export type { Prisma }; 

8. Mapper **File:** <mark>backend/src/modules/analytics/analytics.mapper.ts</mark> **TYPESCRIPT** import type { Priority, TaskStatus } from '@prisma/client'; import type { OverdueTaskDTO, StatusDistribution, PriorityDistribution } from './analytics.types.js'; import { daysOverdue } from './analytics.formulas.js'; export function toStatusDistribution( rows: Array<{ status: TaskStatus; count: number }> ): StatusDistribution { const out: StatusDistribution = { TODO: 0, IN_PROGRESS: 0, DONE: 0 }; for (const r of rows) out[r.status] = r.count; return out; } export function toPriorityDistribution( rows: Array<{ priority: Priority; count: number }> ): PriorityDistribution { const out: PriorityDistribution = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 }; for (const r of rows) out[r.priority] = r.count; return out; } export function toOverdueTaskDTO( row: { id: string; title: string; status: TaskStatus; priority: Priority; dueDate: Date; assignees: Array<{ userId: string }>; }, now: Date ): OverdueTaskDTO { return { id: row.id, title: row.title, status: row.status, priority: row.priority, dueDate: row.dueDate.toISOString(), 

DeepSeek Chat Export  |  Page 27 of 105 

daysOverdue: daysOverdue(row.dueDate, now), assigneeIds: row.assignees.map((a) => a.userId) }; } 

### 9. Service 

**File:** <mark>backend/src/modules/analytics/analytics.service.ts</mark> 

|**TYPESCRIPT**|
|---|
|import { NotFoundError } from '@core/errors/AppError.js';|
|import { ErrorCode } from '@core/errors/codes.js';|
|import { analyticsRepository } from './analytics.repository.js';|
|import {|
|toOverdueTaskDTO,|
|toPriorityDistribution,|
|toStatusDistribution|
|} from './analytics.mapper.js';|
|import {|
|averageHours,|
|completionPercentage,|
|cycleTimeHours,<br>medianHours,|
|workloadRatio,|
|workloadSeverity|
|} from './analytics.formulas.js';|
|import type {|
|DependenciesAnalyticsDTO,|
|OverdueTaskDTO,|
|ProjectAnalyticsDTO,|
|RiskTrendsDTO,|
|ServiceContext,|
|TrendsDTO,|
|WorkloadEntryDTO|
|} from './analytics.types.js';|
|/* ============================================================================<br>* AUTHORIZATION STATEMENT|
|* ----------------------------------------------------------------------------|
|* Routes enforce access via:<br>*   authenticate<br>requirePermission(ANALYTICS_VIEW_BASIC, { projectIdParam })<br>→<br>*|
|* The middleware resolves project membership (any role) and applies the RBAC<br>* matrix. Every route is read-only.<br>*|
|* The service does NOT perform authorization (PM-02).|
|* The service does NOT write audit (no mutation).|
|* The service does NOT emit events (CA-07 has no analytics event).<br>* ==========================================================================*/|
|async function assertProject(projectId: string): Promise<void> {|



DeepSeek Chat Export  |  Page 28 of 105 

const exists = await analyticsRepository.projectExists(projectId); if (!exists) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); } export const analyticsService = { /* ---------------------------------------------------------------------- */ /* FR-AN-01..04, 06, 07, 09, 10 — project summary                         */ /* ---------------------------------------------------------------------- */ async projectSummary(projectId: string): Promise<ProjectAnalyticsDTO> { await assertProject(projectId); const now = new Date(); const [ counts, overdue, statusRows, priorityRows, cycleRows, dependencyBlocking, riskBreakdown ] = await Promise.all([ analyticsRepository.taskCountsByStatus(projectId), analyticsRepository.overdueCount(projectId, now), analyticsRepository.statusDistribution(projectId), analyticsRepository.priorityDistribution(projectId), analyticsRepository.cycleTimePairs(projectId), analyticsRepository.dependencyBlockingSummary(projectId), analyticsRepository.riskCurrentBreakdown(projectId) ]); const samples = cycleRows.map((r) => cycleTimeHours(r.createdAt, r.completedAt) ); return { projectId, generatedAt: now.toISOString(), completionPercentage: completionPercentage(counts.total, counts.done), totalTasks: counts.total, completedTasks: counts.done, overdueTasks: overdue, statusDistribution: toStatusDistribution(statusRows), priorityDistribution: toPriorityDistribution(priorityRows), cycleTime: { sampleSize: samples.length, averageHours: averageHours(samples), medianHours: medianHours(samples) }, dependencyBlocking, riskSummary: { totalOpen: riskBreakdown.totalOpen, totalResolved: riskBreakdown.totalResolved, 

DeepSeek Chat Export  |  Page 29 of 105 

openBySeverity: riskBreakdown.openBySeverity, openByType: riskBreakdown.openByType } }; }, /* ---------------------------------------------------------------------- */ /* FR-AN-05 — workload per member                                         */ /* ---------------------------------------------------------------------- */ async workload(projectId: string): Promise<WorkloadEntryDTO[]> { await assertProject(projectId); const now = new Date(); const rows = await analyticsRepository.workloadRows(projectId, now); return rows.map((r) => { const ratio = workloadRatio(r.estimatedActiveHours, r.configuredCapacityHours); return { userId: r.userId, fullName: r.fullName, email: r.email, configuredCapacityHours: r.configuredCapacityHours, activeTaskCount: r.activeTaskCount, estimatedActiveHours: r.estimatedActiveHours, estimatedCompletedHours: r.estimatedCompletedHours, overdueCount: r.overdueCount, highPriorityActiveCount: r.highPriorityActiveCount, workloadRatio: ratio, severity: workloadSeverity(ratio) }; }); }, /* ---------------------------------------------------------------------- */ /* FR-AN-02 — overdue list (paginated)                                    */ /* ---------------------------------------------------------------------- */ async overdue( projectId: string, page: number, limit: number ): Promise<{ rows: OverdueTaskDTO[]; total: number }> { await assertProject(projectId); const now = new Date(); const [rows, total] = await Promise.all([ analyticsRepository.overdueTasks(projectId, now, (page - 1) * limit, limit), analyticsRepository.overdueTasksCount(projectId, now) ]); return { rows: rows.map((r) => toOverdueTaskDTO(r, now)), total }; }, /* ---------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 30 of 105 

/* FR-AN-08 — completion trends                                           */ /* ---------------------------------------------------------------------- */ async trends(projectId: string, weeks: number): Promise<TrendsDTO> { await assertProject(projectId); const raw = await analyticsRepository.completionTrends(projectId, weeks); // Cumulative completed at each bucket's end: //   cumulativeCompleted(i) = DONE tasks with completed_at <= bucket[i].periodEnd // We compute it by walking buckets and fetching counts at each end. const ends = raw.map((b) => b.periodEnd); const cumulative = await Promise.all( ends.map((end) => analyticsRepository.completedCountUpTo(projectId, end)) ); const buckets = raw.map((b, i) => ({ periodStart: b.periodStart.toISOString(), periodEnd: b.periodEnd.toISOString(), createdCount: b.createdCount, completedCount: b.completedCount, cumulativeCompleted: cumulative[i] ?? 0 })); return { projectId, weeks, buckets }; }, /* ---------------------------------------------------------------------- */ /* FR-AN-09 — dependency blocking detail                                  */ /* ---------------------------------------------------------------------- */ async dependencies( projectId: string, limit: number ): Promise<DependenciesAnalyticsDTO> { await assertProject(projectId); const [summary, blockedTasks] = await Promise.all([ analyticsRepository.dependencyBlockingSummary(projectId), analyticsRepository.blockedTasksDetail(projectId, limit) ]); return { projectId, blockedTaskCount: summary.blockedTaskCount, openBlockerEdgeCount: summary.openBlockerEdgeCount, averageOpenEdgeAgeHours: summary.averageOpenEdgeAgeHours, blockedTasks }; }, /* ---------------------------------------------------------------------- */ /* FR-AN-10 — risk trends                                                 */ /* ---------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 31 of 105 

async riskTrends(projectId: string, weeks: number): Promise<RiskTrendsDTO> { await assertProject(projectId); const [raw, breakdown] = await Promise.all([ analyticsRepository.riskTrends(projectId, weeks), analyticsRepository.riskCurrentBreakdown(projectId) ]); return { projectId, weeks, buckets: raw.map((b) => ({ periodStart: b.periodStart.toISOString(), periodEnd: b.periodEnd.toISOString(), WORKLOAD: b.WORKLOAD, DELAY: b.DELAY, DEPENDENCY: b.DEPENDENCY, PRIORITY: b.PRIORITY, total: b.WORKLOAD + b.DELAY + b.DEPENDENCY + b.PRIORITY })), currentOpenBySeverity: breakdown.openBySeverity, currentOpenByType: breakdown.openByType }; } }; export type AnalyticsService = typeof analyticsService; /* ServiceContext is unused at runtime — the actorId is available in the controller for future per-user caching keys. Kept in the type surface. */ export type { ServiceContext }; 

**Note on the unused `ServiceContext` import:** remove at implementation time unless a caching layer is added. It is documented in §21 E-026 as intentional headroom. 

### 10. Controller 

**File:** <mark>backend/src/modules/analytics/analytics.controller.ts</mark> 

**TYPESCRIPT** import type { Request, Response } from 'express'; import { analyticsService } from './analytics.service.js'; import { ok, sendPaginated, buildPagination } from '@core/responses/index.js'; import type { ServiceContext } from './analytics.types.js'; function ctx(req: Request): ServiceContext { return { actorId: req.user!.userId, correlationId: req.correlationId! }; } 

DeepSeek Chat Export  |  Page 32 of 105 

export const analyticsController = { async projectSummary(req: Request, res: Response): Promise<void> { const data = await analyticsService.projectSummary(req.params.projectId); res.status(200).json(ok(data)); }, async workload(req: Request, res: Response): Promise<void> { const data = await analyticsService.workload(req.params.projectId); res.status(200).json(ok(data)); }, async overdue(req: Request, res: Response): Promise<void> { const q = req.query as unknown as { page: number; limit: number }; const { rows, total } = await analyticsService.overdue( req.params.projectId, q.page, q.limit ); sendPaginated(res, rows, buildPagination(q.page, q.limit, total)); void ctx(req); // reserved for future cache-key derivation }, async trends(req: Request, res: Response): Promise<void> { const q = req.query as unknown as { weeks: number }; const data = await analyticsService.trends(req.params.projectId, q.weeks); res.status(200).json(ok(data)); }, async dependencies(req: Request, res: Response): Promise<void> { const q = req.query as unknown as { limit: number }; const data = await analyticsService.dependencies(req.params.projectId, q.limit); res.status(200).json(ok(data)); }, async riskTrends(req: Request, res: Response): Promise<void> { const q = req.query as unknown as { weeks: number }; const data = await analyticsService.riskTrends(req.params.projectId, q.weeks); res.status(200).json(ok(data)); } }; 

### 11. Routes 

**File:** <mark>backend/src/modules/analytics/analytics.routes.ts</mark> 

###### **TYPESCRIPT** 

import { Router } from 'express'; import { analyticsController } from './analytics.controller.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { requirePermission } from '@core/middleware/requirePermission.js'; import { validate } from '@core/middleware/validate.js'; 

DeepSeek Chat Export  |  Page 33 of 105 

import { PERMISSIONS } from '@modules/rbac/index.js'; import { dependenciesQuerySchema, overdueQuerySchema, projectIdParamSchema, riskTrendsQuerySchema, trendsQuerySchema } from './analytics.validation.js'; /** * Analytics router — SRS v2.0 FR-AN-01..10. * * Every route: *   - requires authentication; *   - requires ANALYTICS_VIEW_BASIC (all four global roles); *   - requires project membership (enforced via `projectIdParam`). * * No write routes. No audit. No realtime. */ export const analyticsRouter = Router(); analyticsRouter.use(authenticate); const gate = requirePermission(PERMISSIONS.ANALYTICS_VIEW_BASIC, { projectIdParam: 'projectId' }); /* --------------------------- FR-AN-01..04, 06, 07 ------------------------ */ analyticsRouter.get( '/analytics/projects/:projectId', validate(projectIdParamSchema, 'params'), gate, analyticsController.projectSummary ); /* --------------------------- FR-AN-05 ------------------------------------ */ analyticsRouter.get( '/analytics/projects/:projectId/workload', validate(projectIdParamSchema, 'params'), gate, analyticsController.workload ); /* --------------------------- FR-AN-02 (detail) --------------------------- */ analyticsRouter.get( '/analytics/projects/:projectId/overdue', validate(projectIdParamSchema, 'params'), gate, validate(overdueQuerySchema, 'query'), analyticsController.overdue ); 

DeepSeek Chat Export  |  Page 34 of 105 

/* --------------------------- FR-AN-08 ------------------------------------ */ analyticsRouter.get( '/analytics/projects/:projectId/trends', validate(projectIdParamSchema, 'params'), gate, validate(trendsQuerySchema, 'query'), analyticsController.trends ); /* --------------------------- FR-AN-09 ------------------------------------ */ analyticsRouter.get( '/analytics/projects/:projectId/dependencies', validate(projectIdParamSchema, 'params'), gate, validate(dependenciesQuerySchema, 'query'), analyticsController.dependencies ); /* --------------------------- FR-AN-10 ------------------------------------ */ analyticsRouter.get( '/analytics/projects/:projectId/risks', validate(projectIdParamSchema, 'params'), gate, validate(riskTrendsQuerySchema, 'query'), analyticsController.riskTrends ); 

### 12. Index 

**File:** <mark>backend/src/modules/analytics/index.ts</mark> 

**TYPESCRIPT** /** * @module analytics * @description Public surface. Read-only aggregation module. * Cross-module imports MUST go through this file. */ export { analyticsRouter } from './analytics.routes.js'; export { analyticsService } from './analytics.service.js'; export { analyticsRepository } from './analytics.repository.js'; export { completionPercentage, cycleTimeHours, averageHours, medianHours, workloadRatio, workloadSeverity, daysOverdue } from './analytics.formulas.js'; export type { ProjectAnalyticsDTO, 

DeepSeek Chat Export  |  Page 35 of 105 

WorkloadEntryDTO, OverdueTaskDTO, TrendsDTO, TrendBucketDTO, DependenciesAnalyticsDTO, BlockedTaskDTO, RiskTrendsDTO, RiskTrendBucketDTO } from './analytics.types.js'; 

### 13. Wire Into `routes/v1.ts` 

###### **TYPESCRIPT** 

import { analyticsRouter } from '@modules/analytics/index.js'; // ... existing mounts ... apiV1Router.use(analyticsRouter); 

### 14. PM-01..PM-06 Compliance 

|PM|Rule|Applied|
|---|---|---|
|**PM-**<br>**01**|Membership role<br>≠ authorization|Project role is consulted only through<br>requirePermissionwhen the permission is<br>project-scoped.<br>ANALYTICS_VIEW_BASICis not project-scoped, so project role is<br>not consulted — but membership**is**enforced(<br>projectIdParam).|
|**PM-**<br>**02**|Middleware-first|Every route:<br>authenticate→<br>requirePermission(...). Service does not authorize.|
|**PM-**<br>**03**|Error catalogue|Uses<br>PROJECT_NOT_FOUND(404) for unknown project;<br>AUTHZ_NOT_PROJECT_MEMBER(403) and<br>AUTHZ_FORBIDDEN(403) via<br>middleware.|
|**PM-**<br>**04**|Cross-module<br>imports|Only<br>@core/*,<br>@modules/rbac. No deep imports.|
|**PM-**<br>**05**|Negative<br>regression tests|TS-AN-12(non-member denied),<br>TS-AN-13(unauthenticated denied).|
|**PM-**<br>**06**|Errata-first|E-025 (additive endpoints), E-026 (workload thresholds reused from CA-14), E-027<br>(no audit/realtime) recorded in §21.|



### 15. Tests 

15.1 `backend/tests/unit/analytics/formulas.test.ts` 

**TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; 

DeepSeek Chat Export  |  Page 36 of 105 

import { completionPercentage, cycleTimeHours, averageHours, medianHours, workloadRatio, workloadSeverity, daysOverdue } from '../../../src/modules/analytics/analytics.formulas.js'; describe('completionPercentage', () => { it('returns 0 for total=0', () => expect(completionPercentage(0, 0)).toBe(0)); it('computes 50 for 2/4', () => expect(completionPercentage(4, 2)).toBe(50)); it('rounds to 2 decimals', () => expect(completionPercentage(3, 1)).toBe(33.33)); it('handles 100%', () => expect(completionPercentage(5, 5)).toBe(100)); }); describe('cycleTimeHours', () => { it('computes whole hours', () => { const a = new Date('2026-01-01T00:00:00Z'); const b = new Date('2026-01-01T05:00:00Z'); expect(cycleTimeHours(a, b)).toBe(5); }); it('never returns negative', () => { const a = new Date('2026-01-01T05:00:00Z'); const b = new Date('2026-01-01T00:00:00Z'); expect(cycleTimeHours(a, b)).toBe(0); }); }); describe('averageHours / medianHours', () => { it('returns null for empty input', () => { expect(averageHours([])).toBeNull(); expect(medianHours([])).toBeNull(); }); it('computes the average', () => { expect(averageHours([2, 4, 6])).toBe(4); }); it('computes the median (odd)', () => { expect(medianHours([2, 10, 4])).toBe(4); }); it('computes the median (even)', () => { expect(medianHours([2, 10, 4, 6])).toBe(5); }); }); describe('workloadRatio', () => { it('divides hours by capacity', () => { expect(workloadRatio(20, 40)).toBe(0.5); expect(workloadRatio(36, 40)).toBe(0.9); }); it('handles zero capacity', () => { 

DeepSeek Chat Export  |  Page 37 of 105 

expect(workloadRatio(10, 0)).toBe(0); }); }); describe('workloadSeverity (CA-14 thresholds)', () => { it('classifies ≤ 0.70 as Low', () => { expect(workloadSeverity(0)).toBe('Low'); expect(workloadSeverity(0.70)).toBe('Low'); }); it('classifies 0.71–0.90 as Medium', () => { expect(workloadSeverity(0.71)).toBe('Medium'); expect(workloadSeverity(0.90)).toBe('Medium'); }); it('classifies 0.91–1.20 as High', () => { expect(workloadSeverity(0.91)).toBe('High'); expect(workloadSeverity(1.20)).toBe('High'); }); it('classifies > 1.20 as Critical', () => { expect(workloadSeverity(1.21)).toBe('Critical'); expect(workloadSeverity(2)).toBe('Critical'); }); }); describe('daysOverdue', () => { it('returns 0 for a future due date', () => { const now = new Date('2026-01-01T00:00:00Z'); const due = new Date('2026-01-05T00:00:00Z'); expect(daysOverdue(due, now)).toBe(0); }); it('computes whole days past due', () => { const now = new Date('2026-01-10T00:00:00Z'); const due = new Date('2026-01-05T00:00:00Z'); expect(daysOverdue(due, now)).toBe(5); }); it('floors partial days', () => { const now = new Date('2026-01-06T23:59:00Z'); const due = new Date('2026-01-05T00:00:00Z'); expect(daysOverdue(due, now)).toBe(1); }); }); 

#### 15.2 `backend/tests/api/analytics.api.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; /* -------------------------------------------------------------------------- */ /* Fixtures                                                                   */ 

DeepSeek Chat Export  |  Page 38 of 105 

/* -------------------------------------------------------------------------- */ 

/** 

- Creates: 

- - team + project (admin as Manager) 

- - 3 tasks: 1 TODO (overdue), 1 IN_PROGRESS (HIGH priority), 1 DONE 

- - 2 assignees (memberA, memberB) with capacity 40 *   - 1 dependency: blocker(TODO) → dependent(IN_PROGRESS) 

*   - 1 risk: WORKLOAD, HIGH, Open 

*/ 

async function scenario() { const admin = await factory.admin(); const aT = await login(app, admin.email); 

const team = await request(app) .post('/api/v1/teams') .set(bearer(aT.accessToken)) .send({ name: `T-${Date.now()}-${Math.random()}` }); 

const project = await request(app) .post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Analytics Demo' }); const projectId = project.body.data.id as string; 

const memberA = await factory.user({ configuredCapacityHours: 40 }); const memberB = await factory.user({ configuredCapacityHours: 20 }); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)) .send({ userId: memberA.id, role: 'Contributor' }); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)) .send({ userId: memberB.id, role: 'Contributor' }); 

const overdueDate = new Date(Date.now() - 5 * 86_400_000).toISOString(); 

const blocker = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Blocker', status: 'TODO', priority: 'HIGH', dueDate: overdueDate }); await request(app).post(`/api/v1/tasks/${blocker.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: memberA.id }); 

const dependent = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Dependent', status: 'IN_PROGRESS', priority: 'CRITICAL', dueDate: overdueDate }); await request(app).post(`/api/v1/tasks/${dependent.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: memberA.id }); await request(app).post(`/api/v1/tasks/${dependent.body.data.id}/dependencies`) .set(bearer(aT.accessToken)).send({ blockingTaskId: blocker.body.data.id }); 

const done = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) 

DeepSeek Chat Export  |  Page 39 of 105 

.send({ title: 'Done task', status: 'TODO', priority: 'LOW' }); await request(app).post(`/api/v1/tasks/${done.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: memberB.id }); await request(app).patch(`/api/v1/tasks/${done.body.data.id}/status`) .set(bearer(aT.accessToken)).send({ status: 'DONE' }); // Seed a risk assessment (PIRAE module owns writes; we insert directly for the test) await prisma.riskAssessment.create({ data: { projectId, riskType: 'WORKLOAD', riskScore: 82, severity: 'High', reason: 'MemberA has high workload.', recommendation: 'Rebalance.' } }); return { admin, aT, projectId, memberA, memberB }; } /* -------------------------------------------------------------------------- */ describe('ANALYTICS Suite — Sprint 11', () => { beforeAll(async () => { await factory.before(); }); /* ------------------------------------------------------------------- */ /* TS-AN-01 — Project summary: completion + counts                       */ /* FR-AN-01                                                              */ /* ------------------------------------------------------------------- */ it('TS-AN-01 — summary returns completion %, total, completed', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.totalTasks).toBe(3); expect(res.body.data.completedTasks).toBe(1); expect(res.body.data.completionPercentage).toBeCloseTo(33.33, 1); }); /* ------------------------------------------------------------------- */ /* TS-AN-02 — Overdue count                                              */ /* ------------------------------------------------------------------- */ it('TS-AN-02 — summary returns overdue count', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}`) .set(bearer(aT.accessToken)); expect(res.body.data.overdueTasks).toBe(2); // blocker + dependent }); 

DeepSeek Chat Export  |  Page 40 of 105 

/* ------------------------------------------------------------------- */ /* TS-AN-03 — Status distribution                                        */ /* ------------------------------------------------------------------- */ it('TS-AN-03 — status distribution counts match', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}`) .set(bearer(aT.accessToken)); expect(res.body.data.statusDistribution).toEqual({ TODO: 1, IN_PROGRESS: 1, DONE: 1 }); }); /* ------------------------------------------------------------------- */ /* TS-AN-04 — Priority distribution                                      */ /* ------------------------------------------------------------------- */ it('TS-AN-04 — priority distribution counts match', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}`) .set(bearer(aT.accessToken)); expect(res.body.data.priorityDistribution).toEqual({ LOW: 1, MEDIUM: 0, HIGH: 1, CRITICAL: 1 }); }); /* ------------------------------------------------------------------- */ /* TS-AN-05 — Summary contains cycle time + dependency + risk blocks     */ /* FR-AN-06, 07, 09, 10 (summary parts)                                  */ /* ------------------------------------------------------------------- */ it('TS-AN-05 — summary includes cycleTime, dependencyBlocking, riskSummary', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}`) .set(bearer(aT.accessToken)); const d = res.body.data; expect(d.cycleTime.sampleSize).toBe(1); expect(typeof d.cycleTime.averageHours).toBe('number'); expect(d.dependencyBlocking.blockedTaskCount).toBe(1); expect(d.dependencyBlocking.openBlockerEdgeCount).toBe(1); expect(d.riskSummary.totalOpen).toBeGreaterThanOrEqual(1); expect(d.riskSummary.openByType.WORKLOAD).toBeGreaterThanOrEqual(1); }); /* ------------------------------------------------------------------- */ /* TS-AN-06 — Workload per member                                        */ /* FR-AN-05                                                              */ 

DeepSeek Chat Export  |  Page 41 of 105 

/* ------------------------------------------------------------------- */ it('TS-AN-06 — workload endpoint returns per-member ratios + severity', async () => { const { aT, projectId, memberA, memberB } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}/workload`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); const byId = new Map<string, Record<string, unknown>>( (res.body.data as Array<Record<string, unknown>>).map((r) => [r.userId as string, r]) ); const a = byId.get(memberA.id)!; const b = byId.get(memberB.id)!; expect(a.activeTaskCount).toBe(2); expect(b.activeTaskCount).toBe(0); // DONE not counted expect(a.severity).toBeDefined(); expect(['Low', 'Medium', 'High', 'Critical']).toContain(a.severity); }); /* ------------------------------------------------------------------- */ /* TS-AN-07 — Overdue list (paginated)                                   */ /* FR-AN-02 detail                                                       */ /* ------------------------------------------------------------------- */ it('TS-AN-07 — overdue endpoint returns the tasks with daysOverdue', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}/overdue?page=1&limit=20`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.length).toBe(2); expect(res.body.meta.total).toBe(2); for (const t of res.body.data) { expect(t.daysOverdue).toBeGreaterThanOrEqual(4); expect(Array.isArray(t.assigneeIds)).toBe(true); } }); /* ------------------------------------------------------------------- */ /* TS-AN-08 — Cycle time populated when DONE task exists                 */ /* FR-AN-07                                                              */ /* ------------------------------------------------------------------- */ it('TS-AN-08 — cycle time reflects DONE task duration', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}`) .set(bearer(aT.accessToken)); expect(res.body.data.cycleTime.sampleSize).toBe(1); expect(res.body.data.cycleTime.averageHours).not.toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-AN-09 — Trends endpoint                                            */ /* FR-AN-08                                                              */ 

DeepSeek Chat Export  |  Page 42 of 105 

/* ------------------------------------------------------------------- */ it('TS-AN-09 — trends endpoint returns weekly buckets', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}/trends?weeks=4`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.weeks).toBe(4); expect(res.body.data.buckets.length).toBe(4); for (const b of res.body.data.buckets) { expect(b.periodStart).toBeDefined(); expect(b.periodEnd).toBeDefined(); expect(typeof b.createdCount).toBe('number'); expect(typeof b.completedCount).toBe('number'); expect(typeof b.cumulativeCompleted).toBe('number'); } }); /* ------------------------------------------------------------------- */ /* TS-AN-10 — Dependency blocking detail                                 */ /* FR-AN-09                                                              */ /* ------------------------------------------------------------------- */ it('TS-AN-10 — dependency blocking endpoint returns blocked tasks + blockers', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}/dependencies`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.blockedTaskCount).toBe(1); expect(res.body.data.openBlockerEdgeCount).toBe(1); expect(res.body.data.blockedTasks.length).toBe(1); const bt = res.body.data.blockedTasks[0]; expect(bt.openBlockers.length).toBe(1); expect(typeof bt.openBlockers[0].ageHours).toBe('number'); }); /* ------------------------------------------------------------------- */ /* TS-AN-11 — Risk trends + current breakdown                            */ /* FR-AN-10                                                              */ /* ------------------------------------------------------------------- */ it('TS-AN-11 — risk trends endpoint returns buckets + current breakdown', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/analytics/projects/${projectId}/risks?weeks=2`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.buckets.length).toBe(2); expect(res.body.data.currentOpenByType.WORKLOAD).toBeGreaterThanOrEqual(1); expect(res.body.data.currentOpenBySeverity.High).toBeGreaterThanOrEqual(1); }); 

/* =================================================================== */ 

DeepSeek Chat Export  |  Page 43 of 105 

|/* TS-AN-12 — REGRESSION: non-member gets 403                            */|
|---|
|/* =================================================================== */|
|<br>it('TS-AN-12 — non-member cannot read analytics', async () => {<br>const { projectId } = await scenario();<br>const outsider = await factory.user();<br>const oT = await login(app, outsider.email);|
|const res = await request(app)<br>.get(`/api/v1/analytics/projects/${projectId}`)<br>.set(bearer(oT.accessToken));<br>expect(res.status).toBe(403);<br>expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');<br>});|
|/* =================================================================== */|
|/* TS-AN-13 — REGRESSION: unauthenticated denied                         */<br>/* =================================================================== */|
|it('TS-AN-13 — unauthenticated analytics request returns 401', async () => {|
|const res = await request(app).get(<br>'/api/v1/analytics/projects/00000000-0000-0000-0000-000000000000'<br>);<br>expect(res.status).toBe(401);<br>});|
|/* =================================================================== */|
|/* TS-AN-14 — Unknown project returns 404                                */<br>/* =================================================================== */|
|it('TS-AN-14 — unknown project returns 404', async () => {<br>const admin = await factory.admin();<br>const t = await login(app, admin.email);<br>const res = await request(app)<br>.get('/api/v1/analytics/projects/00000000-0000-0000-0000-000000000000')<br>.set(bearer(t.accessToken));<br>expect(res.status).toBe(404);<br>expect(res.body.error.code).toBe('PROJECT_NOT_FOUND');<br>});<br>});|



### 16. Manual Smoke Test 

###### **BASH** 

# Setup ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) TEAM=$(curl -s -X POST http://localhost:3000/api/v1/teams \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"name":"Core"}' | jq -r .data.id) PROJECT=$(curl -s -X POST http://localhost:3000/api/v1/projects \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ 

DeepSeek Chat Export  |  Page 44 of 105 

-d "{\"teamId\":\"$TEAM\",\"title\":\"FYP\"}" | jq -r .data.id) 

# Seed a few tasks + a DONE task + an overdue task + a dependency + a risk curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Design API","priority":"HIGH","dueDate":"2025-12-01T00:00:00Z"}' >/dev/null curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Ship v1","priority":"LOW"}' >/dev/null 

# 1. Summary curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT" \ -H "Authorization: Bearer $ADMIN" | jq 

##### # 2. Workload 

curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT/workload" \ -H "Authorization: Bearer $ADMIN" | jq 

##### # 3. Overdue list 

curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT/overdue" \ -H "Authorization: Bearer $ADMIN" | jq '.data[].daysOverdue' 

##### # 4. Trends 

curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT/trends?weeks=4" \ -H "Authorization: Bearer $ADMIN" | jq '.data.buckets' 

# 5. Dependencies 

curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT/dependencies" \ -H "Authorization: Bearer $ADMIN" | jq 

# 6. Risks 

curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT/risks?weeks=4" \ -H "Authorization: Bearer $ADMIN" | jq 

# 7. REGRESSION — non-member denied OUT=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"member@fyp.local","password":"Member@123"}' | jq -r .data.accessToken) curl -s "http://localhost:3000/api/v1/analytics/projects/$PROJECT" \ -H "Authorization: Bearer $OUT" | jq .error.code # → AUTHZ_NOT_PROJECT_MEMBER 

### 17. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-AN-01**Completion %|completionPercentageformula +<br>TS-AN-01|
|**FR-AN-02**Overdue count|overdueCountquery + summary +<br>/overduelist +<br>TS-AN-02,<br>TS-AN-07|
|**FR-AN-03**Status|statusDistributiongroupBy +<br>TS-AN-03|



DeepSeek Chat Export  |  Page 45 of 105 

|AC|Verified by|
|---|---|
|distribution||
|**FR-AN-04**Priority<br>distribution|priorityDistributiongroupBy +<br>TS-AN-04|
|**FR-AN-05**Workload per<br>member|/workloadendpoint +<br>TS-AN-06|
|**FR-AN-06**Based on<br>stored data|All queries hit<br>tasks,<br>task_assignees,<br>users,<br>task_dependencies,<br>risk_assessments— no manual inputs|
|**FR-AN-07**Cycle time|cycleTimePairs+<br>averageHours/<br>medianHours+<br>TS-AN-08|
|**FR-AN-08**Completion<br>trends|/trends+<br>TS-AN-09|
|**FR-AN-09**Dependency<br>blocking|Summary +<br>/dependencies+<br>TS-AN-10|
|**FR-AN-10**Risk trends|/risks+ summary +<br>TS-AN-11|
|**CA-01**status enum|Queries and DTOs use<br>TODO/<br>IN_PROGRESS/<br>DONE|
|**CA-09**priority enum|Same|
|**CA-14**workload<br>thresholds|workloadSeverityreuses thresholds (E-026)|
|**CA-18**RBAC|ANALYTICS_VIEW_BASICreused; no new permission|
|**E-008**project-scope|Membership enforced via<br>projectIdParam|
|**PM-01**|Project role never consulted to_expand_a grant|
|**PM-02**|Middleware-first; service does not authorize|
|**PM-03**|Error codes from Artifact 13|
|**PM-05**|TS-AN-12 (non-member), TS-AN-13 (unauthenticated)|
|**PM-06**|E-025..E-027 recorded|
|**NFR-PERF-01**|Single-groupBy + raw aggregations; no N+1; indexed|
|**NFR-AUTH-02**|Backend denies independently|



### 18. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**SRS v2.0 §4.11 FR-**<br>**AN-01..10**|✅ All implemented|



DeepSeek Chat Export  |  Page 46 of 105 

|Artifact|Verification|
|---|---|
|**SRS §2.7**phase<br>apportioning|✅ No conflict — read-only module serves both MVP and Extended|
|**v2 Baseline §13**formulas|✅<br>completionPercentage,<br>overdue, distributions,<br>workloadRatiomatch<br>verbatim|
|**CA-01 / CA-09**|✅ Enums respected|
|**CA-14**workload thresholds|✅ Reused (E-026)|
|**CA-18**RBAC|✅ No new permission invented|
|**Artifact 4 OpenAPI**|✅ 3 primary endpoints match + 3 additive (E-025)|
|**Artifact 9 Prisma**|✅<br>Task,<br>TaskAssignee,<br>TaskDependency,<br>RiskAssessment,<br>Userused as-<br>is|
|**Artifact 11 §3 M2**|✅ Only<br>@core/*and<br>@modules/rbacimported|
|**Artifact 11 §8**|✅ Middleware-first|
|**Artifact 11 §11**audit|✅ N/A — read-only (E-027)|
|**Artifact 11 §13**realtime|✅ N/A — no event (E-027)|
|**Artifact 13**|✅<br>PROJECT_NOT_FOUND,<br>AUTHZ_NOT_PROJECT_MEMBER,<br>AUTHZ_FORBIDDEN|
|**Artifact 14 §2.11**|✅ FR-AN-01..10 traced|
|**Artifact 15 §4.14**|✅ Test cases extended|
|**Artifact 16 S11**|✅ S11-01..S11-07|
|**Artifact 22**|✅<br>ANALYTICS_VIEW_BASICfrom matrix|
|**Artifact 28, 30, 32, 34, 36**|✅ Same discipline; read-only variant|
|**ERRATA-001 §8 + E-008**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied|



##### **Zero drift.** 

### 19. Errata Addendum 

##### **Append to `ERRATA-001`:** 

> **E-025 — Analytics endpoints are additive.** 

> 

> **Severity:** MINOR (schema addition). 

> > > 

> **Detected:** Sprint 11. 

DeepSeek Chat Export  |  Page 47 of 105 

> **Source Authority:** Artifact 4 OpenAPI defines three analytics endpoints. FR-AN-08 (trends), FR-AN-09 (dependency blocking detail), FR-AN-10 (risk trends) need dedicated surfaces. 

> 

> **Description:** The main dashboard <mark>GET /analytics/projects/:projectId</mark> covers FR-AN-01..04, 06, 07 and the _summary_ portions of FR-AN-09 and FR-AN-10. The extended requirements need drill-down endpoints. > 

> **Resolution:** Three additive endpoints added: 

> - <mark>GET /analytics/projects/:projectId/trends</mark> (weeks) 

> - <mark>GET /analytics/projects/:projectId/dependencies</mark> (limit) 

> - <mark>GET /analytics/projects/:projectId/risks</mark> (weeks) 

> 

> All gated by the same <mark>ANALYTICS_VIEW_BASIC</mark> permission and project membership. 

> 

> **Verification:** TS-AN-09, TS-AN-10, TS-AN-11. 

> 

> **Status:** ✅ RESOLVED in Artifact 38. 

> **E-026 — Workload severity thresholds reused from CA-14.** > 

> **Severity:** MINOR (design consistency). 

> 

> **Detected:** Sprint 11. 

> 

> **Source Authority:** CA-14 (PIRAE 4-level thresholds). SRS §4.11 FR-AN-05 does not specify thresholds. > 

> **Description:** The analytics workload classification could in principle use its own thresholds, but the dashboard and PIRAE risk engine would then disagree on the same data. > 

> **Resolution:** <mark>workloadSeverity(ratio)</mark> uses the exact thresholds from CA-14: <mark>≤ 0.70</mark> Low, <mark>0.71–0.90</mark> Medium, <mark>0.91–1.20</mark> High, <mark>> 1.20</mark> Critical. Single source of truth. > 

> **Verification:** <mark>analytics.formulas.test.ts</mark> asserts each boundary. 

> 

> **Status:** ✅ RESOLVED in Artifact 38. 

> **E-027 — Analytics is read-only: no audit, no realtime.** 

> 

> **Severity:** MINOR (clarification). 

> 

> **Detected:** Sprint 11. 

> 

> **Source Authority:** CA-07 (frozen 13 events), CA-12 (audit rule). 

##### > 

> **Description:** CA-12 says "every mutation of tasks/projects/teams/users must write an audit row." Analytics performs no mutations. CA-07 has no analytics event. 

##### > 

> **Resolution:** No audit writes. No realtime publishes. The service is a pure read façade. The <mark>ServiceContext</mark> type is retained for a future caching layer keyed by <mark>actorId</mark> but is currently unused at runtime (documented). > 

> **Verification:** absence of <mark>auditService</mark> and <mark>publishRealtime</mark> imports in <mark>analytics.service.ts</mark> . 

> 

> **Status:** ✅ ACKNOWLEDGED. 

DeepSeek Chat Export  |  Page 48 of 105 

### 20. Definition of Done 

- [x] FR-AN-01..10 implemented 

- [x] Every metric traces to a canonical formula (v2 Baseline §13 or SRS) 

- [x] Workload thresholds identical to CA-14 

- [x] Read-only service; no audit, no realtime, no transactions 

- [x] Middleware-first authorization ( <mark>ANALYTICS_VIEW_BASIC</mark> + project membership) 

- [x] <mark>completionPercentage</mark> , <mark>cycleTimeHours</mark> , <mark>averageHours</mark> , <mark>medianHours</mark> , <mark>workloadRatio</mark> , <mark>workloadSeverity</mark> , <mark>daysOverdue</mark> as pure functions 

- [x] Raw SQL only where Prisma cannot express it (cycle time, trends, workload, dependency blocking) 

- [x] Pagination on list endpoints (FR-API-04/05) 

- [x] Zod validation on params + queries 

- [x] No <mark>any</mark> in code 

- [x] Tests: 20+ formula unit cases + 14 API cases (TS-AN-01..14) 

- [x] Two regressions: <mark>TS-AN-12</mark> (non-member), <mark>TS-AN-13</mark> (unauthenticated) 

- [x] Manual smoke covers every endpoint + regression 

- [x] Errata E-025..E-027 recorded 

### 21. Commit 

###### **BASH** 

git add backend/ docs/ 

git commit -m "feat(analytics): analytics module — project summary + workload + trends + risks (S1101..S11-07) 

Implements SRS v2.0 FR-AN-01..10 under PM-01..PM-06. 

##### Endpoints: 

- GET /analytics/projects/:projectId              → summary (FR-AN-01..04, 06, 07 + summary 09/10) - GET /analytics/projects/:projectId/workload     → workload per member (FR-AN-05) - GET /analytics/projects/:projectId/overdue      → overdue list, paginated (FR-AN-02 detail) - GET /analytics/projects/:projectId/trends       → weekly buckets (FR-AN-08) — additive E-025 - GET /analytics/projects/:projectId/dependencies → blocked tasks + open edges (FR-AN-09) — additive E-025 

- GET /analytics/projects/:projectId/risks        → risk trend buckets + current breakdown (FR-AN-10) — additive E-025 

Formulas (extracted, unit-tested): 

- completionPercentage = completed / total × 100 (FR-AN-01) 

- 

- - cycleTimeHours = completed_at created_at (FR-AN-07) 

- averageHours / medianHours for cycle-time aggregation 

- workloadRatio = active_hours / capacity (FR-AN-05) 

- workloadSeverity = CA-14 4-level thresholds (E-026) 

- daysOverdue for overdue list 

##### Architecture (documented as read-only variant): 

- No audit writes (nothing to audit — CA-12 does not apply). 

- No realtime events (CA-07 has no analytics event). 

- No transactions (all reads). 

- Service performs no authorization (PM-02). 

DeepSeek Chat Export  |  Page 49 of 105 

Authorization: 

- Every route: authenticate → requirePermission(ANALYTICS_VIEW_BASIC, { projectIdParam }). - Project membership enforced by middleware. - No new permission invented (CA-18). 

Repository: 

- Uses Prisma `groupBy` for distributions. - Raw SQL only where Prisma cannot express: cycle-time pairs, weekly buckets (generate_series + date_trunc), per-member workload aggregation, dependency blocking edges. - All queries indexed: idx_tasks_project_status, idx_task_dependencies_*, idx_risk_project. 

Tests: - 20+ formula unit cases (each threshold and edge case). - 14 API cases (TS-AN-01..14) covering every endpoint, including the two negative regressions TS-AN-12 (non-member) and TS-AN-13 (unauthenticated). 

Refs: FR-AN-01..10, CA-01, CA-09, CA-14, CA-18, ERRATA-001 §8 + E-008 + E-025..E-027, PM-01..PM-06 Closes: S11-01, S11-02, S11-03, S11-04, S11-05, S11-06, S11-07" 

✅ Sprint 11 Backend — Complete 

|Story|Status|
|---|---|
|S11-01 Project summary||
|S11-02 Workload per member||
|S11-03 Overdue list||
|S11-04 Cycle time||
|S11-05 Completion trends||
|S11-06 Dependency blocking||
|S11-07 Risk trends||
|S11-08 Frontend analytics (next)|⏳|



**The analytics module completes the read side of the SRS.** It is the only module in the platform that performs no mutations — no audit trail, no realtime, no transactions. Its thresholds are identical to PIRAE's (CA-14), so the dashboard and the risk engine always agree on the same project state. 

**Say NEXT** for: 

- **FRONTEND ANALYTICS** (S11-08) — dashboard page with metric cards, distribution bars, workload table with severity chips, trend line chart, dependency list, risk trend chart 

DeepSeek Chat Export  |  Page 50 of 105 

**FRONTEND ANALYTICS (S11-08) —** dashboard page with metric cards, distribution bars, workload table with severity chips, trend line chart, dependency list, risk trend chart etc. 

the frontend analytics slice for S11-08. Let me build a comprehensive, production-ready artifact that matches the style of previous artifacts. I need to: 

**1.** Authorize against the backend contract from Artifact 38 

**2.** Use the same patterns from Artifacts 27, 29, 31, 33, 35, 37 (TanStack Query, effective permissions, UI primitives) 

**3.** Build: metric cards, distribution bars, workload table, trend line chart, dependency list, risk trend chart 

**4.** Consider charts - since this is FYP, I should probably use Recharts (a common React charting library) since it's the standard in modern React projects 

**5.** Include tests 

**6.** Manual smoke test 

**7.** Cross-artifact consistency 

Let me plan the components: 

- <mark>AnalyticsDashboardPage.tsx</mark> — main page 

- <mark>MetricCard.tsx</mark> — generic metric card (label, value, optional trend) 

- <mark>CompletionCard.tsx</mark> — FR-AN-01 (progress bar + %) 

- <mark>OverdueCard.tsx</mark> — FR-AN-02 

- <mark>StatusDistributionChart.tsx</mark> — FR-AN-03 (stacked bar or donut) 

- <mark>PriorityDistributionChart.tsx</mark> — FR-AN-04 

- <mark>WorkloadTable.tsx</mark> — FR-AN-05 

- <mark>WorkloadSeverityChip.tsx</mark> — CA-14 severity badge 

- <mark>OverdueTasksList.tsx</mark> — FR-AN-02 detail 

- <mark>CompletionTrendChart.tsx</mark> — FR-AN-08 (line chart) 

- <mark>DependencyBlockingList.tsx</mark> — FR-AN-09 

- <mark>RiskTrendChart.tsx</mark> — FR-AN-10 

- <mark>CycleTimeCard.tsx</mark> — FR-AN-07 

- <mark>RiskSummaryCard.tsx</mark> — FR-AN-10 current breakdown 

I'll use Recharts as the charting library since it's: 

- React-first 

- Widely used 

- Small enough 

- Works with Vite/Tailwind 

Let me structure the file layout, then the code, then tests. 

Since this is FYP-scale and reading the SRS, I should keep it clean. Let me write the full artifact. 

I need to be careful about: 

- Effective permission (from Artifact 27 pattern) 

- Query keys (from Artifact 27 §4) 

- Socket — no analytics socket event (E-027), so no socket listener 

- Loading/error/empty states for each card 

- Accessibility 

Let me write this in the style of the previous artifacts. 

ARTIFACT 39 — Frontend Analytics Dashboard (S11-08) 

DeepSeek Chat Export  |  Page 51 of 105 

##### **Document ID:** <mark>MOD-ANALYTICS-FE-001</mark> 

**Baseline:** SRS v2.0 §4.11 (FR-AN-01..10) · v2 Baseline §13 (formula contracts) · CA-01 · CA-09 · CA-14 · CA-18 · **ERRATA-001 §8 + E-008 + E-025..E-027** · Artifact 21 (Auth FE) · Artifact 23 (UI primitives) · Artifact 27 (Projects FE — effective-permission pattern) · **Artifact 38 (`MOD-ANALYTICS-001` backend)** · **PM-01..PM-06** 

**Scope:** Dashboard page at <mark>/projects/:projectId/analytics</mark> — completion card, overdue summary, status/priority distribution, workload table with severity chips, trend line chart, dependency-blocking list, risk trend chart **Charting library:** [Recharts](https://recharts.org) (React-native, SVG, small, no external service) **Status:** READY TO COMMIT 

### 0. Authority Statement 

##### **Verbatim SRS v2.0 §4.11 references:** 

|Source|Quote|
|---|---|
|**FR-AN-01**|_"System shall calculate project completion percentage."_|
|**FR-AN-02**|_"System shall count overdue tasks."_|
|**FR-AN-03**|_"System shall provide task status distribution."_|
|**FR-AN-04**|_"System shall provide priority distribution."_|
|**FR-AN-05**|_"System shall provide workload per member."_|
|**FR-AN-06**|_"System shall base analytics on actual stored data."_|
|**FR-AN-07**|_"System shall calculate cycle time where feasible."_|
|**FR-AN-08**|_"System shall calculate completion trends."_|
|**FR-AN-09**|_"System shall calculate dependency-related blocking."_|
|**FR-AN-10**<br>**I contract from**|_"System shall calculate project risk trends."_<br>**Artifact 38 backend:**|
|Endpoint|UI consumes|
|GET /analytics/|projects/:id<br>Completion, overdue, distributions, cycle time, dependency<br>summary, risk summary|
|GET /analytics/|projects/:id/workload<br>Per-member workload table|
|GET /analytics/|projects/:id/overdue<br>Overdue list (paginated)|
|GET /analytics/|projects/:id/trends<br>Weekly completion buckets|
|GET /analytics/|projects/:id/dependencies<br>Blocked tasks + open blockers|
|GET /analytics/|projects/:id/risks<br>Weekly risk buckets + current breakdown|



##### **UI contract from Artifact 38 backend:** 

**Binding errata:** 

DeepSeek Chat Export  |  Page 52 of 105 

|Erratum|Applied|
|---|---|
|**E-025**(additive endpoints)|All 6 endpoints consumed|
|**E-026**(workload thresholds from CA-14)|Severity chips use exact 4-level thresholds|
|**E-027**(read-only, no realtime)|No socket listeners; manual invalidation only|



**UI permission rule (from Artifact 27 §5):** every analytics route requires <mark>ANALYTICS_VIEW_BASIC</mark> (Artifact 22 §2). All four global roles hold it; project membership gates project scope. The dashboard is **read-only** — no mutating affordances anywhere in this slice. 

### 1. Traceability 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S11-08|FR-AN-01..10|UC-14|FE-AN-01..20|/analytics/projects/:id*|



Frontend test prefix: <mark>FE-AN-NN</mark> . 

### 2. Dependency 

Analytics is the first module that needs real charting. 

##### **Add to `frontend/package.json`:** 

**JSON** { "dependencies": { "recharts": "^2.13.0" } } 

##### **Why Recharts:** 

- React-native (composition over config objects) 

- Renders to SVG — accessible, testable, styleable with Tailwind classes on the wrapper 

- No canvas required 

- Small enough for FYP bundle budget (< 200 KB gzipped for what we use) 

- Widely used in production; well-documented 

##### **Alternatives rejected:** 

- Chart.js — imperative, canvas-based, harder to test 

- Nivo — heavier, overkill 

- Custom SVG — would cost a sprint just for chart primitives 

### 3. File Layout 

frontend/src/ ├── types/ │└── api.ts                                   # extend: analytics DTOs │ └── features/analytics/ 

DeepSeek Chat Export  |  Page 53 of 105 

|├─<br>|api/<br>─<br>|
|---|---|
|│|analytics.api.ts<br>└──|
|├─|<br><br>hooks/<br>─|
|│<br>│<br>│<br>│<br>│<br>│<br>├─<br>|useProjectAnalytics.ts<br>├──<br>useWorkload.ts<br>├──<br>useOverdue.ts<br>├──<br>useTrends.ts<br>├──<br>useDependenciesAnalytics.ts<br>├──<br>useRiskTrends.ts<br>└──<br>lib/<br>─<br>|
|│|severityStyles.ts                    # CA-14<br>color/tone mapping<br>├──<br>→|
|│|chartTheme.ts                        # shared axis/grid tokens<br>└──|
|├─|components/<br>─|
|│|MetricCard.tsx<br>├──|
|│<br>│<br>│<br>│<br>│<br>│|CompletionCard.tsx<br>├──<br>OverdueSummaryCard.tsx<br>├──<br>CycleTimeCard.tsx<br>├──<br>StatusDistribution.tsx<br>├──<br>PriorityDistribution.tsx<br>├──<br>WorkloadTable.tsx<br>├──|
|│<br>│|WorkloadSeverityChip.tsx<br>├──<br>OverdueTasksList.tsx<br>├──|
|│<br>│<br>│<br>│|CompletionTrendChart.tsx<br>├──<br>DependencyBlockingList.tsx<br>├──<br>RiskSummaryCard.tsx<br>├──<br>RiskTrendChart.tsx<br>├──|
|│<br>│<br>├─<br>│<br>└─|AnalyticsEmptyState.tsx<br>├──<br>AnalyticsErrorState.tsx<br>└──<br>pages/<br>─<br>ProjectAnalyticsPage.tsx<br>└──<br>__tests__/<br>─|
||severityStyles.test.ts<br>├──<br>CompletionCard.test.tsx<br>├──<br>StatusDistribution.test.tsx<br>├──<br>PriorityDistribution.test.tsx<br>├──<br>WorkloadTable.test.tsx<br>├──<br>WorkloadSeverityChip.test.tsx<br>├──<br>OverdueTasksList.test.tsx<br>├──<br>CompletionTrendChart.test.tsx<br>├──<br>DependencyBlockingList.test.tsx<br>├──|
||RiskTrendChart.test.tsx<br>├──<br>ProjectAnalyticsPage.test.tsx<br>└──|



### 4. Extend Shared Types 

##### **Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** 

/* ============================================================================ * Analytics types — mirror of Artifact 38 backend (MOD-ANALYTICS-001 §4) * ==========================================================================*/ 

DeepSeek Chat Export  |  Page 54 of 105 

export interface StatusDistribution { TODO: number; IN_PROGRESS: number; DONE: number; } export interface PriorityDistribution { LOW: number; MEDIUM: number; HIGH: number; CRITICAL: number; } export interface CycleTimeSummary { sampleSize: number; averageHours: number | null; medianHours: number | null; } export interface DependencyBlockingSummary { blockedTaskCount: number; openBlockerEdgeCount: number; averageOpenEdgeAgeHours: number | null; } export type WorkloadSeverity = 'Low' | 'Medium' | 'High' | 'Critical'; export interface RiskSummary { totalOpen: number; totalResolved: number; openBySeverity: { Low: number; Medium: number; High: number; Critical: number; }; openByType: { WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; }; } export interface ProjectAnalyticsDTO { projectId: string; generatedAt: string; completionPercentage: number; totalTasks: number; completedTasks: number; overdueTasks: number; 

DeepSeek Chat Export  |  Page 55 of 105 

statusDistribution: StatusDistribution; priorityDistribution: PriorityDistribution; cycleTime: CycleTimeSummary; dependencyBlocking: DependencyBlockingSummary; riskSummary: RiskSummary; } export interface WorkloadEntryDTO { userId: string; fullName: string; email: string; configuredCapacityHours: number; activeTaskCount: number; estimatedActiveHours: number; estimatedCompletedHours: number; overdueCount: number; highPriorityActiveCount: number; workloadRatio: number; severity: WorkloadSeverity; } export interface OverdueTaskDTO { id: string; title: string; status: TaskStatus; priority: Priority; dueDate: string; daysOverdue: number; assigneeIds: string[]; } export interface TrendBucketDTO { periodStart: string; periodEnd: string; createdCount: number; completedCount: number; cumulativeCompleted: number; } export interface TrendsDTO { projectId: string; weeks: number; buckets: TrendBucketDTO[]; } export interface BlockedTaskDTO { taskId: string; taskTitle: string; taskStatus: TaskStatus; openBlockers: Array<{ taskId: string; title: string; 

DeepSeek Chat Export  |  Page 56 of 105 

status: TaskStatus; ageHours: number; }>; } export interface DependenciesAnalyticsDTO { projectId: string; blockedTaskCount: number; openBlockerEdgeCount: number; averageOpenEdgeAgeHours: number | null; blockedTasks: BlockedTaskDTO[]; } export interface RiskTrendBucketDTO { periodStart: string; periodEnd: string; WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; total: number; } export interface RiskTrendsDTO { projectId: string; weeks: number; buckets: RiskTrendBucketDTO[]; currentOpenBySeverity: { Low: number; Medium: number; High: number; Critical: number; }; currentOpenByType: { WORKLOAD: number; DELAY: number; DEPENDENCY: number; PRIORITY: number; }; } 

### 5. API Client 

**File:** <mark>frontend/src/features/analytics/api/analytics.api.ts</mark> 

**TYPESCRIPT** import { apiGet, http } from '@/lib/api/http.js'; import type { DependenciesAnalyticsDTO, ListMeta, OverdueTaskDTO, 

DeepSeek Chat Export  |  Page 57 of 105 

ProjectAnalyticsDTO, RiskTrendsDTO, TrendsDTO, WorkloadEntryDTO } from '@/types/api.js'; export interface OverdueParams { page?: number; limit?: number; } export interface OverdueResult { rows: OverdueTaskDTO[]; meta: ListMeta; } export interface TrendsParams { weeks?: number; } export interface DependenciesParams { limit?: number; } export const analyticsApi = { getProjectSummary(projectId: string): Promise<ProjectAnalyticsDTO> { return apiGet<ProjectAnalyticsDTO>(`/analytics/projects/${projectId}`); }, getWorkload(projectId: string): Promise<WorkloadEntryDTO[]> { return apiGet<WorkloadEntryDTO[]>(`/analytics/projects/${projectId}/workload`); }, async getOverdue( projectId: string, params: OverdueParams = {} ): Promise<OverdueResult> { const { data } = await http.get<{ success: true; data: OverdueTaskDTO[]; meta: ListMeta; }>(`/analytics/projects/${projectId}/overdue`, { params: { page: params.page ?? 1, limit: params.limit ?? 20 } }); return { rows: data.data, meta: data.meta }; }, getTrends(projectId: string, params: TrendsParams = {}): Promise<TrendsDTO> { return apiGet<TrendsDTO>(`/analytics/projects/${projectId}/trends`, { weeks: params.weeks ?? 12 }); }, 

DeepSeek Chat Export  |  Page 58 of 105 

getDependencies( projectId: string, params: DependenciesParams = {} ): Promise<DependenciesAnalyticsDTO> { return apiGet<DependenciesAnalyticsDTO>( `/analytics/projects/${projectId}/dependencies`, { limit: params.limit ?? 20 } ); }, getRiskTrends(projectId: string, params: TrendsParams = {}): Promise<RiskTrendsDTO> { return apiGet<RiskTrendsDTO>(`/analytics/projects/${projectId}/risks`, { weeks: params.weeks ?? 12 }); } }; 

### 6. Query Hooks 

**File:** <mark>frontend/src/features/analytics/hooks/useProjectAnalytics.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { analyticsApi } from '../api/analytics.api.js'; export function useProjectAnalytics(projectId: string | undefined) { return useQuery({ queryKey: ['analytics', 'summary', projectId], queryFn: () => analyticsApi.getProjectSummary(projectId!), enabled: Boolean(projectId), staleTime: 30_000 }); } 

**File:** <mark>frontend/src/features/analytics/hooks/useWorkload.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { analyticsApi } from '../api/analytics.api.js'; export function useWorkload(projectId: string | undefined) { return useQuery({ queryKey: ['analytics', 'workload', projectId], queryFn: () => analyticsApi.getWorkload(projectId!), enabled: Boolean(projectId), staleTime: 30_000 }); } 

**File:** <mark>frontend/src/features/analytics/hooks/useOverdue.ts</mark> 

DeepSeek Chat Export  |  Page 59 of 105 

###### **TYPESCRIPT** 

import { keepPreviousData, useQuery } from '@tanstack/react-query'; import { analyticsApi, type OverdueParams } from '../api/analytics.api.js'; export function useOverdue( projectId: string | undefined, params: OverdueParams = {} ) { return useQuery({ queryKey: ['analytics', 'overdue', projectId, params], queryFn: () => analyticsApi.getOverdue(projectId!, params), enabled: Boolean(projectId), placeholderData: keepPreviousData, staleTime: 15_000 }); } 

##### **File:** <mark>frontend/src/features/analytics/hooks/useTrends.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { analyticsApi, type TrendsParams } from '../api/analytics.api.js'; export function useTrends( projectId: string | undefined, params: TrendsParams = {} ) { return useQuery({ queryKey: ['analytics', 'trends', projectId, params], queryFn: () => analyticsApi.getTrends(projectId!, params), enabled: Boolean(projectId), staleTime: 60_000 }); } 

##### **File:** <mark>frontend/src/features/analytics/hooks/useDependenciesAnalytics.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { analyticsApi, type DependenciesParams } from '../api/analytics.api.js'; export function useDependenciesAnalytics( projectId: string | undefined, params: DependenciesParams = {} ) { return useQuery({ queryKey: ['analytics', 'dependencies', projectId, params], queryFn: () => analyticsApi.getDependencies(projectId!, params), enabled: Boolean(projectId), staleTime: 30_000 }); } 

DeepSeek Chat Export  |  Page 60 of 105 

**File:** <mark>frontend/src/features/analytics/hooks/useRiskTrends.ts</mark> 

**TYPESCRIPT** import { useQuery } from '@tanstack/react-query'; import { analyticsApi, type TrendsParams } from '../api/analytics.api.js'; export function useRiskTrends( projectId: string | undefined, params: TrendsParams = {} ) { return useQuery({ queryKey: ['analytics', 'risk-trends', projectId, params], queryFn: () => analyticsApi.getRiskTrends(projectId!, params), enabled: Boolean(projectId), staleTime: 60_000 }); } 

**Why no socket invalidation:** Artifact 38 E-027 documents that analytics has no realtime event. The dashboard refreshes on mount, on manual refetch, or on window focus ( <mark>staleTime</mark> is tuned accordingly). A future release could listen to <mark>task.status_changed</mark> and invalidate <mark>['analytics', '*', projectId]</mark> — recorded as a §23 follow-up. 

### 7. Severity Styles (CA-14 thresholds) 

**File:** <mark>frontend/src/features/analytics/lib/severityStyles.ts</mark> 

**TYPESCRIPT** import type { WorkloadSeverity } from '@/types/api.js'; export interface SeverityStyle { label: WorkloadSeverity; chipClass: string; barClass: string; dotClass: string; } /** * CA-14 thresholds surfaced to the UI. Values are baked into the backend * response (Artifact 38 §5); the UI only styles them. */ export const SEVERITY_STYLE: Record<WorkloadSeverity, SeverityStyle> = { Low: { label: 'Low', chipClass: 'bg-emerald-50 text-emerald-700 border-emerald-200', barClass: 'bg-emerald-500', dotClass: 'bg-emerald-500' }, Medium: { label: 'Medium', chipClass: 'bg-sky-50 text-sky-700 border-sky-200', barClass: 'bg-sky-500', dotClass: 'bg-sky-500' 

DeepSeek Chat Export  |  Page 61 of 105 

}, High: { label: 'High', chipClass: 'bg-amber-50 text-amber-800 border-amber-200', barClass: 'bg-amber-500', dotClass: 'bg-amber-500' }, Critical: { label: 'Critical', chipClass: 'bg-red-50 text-red-700 border-red-200', barClass: 'bg-red-500', dotClass: 'bg-red-500' } }; 

**File:** <mark>frontend/src/features/analytics/lib/chartTheme.ts</mark> 

**TYPESCRIPT** /** * Shared chart tokens — used across every Recharts surface. * Kept as plain constants so tests and design reviews can assert them. */ export const CHART = { grid: { stroke: '#e2e8f0', strokeDasharray: '3 3' }, axis: { stroke: '#94a3b8', tick: { fill: '#64748b', fontSize: 11 } }, colors: { brand: '#1a3a6b', accent: '#d97706', todo: '#94a3b8', inProgress: '#3b82f6', done: '#10b981', priorityLow: '#94a3b8', priorityMedium: '#0ea5e9', priorityHigh: '#f59e0b', priorityCritical: '#dc2626', riskWorkload: '#8b5cf6', riskDelay: '#f59e0b', riskDependency: '#0ea5e9', riskPriority: '#dc2626' } } as const; 

8. Metric Primitives 

DeepSeek Chat Export  |  Page 62 of 105 

**File:** <mark>frontend/src/features/analytics/components/MetricCard.tsx</mark> 

**TYPESCRIPT** import type { ReactNode } from 'react'; interface MetricCardProps { label: string; value: string | number; /** Optional secondary line under the value. */ hint?: string; /** Optional footer node (chart, chip row, sparkline). */ footer?: ReactNode; /** Optional leading glyph/emoji. */ icon?: ReactNode; /** Optional tone for emphasis. */ tone?: 'default' | 'warning' | 'danger' | 'success'; } const TONE_RING: Record<NonNullable<MetricCardProps['tone']>, string> = { default: 'border-slate-200', success: 'border-emerald-200', warning: 'border-amber-200', danger: 'border-red-200' }; export function MetricCard({ label, value, hint, footer, icon, tone = 'default' }: MetricCardProps) { return ( <div className={`rounded-xl border bg-white p-4 shadow-sm ${TONE_RING[tone]}`} role="group" aria-label={label} > <div className="flex items-center gap-2"> {icon && ( <span aria-hidden="true" className="text-lg leading-none"> {icon} </span> )} <h3 className="text-xs uppercase tracking-wide text-slate-500">{label}</h3> </div> <div className="mt-2 text-2xl font-bold text-slate-800">{value}</div> {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>} {footer && <div className="mt-3">{footer}</div>} </div> ); } 

DeepSeek Chat Export  |  Page 63 of 105 

**File:** <mark>frontend/src/features/analytics/components/CompletionCard.tsx</mark> 

**TYPESCRIPT** import { MetricCard } from './MetricCard.js'; interface CompletionCardProps { percentage: number; completedTasks: number; totalTasks: number; loading: boolean; } export function CompletionCard({ percentage, completedTasks, totalTasks, loading }: CompletionCardProps) { const clamped = Math.max(0, Math.min(100, percentage)); const tone = clamped >= 75 ? 'success' : clamped >= 40 ? 'default' : 'warning'; return ( <MetricCard label="Completion" value={loading ? '—' : `${clamped.toFixed(1)}%`} hint={ loading ? undefined : `${completedTasks} of ${totalTasks} tasks done` } tone={tone} icon="📈" footer={ <div className="h-2 w-full overflow-hidden rounded bg-slate-100" role="progressbar" aria-valuenow={Math.round(clamped)} aria-valuemin={0} aria-valuemax={100} aria-label="Project completion percentage" > <div className={`h-full transition-all ${ clamped >= 75 ? 'bg-emerald-500' : clamped >= 40 ? 'bg-brand-primary' : 'bg-amber-500' }`} style={{ width: `${clamped}%` }} /> </div> } /> 

DeepSeek Chat Export  |  Page 64 of 105 

); } 

**File:** <mark>frontend/src/features/analytics/components/OverdueSummaryCard.tsx</mark> 

**TYPESCRIPT** import { MetricCard } from './MetricCard.js'; interface OverdueSummaryCardProps { overdue: number; total: number; loading: boolean; } export function OverdueSummaryCard({ overdue, total, loading }: OverdueSummaryCardProps) { const ratio = total > 0 ? overdue / total : 0; const tone = overdue === 0 ? 'success' : ratio >= 0.25 ? 'danger' : 'warning'; return ( <MetricCard label="Overdue tasks" value={loading ? '—' : overdue} hint={loading ? undefined : `${Math.round(ratio * 100)}% of all tasks`} tone={tone} icon="⏰" /> ); } 

**File:** <mark>frontend/src/features/analytics/components/CycleTimeCard.tsx</mark> 

**TYPESCRIPT** import { MetricCard } from './MetricCard.js'; import type { CycleTimeSummary } from '@/types/api.js'; interface CycleTimeCardProps { cycleTime: CycleTimeSummary; loading: boolean; } function formatHours(hours: number | null): string { if (hours === null) return '—'; if (hours < 24) return `${hours.toFixed(1)} h`; const days = hours / 24; return `${days.toFixed(1)} d`; } export function CycleTimeCard({ cycleTime, loading }: CycleTimeCardProps) { 

DeepSeek Chat Export  |  Page 65 of 105 

const { sampleSize, averageHours, medianHours } = cycleTime; return ( <MetricCard label="Cycle time" value={loading ? '—' : formatHours(averageHours)} hint={ loading ? undefined : sampleSize === 0 ? 'No completed tasks yet' : `Median ${formatHours(medianHours)} · ${sampleSize} sample${sampleSize === 1 ? '' : 's'}` } icon="🕒" /> ); } 

### 9. Distribution Components 

**File:** <mark>frontend/src/features/analytics/components/StatusDistribution.tsx</mark> 

**TYPESCRIPT** import type { StatusDistribution as Dist } from '@/types/api.js'; import { CHART } from '../lib/chartTheme.js'; interface StatusDistributionProps { distribution: Dist; loading: boolean; } const SEGMENTS = [ { key: 'TODO' as const, label: 'To do', color: CHART.colors.todo }, { key: 'IN_PROGRESS' as const, label: 'In progress', color: CHART.colors.inProgress }, { key: 'DONE' as const, label: 'Done', color: CHART.colors.done } ]; export function StatusDistribution({ distribution, loading }: StatusDistributionProps) { const total = SEGMENTS.reduce((sum, s) => sum + distribution[s.key], 0); return ( <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Status distribution </h3> {loading ? ( <div className="mt-3 h-6 animate-pulse rounded bg-slate-100" /> ) : total === 0 ? ( <p className="mt-3 text-sm text-slate-500">No tasks yet.</p> ) : ( <> 

DeepSeek Chat Export  |  Page 66 of 105 

<div className="mt-3 flex h-3 overflow-hidden rounded-full" role="img" aria-label={`Status distribution: ${SEGMENTS.map( (s) => `${s.label} ${distribution[s.key]}` ).join(', ')}`} > {SEGMENTS.map((s) => { const count = distribution[s.key]; const pct = (count / total) * 100; if (pct === 0) return null; return ( <div key={s.key} className="h-full" style={{ width: `${pct}%`, background: s.color }} title={`${s.label}: ${count} (${pct.toFixed(1)}%)`} /> ); })} </div> <ul className="mt-3 grid grid-cols-3 gap-2 text-xs"> {SEGMENTS.map((s) => { const count = distribution[s.key]; const pct = total > 0 ? (count / total) * 100 : 0; return ( <li key={s.key} className="flex items-center gap-1.5"> <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" /> <span className="text-slate-600">{s.label}</span> <span className="ml-auto font-medium text-slate-800">{count}</span> <span className="text-slate-400">({pct.toFixed(0)}%)</span> </li> ); })} </ul> </> )} </section> ); } 

**File:** <mark>frontend/src/features/analytics/components/PriorityDistribution.tsx</mark> 

###### **TYPESCRIPT** 

import type { PriorityDistribution as Dist } from '@/types/api.js'; import { CHART } from '../lib/chartTheme.js'; 

DeepSeek Chat Export  |  Page 67 of 105 

interface PriorityDistributionProps { distribution: Dist; loading: boolean; } 

const SEGMENTS = [ { key: 'LOW' as const, label: 'Low', color: CHART.colors.priorityLow }, { key: 'MEDIUM' as const, label: 'Medium', color: CHART.colors.priorityMedium }, { key: 'HIGH' as const, label: 'High', color: CHART.colors.priorityHigh }, { key: 'CRITICAL' as const, label: 'Critical', color: CHART.colors.priorityCritical } ]; export function PriorityDistribution({ distribution, loading }: PriorityDistributionProps) { const total = SEGMENTS.reduce((sum, s) => sum + distribution[s.key], 0); 

return ( <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Priority distribution </h3> {loading ? ( <div className="mt-3 h-6 animate-pulse rounded bg-slate-100" /> ) : total === 0 ? ( <p className="mt-3 text-sm text-slate-500">No tasks yet.</p> ) : ( <> <div className="mt-3 flex h-3 overflow-hidden rounded-full" role="img" aria-label={`Priority distribution: ${SEGMENTS.map( (s) => `${s.label} ${distribution[s.key]}` ).join(', ')}`} > {SEGMENTS.map((s) => { const count = distribution[s.key]; const pct = (count / total) * 100; if (pct === 0) return null; return ( <div key={s.key} className="h-full" style={{ width: `${pct}%`, background: s.color }} title={`${s.label}: ${count} (${pct.toFixed(1)}%)`} /> ); })} </div> 

DeepSeek Chat Export  |  Page 68 of 105 

<ul className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4"> {SEGMENTS.map((s) => { const count = distribution[s.key]; return ( <li key={s.key} className="flex items-center gap-1.5"> <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" /> <span className="text-slate-600">{s.label}</span> <span className="ml-auto font-medium text-slate-800">{count}</span> </li> ); })} </ul> </> )} </section> ); } 

10. Workload Table 

**File:** <mark>frontend/src/features/analytics/components/WorkloadSeverityChip.tsx</mark> 

**TYPESCRIPT** import type { WorkloadSeverity } from '@/types/api.js'; import { SEVERITY_STYLE } from '../lib/severityStyles.js'; export function WorkloadSeverityChip({ severity }: { severity: WorkloadSeverity }) { const style = SEVERITY_STYLE[severity]; return ( <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium $ {style.chipClass}`} title={`CA-14 workload level: ${severity}`} > <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${style.dotClass}`} aria-hidden="true" /> {style.label} </span> ); } 

**File:** <mark>frontend/src/features/analytics/components/WorkloadTable.tsx</mark> 

**TYPESCRIPT** import type { WorkloadEntryDTO } from '@/types/api.js'; 

DeepSeek Chat Export  |  Page 69 of 105 

import { WorkloadSeverityChip } from './WorkloadSeverityChip.js'; import { SEVERITY_STYLE } from '../lib/severityStyles.js'; interface WorkloadTableProps { rows: WorkloadEntryDTO[]; loading: boolean; } export function WorkloadTable({ rows, loading }: WorkloadTableProps) { return ( <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> <header className="border-b border-slate-200 px-4 py-3"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Workload per member </h3> </header> <div className="overflow-x-auto"> <table className="min-w-full divide-y divide-slate-200 text-sm"> <thead className="bg-slate-50"> <tr> <th className="px-4 py-2 text-left font-medium text-slate-600">Member</th> <th className="px-4 py-2 text-right font-medium text-slate-600">Active</th> <th className="px-4 py-2 text-right font-medium text-slate-600">Effort (h)</th> <th className="px-4 py-2 text-right font-medium text-slate-600">Capacity</th> <th className="px-4 py-2 text-left font-medium text-slate-600">Ratio</th> <th className="px-4 py-2 text-left font-medium text-slate-600">Severity</th> <th className="px-4 py-2 text-right font-medium text-slate-600">Overdue</th> <th className="px-4 py-2 text-right font-medium text-slate-600">High/Crit</th> </tr> </thead> <tbody className="divide-y divide-slate-100"> {loading && rows.length === 0 && ( <tr> <td colSpan={8} className="px-4 py-8 text-center text-slate-500"> Loading workload… </td> </tr> )} {!loading && rows.length === 0 && ( <tr> <td colSpan={8} className="px-4 py-8 text-center text-slate-500"> No assignees on this project yet. </td> </tr> )} {rows.map((r) => { const style = SEVERITY_STYLE[r.severity]; const pct = Math.min(200, r.workloadRatio * 100); return ( <tr key={r.userId} className="hover:bg-slate-50"> <td className="px-4 py-2"> 

DeepSeek Chat Export  |  Page 70 of 105 

<div className="font-medium text-slate-800">{r.fullName}</div> <div className="text-xs text-slate-500">{r.email}</div> </td> <td className="px-4 py-2 text-right text-slate-700"> {r.activeTaskCount} </td> <td className="px-4 py-2 text-right text-slate-700"> {r.estimatedActiveHours.toFixed(1)} </td> <td className="px-4 py-2 text-right text-slate-700"> {r.configuredCapacityHours} h </td> <td className="px-4 py-2"> <div className="flex items-center gap-2"> <div className="h-1.5 w-24 overflow-hidden rounded bg-slate-100"> <div className={`h-full ${style.barClass}`} style={{ width: `${Math.min(100, pct / 2)}%` }} aria-hidden="true" /> </div> <span className="tabular-nums text-xs text-slate-600"> {r.workloadRatio.toFixed(2)} </span> </div> </td> <td className="px-4 py-2"> <WorkloadSeverityChip severity={r.severity} /> </td> <td className="px-4 py-2 text-right text-slate-700"> {r.overdueCount > 0 ? ( <span className="font-medium text-red-600"> {r.overdueCount} </span> ) : ( <span className="text-slate-400">0</span> )} </td> <td className="px-4 py-2 text-right text-slate-700"> {r.highPriorityActiveCount > 0 ? ( <span className="font-medium text-amber-700"> {r.highPriorityActiveCount} </span> ) : ( <span className="text-slate-400">0</span> )} </td> </tr> ); })} </tbody> </table> 

DeepSeek Chat Export  |  Page 71 of 105 

</div> </section> ); } 

**Note on the ratio bar:** the visual bar is capped at 200% ratio (50% width per unit), so ratios ≥ 2.0 saturate. The numeric value is always shown so saturation never hides information. A follow-up could switch to a log scale. 

### 11. Overdue List 

**File:** <mark>frontend/src/features/analytics/components/OverdueTasksList.tsx</mark> 

**TYPESCRIPT** import { useState } from 'react'; import { Link } from 'react-router-dom'; import type { OverdueTaskDTO } from '@/types/api.js'; import { TaskStatusBadge } from '@/features/tasks/components/TaskStatusBadge.js'; import { PriorityBadge } from '@/features/tasks/components/PriorityBadge.js'; import { Pagination } from '@/components/ui/Pagination.js'; 

interface OverdueTasksListProps { projectId: string; rows: OverdueTaskDTO[]; meta: { page: number; limit: number; total: number; totalPages: number } | null; loading: boolean; onPageChange: (page: number) => void; } export function OverdueTasksList({ projectId, rows, meta, loading, onPageChange }: OverdueTasksListProps) { return ( <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> <header className="flex items-baseline justify-between border-b border-slate-200 px-4 py-3"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Overdue tasks </h3> {meta && ( <span className="text-xs text-slate-500">{meta.total} total</span> )} </header> <ul className="divide-y divide-slate-100"> {loading && rows.length === 0 && ( <li className="px-4 py-6 text-center text-sm text-slate-500"> Loading overdue tasks… </li> )} 

DeepSeek Chat Export  |  Page 72 of 105 

{!loading && rows.length === 0 && ( <li className="px-4 py-6 text-center text-sm text-slate-500"> No overdue tasks. ⏰ </li> )} {rows.map((t) => ( <li key={t.id} className="flex items-start gap-3 px-4 py-3"> <div className="min-w-0 flex-1"> <div className="flex items-center gap-2"> <span className="truncate text-sm font-medium text-slate-800"> {t.title} </span> <TaskStatusBadge status={t.status} /> <PriorityBadge priority={t.priority} /> </div> <div className="mt-0.5 text-xs text-slate-500"> Due {new Date(t.dueDate).toLocaleDateString()} ·{' '} <span className="font-medium text-red-600"> {t.daysOverdue} day{t.daysOverdue === 1 ? '' : 's'} overdue </span> </div> </div> <Link to={`/projects/${projectId}/tasks`} className="shrink-0 text-xs text-brand-primary hover:underline" > Open project tasks </Link> </li> ))} </ul> {meta && meta.totalPages > 1 && ( <Pagination meta={meta} onPageChange={onPageChange} disabled={loading} /> )} </section> ); } 

**Dependency note:** <mark>TaskStatusBadge</mark> and <mark>PriorityBadge</mark> live in the tasks feature (Artifact 29 §10). Per Artifact 11 §16 F8, cross-feature **internal** imports are discouraged. Because these two badges are used by three separate features now (tasks, comments, analytics), they should be promoted to <mark>components/ui/</mark> . That refactor is scheduled as a follow-up (§23); for the current slice, import them from their current location as a pragmatic choice, and record the intent. 

12. Trend Line Chart (Recharts) 

**File:** <mark>frontend/src/features/analytics/components/CompletionTrendChart.tsx</mark> 

**TYPESCRIPT** import { CartesianGrid, 

DeepSeek Chat Export  |  Page 73 of 105 

Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'; import type { TrendBucketDTO } from '@/types/api.js'; import { CHART } from '../lib/chartTheme.js'; interface CompletionTrendChartProps { buckets: TrendBucketDTO[]; loading: boolean; } interface ChartPoint { week: string; created: number; completed: number; cumulative: number; } function toPoints(buckets: TrendBucketDTO[]): ChartPoint[] { return buckets.map((b) => ({ week: new Date(b.periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), created: b.createdCount, completed: b.completedCount, cumulative: b.cumulativeCompleted })); } export function CompletionTrendChart({ buckets, loading }: CompletionTrendChartProps) { const hasData = buckets.some( (b) => b.createdCount > 0 || b.completedCount > 0 ); return ( <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Completion trends </h3> <p className="mt-1 text-xs text-slate-500"> Weekly created vs. completed tasks, with cumulative completion. </p> 

DeepSeek Chat Export  |  Page 74 of 105 

<div className="mt-3 h-64" role="img" aria-label="Weekly completion trends line chart"> {loading ? ( <div className="h-full animate-pulse rounded bg-slate-100" /> ) : !hasData ? ( <div className="flex h-full items-center justify-center text-sm text-slate-500"> No task activity in the selected window. </div> ) : ( <ResponsiveContainer width="100%" height="100%"> <LineChart data={toPoints(buckets)} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}> <CartesianGrid stroke={CHART.grid.stroke} strokeDasharray={CHART.grid.strokeDasharray} /> <XAxis dataKey="week" stroke={CHART.axis.stroke} tick={CHART.axis.tick} /> <YAxis stroke={CHART.axis.stroke} tick={CHART.axis.tick} allowDecimals={false} /> <Tooltip contentStyle={{ fontSize: 12 }} labelStyle={{ color: '#334155', fontWeight: 500 }} /> <Legend verticalAlign="top" height={24} wrapperStyle={{ fontSize: 12 }} /> <Line type="monotone" dataKey="created" name="Created" stroke={CHART.colors.todo} strokeWidth={2} dot={false} /> <Line type="monotone" dataKey="completed" name="Completed" stroke={CHART.colors.done} strokeWidth={2} dot={false} /> <Line type="monotone" dataKey="cumulative" 

DeepSeek Chat Export  |  Page 75 of 105 

name="Cumulative done" stroke={CHART.colors.brand} strokeWidth={2} strokeDasharray="4 2" dot={false} /> </LineChart> </ResponsiveContainer> )} </div> </section> ); } 

### 13. Dependency Blocking List 

**File:** <mark>frontend/src/features/analytics/components/DependencyBlockingList.tsx</mark> 

###### **TYPESCRIPT** 

import { Link } from 'react-router-dom'; import type { BlockedTaskDTO, DependenciesAnalyticsDTO } from '@/types/api.js'; import { TaskStatusBadge } from '@/features/tasks/components/TaskStatusBadge.js'; interface DependencyBlockingListProps { projectId: string; data: DependenciesAnalyticsDTO | undefined; loading: boolean; } function formatAge(hours: number): string { if (hours < 24) return `${hours.toFixed(1)} h`; const days = hours / 24; return `${days.toFixed(1)} d`; } function BlockedRow({ projectId, blocked }: { projectId: string; blocked: BlockedTaskDTO; }) { return ( <li className="px-4 py-3"> <div className="flex items-center gap-2"> <span className="truncate text-sm font-medium text-slate-800"> {blocked.taskTitle} </span> <TaskStatusBadge status={blocked.taskStatus} /> <span className="ml-auto text-xs text-slate-500"> {blocked.openBlockers.length} open blocker 

DeepSeek Chat Export  |  Page 76 of 105 

{blocked.openBlockers.length === 1 ? '' : 's'} </span> </div> <ul className="mt-2 space-y-1 pl-3 text-xs"> {blocked.openBlockers.map((b) => ( <li key={b.taskId} className="flex items-center gap-2"> <span aria-hidden="true" className="text-slate-400"> ↳ </span> <span className="truncate text-slate-700">{b.title}</span> <TaskStatusBadge status={b.status} /> <span className="ml-auto text-slate-500">open for {formatAge(b.ageHours)}</span> </li> ))} </ul> <div className="mt-2"> <Link to={`/projects/${projectId}/tasks`} className="text-xs text-brand-primary hover:underline" > Manage in project tasks </Link> </div> </li> ); } export function DependencyBlockingList({ projectId, data, loading }: DependencyBlockingListProps) { const summary = data; const rows = summary?.blockedTasks ?? []; return ( <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> <header className="flex items-baseline justify-between border-b border-slate-200 px-4 py-3"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Dependency blocking </h3> {summary && ( <span className="text-xs text-slate-500"> {summary.blockedTaskCount} blocked task {summary.blockedTaskCount === 1 ? '' : 's'} ·{' '} {summary.openBlockerEdgeCount} open edge {summary.openBlockerEdgeCount === 1 ? '' : 's'} </span> )} </header> {loading && !summary ? ( 

DeepSeek Chat Export  |  Page 77 of 105 

<div className="px-4 py-6 text-center text-sm text-slate-500"> Loading dependency analysis… </div> ) : rows.length === 0 ? ( <div className="px-4 py-6 text-center text-sm text-slate-500"> No open dependencies. All blockers are done. </div> ) : ( <ul className="divide-y divide-slate-100"> {rows.map((b) => ( <BlockedRow key={b.taskId} projectId={projectId} blocked={b} /> ))} </ul> )} </section> ); } 

### 14. Risk Components 

**File:** <mark>frontend/src/features/analytics/components/RiskSummaryCard.tsx</mark> **TYPESCRIPT** import type { RiskSummary } from '@/types/api.js'; import { CHART } from '../lib/chartTheme.js'; import { MetricCard } from './MetricCard.js'; interface RiskSummaryCardProps { summary: RiskSummary; loading: boolean; } const TYPE_META: Array<{ key: keyof RiskSummary['openByType']; label: string; color: string }> = [ { key: 'WORKLOAD', label: 'Workload', color: CHART.colors.riskWorkload }, { key: 'DELAY', label: 'Delay', color: CHART.colors.riskDelay }, { key: 'DEPENDENCY', label: 'Dependency', color: CHART.colors.riskDependency }, { key: 'PRIORITY', label: 'Priority', color: CHART.colors.riskPriority } ]; export function RiskSummaryCard({ summary, loading }: RiskSummaryCardProps) { const tone = summary.totalOpen === 0 ? 'success' : summary.openBySeverity.Critical > 0 ? 'danger' : 'warning'; return ( <MetricCard label="Open risks (PIRAE)" value={loading ? '—' : summary.totalOpen} hint={ loading ? undefined : `${summary.totalResolved} resolved · ${summary.openBySeverity.High + 

DeepSeek Chat Export  |  Page 78 of 105 

summary.openBySeverity.Critical} high/critical` } tone={tone} icon="⚠️�" footer={ !loading && summary.totalOpen > 0 ? ( <ul className="space-y-1 text-xs"> {TYPE_META.map((m) => { const value = summary.openByType[m.key]; return ( <li key={m.key} className="flex items-center gap-2"> <span className="inline-block h-2 w-2 rounded-full" style={{ background: m.color }} aria-hidden="true" /> <span className="text-slate-600">{m.label}</span> <span className="ml-auto font-medium text-slate-800">{value}</span> </li> ); })} </ul> ) : undefined } /> ); } 

**File:** <mark>frontend/src/features/analytics/components/RiskTrendChart.tsx</mark> 

**TYPESCRIPT** import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'; import type { RiskTrendBucketDTO } from '@/types/api.js'; import { CHART } from '../lib/chartTheme.js'; interface RiskTrendChartProps { buckets: RiskTrendBucketDTO[]; loading: boolean; } interface ChartPoint { week: string; WORKLOAD: number; 

DeepSeek Chat Export  |  Page 79 of 105 

DELAY: number; DEPENDENCY: number; PRIORITY: number; } function toPoints(buckets: RiskTrendBucketDTO[]): ChartPoint[] { return buckets.map((b) => ({ week: new Date(b.periodStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), WORKLOAD: b.WORKLOAD, DELAY: b.DELAY, DEPENDENCY: b.DEPENDENCY, PRIORITY: b.PRIORITY })); } export function RiskTrendChart({ buckets, loading }: RiskTrendChartProps) { const hasData = buckets.some((b) => b.total > 0); return ( <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"> <h3 className="text-xs uppercase tracking-wide text-slate-500"> Risk trends </h3> <p className="mt-1 text-xs text-slate-500"> PIRAE risk detections per week, split by category. </p> <div className="mt-3 h-64" role="img" aria-label="Weekly PIRAE risk trends stacked bar chart"> {loading ? ( <div className="h-full animate-pulse rounded bg-slate-100" /> ) : !hasData ? ( <div className="flex h-full items-center justify-center text-sm text-slate-500"> No risks detected in the selected window. </div> ) : ( <ResponsiveContainer width="100%" height="100%"> <BarChart data={toPoints(buckets)} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}> <CartesianGrid stroke={CHART.grid.stroke} strokeDasharray={CHART.grid.strokeDasharray} /> <XAxis dataKey="week" stroke={CHART.axis.stroke} tick={CHART.axis.tick} /> <YAxis stroke={CHART.axis.stroke} tick={CHART.axis.tick} allowDecimals={false} /> <Tooltip contentStyle={{ fontSize: 12 }} /> <Legend verticalAlign="top" height={24} wrapperStyle={{ fontSize: 12 }} /> 

DeepSeek Chat Export  |  Page 80 of 105 

<Bar dataKey="WORKLOAD" name="Workload" stackId="risk" fill={CHART.colors.riskWorkload} /> <Bar dataKey="DELAY" name="Delay" stackId="risk" fill={CHART.colors.riskDelay} /> <Bar dataKey="DEPENDENCY" name="Dependency" stackId="risk" fill={CHART.colors.riskDependency} /> <Bar dataKey="PRIORITY" name="Priority" stackId="risk" fill={CHART.colors.riskPriority} /> </BarChart> </ResponsiveContainer> )} </div> </section> ); } 

### 15. Empty / Error States 

**File:** <mark>frontend/src/features/analytics/components/AnalyticsEmptyState.tsx</mark> 

###### **TYPESCRIPT** 

interface AnalyticsEmptyStateProps { projectId: string; } 

export function AnalyticsEmptyState({ projectId }: AnalyticsEmptyStateProps) { return ( <main className="mx-auto max-w-3xl px-6 py-16 text-center"> <div className="text-4xl" aria-hidden="true">📊</div> <h1 className="mt-4 text-xl font-bold text-slate-800"> No analytics to show yet </h1> <p className="mt-2 text-sm text-slate-500"> Create tasks and assign them to members to start seeing project metrics. </p> <a href={`/projects/${projectId}/tasks`} className="mt-6 inline-block rounded-md bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary/90" > Go to tasks </a> </main> ); } 

**File:** <mark>frontend/src/features/analytics/components/AnalyticsErrorState.tsx</mark> 

###### **TYPESCRIPT** 

import { Link } from 'react-router-dom'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; interface AnalyticsErrorStateProps { 

DeepSeek Chat Export  |  Page 81 of 105 

error: unknown; } export function AnalyticsErrorState({ error }: AnalyticsErrorStateProps) { const apiError = getApiError(error); const ux = toErrorUX(apiError); return ( <main className="mx-auto max-w-3xl px-6 py-16 text-center"> <div className="text-4xl" aria-hidden="true">⏰</div> <h1 className="mt-4 text-xl font-bold text-slate-800"> Could not load analytics </h1> <p className="mt-2 text-sm text-slate-600">{ux.message}</p> {apiError.correlationId && ( <p className="mt-1 text-xs text-slate-400"> Reference: {apiError.correlationId} </p> )} <Link to="/projects" className="mt-6 inline-block rounded-md border border-slate-300 px-4 py-2 text-sm textslate-700 hover:bg-slate-50" > Back to projects </Link> </main> ); } 

### 16. Dashboard Page 

**File:** <mark>frontend/src/features/analytics/pages/ProjectAnalyticsPage.tsx</mark> 

**TYPESCRIPT** 

import { useMemo, useState } from 'react'; import { useParams, Link } from 'react-router-dom'; import { useProject } from '@/features/projects/hooks/useProject.js'; import { useProjectAnalytics } from '../hooks/useProjectAnalytics.js'; import { useWorkload } from '../hooks/useWorkload.js'; import { useOverdue } from '../hooks/useOverdue.js'; import { useTrends } from '../hooks/useTrends.js'; import { useDependenciesAnalytics } from '../hooks/useDependenciesAnalytics.js'; import { useRiskTrends } from '../hooks/useRiskTrends.js'; import { CompletionCard } from '../components/CompletionCard.js'; import { OverdueSummaryCard } from '../components/OverdueSummaryCard.js'; import { CycleTimeCard } from '../components/CycleTimeCard.js'; import { StatusDistribution } from '../components/StatusDistribution.js'; import { PriorityDistribution } from '../components/PriorityDistribution.js'; import { WorkloadTable } from '../components/WorkloadTable.js'; import { OverdueTasksList } from '../components/OverdueTasksList.js'; 

DeepSeek Chat Export  |  Page 82 of 105 

import { CompletionTrendChart } from '../components/CompletionTrendChart.js'; import { DependencyBlockingList } from '../components/DependencyBlockingList.js'; import { RiskSummaryCard } from '../components/RiskSummaryCard.js'; import { RiskTrendChart } from '../components/RiskTrendChart.js'; import { AnalyticsErrorState } from '../components/AnalyticsErrorState.js'; import { AnalyticsEmptyState } from '../components/AnalyticsEmptyState.js'; 

const OVERDUE_PAGE_SIZE = 10; 

export function ProjectAnalyticsPage() { const { projectId } = useParams<{ projectId: string }>(); const { data: project, isLoading: projectLoading, isError: projectError, error: projectErr } = useProject(projectId); const summary = useProjectAnalytics(projectId); const workload = useWorkload(projectId); const trends = useTrends(projectId, { weeks: 12 }); const dependencies = useDependenciesAnalytics(projectId, { limit: 20 }); const risks = useRiskTrends(projectId, { weeks: 12 }); const [overduePage, setOverduePage] = useState(1); const overdue = useOverdue(projectId, { page: overduePage, limit: OVERDUE_PAGE_SIZE }); 

const hasAnyData = useMemo( () => (summary.data?.totalTasks ?? 0) > 0, [summary.data?.totalTasks] ); if (projectError) return <AnalyticsErrorState error={projectErr} />; if (summary.error) return <AnalyticsErrorState error={summary.error} />; 

return ( <main className="mx-auto max-w-7xl px-6 py-8"> <header className="mb-6 flex items-start justify-between"> <div> <p className="text-xs text-slate-500"> <Link to="/projects" className="hover:underline">Projects</Link> {' / '} <Link to={`/projects/${projectId}`} className="hover:underline"> {projectLoading ? '…' : project?.title ?? 'Project'} </Link> {' / Analytics'} </p> <h1 className="mt-1 text-2xl font-bold text-slate-800"> Analytics </h1> {summary.data && ( <p className="mt-1 text-xs text-slate-500"> Generated{' '} {new Date(summary.data.generatedAt).toLocaleString()} </p> )} 

DeepSeek Chat Export  |  Page 83 of 105 

</div> <div className="flex gap-2"> <Link to={`/projects/${projectId}/tasks`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50" > Tasks </Link> <Link to={`/projects/${projectId}`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50" > Project </Link> </div> </header> {summary.isLoading ? ( <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"> {Array.from({ length: 4 }).map((_, i) => ( <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-100" /> ))} </div> ) : !hasAnyData ? ( <AnalyticsEmptyState projectId={projectId ?? ''} /> ) : ( <> {/* ---------- Top row: metric cards ---------- */} <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"> <CompletionCard percentage={summary.data!.completionPercentage} completedTasks={summary.data!.completedTasks} totalTasks={summary.data!.totalTasks} loading={false} /> <OverdueSummaryCard overdue={summary.data!.overdueTasks} total={summary.data!.totalTasks} loading={false} /> <CycleTimeCard cycleTime={summary.data!.cycleTime} loading={false} /> <RiskSummaryCard summary={summary.data!.riskSummary} loading={false} /> </section> {/* ---------- Second row: distributions ---------- */} <section className="mt-6 grid gap-4 md:grid-cols-2"> <StatusDistribution distribution={summary.data!.statusDistribution} loading={false} /> 

DeepSeek Chat Export  |  Page 84 of 105 

<PriorityDistribution distribution={summary.data!.priorityDistribution} loading={false} /> </section> {/* ---------- Third row: trends + risk trends ---------- */} <section className="mt-6 grid gap-4 lg:grid-cols-2"> <CompletionTrendChart buckets={trends.data?.buckets ?? []} loading={trends.isLoading} /> <RiskTrendChart buckets={risks.data?.buckets ?? []} loading={risks.isLoading} /> </section> {/* ---------- Fourth row: workload table ---------- */} <section className="mt-6"> <WorkloadTable rows={workload.data ?? []} loading={workload.isLoading} /> </section> {/* ---------- Fifth row: overdue + dependencies ---------- */} <section className="mt-6 grid gap-4 lg:grid-cols-2"> <OverdueTasksList projectId={projectId ?? ''} rows={overdue.data?.rows ?? []} meta={overdue.data?.meta ?? null} loading={overdue.isLoading || overdue.isFetching} onPageChange={setOverduePage} /> <DependencyBlockingList projectId={projectId ?? ''} data={dependencies.data} loading={dependencies.isLoading} /> </section> </> )} </main> ); } 

### 17. Routes 

**Patch `frontend/src/app/routes.tsx`** — add the analytics route inside <mark>AppShell</mark> : 

DeepSeek Chat Export  |  Page 85 of 105 

###### **TYPESCRIPT** 

import { ProjectAnalyticsPage } from '@/features/analytics/pages/ProjectAnalyticsPage.js'; /* Inside the AppShell route block, near the tasks routes: */ 

<Route path="/projects/:projectId/analytics" element={ <ProtectedRoute> <ProjectAnalyticsPage /> </ProtectedRoute> } /> 

**Add a link from `ProjectDetailPage`** (Artifact 27 §13) — a small "Analytics" tab on the project header: 

**TSX** <Link to={`/projects/${project.id}/analytics`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50" > Analytics </Link> 

**Add a link from `ProjectTasksPage`** (Artifact 29 §19): 

**TSX** <Link to={`/projects/${projectId}/analytics`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50" > Analytics </Link> 

**No `roles={[...]}` gate** — the route is open to any authenticated user; the backend returns <mark>403</mark> for non-members, and the page renders <mark>AnalyticsErrorState</mark> . 

18. Tests 

18.1 `severityStyles.test.ts` 

**TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { SEVERITY_STYLE } from '../lib/severityStyles.js'; describe('SEVERITY_STYLE', () => { it('defines a style for every CA-14 level', () => { expect(Object.keys(SEVERITY_STYLE).sort()).toEqual( ['Critical', 'High', 'Low', 'Medium'].sort() ); 

DeepSeek Chat Export  |  Page 86 of 105 

}); it('each entry has all three class fields', () => { for (const [level, style] of Object.entries(SEVERITY_STYLE)) { expect(style.label).toBe(level); expect(style.chipClass).toMatch(/bg-/); expect(style.barClass).toMatch(/bg-/); expect(style.dotClass).toMatch(/bg-/); } }); }); 

#### 18.2 `CompletionCard.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { CompletionCard } from '../components/CompletionCard.js'; 

describe('CompletionCard', () => { it('renders the percentage with one decimal', () => { render(<CompletionCard percentage={33.33} completedTasks={1} totalTasks={3} loading={false} />); 

expect(screen.getByText('33.3%')).toBeInTheDocument(); 

- }); 

- it('renders the completed/total hint', () => { 

- render(<CompletionCard percentage={50} completedTasks={2} totalTasks={4} loading={false} />); expect(screen.getByText('2 of 4 tasks done')).toBeInTheDocument(); 

- }); 

- it('exposes an accessible progressbar', () => { 

- render(<CompletionCard percentage={75.4} completedTasks={3} totalTasks={4} loading={false} />); const bar = screen.getByRole('progressbar'); expect(bar).toHaveAttribute('aria-valuenow', '75'); expect(bar).toHaveAttribute('aria-valuemin', '0'); expect(bar).toHaveAttribute('aria-valuemax', '100'); 

- }); 

- it('clamps out-of-range percentages', () => { 

- render(<CompletionCard percentage={150} completedTasks={3} totalTasks={4} loading={false} />); expect(screen.getByText('100.0%')).toBeInTheDocument(); }); it('shows dash when loading', () => { 

- render(<CompletionCard percentage={0} completedTasks={0} totalTasks={0} loading={true} />); expect(screen.getByText('—')).toBeInTheDocument(); 

- }); 

}); 

#### 18.3 `StatusDistribution.test.tsx` 

DeepSeek Chat Export  |  Page 87 of 105 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { StatusDistribution } from '../components/StatusDistribution.js'; describe('StatusDistribution', () => { it('renders the accessible summary', () => { render( <StatusDistribution distribution={{ TODO: 3, IN_PROGRESS: 2, DONE: 5 }} loading={false} /> ); expect(screen.getByRole('img')).toHaveAttribute( 'aria-label', 'Status distribution: To do 3, In progress 2, Done 5' ); }); it('renders counts and percentages', () => { render( <StatusDistribution distribution={{ TODO: 3, IN_PROGRESS: 2, DONE: 5 }} loading={false} /> ); expect(screen.getByText('3')).toBeInTheDocument(); expect(screen.getByText('(30%)')).toBeInTheDocument(); expect(screen.getByText('5')).toBeInTheDocument(); expect(screen.getByText('(50%)')).toBeInTheDocument(); }); it('shows empty state when total is 0', () => { render( <StatusDistribution distribution={{ TODO: 0, IN_PROGRESS: 0, DONE: 0 }} loading={false} /> ); expect(screen.getByText(/No tasks yet/i)).toBeInTheDocument(); }); it('shows a skeleton while loading', () => { const { container } = render( <StatusDistribution distribution={{ TODO: 0, IN_PROGRESS: 0, DONE: 0 }} loading={true} /> ); expect(container.querySelector('.animate-pulse')).not.toBeNull(); }); }); 

DeepSeek Chat Export  |  Page 88 of 105 

#### 18.4 `PriorityDistribution.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { PriorityDistribution } from '../components/PriorityDistribution.js'; describe('PriorityDistribution', () => { it('renders all four counts', () => { render( <PriorityDistribution distribution={{ LOW: 4, MEDIUM: 2, HIGH: 3, CRITICAL: 1 }} loading={false} /> ); expect(screen.getByText('Low')).toBeInTheDocument(); expect(screen.getByText('Medium')).toBeInTheDocument(); expect(screen.getByText('High')).toBeInTheDocument(); expect(screen.getByText('Critical')).toBeInTheDocument(); }); it('exposes accessible summary', () => { render( <PriorityDistribution distribution={{ LOW: 1, MEDIUM: 0, HIGH: 0, CRITICAL: 0 }} loading={false} /> ); expect(screen.getByRole('img')).toHaveAttribute( 'aria-label', /Priority distribution: Low 1, Medium 0, High 0, Critical 0/ ); }); it('shows empty state when total is 0', () => { render( <PriorityDistribution distribution={{ LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 }} loading={false} /> ); expect(screen.getByText(/No tasks yet/i)).toBeInTheDocument(); }); }); 

#### 18.5 `WorkloadSeverityChip.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { WorkloadSeverityChip } from '../components/WorkloadSeverityChip.js'; 

DeepSeek Chat Export  |  Page 89 of 105 

import { SEVERITY_STYLE } from '../lib/severityStyles.js'; describe('WorkloadSeverityChip', () => { it.each(['Low', 'Medium', 'High', 'Critical'] as const)( 'renders the "%s" chip with its class', (level) => { const { container } = render(<WorkloadSeverityChip severity={level} />); const chip = container.querySelector('span'); expect(chip).toHaveClass(SEVERITY_STYLE[level].chipClass.split(' ')[0]); expect(screen.getByText(level)).toBeInTheDocument(); } ); it('exposes the CA-14 tooltip', () => { render(<WorkloadSeverityChip severity="High" />); expect(screen.getByTitle(/CA-14 workload level: High/)).toBeInTheDocument(); }); }); 

18.6 `WorkloadTable.test.tsx` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { WorkloadTable } from '../components/WorkloadTable.js'; import type { WorkloadEntryDTO } from '@/types/api.js'; const rows: WorkloadEntryDTO[] = [ { userId: 'u-1', fullName: 'Alice', email: 'alice@fyp.local', configuredCapacityHours: 40, activeTaskCount: 5, estimatedActiveHours: 30, estimatedCompletedHours: 10, overdueCount: 1, highPriorityActiveCount: 2, workloadRatio: 0.75, severity: 'Medium' }, { userId: 'u-2', fullName: 'Bob', email: 'bob@fyp.local', configuredCapacityHours: 40, activeTaskCount: 8, estimatedActiveHours: 50, estimatedCompletedHours: 5, overdueCount: 3, highPriorityActiveCount: 4, 

DeepSeek Chat Export  |  Page 90 of 105 

workloadRatio: 1.25, severity: 'Critical' } ]; describe('WorkloadTable', () => { it('renders a row per member', () => { render(<WorkloadTable rows={rows} loading={false} />); expect(screen.getByText('Alice')).toBeInTheDocument(); expect(screen.getByText('Bob')).toBeInTheDocument(); }); it('renders severity chips', () => { render(<WorkloadTable rows={rows} loading={false} />); expect(screen.getByText('Medium')).toBeInTheDocument(); expect(screen.getByText('Critical')).toBeInTheDocument(); }); it('formats the workload ratio with two decimals', () => { render(<WorkloadTable rows={rows} loading={false} />); expect(screen.getByText('0.75')).toBeInTheDocument(); expect(screen.getByText('1.25')).toBeInTheDocument(); }); it('renders overdue counts highlighted when > 0', () => { render(<WorkloadTable rows={rows} loading={false} />); const ones = screen.getAllByText('1'); expect(ones.length).toBeGreaterThan(0); const threes = screen.getAllByText('3'); expect(threes.length).toBeGreaterThan(0); }); it('shows empty state', () => { render(<WorkloadTable rows={[]} loading={false} />); expect(screen.getByText(/No assignees on this project yet/i)).toBeInTheDocument(); }); it('shows loading skeleton', () => { render(<WorkloadTable rows={[]} loading={true} />); expect(screen.getByText(/Loading workload/i)).toBeInTheDocument(); }); }); 

#### 18.7 `OverdueTasksList.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import { MemoryRouter } from 'react-router-dom'; import { OverdueTasksList } from '../components/OverdueTasksList.js'; import type { OverdueTaskDTO } from '@/types/api.js'; 

DeepSeek Chat Export  |  Page 91 of 105 

const rows: OverdueTaskDTO[] = [ { id: 't-1', title: 'Schema migration', status: 'IN_PROGRESS', priority: 'HIGH', dueDate: new Date('2026-09-01T00:00:00Z').toISOString(), daysOverdue: 34, assigneeIds: ['u-1'] } ]; describe('OverdueTasksList', () => { it('renders the task, status, priority, and overdue days', () => { render( <MemoryRouter> <OverdueTasksList projectId="p-1" rows={rows} meta={{ page: 1, limit: 10, total: 1, totalPages: 1 }} loading={false} onPageChange={vi.fn()} /> </MemoryRouter> ); expect(screen.getByText('Schema migration')).toBeInTheDocument(); expect(screen.getByText('IN_PROGRESS')).toBeInTheDocument(); expect(screen.getByText('HIGH')).toBeInTheDocument(); expect(screen.getByText(/34 days overdue/)).toBeInTheDocument(); }); it('shows the total in the header', () => { render( <MemoryRouter> <OverdueTasksList projectId="p-1" rows={rows} meta={{ page: 1, limit: 10, total: 1, totalPages: 1 }} loading={false} onPageChange={vi.fn()} /> </MemoryRouter> ); expect(screen.getByText(/1 total/)).toBeInTheDocument(); }); it('renders the empty state when no overdue tasks', () => { render( <MemoryRouter> <OverdueTasksList projectId="p-1" rows={[]} 

DeepSeek Chat Export  |  Page 92 of 105 

meta={null} loading={false} onPageChange={vi.fn()} /> </MemoryRouter> ); expect(screen.getByText(/No overdue tasks/i)).toBeInTheDocument(); }); }); 

18.8 `CompletionTrendChart.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { CompletionTrendChart } from '../components/CompletionTrendChart.js'; import type { TrendBucketDTO } from '@/types/api.js'; const buckets: TrendBucketDTO[] = [ { periodStart: '2026-09-01T00:00:00Z', periodEnd: '2026-09-08T00:00:00Z', createdCount: 3, completedCount: 1, cumulativeCompleted: 1 }, { periodStart: '2026-09-08T00:00:00Z', periodEnd: '2026-09-15T00:00:00Z', createdCount: 2, completedCount: 4, cumulativeCompleted: 5 } ]; describe('CompletionTrendChart', () => { it('renders the accessible wrapper', () => { render(<CompletionTrendChart buckets={buckets} loading={false} />); expect( screen.getByRole('img', { name: /Weekly completion trends/i }) ).toBeInTheDocument(); }); it('renders the empty state when there is no activity', () => { render( <CompletionTrendChart buckets={[ { periodStart: '2026-09-01T00:00:00Z', periodEnd: '2026-09-08T00:00:00Z', createdCount: 0, 

DeepSeek Chat Export  |  Page 93 of 105 

completedCount: 0, cumulativeCompleted: 0 } ]} loading={false} /> ); expect(screen.getByText(/No task activity/i)).toBeInTheDocument(); }); it('renders the loading skeleton', () => { const { container } = render( <CompletionTrendChart buckets={[]} loading={true} /> ); expect(container.querySelector('.animate-pulse')).not.toBeNull(); }); }); 

**Note on Recharts in jsdom:** Recharts renders SVG via <mark>ResponsiveContainer</mark> , which reads <mark>clientWidth</mark> . In jsdom this is 0 and no chart body renders. Assertions therefore target the wrapper's <mark>role="img"</mark> and the empty/loading states — the chart body itself is exercised via the manual smoke test. Full chart rendering tests would need <mark>jsdom</mark> size stubs and are out of scope. 

18.9 `DependencyBlockingList.test.tsx` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { MemoryRouter } from 'react-router-dom'; import { DependencyBlockingList } from '../components/DependencyBlockingList.js'; import type { DependenciesAnalyticsDTO } from '@/types/api.js'; const data: DependenciesAnalyticsDTO = { projectId: 'p-1', blockedTaskCount: 1, openBlockerEdgeCount: 2, averageOpenEdgeAgeHours: 72, blockedTasks: [ { taskId: 't-dep', taskTitle: 'Ship v1', taskStatus: 'IN_PROGRESS', openBlockers: [ { taskId: 'b-1', title: 'Schema', status: 'TODO', ageHours: 24 }, { taskId: 'b-2', title: 'API', status: 'IN_PROGRESS', ageHours: 120 } ] } ] }; describe('DependencyBlockingList', () => { it('renders summary counts in the header', () => { 

DeepSeek Chat Export  |  Page 94 of 105 

render( <MemoryRouter> <DependencyBlockingList projectId="p-1" data={data} loading={false} /> </MemoryRouter> ); expect(screen.getByText(/1 blocked task/)).toBeInTheDocument(); expect(screen.getByText(/2 open edges/)).toBeInTheDocument(); }); it('renders blocked tasks and their open blockers', () => { render( <MemoryRouter> <DependencyBlockingList projectId="p-1" data={data} loading={false} /> </MemoryRouter> ); expect(screen.getByText('Ship v1')).toBeInTheDocument(); expect(screen.getByText('Schema')).toBeInTheDocument(); expect(screen.getByText('API')).toBeInTheDocument(); }); it('formats blocker ages in hours and days', () => { render( <MemoryRouter> <DependencyBlockingList projectId="p-1" data={data} loading={false} /> </MemoryRouter> ); expect(screen.getByText(/open for 24.0 h/)).toBeInTheDocument(); expect(screen.getByText(/open for 5.0 d/)).toBeInTheDocument(); }); it('renders the empty state when nothing is blocked', () => { render( <MemoryRouter> <DependencyBlockingList projectId="p-1" data={{ projectId: 'p-1', blockedTaskCount: 0, openBlockerEdgeCount: 0, averageOpenEdgeAgeHours: null, blockedTasks: [] }} loading={false} /> </MemoryRouter> ); expect(screen.getByText(/No open dependencies/i)).toBeInTheDocument(); }); }); 

18.10 `RiskTrendChart.test.tsx` 

DeepSeek Chat Export  |  Page 95 of 105 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { RiskTrendChart } from '../components/RiskTrendChart.js'; import type { RiskTrendBucketDTO } from '@/types/api.js'; const buckets: RiskTrendBucketDTO[] = [ { periodStart: '2026-09-01T00:00:00Z', periodEnd: '2026-09-08T00:00:00Z', WORKLOAD: 2, DELAY: 1, DEPENDENCY: 1, PRIORITY: 0, total: 4 }, { periodStart: '2026-09-08T00:00:00Z', periodEnd: '2026-09-15T00:00:00Z', WORKLOAD: 0, DELAY: 3, DEPENDENCY: 0, PRIORITY: 2, total: 5 } ]; describe('RiskTrendChart', () => { it('renders the accessible wrapper', () => { render(<RiskTrendChart buckets={buckets} loading={false} />); expect( screen.getByRole('img', { name: /Weekly PIRAE risk trends/i }) ).toBeInTheDocument(); }); it('renders the empty state when there are no risks', () => { render( <RiskTrendChart buckets={[ { periodStart: '2026-09-01T00:00:00Z', periodEnd: '2026-09-08T00:00:00Z', WORKLOAD: 0, DELAY: 0, DEPENDENCY: 0, PRIORITY: 0, total: 0 } ]} loading={false} /> ); 

DeepSeek Chat Export  |  Page 96 of 105 

expect(screen.getByText(/No risks detected/i)).toBeInTheDocument(); }); 

it('renders loading skeleton', () => { const { container } = render(<RiskTrendChart buckets={[]} loading={true} />); expect(container.querySelector('.animate-pulse')).not.toBeNull(); }); }); 

#### 18.11 `ProjectAnalyticsPage.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { MemoryRouter, Route, Routes } from 'react-router-dom'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { ProjectAnalyticsPage } from '../pages/ProjectAnalyticsPage.js'; /* -------------------------------------------------------------------------- */ /* Mocks                                                                      */ /* -------------------------------------------------------------------------- */ const summaryMock = vi.fn(); const workloadMock = vi.fn(); const overdueMock = vi.fn(); const trendsMock = vi.fn(); const depsMock = vi.fn(); const risksMock = vi.fn(); 

vi.mock('../api/analytics.api.js', () => ({ analyticsApi: { getProjectSummary: (...a: unknown[]) => summaryMock(...a), getWorkload: (...a: unknown[]) => workloadMock(...a), getOverdue: (...a: unknown[]) => overdueMock(...a), getTrends: (...a: unknown[]) => trendsMock(...a), getDependencies: (...a: unknown[]) => depsMock(...a), getRiskTrends: (...a: unknown[]) => risksMock(...a) } })); vi.mock('@/features/projects/hooks/useProject.js', () => ({ useProject: () => ({ data: { id: 'p-1', title: 'Alpha', teamId: 't-1', description: null, status: 'Active', priority: 'HIGH', deadline: null, createdAt: new Date().toISOString(), memberCount: 1 }, isLoading: false, isError: false, error: null }) })); /* -------------------------------------------------------------------------- */ /* Helpers                                                                    */ 

DeepSeek Chat Export  |  Page 97 of 105 

/* -------------------------------------------------------------------------- */ function renderPage() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <MemoryRouter initialEntries={['/projects/p-1/analytics']}> <Routes> <Route path="/projects/:projectId/analytics" element={<ProjectAnalyticsPage />} /> </Routes> </MemoryRouter> </QueryClientProvider> ); } const summaryFixture = { projectId: 'p-1', generatedAt: new Date().toISOString(), completionPercentage: 40, totalTasks: 10, completedTasks: 4, overdueTasks: 2, statusDistribution: { TODO: 4, IN_PROGRESS: 2, DONE: 4 }, priorityDistribution: { LOW: 2, MEDIUM: 3, HIGH: 4, CRITICAL: 1 }, cycleTime: { sampleSize: 4, averageHours: 48, medianHours: 36 }, dependencyBlocking: { blockedTaskCount: 1, openBlockerEdgeCount: 2, averageOpenEdgeAgeHours: 60 }, riskSummary: { totalOpen: 3, totalResolved: 1, openBySeverity: { Low: 0, Medium: 1, High: 1, Critical: 1 }, openByType: { WORKLOAD: 1, DELAY: 1, DEPENDENCY: 1, PRIORITY: 0 } } }; /* -------------------------------------------------------------------------- */ describe('ProjectAnalyticsPage', () => { beforeEach(() => { summaryMock.mockReset(); workloadMock.mockReset(); overdueMock.mockReset(); trendsMock.mockReset(); depsMock.mockReset(); risksMock.mockReset(); summaryMock.mockResolvedValue(summaryFixture); workloadMock.mockResolvedValue([]); overdueMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } }); trendsMock.mockResolvedValue({ projectId: 'p-1', weeks: 12, buckets: [] }); depsMock.mockResolvedValue({ projectId: 'p-1', 

DeepSeek Chat Export  |  Page 98 of 105 

blockedTaskCount: 0, openBlockerEdgeCount: 0, averageOpenEdgeAgeHours: null, blockedTasks: [] }); risksMock.mockResolvedValue({ projectId: 'p-1', weeks: 12, buckets: [], currentOpenBySeverity: { Low: 0, Medium: 0, High: 0, Critical: 0 }, currentOpenByType: { WORKLOAD: 0, DELAY: 0, DEPENDENCY: 0, PRIORITY: 0 } }); }); it('renders the header with the project name breadcrumb', async () => { renderPage(); expect(await screen.findByRole('heading', { name: 'Analytics' })).toBeInTheDocument(); expect(screen.getByText('Alpha')).toBeInTheDocument(); }); it('renders the four metric cards', async () => { renderPage(); expect(await screen.findByRole('group', { name: 'Completion' })).toBeInTheDocument(); expect(screen.getByRole('group', { name: 'Overdue tasks' })).toBeInTheDocument(); expect(screen.getByRole('group', { name: 'Cycle time' })).toBeInTheDocument(); expect(screen.getByRole('group', { name: 'Open risks (PIRAE)' })).toBeInTheDocument(); }); it('renders distributions and trends sections', async () => { renderPage(); expect(await screen.findByText(/Status distribution/i)).toBeInTheDocument(); expect(screen.getByText(/Priority distribution/i)).toBeInTheDocument(); expect(screen.getByText(/Completion trends/i)).toBeInTheDocument(); expect(screen.getByText(/Risk trends/i)).toBeInTheDocument(); }); it('renders workload table empty state', async () => { renderPage(); expect(await screen.findByText(/No assignees on this project yet/i)).toBeInTheDocument(); }); it('shows the empty state when there are no tasks', async () => { summaryMock.mockResolvedValueOnce({ ...summaryFixture, totalTasks: 0 }); renderPage(); expect(await screen.findByText(/No analytics to show yet/i)).toBeInTheDocument(); }); }); 

19. Manual Smoke Test 

DeepSeek Chat Export  |  Page 99 of 105 

###### **BASH** 

##### # Prereqs: backend (Artifact 38) applied · frontend on :5173 · seeded DB 

- # ── SEED ──────────────────────────────────────────────────────── # 1. Log in as admin; create team "Core" and project "Analytics Demo" # 2. Add 2 members; create 6 tasks with mixed statuses / priorities #    - 1 DONE task #    - 1 IN_PROGRESS with HIGH priority #    - 1 overdue TODO task #    - 1 CRITICAL task # 3. Add a dependency: taskB blocked by taskA (taskA TODO) # 4. (Optional) Trigger PIRAE by mutating a task so a risk_assessments row exists # ── DASHBOARD ─────────────────────────────────────────────────── # 5. Navigate to /projects/<id>/analytics #    ⏰ Breadcrumb: Projects / Analytics Demo / Analytics #    ⏰ 4 metric cards render #    ⏰ Completion % matches (DONE / total) #    ⏰ Overdue count matches (due < now, not DONE) #    ⏰ Cycle time average appears if any DONE task exists #    ⏰ Risk summary card shows open risks (if any) # 6. Status distribution #    ⏰ Stacked bar with three segments proportional to counts #    ⏰ Legend shows count + % for each # 7. Priority distribution #    ⏰ Four segments; legend consistent with the bar # 8. Trends chart #    ⏰ Three lines: Created (grey), Completed (green), Cumulative (brand dashed) #    ⏰ Hover tooltip shows exact values #    ⏰ Legend toggles line visibility on click # 9. Risk trends chart #    ⏰ Stacked bars per week by type (Workload/Delay/Dependency/Priority) #    ⏰ Empty state when no risks in window # 10. Workload table #     ⏰ Row per project member with assignments #     ⏰ Severity chip matches CA-14 thresholds: #         ratio ≤ 0.70 → Low; ≤ 0.90 → Medium; ≤ 1.20 → High; > 1.20 → Critical #     ⏰ Overdue count highlighted red when > 0 #     ⏰ Ratio bar caps visually at 200% ratio # ── OVERDUE LIST ──────────────────────────────────────────────── # 11. Scroll to the Overdue tasks panel #     ⏰ Each task: title, status badge, priority badge, days overdue #     ⏰ "Open project tasks" link navigates to /projects/<id>/tasks #     ⏰ Empty state ("No overdue tasks. ⏰") when none # ── DEPENDENCY BLOCKING ───────────────────────────────────────── # 12. Scroll to the Dependency blocking panel #     ⏰ Blocked task with its open blockers indented underneath #     ≥ Age formatted in hours (< 24h) or days (⏰24h) #     ⏰ Summary counts in the header #     ⏰ Empty state when nothing is blocked 

DeepSeek Chat Export  |  Page 100 of 105 

##### # ── NON-MEMBER REGRESSION ─────────────────────────────────────── 

- # 13. Log out; log in as a user who is NOT a project member 

- # 14. Navigate to /projects/<id>/analytics 

- #     ⏰ AnalyticsErrorState renders 

- #     ⏰ Message: "You are not a member of this project." 

#     ⏰ Back link to /projects 

##### # ── VIEWER ────────────────────────────────────────────────────── 

- # 15. Log in as a project Viewer 

- # 16. Open the analytics page 

- #     ⏰ Full dashboard visible (ANALYTICS_VIEW_BASIC grants to Viewer) 

- #     ⏰ No mutating controls anywhere (page is read-only) 

##### # ── RESPONSIVENESS ────────────────────────────────────────────── 

- # 17. Resize the browser to mobile width 

- #     ⏰ Metric cards stack in single column 

- #     ⏰ Distributions stack 

- #     ⏰ Charts keep readable height (h-64) 

- #     ⏰ Workload table scrolls horizontally within its container 

### 20. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-AN-01**Completion %|CompletionCard+<br>FE-AN-02|
|**FR-AN-02**Overdue count|OverdueSummaryCard+<br>OverdueTasksList|
|**FR-AN-03**Status<br>distribution|StatusDistribution|
|**FR-AN-04**Priority<br>distribution|PriorityDistribution|
|**FR-AN-05**Workload per<br>member|WorkloadTable+<br>WorkloadSeverityChip|
|**FR-AN-06**Based on<br>stored data|Every UI element consumes a backend endpoint (Artifact 38)|
|**FR-AN-07**Cycle time|CycleTimeCard|
|**FR-AN-08**Completion<br>trends|CompletionTrendChart|
|**FR-AN-09**Dependency<br>blocking|DependencyBlockingList|
|**FR-AN-10**Risk trends|RiskSummaryCard+<br>RiskTrendChart|
|**CA-01 / CA-09**|Badges reuse frozen enums (tasks feature)|



DeepSeek Chat Export  |  Page 101 of 105 

|AC|Verified by|
|---|---|
|**CA-14**workload levels|Severity chips styled per CA-14; thresholds in<br>severityStyles.ts|
|**CA-18**RBAC|ANALYTICS_VIEW_BASICenforced server-side; UI has no gate on top|
|**E-025**additive endpoints|All 6 endpoints consumed|
|**E-026**thresholds reused|SEVERITY_STYLEmatches backend severity strings|
|**E-027**read-only|No socket listeners, no mutations|
|**PM-01**|No role-based UI decisions|
|**PM-02**|Backend is the source of truth; UI renders what it returns|
|**PM-05**|Non-member regression via<br>AnalyticsErrorState|
|**NFR-USA-01**|Every section labelled, empty states everywhere|
|**NFR-USA-02**|role="group",<br>role="img",<br>role="progressbar",<br>aria-valuenow, aria-labels<br>on charts, focusable links|
|**NFR-PERF-01**|Parallel TanStack queries; shared<br>staleTime; no waterfalls beyond one mount burst|
|**NFR-AUTH-02**|Backend denies non-members independently|



### 21. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**38 (`MOD-ANALYTICS-001`)**<br>backend|✅ All 6 endpoints, DTO shapes, error codes consumed|
|**27 (Projects FE)**|✅<br>useProjectreused for the breadcrumb|
|**29 (Tasks FE)**|✅<br>TaskStatusBadge,<br>PriorityBadgereused (promotion scheduled,<br>§23)|
|**23 (UI primitives)**|✅<br>Paginationreused|
|**21 (Auth FE)**|✅<br>http,<br>queryKeysreused; no socket handler (E-027)|
|**13 §8**|✅<br>getApiError/<br>toErrorUXin<br>AnalyticsErrorState|
|**11 §16 F2**|✅ TanStack-only server state|
|**11 §16 F3**|✅ Query keys<br>['analytics', type, projectId, params]|
|**11 §16 F10**|✅ No<br>fetchin components|
|**11 §16 F11**|✅ No<br>anyin props|



DeepSeek Chat Export  |  Page 102 of 105 

|Artifact|Verification|
|---|---|
|**CA-14**|✅ Severity chip boundaries identical to backend|
|**ERRATA-001 E-025..E-027**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied|



##### **Zero drift.** 

### 22. Definition of Done 

- [x] <mark>/projects/:projectId/analytics</mark> route renders the dashboard 

- [x] Metric cards: completion (FR-AN-01), overdue (FR-AN-02), cycle time (FR-AN-07), risk summary (FRAN-10) 

- [x] Distribution: status (FR-AN-03), priority (FR-AN-04) 

- [x] Workload table with severity chips (FR-AN-05 + CA-14) 

- [x] Overdue tasks list, paginated (FR-AN-02 detail) 

- [x] Completion trend line chart (FR-AN-08) 

- [x] Dependency blocking list (FR-AN-09) 

- [x] Risk trend stacked bar chart (FR-AN-10) 

- [x] Empty states for the dashboard and each section 

- [x] Error state with correlation ID 

- [x] Loading skeletons per section 

- [x] No <mark>any</mark> in props 

- [x] Tailwind utility-only styling 

- [x] Accessible: <mark>role="group"</mark> , <mark>role="img"</mark> , <mark>role="progressbar"</mark> , aria-labels, keyboard-focusable links 

- [x] Tests: 11 test files covering primitives, sections, and the page 

- [x] Recharts used consistently for line/bar charts 

- [x] Manual smoke covers happy path + non-member + Viewer + responsive 

### 23. Minor Follow-ups (Not Blocking) 

|Item|Target|
|---|---|
|Promote<br>TaskStatusBadge/<br>PriorityBadgeto<br>components/ui/(used by three features now).|Sprint<br>12|
|Optional socket-driven invalidation of<br>['analytics', ...]on<br>task.status_changed— would give the<br>dashboard a live feel without violating E-027 (E-027 says "no analytics event"; consuming other<br>modules' events is different).|Sprint<br>12|
|Add a time-range selector(<br>weeks: 4 / 12 / 26 / 52) to the trends cards.|Post-<br>FYP|
|CSV export of the workload table.|Post-<br>FYP|
|Animated number counters on metric cards.|Polish|
|Add a sparkline to<br>CompletionCard(mini trend) once the range selector lands.|Polish|



DeepSeek Chat Export  |  Page 103 of 105 

24. Commit 

###### **BASH** 

git add frontend/ docs/ git commit -m "feat(analytics): frontend analytics dashboard (S11-08) 

Implements the UI for SRS v2.0 FR-AN-01..10 against Artifact 38 backend. 

##### Page: 

- /projects/:projectId/analytics 

- Breadcrumb header with project title. 

- Quick links to Project and Tasks. 

##### Metric cards (FR-AN-01, 02, 07, 10): 

- CompletionCard   — % + progress bar + completed/total hint. 

- OverdueSummaryCard — count + share of total, tone by ratio. 

- CycleTimeCard    — average hours (or days) + median + sample size. 

- RiskSummaryCard  — open/resolved counts + per-type breakdown. 

##### Distributions (FR-AN-03, 04): 

- StatusDistribution   — stacked bar (TODO / IN_PROGRESS / DONE) + legend. 

- PriorityDistribution — stacked bar (LOW / MEDIUM / HIGH / CRITICAL) + legend. 

Workload (FR-AN-05 + CA-14): 

- WorkloadTable — active count, effort, capacity, ratio bar, severity chip (Low/Medium/High/Critical — CA-14 thresholds), overdue, high/critical. 

##### Trends (FR-AN-08, 10): 

- CompletionTrendChart — weekly created/completed lines + cumulative. 

- RiskTrendChart       — weekly stacked bars per risk type. 

##### Dependency blocking (FR-AN-09): 

- DependencyBlockingList — blocked tasks with indented open blockers and their age (hours < 24h, days otherwise). 

##### Realtime: 

- No socket listeners (Artifact 38 E-027). Dashboard refreshes on mount, on window focus, and on manual refetch. 

##### Charting: 

- Recharts (^2.13.0) for line and bar charts. 

- lib/chartTheme.ts centralizes axes/grid/colors. 

##### Permissions: 

- No UI gate — ANALYTICS_VIEW_BASIC grants to all four global roles; the backend enforces project membership and returns 403 for non-members. AnalyticsErrorState renders the error with its correlationId. 

##### Tests (PM-05): 

- severityStyles.test.ts — CA-14 style map. 

- CompletionCard, StatusDistribution, PriorityDistribution, WorkloadSeverityChip, WorkloadTable, OverdueTasksList, CompletionTrendChart, DependencyBlockingList, RiskTrendChart, ProjectAnalyticsPage. 

DeepSeek Chat Export  |  Page 104 of 105 

Refs: FR-AN-01..10, CA-01, CA-09, CA-14, CA-18, ERRATA-001 §8 + E-008 + E-025..E-027, PM-01..PM-06 Closes: S11-08" 

✅ Sprint 11 — Complete 

|Story|Status|
|---|---|
|S11-01 → S11-07 backend|✅ Artifact 38|
|**S11-08**Frontend analytics|✅ This artifact|



**The analytics dashboard is the read-only view of the platform's entire data surface — completion, distributions, workload, trends, dependencies, and risk trends — with no mutating affordances anywhere.** It exposes exactly what the backend computes, uses the same CA-14 thresholds as PIRAE, and documents itself through empty states and per-section loading skeletons. 

DeepSeek Chat Export  |  Page 105 of 105 

