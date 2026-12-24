# PHASE 10 — ADVANCED ANALYTICS FORMULA & CONTRACT REFERENCE (SHADOW SRS)

**Document ID:** `PHASE-10-FORMULAS`
**Phase:** 10 (Advanced Analytics)
**Status:** Final
**Date:** 2026-12-24
**Chunks covered:** A–E
**Authority:** Additive reference to SRS v3.0 (`docs/SRS_3.0_CONSOLIDATED_BASELINE_e782668d.md` §4.11) and Sprint 11 (`docs/Sprint 11 MODULE ANALYTICS (backend + frontend).md`, corrected)
**Purpose:** Consolidate canonical formulas, DTO contracts, RBAC rules, decisions, contradictions, known limitations, migration backfill semantics, and traceability into one authoritative implementation-aligned reference. *(Debt 9 mitigation — tracked in Phase 10 audit.)*

---

## Section A — Overview

Phase 10 delivers a strictly **read-only** analytics surface (`NFR-DATA-01`) for project monitoring across **6 HTTP endpoints** satisfying all **10 requirements (`FR-AN-01`..`10`)** in SRS v3.0 §4.11:

- Zero database mutations (`create`, `update`, `delete`, `upsert`, `createMany`, `updateMany`, `deleteMany`)
- Zero transactions (`prisma.$transaction`)
- Zero audit log writes (`audit_logs`)
- Zero realtime event emissions (`rt:events` / Socket.IO)
- One targeted cross-module schema/service addition: nullable `tasks.first_completed_at` populated atomically on first `DONE` transition (`Decision Y`, `R-01`, `R-02`) to preserve immutable historical completion timing across task reopen cycles.

### Authority Statement
- **SRS v3.0 §4.11 (`FR-AN-01`..`10`)** defines **WHAT** the platform must report.
- **This document (`docs/analytics-formulas.md`)** defines **HOW** Phase 10 actually calculates, queries, validates, authorizes, and returns each metric.
- **Sprint 11 (`ARTIFACT 38`)** is the historical origin spec; where Sprint 11 diverges from actual implementation, the differences are explicitly recorded in Section D (Contradictions).

### Cross-Phase Consumption
Analytics reads live persisted data produced by Phases 1–5.2 (`users`, `projects`, `project_members`, `tasks`, `task_assignees`, `task_dependencies`) and Phase 12 (`risk_assessments`, pre-PIRAE safe when empty). It does not read runtime tables from Comments (Phase 7), Notifications (Phase 8), Attachments (Phase 9), or Audit (Phase 11 — `audit_logs` is read only once in the Phase 10 migration backfill SQL).

### Summary of Governance
- **Frozen Decisions:** `B`, `C`, `D`, `E`, `F`, `G`, `H`, `J/W`, `K`, `L`, `M`, `N1/N2/N5`, `O`, `Q`, `R`, `S`, `T`, `U`, `V`, `Y`
- **Audit Corrections:** `R-01`, `R-02`, `R-03`, `R-04`, `R-11`, Chunk B `B1–B5`, Chunk D `FIX 2–5`
- **Contradictions Documented:** 15 (Section D)
- **Known Limitations Documented:** 11 (Section G)

---

## Section B — Endpoint Inventory

Mounted at `/api/v1/analytics` in `src/routes/v1.ts:53`. All routes inherit `analyticsRouter.use(authenticate)` (`src/modules/analytics/analytics.routes.ts:47`).

### B.1 Endpoints Table

| Method | Full Path | FR(s) | RBAC Gate | Query Params | Success DTO |
|---|---|---|---|---|---|
| `GET` | `/api/v1/analytics/projects/:projectId` | `FR-AN-01..04, 06, 07, 09, 10` | All 4 global roles + `requireProjectMember` (Admin bypass) | None | `ProjectAnalyticsDTO` |
| `GET` | `/api/v1/analytics/projects/:projectId/workload` | `FR-AN-05` | `Admin`, `PM`, `TM` + `requireProjectMember` + `requireProjectContributor` (blocks global & project Viewer) | None | `WorkloadEntryDTO[]` |
| `GET` | `/api/v1/analytics/projects/:projectId/overdue` | `FR-AN-02` (detail) | All 4 global roles + `requireProjectMember` (Admin bypass) | `page`, `limit` | Paginated `OverdueTaskDTO[]` |
| `GET` | `/api/v1/analytics/projects/:projectId/trends` | `FR-AN-08` | All 4 global roles + `requireProjectMember` (Admin bypass) | `weeks` | `TrendsDTO` |
| `GET` | `/api/v1/analytics/projects/:projectId/dependencies` | `FR-AN-09` (detail) | All 4 global roles + `requireProjectMember` (Admin bypass) | None | `DependenciesAnalyticsDTO` |
| `GET` | `/api/v1/analytics/projects/:projectId/risks` | `FR-AN-10` (detail) | All 4 global roles + `requireProjectMember` (Admin bypass) | `weeks` | `RiskTrendsDTO` |

### B.2 RBAC Matrix (Decision F, `R-11`, `NFR-PRIV-01`)

- **5 open endpoints** (`/summary`, `/overdue`, `/trends`, `/dependencies`, `/risks`):
  `authenticate` → `validate({ params: projectIdParamSchema })` → `authorize('Administrator', 'Project Manager', 'Team Member', 'Viewer')` → `requireProjectMember` → (`validate({ query })` where applicable) → controller.
- **`/workload` endpoint** (belt-and-suspenders Viewer privacy):
  `authenticate` → `validate({ params: projectIdParamSchema })` → `authorize('Administrator', 'Project Manager', 'Team Member')` → `requireProjectMember` → `requireProjectContributor` → controller.
  - Global `Viewer` is rejected at `authorize` with `403 AUTHZ_FORBIDDEN` (even before membership lookup).
  - Global `Team Member` with project role `Viewer` is rejected at `requireProjectContributor` with `403 AUTHZ_FORBIDDEN`.
  - Non-member `PM` / `TM` is rejected at `requireProjectMember` with `403 AUTHZ_NOT_PROJECT_MEMBER`.
  - Global `Administrator` bypasses membership check (`requireProjectMember` assigns `projectRole: 'Manager'`), satisfying both gates.
- No `requireProjectManager` is used anywhere in analytics (strictly read-only).

### B.3 Validation Parameter Schemas (`src/modules/analytics/analytics.validation.ts`)

| Schema | Field | Type / Bounds | Default | Failure Status / Code |
|---|---|---|---|---|
| `projectIdParamSchema` | `projectId` | `string().uuid()` | required | `422 VALIDATION_ERROR` |
| `overdueQuerySchema` | `page` | coerced `int >= 1` | `1` | `422 VALIDATION_ERROR` |
| `overdueQuerySchema` | `limit` | coerced `int`, `1..100` | `20` | `422 VALIDATION_ERROR` |
| `weeksQuerySchema` | `weeks` | coerced `int`, `1..52` | `8` *(Decision J/W)* | `422 VALIDATION_ERROR` |

### B.4 Response Envelopes (`src/core/responses/index.ts`)

- **Success (`FR-API-02`):** `{ "success": true, "data": <DTO | DTO[]> }`
- **Paginated (`FR-API-04`, `FR-API-05`):** `{ "success": true, "data": [...], "meta": { "page": number, "limit": number, "total": number, "totalPages": number } }`
- **Error (`FR-API-03`):** `{ "success": false, "error": { "code": string, "message": string, "details"?: unknown } }`

### B.5 Public DTO Shapes & Unions (`src/modules/analytics/analytics.types.ts`)

```ts
export type WorkloadSeverity = 'Low' | 'Medium' | 'High' | 'Critical';
export type RiskSeverity = 'Low' | 'Medium' | 'High' | 'Critical';
export type RiskType = 'WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY';

export interface StatusDistribution {
  TODO: number;
  IN_PROGRESS: number;
  DONE: number;
}

export interface PriorityDistribution {
  LOW: number;
  MEDIUM: number;
  HIGH: number;
  CRITICAL: number;
}

export interface CycleTimeSummary {
  sampleSize: number;
  averageHours: number | null;
  medianHours: number | null;
}

export interface DependencyBlockingSummary {
  blockedTaskCount: number;
  openBlockerEdgeCount: number;
  averageOpenEdgeAgeHours: number | null;
}

export interface RiskSummary {
  totalOpen: number;
  totalResolved: number;
  openBySeverity: Record<RiskSeverity, number>;
  openByType: Record<RiskType, number>;
}

export interface ProjectAnalyticsDTO {
  projectId: string;
  generatedAt: string;
  completionPercentage: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  statusDistribution: StatusDistribution;
  priorityDistribution: PriorityDistribution;
  cycleTime: CycleTimeSummary;
  dependencyBlocking: DependencyBlockingSummary;
  riskSummary: RiskSummary;
}

export interface WorkloadEntryDTO {
  userId: string;
  fullName: string;
  email: string;
  configuredCapacityHours: number;
  activeTaskCount: number;
  estimatedActiveHours: number;
  estimatedCompletedHours: number;
  overdueCount: number;
  highPriorityActiveCount: number;
  workloadRatio: number;
  severity: WorkloadSeverity;
}

export interface OverdueTaskDTO {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: string;
  daysOverdue: number;
  assigneeIds: string[];
}

export interface TrendBucketDTO {
  periodStart: string;
  periodEnd: string;
  createdCount: number;
  completedCount: number;
  cumulativeCompleted: number;
}

export interface TrendsDTO {
  projectId: string;
  weeks: number;
  buckets: TrendBucketDTO[];
}

export interface BlockedTaskDTO {
  taskId: string;
  taskTitle: string;
  taskStatus: TaskStatus;
  openBlockers: Array<{
    taskId: string;
    title: string;
    status: TaskStatus;
    ageHours: number;
  }>;
}

export interface DependenciesAnalyticsDTO {
  projectId: string;
  blockedTaskCount: number;
  openBlockerEdgeCount: number;
  averageOpenEdgeAgeHours: number | null;
  blockedTasks: BlockedTaskDTO[];
}

export interface RiskTrendBucketDTO {
  periodStart: string;
  periodEnd: string;
  WORKLOAD: number;
  DELAY: number;
  DEPENDENCY: number;
  PRIORITY: number;
  total: number;
}

export interface RiskTrendsDTO {
  projectId: string;
  weeks: number;
  buckets: RiskTrendBucketDTO[];
  currentOpenBySeverity: Record<RiskSeverity, number>;
  currentOpenByType: Record<RiskType, number>;
  dataAvailable: boolean;
}
```

### B.6 Example JSON Responses

All examples show the response envelope: `{ "success": true, "data": ... }`
for single objects, `{ "success": true, "data": [...], "meta": {...} }` for
paginated arrays, and `{ "success": false, "error": { "code", "message" } }`
for errors. Values shown are representative — generate live data via the
smoke script or local server.

#### Example 1 — `GET /projects/:projectId` (populated Project A)

**Request:**
```http
GET /api/v1/analytics/projects/954f027b-0157-4ad5-b912-5d3bfda4c372
Authorization: Bearer <jwt>
```

**Response: 200 OK**
```json
{
  "success": true,
  "data": {
    "projectId": "954f027b-0157-4ad5-b912-5d3bfda4c372",
    "generatedAt": "2026-12-24T12:35:42.551Z",
    "completionPercentage": 87.5,
    "totalTasks": 8,
    "completedTasks": 7,
    "overdueTasks": 0,
    "statusDistribution": { "TODO": 1, "IN_PROGRESS": 0, "DONE": 7 },
    "priorityDistribution": { "LOW": 1, "MEDIUM": 4, "HIGH": 2, "CRITICAL": 1 },
    "cycleTime": { "sampleSize": 7, "averageHours": 330.65, "medianHours": 19.99 },
    "dependencyBlocking": {
      "blockedTaskCount": 0,
      "openBlockerEdgeCount": 0,
      "averageOpenEdgeAgeHours": null
    },
    "riskSummary": {
      "totalOpen": 0,
      "totalResolved": 0,
      "openBySeverity": { "Low": 0, "Medium": 0, "High": 0, "Critical": 0 },
      "openByType": { "WORKLOAD": 0, "DELAY": 0, "DEPENDENCY": 0, "PRIORITY": 0 }
    }
  }
}
```

#### Example 2 — `GET /projects/:projectId` (empty Project B — Decision L)

**Response: 200 OK**
```json
{
  "success": true,
  "data": {
    "projectId": "<empty-project-uuid>",
    "generatedAt": "2026-12-24T12:36:10.000Z",
    "completionPercentage": 0,
    "totalTasks": 0,
    "completedTasks": 0,
    "overdueTasks": 0,
    "statusDistribution": { "TODO": 0, "IN_PROGRESS": 0, "DONE": 0 },
    "priorityDistribution": { "LOW": 0, "MEDIUM": 0, "HIGH": 0, "CRITICAL": 0 },
    "cycleTime": { "sampleSize": 0, "averageHours": null, "medianHours": null },
    "dependencyBlocking": {
      "blockedTaskCount": 0,
      "openBlockerEdgeCount": 0,
      "averageOpenEdgeAgeHours": null
    },
    "riskSummary": {
      "totalOpen": 0,
      "totalResolved": 0,
      "openBySeverity": { "Low": 0, "Medium": 0, "High": 0, "Critical": 0 },
      "openByType": { "WORKLOAD": 0, "DELAY": 0, "DEPENDENCY": 0, "PRIORITY": 0 }
    }
  }
}
```

#### Example 3 — `GET /projects/:projectId/workload` (populated)

**Response: 200 OK**
```json
{
  "success": true,
  "data": [
    {
      "userId": "5b5b787c-018e-4540-911a-3aef6617658a",
      "fullName": "Alex Rivera",
      "email": "dev1@fyp.local",
      "configuredCapacityHours": 40,
      "activeTaskCount": 1,
      "estimatedActiveHours": 25,
      "estimatedCompletedHours": 107,
      "overdueCount": 0,
      "highPriorityActiveCount": 0,
      "workloadRatio": 0.63,
      "severity": "Low"
    },
    {
      "userId": "cea338b7-8e3e-4fdc-9ed5-4676c8315ec8",
      "fullName": "Dr. Arthur Vance",
      "email": "viewer@fyp.local",
      "configuredCapacityHours": 20,
      "activeTaskCount": 0,
      "estimatedActiveHours": 0,
      "estimatedCompletedHours": 71,
      "overdueCount": 0,
      "highPriorityActiveCount": 0,
      "workloadRatio": 0,
      "severity": "Low"
    }
  ]
}
```

#### Example 4 — `GET /projects/:projectId/overdue?page=1&limit=20` (paginated)

**Response: 200 OK**
```json
{
  "success": true,
  "data": [
    {
      "id": "8f2a1e44-8c31-4c2b-93a7-3fb9b1b8b1de",
      "title": "Update API documentation",
      "status": "IN_PROGRESS",
      "priority": "MEDIUM",
      "dueDate": "2026-12-21T12:00:00.000Z",
      "daysOverdue": 3,
      "assigneeIds": ["5b5b787c-018e-4540-911a-3aef6617658a"]
    }
  ],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

#### Example 5 — `GET /projects/:projectId/trends?weeks=4` (4 weekly buckets)

**Response: 200 OK**
```json
{
  "success": true,
  "data": {
    "projectId": "954f027b-0157-4ad5-b912-5d3bfda4c372",
    "weeks": 4,
    "buckets": [
      {
        "periodStart": "2026-11-30T00:00:00.000Z",
        "periodEnd": "2026-12-07T00:00:00.000Z",
        "createdCount": 3,
        "completedCount": 3,
        "cumulativeCompleted": 4
      },
      {
        "periodStart": "2026-12-07T00:00:00.000Z",
        "periodEnd": "2026-12-14T00:00:00.000Z",
        "createdCount": 2,
        "completedCount": 3,
        "cumulativeCompleted": 7
      },
      {
        "periodStart": "2026-12-14T00:00:00.000Z",
        "periodEnd": "2026-12-21T00:00:00.000Z",
        "createdCount": 0,
        "completedCount": 0,
        "cumulativeCompleted": 7
      },
      {
        "periodStart": "2026-12-21T00:00:00.000Z",
        "periodEnd": "2026-12-28T00:00:00.000Z",
        "createdCount": 0,
        "completedCount": 0,
        "cumulativeCompleted": 7
      }
    ]
  }
}
```

#### Example 6 — `GET /projects/:projectId/dependencies` (with blockers)

**Response: 200 OK**
```json
{
  "success": true,
  "data": {
    "projectId": "954f027b-0157-4ad5-b912-5d3bfda4c372",
    "blockedTaskCount": 1,
    "openBlockerEdgeCount": 1,
    "averageOpenEdgeAgeHours": 48.0,
    "blockedTasks": [
      {
        "taskId": "8f2a1e44-8c31-4c2b-93a7-3fb9b1b8b1de",
        "taskTitle": "Update API documentation",
        "taskStatus": "TODO",
        "openBlockers": [
          {
            "taskId": "a1b2c3d4-1234-4567-8901-abcdef123456",
            "title": "Implement rate limiter",
            "status": "IN_PROGRESS",
            "ageHours": 48.0
          }
        ]
      }
    ]
  }
}
```

#### Example 7 — `GET /projects/:projectId/risks?weeks=4` (PIRAE data present)

**Response: 200 OK**
```json
{
  "success": true,
  "data": {
    "projectId": "954f027b-0157-4ad5-b912-5d3bfda4c372",
    "weeks": 4,
    "buckets": [
      {
        "periodStart": "2026-11-30T00:00:00.000Z",
        "periodEnd": "2026-12-07T00:00:00.000Z",
        "WORKLOAD": 1,
        "DELAY": 0,
        "DEPENDENCY": 0,
        "PRIORITY": 0,
        "total": 1
      }
    ],
    "currentOpenBySeverity": { "Low": 0, "Medium": 0, "High": 1, "Critical": 1 },
    "currentOpenByType": { "WORKLOAD": 1, "DELAY": 0, "DEPENDENCY": 0, "PRIORITY": 1 },
    "dataAvailable": true
  }
}
```

#### Example 8 — `GET /projects/:projectId/risks` (pre-PIRAE — Decision E)

**Response: 200 OK**
```json
{
  "success": true,
  "data": {
    "projectId": "<empty-project-uuid>",
    "weeks": 4,
    "buckets": [
      {
        "periodStart": "2026-11-30T00:00:00.000Z",
        "periodEnd": "2026-12-07T00:00:00.000Z",
        "WORKLOAD": 0,
        "DELAY": 0,
        "DEPENDENCY": 0,
        "PRIORITY": 0,
        "total": 0
      }
    ],
    "currentOpenBySeverity": { "Low": 0, "Medium": 0, "High": 0, "Critical": 0 },
    "currentOpenByType": { "WORKLOAD": 0, "DELAY": 0, "DEPENDENCY": 0, "PRIORITY": 0 },
    "dataAvailable": false
  }
}
```

#### Example 9 — Error envelope (`403 AUTHZ_FORBIDDEN` / `422 VALIDATION_ERROR`)

**Response: 403 Forbidden (Viewer blocked from `/workload`)**
```json
{
  "success": false,
  "error": {
    "code": "AUTHZ_FORBIDDEN",
    "message": "Insufficient permissions to access this resource"
  }
}
```

**Response: 422 Unprocessable Entity (invalid `weeks` param)**
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      { "field": "weeks", "message": "Number must be greater than or equal to 1" }
    ]
  }
}
```

---

## Section C — Formula Reference (per `FR-AN`)

All formulas below match the live TypeScript and parameterized SQL implementation verbatim. Rounding helper (`Decision K`):

```ts
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
```

### `FR-AN-01` — Completion Percentage
- **SRS §4.11:** Calculate project completion percentage.
- **Endpoint / DTO:** `GET /api/v1/analytics/projects/:projectId` → `completionPercentage`, `totalTasks`, `completedTasks`.
- **Formula (`analytics.calculator.ts:30-33`):**
  ```ts
  total <= 0 ? 0 : round2((completed / total) * 100)
  ```
- **Inputs:** `totalTasks = TODO + IN_PROGRESS + DONE`; `completedTasks = statusDistribution.DONE` (`Decision Q`). Argument order is `(total, completed)` (`Decision U`).
- **Edge cases:** Returns `0` when `total <= 0` (no `NaN` / `Infinity`).
- **Performance:** `countTasksByStatus` groupBy uses composite index `tasks_project_id_status_idx` (Phase 0 init migration). Parallelized in `getProjectAnalytics` via `Promise.all` (8 concurrent queries). No caching layer — Phase 13 (`Debt 7`).

### `FR-AN-02` — Overdue Tasks
- **SRS §4.11:** Count overdue tasks.
- **Endpoints / DTOs:** `GET /projects/:projectId` → `overdueTasks`; `GET /projects/:projectId/overdue` → paginated `OverdueTaskDTO[]` with `daysOverdue` and `assigneeIds`.
- **Eligibility (`analytics.repository.ts:188-199,243-291`):**
  `status != 'DONE' AND dueDate < now` (`NULL` due dates naturally excluded by `{ lt: now }`). Ordered by `dueDate ASC, id ASC` for deterministic pagination (`Decision H`).
- **Formula (`analytics.calculator.ts:58-61`):**
  ```ts
  daysOverdue = Math.max(0, Math.floor((now.getTime() - dueDate.getTime()) / 86_400_000))
  ```
- **Edge cases:** `<24h` overdue returns `0` (`Decision T`). Future due date returns `0`. Computed in service using the single captured `now` (`Decision V`).
- **Performance:** Overdue queries (`countOverdueTasks` / `findOverdueTasks`) use composite index `tasks_project_id_status_due_date_idx` (Phase 10.5-B). Index-only scan for count; range scan + sort for paginated list. No caching — `Debt 7`.

### `FR-AN-03` — Task Status Distribution
- **SRS §4.11:** Task status distribution.
- **Endpoint / DTO:** `GET /projects/:projectId` → `statusDistribution`.
- **Query (`analytics.repository.ts:149-162`):**
  ```ts
  prisma.task.groupBy({ by: ['status'], where: { projectId }, _count: { _all: true } })
  ```
- **0-fill (`analytics.mapper.ts:70-77`, `Decision S`):** Guarantees all frozen `CA-01` keys `{ TODO, IN_PROGRESS, DONE }`, defaulting missing keys to `0`.
- **Performance:** `countTasksByStatus` groupBy uses `tasks_project_id_status_idx` (Phase 0 init migration). Parallelized via `Promise.all`.

### `FR-AN-04` — Priority Distribution
- **SRS §4.11:** Priority distribution.
- **Endpoint / DTO:** `GET /projects/:projectId` → `priorityDistribution`.
- **Query (`analytics.repository.ts:168-181`):**
  ```ts
  prisma.task.groupBy({ by: ['priority'], where: { projectId }, _count: { _all: true } })
  ```
- **0-fill (`analytics.mapper.ts:84-93`, `Decision S`):** Guarantees all frozen `CA-09` keys `{ LOW, MEDIUM, HIGH, CRITICAL }`, defaulting missing keys to `0`.
- **Performance:** `countTasksByPriority` groupBy uses `tasks_project_id_priority_idx` (Phase 0 init migration). Parallelized via `Promise.all`.

### `FR-AN-05` — Workload per Member
- **SRS §4.11:** Workload per member.
- **Endpoint / DTO:** `GET /projects/:projectId/workload` → `WorkloadEntryDTO[]`.
- **Formulas (`analytics.calculator.ts:45-50,95-101`):**
  ```ts
  workloadRatio = configuredCapacityHours <= 0 ? 0 : round2(estimatedActiveHours / configuredCapacityHours)
  // PIRAE_THRESHOLDS (src/config/policy.ts:93-97): LOW = 0.7, MED = 0.9, HIGH = 1.2
  workloadSeverity(ratio):
    ratio <= 0.7  -> 'Low'
    ratio <= 0.9  -> 'Medium'
    ratio <= 1.2  -> 'High'
    else          -> 'Critical'
  ```
- **SQL (`analytics.repository.ts:311-329`):**
  ```sql
  SELECT
    u.id AS "userId",
    u.full_name AS "fullName",
    u.email AS "email",
    u.configured_capacity_hours AS "configuredCapacityHours",
    COUNT(t.id) FILTER (WHERE t.status != 'DONE')::int AS "activeTaskCount",
    COALESCE(SUM(t.estimated_effort) FILTER (WHERE t.status != 'DONE'), 0)::float8 AS "estimatedActiveHours",
    COALESCE(SUM(t.estimated_effort) FILTER (WHERE t.status = 'DONE'), 0)::float8 AS "estimatedCompletedHours",
    COUNT(t.id) FILTER (WHERE t.status != 'DONE' AND t.due_date < ${now}::timestamptz)::int AS "overdueCount",
    COUNT(t.id) FILTER (WHERE t.status != 'DONE' AND t.priority IN ('HIGH', 'CRITICAL'))::int AS "highPriorityActiveCount"
  FROM project_members pm
  INNER JOIN users u ON u.id = pm.user_id
  LEFT JOIN task_assignees ta ON ta.user_id = pm.user_id
  LEFT JOIN tasks t ON t.id = ta.task_id AND t.project_id = pm.project_id
  WHERE pm.project_id = ${projectId}::uuid
  GROUP BY u.id, u.full_name, u.email, u.configured_capacity_hours
  ORDER BY u.full_name ASC, u.id ASC
  ```
- **Edge cases & decisions:**
  - `Decision O`: Full `estimated_effort` per assignee (no division).
  - `Decision O/S`: `LEFT JOIN` from `project_members` includes 0-task members.
  - `Decision C`: Single-week capacity ratio (not `capacity * weeks`).
  - `Decision R`: Thresholds imported directly from `PIRAE_THRESHOLDS` in `src/config/policy.ts:93-97`.
  - `Decision 1B` (Phase 10.5-A): `AND u.is_active = true` filter applied — inactive project members are excluded from `/workload`. Historical tasks of inactive users remain in project-level aggregates (`/summary`, `/overdue`, `/trends`, `/dependencies`, `/risks`) per `FR-AN-06` — only `/workload` excludes them.
  - Capacity `<= 0` returns `workloadRatio = 0` (`'Low'`).
- **Performance:** Workload aggregation (`findWorkloadPerMember`) uses `LEFT JOIN` from `project_members` — no additional composite index needed (row count bounded by team size). Parallelized with 7 other queries in `getProjectAnalytics`. No caching — `Debt 7`.

### `FR-AN-06` — Real Stored Data Only
- **SRS §4.11:** Base analytics on actual stored data.
- **Endpoints:** All 6 endpoints query live PostgreSQL (`tasks`, `task_assignees`, `task_dependencies`, `project_members`, `users`, `risk_assessments`). Zero mocks, fixtures, or synthetic series exist in production code.
- **Edge case / caveat:** Hard-deleting a task retroactively alters counts and trend buckets because no snapshot table exists (`Tracked as Debt 6 in Phase 10 audit`).
- **Performance:** All 6 endpoints hit live PostgreSQL; no snapshots (`Debt 6`), no caching (`Debt 7`). Parallelization mitigates latency via `Promise.all`.

### `FR-AN-07` — Cycle Time
- **SRS §4.11:** Calculate cycle time where feasible.
- **Endpoint / DTO:** `GET /projects/:projectId` → `cycleTime: CycleTimeSummary`.
- **Filter (`analytics.repository.ts:208-234`):** `firstCompletedAt IS NOT NULL` (includes reopened tasks previously completed).
- **Formula (`analytics.calculator.ts:69-77,143-163`):**
  ```ts
  cycleTimeHours = Math.max(0, (firstCompletedAt.getTime() - (startDate ?? createdAt).getTime()) / 3_600_000)
  ```
- **Aggregation:**
  - `sampleSize = hours.length`
  - `averageHours = sampleSize === 0 ? null : round2(sum / sampleSize)` (`Decision L`)
  - `medianHours = sampleSize === 0 ? null : round2(middleOrMeanOfTwo)` (`Decision L`)
- **Edge cases:** Backdated `startDate > firstCompletedAt` clamps to `0` (`Decision V`). Uses immutable `firstCompletedAt` rather than `completedAt` (`Decision D / Y`).
- **Performance:** Cycle time query (`findCompletedForCycleTime`) uses composite index `tasks_project_id_first_completed_at_idx` (Phase 10.5-B). Filters `firstCompletedAt IS NOT NULL`. Parallelized via `Promise.all`.

### `FR-AN-08` — Completion Trends
- **SRS §4.11:** Completion trends.
- **Endpoint / DTO:** `GET /projects/:projectId/trends?weeks=8` → `TrendsDTO`.
- **SQL (`analytics.repository.ts:427-462`):**
  ```sql
  WITH buckets AS (
    SELECT generate_series(
      date_trunc('week', ${now}::timestamptz, 'UTC') - (${weeksMinus1}::int * interval '1 week'),
      date_trunc('week', ${now}::timestamptz, 'UTC'),
      '1 week'::interval
    ) AS period_start
  ),
  created_by_week AS (
    SELECT date_trunc('week', created_at, 'UTC') AS week_start,
           COUNT(*)::int AS cnt
    FROM tasks
    WHERE project_id = ${projectId}::uuid
    GROUP BY 1
  ),
  completed_by_week AS (
    SELECT date_trunc('week', first_completed_at, 'UTC') AS week_start,
           COUNT(*)::int AS cnt
    FROM tasks
    WHERE project_id = ${projectId}::uuid
      AND first_completed_at IS NOT NULL
    GROUP BY 1
  )
  SELECT
    b.period_start AS "periodStart",
    b.period_start + interval '1 week' AS "periodEnd",
    COALESCE(cbw.cnt, 0)::int AS "createdCount",
    COALESCE(compbw.cnt, 0)::int AS "completedCount",
    (SELECT COUNT(*)::int FROM tasks t
     WHERE t.project_id = ${projectId}::uuid
       AND t.first_completed_at IS NOT NULL
       AND t.first_completed_at < b.period_start + interval '1 week') AS "cumulativeCompleted"
  FROM buckets b
  LEFT JOIN created_by_week cbw ON cbw.week_start = b.period_start
  LEFT JOIN completed_by_week compbw ON compbw.week_start = b.period_start
  ORDER BY b.period_start ASC
  ```
- **Edge cases & decisions:**
  - `Decision B`: 3-arg `date_trunc('week', ..., 'UTC')` aligns all buckets to Monday `00:00:00Z`.
  - `Decision Y`: `completedCount` and `cumulativeCompleted` use immutable `first_completed_at`.
  - `Decision S`: `cumulativeCompleted` uses strict `<` boundary (`periodEnd` exclusive).
  - `Decision J/W`: `weeks` accepts `1..52`, default `8`.
  - Empty weeks emit zero-filled buckets via `generate_series + LEFT JOIN`.
- **Performance:** Trends CTEs use `tasks_project_id_created_at_idx` (for `created_by_week`) and `tasks_project_id_first_completed_at_idx` (for `completed_by_week` + correlated `cumulativeCompleted` subquery). Both indexes added in Phase 10.5-B (alongside `tasks_project_id_status_due_date_idx` for `FR-AN-02`). No caching — `Debt 7`.

### `FR-AN-09` — Dependency-Related Blocking
- **SRS §4.11:** Dependency-related blocking.
- **Endpoints / DTOs:** `GET /projects/:projectId` → `dependencyBlocking`; `GET /projects/:projectId/dependencies` → `DependenciesAnalyticsDTO`.
- **Defensive filter (`analytics.repository.ts:362-363,406-407`, `Decision S`):**
  BOTH sides must be non-DONE: `b.status != 'DONE' AND bt.status != 'DONE'`.
- **Summary (`analytics.repository.ts:354-370`):**
  - `blockedTaskCount = COUNT(DISTINCT blocked_task_id)::int`
  - `openBlockerEdgeCount = COUNT(*)::int`
  - `averageOpenEdgeAgeHours = AVG(EXTRACT(EPOCH FROM (${now}::timestamptz - edge_created_at)) / 3600.0)::float8` (`null` if 0 open edges — `Decision L`).
- **Detail (`analytics.repository.ts:390-410`, `analytics.service.ts:245-278`):**
  - `findBlockedTasksDetail(projectId)` takes 1 argument (no `now` — `Decision N5`).
  - Service groups flat rows into `BlockedTaskDTO[]` via `Map` and computes `ageHours` via `blockerAgeHours(r.edgeCreatedAt, now)` (clamped `>= 0`).
  - Sorted by `openBlockers.length` DESC (most-blocked task first), ties broken by `taskId` ASC (`Decision 2B`, Phase 10.5-A). Reverses `Decision 2A-pragmatic`.
- **Performance:** Dependency queries (`findDependencyBlockingSummary` + `findBlockedTasksDetail`) parallelized via `Promise.all`. `task_dependencies` filtered by project via existing FK-adjacent indexes; no additional composite index needed (bounded by edge count per project). No caching — `Debt 7`.

### `FR-AN-10` — Project Risk Trends
- **SRS §4.11:** Project risk trends.
- **Endpoints / DTOs:** `GET /projects/:projectId` → `riskSummary`; `GET /projects/:projectId/risks?weeks=8` → `RiskTrendsDTO`.
- **SQL (`analytics.repository.ts:477-499`):**
  ```sql
  WITH buckets AS (
    SELECT generate_series(
      date_trunc('week', ${now}::timestamptz, 'UTC') - (${weeksMinus1}::int * interval '1 week'),
      date_trunc('week', ${now}::timestamptz, 'UTC'),
      '1 week'::interval
    ) AS period_start
  )
  SELECT
    b.period_start AS "periodStart",
    b.period_start + interval '1 week' AS "periodEnd",
    COUNT(ra.id) FILTER (WHERE ra.risk_type = 'WORKLOAD')::int AS "WORKLOAD",
    COUNT(ra.id) FILTER (WHERE ra.risk_type = 'DELAY')::int AS "DELAY",
    COUNT(ra.id) FILTER (WHERE ra.risk_type = 'DEPENDENCY')::int AS "DEPENDENCY",
    COUNT(ra.id) FILTER (WHERE ra.risk_type = 'PRIORITY')::int AS "PRIORITY",
    COUNT(ra.id)::int AS "total"
  FROM buckets b
  LEFT JOIN risk_assessments ra
    ON ra.project_id = ${projectId}::uuid
    AND date_trunc('week', ra.generated_at, 'UTC') = b.period_start
  GROUP BY b.period_start
  ORDER BY b.period_start ASC
  ```
- **Current state queries:** `findRiskBreakdownBySeverity(projectId, 'Open')`, `findRiskBreakdownByType(projectId, 'Open')`, `countRisksByStatus(projectId)`, `countTotalRisksForProject(projectId)`. Zero-filled via mapper (`Decision S`).
- **`dataAvailable` (`Decision E`, `analytics.service.ts:315`):** `totalRisks > 0` (any status). Distinguishes pre-PIRAE empty state (`false`) from "PIRAE ran, 0 risks in requested window" (`true`).
- **Performance:** Risk trend queries use existing Phase 0 indexes: `findRiskTrendsBuckets` — `LEFT JOIN` on `risk_assessments.project_id = $1` uses `risk_assessments_project_id_status_idx` (leading `project_id` column); `generated_at` is `date_trunc`'d in the join condition — no dedicated `(project_id, generated_at)` index exists (potential future optimization; bounded by project row count). `findRiskBreakdownBySeverity` — uses `risk_assessments_project_id_status_idx`. `findRiskBreakdownByType` — uses `risk_assessments_project_id_risk_type_idx`. `countRisksByStatus` / `countTotalRisksForProject` — leading `project_id` column hits existing composite indexes. Parallelized via `Promise.all` (4 queries). No caching — `Debt 7`.

---

## Section D — Decision Register & Contradictions

### D.1 Frozen Decisions (`B`–`Y` & `R`/`N`-series)

| ID | Description | Doc Ref | Impl Ref |
|---|---|---|---|
| **B** | 3-arg `date_trunc('week', ${now}::timestamptz, 'UTC')` | `analytics.repository.ts:100,414,467` | `analytics.repository.ts:429-443,480-496` |
| **C** | Single-week capacity ratio (not `capacity * weeks`) | `analytics.calculator.ts:92` | `analytics.calculator.ts:95-101` |
| **D** | Cycle time = `firstCompletedAt - (startDate ?? createdAt)`, clamped `>= 0` | `analytics.types.ts:67`, `analytics.calculator.ts:66` | `analytics.calculator.ts:69-77,143-163` |
| **E** | `dataAvailable = (totalRisks > 0)` distinguishes pre-PIRAE empty state | `analytics.types.ts:325`, `analytics.service.ts:286` | `analytics.service.ts:315` |
| **F** | Viewer privacy on `/workload` (`authorize` + `requireProjectContributor`) | `analytics.routes.ts:21-25,63-67` | `analytics.routes.ts:69-76` |
| **G** | `generatedAt = now.toISOString()` (ISO-8601 UTC) | `analytics.types.ts:118`, `analytics.service.ts:49` | `analytics.service.ts:101` |
| **H** | `/overdue` paginated (`page=1, limit=20`, max `100`, `totalPages = Math.ceil(total/limit)`) | `analytics.validation.ts:19`, `analytics.service.ts:155` | `analytics.validation.ts:22-25`, `analytics.service.ts:181-191`, `analytics.controller.ts:65` |
| **J / W** | `weeks` `1..52`, default `8` (OpenAPI authority over Sprint 11's `12`) | `analytics.validation.ts:30`, `analytics.types.ts:237,316` | `analytics.validation.ts:33-35` |
| **K** | Round numeric outputs to 2 decimal places via `round2` | `analytics.calculator.ts:18` | `analytics.calculator.ts:20-22` |
| **L** | `null` on empty (`averageHours`, `medianHours`, `averageOpenEdgeAgeHours`) | `analytics.types.ts:68,83,280` | `analytics.calculator.ts:109,121,158-162`, `analytics.repository.ts:377` |
| **M** | Reuse existing `ERROR_CODES.PROJECT_NOT_FOUND` (no new error codes) | `analytics.service.ts:55,128,157,200,229,290` | `analytics.service.ts:63,136,166,209,237,299` |
| **N1** | `*RepoRow` interfaces defined & exported in repository (not public DTOs) | `analytics.repository.ts:24-26,33` | `analytics.repository.ts:48-125` |
| **N2** | `VARCHAR(50)` status/priority/severity/riskType narrowed in mapper | `analytics.repository.ts:14-16`, `analytics.mapper.ts:32` | `analytics.mapper.ts:39-60` |
| **N5** | `findBlockedTasksDetail(projectId)` takes 1 arg (no `now`) | `analytics.repository.ts:21-22,82,386` | `analytics.repository.ts:390-410` |
| **O** | Full `estimated_effort` per assignee + `LEFT JOIN` from `project_members` | `analytics.types.ts:159-161`, `analytics.repository.ts:38-43` | `analytics.repository.ts:311-329` |
| **Q** | `completedTasks` = current `status === 'DONE'` count | `analytics.types.ts:124` | `analytics.service.ts:92` |
| **R** | Import `PIRAE_THRESHOLDS` from `src/config/policy.ts` | `analytics.calculator.ts:38` | `analytics.calculator.ts:12,45-50` |
| **R-01** | Atomic `updateMany({ where: { id, firstCompletedAt: null } })` guard | `tasks.service.ts:396,579` | `tasks.service.ts:412-417,588-593` |
| **R-02** | Single `Date` instance on create with `status: 'DONE'` | `tasks.service.ts:259` | `tasks.service.ts:260-273` |
| **R-03** | Import `TaskStatus`/`Priority` from `../tasks/index.js` (no Prisma enums) | `analytics.types.ts:8-10` | `analytics.types.ts:13` |
| **R-04** | Relative `.js` imports only (Vitest has no `@config` alias) | `analytics.calculator.ts:8` | `analytics.calculator.ts:11-12` |
| **R-11** | Sprint 11 RBAC helpers absent; use repo middleware chain | `analytics.routes.ts:16-19` | `analytics.routes.ts:34-38,53-130` |
| **S** | 0-fills + both-sides blocker filter + `<` cumulative boundary | `analytics.mapper.ts:63-124`, `analytics.repository.ts:44-46,99,334,416` | `analytics.mapper.ts:70-124`, `analytics.repository.ts:317-321,362-363,406-407,457` |
| **T** | `daysOverdue` whole days (`Math.floor`), computed in service | `analytics.types.ts:195`, `analytics.calculator.ts:55` | `analytics.calculator.ts:58-61`, `analytics.service.ts:177` |
| **U** | `completionPercentage(total, completed)` arg order | `analytics.calculator.ts:27`, `analytics.service.ts:51` | `analytics.calculator.ts:30-33`, `analytics.service.ts:93-96` |
| **V** | Single `const now = new Date()` per service fn; zero clock calls in repo | `analytics.service.ts:12-14`, `analytics.repository.ts:18-22` | `analytics.service.ts:60,133,163,206,234,296` |
| **Y** | Immutable `first_completed_at` for cycle time + completion trends | `analytics.types.ts:67,220`, `analytics.repository.ts:98,204,415` | `prisma/schema.prisma:135`, `tasks.service.ts:260-593`, `analytics.repository.ts:214,442-457` |
| **1B** | Add `u.is_active = true` filter to `/workload` (reverses `1A`) | `analytics.repository.ts:301-304` | `analytics.repository.ts:331` (Phase 10.5-A) |
| **2B** | Sort `blockedTasks` by `openBlockers.length` DESC with `taskId` ASC tie-breaker (reverses `2A-pragmatic`) | `analytics.service.ts:229`, `analytics.types.ts:282-287` | `analytics.service.ts:275-279` (Phase 10.5-A) |

### D.2 Audit Corrections Applied in Chunks B & D
- **Chunk B (`B1–B5`):** Parameterized `${now}::timestamptz` (zero `NOW()`/`CURRENT_TIMESTAMP`), `::int` / `::float8` casts for JS number safety, `{ lt: now }` overdue filter excluding `NULL`, `firstCompletedAt: { not: null }` cycle time filter, and 1-arg `findBlockedTasksDetail(projectId)`.
- **Chunk D (`FIX 2–5`):** Decision Y test asserts reopened task counts in original `firstCompletedAt` bucket (not recent bucket); `try/finally` cleanup blocks without `assigneeIds` mutation; Project B risk fixture includes required `riskScore`, `reason`, `recommendation` fields; `createApp()` + `loginAs(app, ...)` + `daysFromNow(2)` overdue count fix (`B1–B4`).
- **Chunk E (`Decision 1A`, `Decision 2A-pragmatic`, `Decision 4C`):** *(Superseded by Chunk 10.5-A)* — Chunk E documented the original limitations; Chunk 10.5-A reverses Decisions `1A→1B` and `2A-pragmatic→2B`.
- **Chunk 10.5-A (`Decision 1B`, `Decision 2B`):** Implement `u.is_active = true` filter on `/workload`; sort `blockedTasks` by `openBlockers.length` DESC with `taskId` ASC tie-breaker.

### D.3 Interpretation Y Detail
Using `tasks.completed_at` causes cycle time and weekly completion trends to shift whenever a task is reopened and later re-completed. Adding `tasks.first_completed_at` with an atomic `updateMany({ where: { id: taskId, firstCompletedAt: null } })` guard (`tasks.service.ts:412-417,588-593`) guarantees the first `DONE` timestamp is permanently retained for both `FR-AN-07` (`cycleTime`) and `FR-AN-08` (`completedCount` and `cumulativeCompleted`), while `tasks.completed_at` continues to track the latest completion (cleared on reopen).

### D.4 Contradictions Table (15 Items)

| # | Aspect | SRS v3.0 | Sprint 11 (`ARTIFACT 38`) | Implementation | Resolution |
|---|---|---|---|---|---|
| 1 | `weeks` default | Not specified | `12` | `8` (`analytics.validation.ts:34`) | `Decision J/W` (OpenAPI authority) |
| 2 | `weeks` max | Not specified | `52` | `52` (`analytics.validation.ts:34`) | Match |
| 3 | `/workload` RBAC | `NFR-PRIV-01`: "Only authorized access" | All 4 global roles incl. Viewer | Blocks global & project Viewer (`authorize` + `requireProjectContributor`) | `Decision F` |
| 4 | Sprint 11 RBAC helpers | Not named | `ANALYTICS_VIEW_BASIC`, `requirePermission`, `membershipService` (absent from repo) | `authorize` + `requireProjectMember` + `requireProjectContributor` | `R-11` |
| 5 | Multi-assignee workload | Not specified | `INNER JOIN`, no division | `LEFT JOIN`, no division (full effort per assignee) | `Decision O` |
| 6 | Cycle time formula | "Calculate cycle time where feasible" | `completed_at - created_at` | `firstCompletedAt - (startDate ?? createdAt)` clamped `>= 0` | `Decision D / Y` |
| 7 | Trends completed count | Not specified | `completed_at` | `first_completed_at` | `Decision Y` |
| 8 | Cumulative boundary | Not specified | `<=` (`lte`) + `status = 'DONE'` | `<` (`lt`) on `first_completed_at IS NOT NULL` | `Decision S / Y` |
| 9 | `date_trunc` arguments | Not specified | 2-arg `date_trunc('week', now())` | 3-arg `date_trunc('week', ${now}::timestamptz, 'UTC')` | `Decision B` |
| 10 | Workload base join & active filter | Not specified | `FROM users INNER JOIN task_assignees ... WHERE u.is_active = true` | `FROM project_members LEFT JOIN task_assignees ... WHERE pm.project_id = ... AND u.is_active = true` | `Decision O/S` + `Decision 1B` (Phase 10.5-A) — SQL now includes `u.is_active = true` |
| 11 | Dependency defensive filter | Not specified | Only `blocking.status <> 'DONE'` | Both `b.status != 'DONE' AND bt.status != 'DONE'` | `Decision S` |
| 12 | `RiskTrendsDTO.dataAvailable` | Not specified | Absent | Present (`totalRisks > 0`, additive) | `Decision E` |
| 13 | `/dependencies` `limit` param + sort | Not specified | `dependenciesQuerySchema` (`limit`, default 20) + "Top N sorted by open blockers desc" | No `limit` param; sorted by `openBlockers.length` DESC, `taskId` ASC | `Decision 2B` (Phase 10.5-A) — sort implemented. Limit param remains deferred. |
| 14 | Formula module filename | Not specified | `analytics.formulas.ts` (`averageHours`, `medianHours`) | `analytics.calculator.ts` (`round2`, `average`, `median`, `cycleTimeStats`, `blockerAgeHours`) | Rename correction |
| 15 | OpenAPI patch format | Not specified | N/A | `openapi-notifications-patch.json` has `"openapi": "3.1.0"` + `/api/v1/` prefix; `tasks`/`kanban` omit both | Chunk E mirrors notifications pattern |

---

## Section E — Field Semantics

| Field | Exact Definition | Common Pitfall |
|---|---|---|
| `estimatedCompletedHours` | Sum of `estimated_effort` across **all-time** `DONE` tasks assigned to the user | Not time-windowed; do not compare against single-week `configuredCapacityHours`. |
| `activeTaskCount` | Count of assigned tasks where `status != 'DONE'` (`TODO` + `IN_PROGRESS`) | Includes `TODO` tasks even if work has not started. |
| `highPriorityActiveCount` | Count of active (`status != 'DONE'`) assigned tasks with `priority IN ('HIGH', 'CRITICAL')` | Excludes `DONE` tasks regardless of priority. |
| `blockedTaskCount` | Count of distinct non-DONE tasks with ≥1 open blocker where **both** blocking and blocked tasks are `!= 'DONE'` | Does not count edges where the blocked task is already `DONE`. |
| `cumulativeCompleted` | Count of project tasks with `first_completed_at IS NOT NULL AND first_completed_at < period_end` | Strict `<` excludes tasks completed at exact `periodEnd`; includes reopened tasks with prior `first_completed_at`. |
| `completedTasks` vs `cycleTime.sampleSize` | `completedTasks` = current `status === 'DONE'`; `cycleTime.sampleSize` = `first_completed_at IS NOT NULL` | Reopened tasks make `sampleSize` exceed `completedTasks` (`Decision Q / Y`). |

---

## Section F — Migration & Backfill Strategy

- **Migration file:** `prisma/migrations/20261223214724_phase_10_tasks_first_completed_at/migration.sql`
- **Column added:** `tasks.first_completed_at TIMESTAMPTZ(6)` (nullable, no `DEFAULT`; zero breaking changes).
- **Index added (Phase 10.5-B):** `tasks_project_id_first_completed_at_idx` — composite index on `(project_id, first_completed_at)` for FR-AN-07 cycle time and FR-AN-08 completed_by_week + cumulativeCompleted queries. Added via migration `20261224160000_phase_10_5_analytics_indexes`.
- **2-step backfill:**
  1. **From immutable `audit_logs` (API-created tasks):** `MIN("timestamp")` where `"entity_type" = 'Task' AND "action" IN ('CREATE', 'UPDATE') AND "new_values"->>'status' = 'DONE'`.
  2. **Fallback (seeded/legacy DONE tasks lacking audit rows):** copies `tasks.completed_at` where `first_completed_at IS NULL AND completed_at IS NOT NULL`.
- **Reopen protection (`src/modules/tasks/tasks.service.ts`):**
  - `create` (`lines 260-273`): sets `completedAt` and `firstCompletedAt` from the same `Date` instance when created as `DONE`.
  - `update` (`lines 396-417`) & `updateStatus` (`lines 579-593`): executes atomic `tx.task.updateMany({ where: { id: taskId, firstCompletedAt: null }, data: { firstCompletedAt: now } })`. Reopening clears `completedAt` only.
- **Known limitation (`migration.sql:9-12`):** Pre-migration tasks completed, reopened, and lacking `audit_logs` rows backfill as `NULL`; their next completion becomes `first_completed_at`.
- **Rollback SQL:**
  ```sql
  ALTER TABLE "tasks" DROP COLUMN "first_completed_at";
  ```

### F.2 Phase 10.5-B Performance Indexes

Added via migration `20261224160000_phase_10_5_analytics_indexes`. All three are composite B-tree indexes on `tasks`. Additive only — existing indexes (`tasks_project_id_status_idx`, `tasks_project_id_priority_idx`, `tasks_due_date_idx`) preserved untouched.

| Index | Column List | FR Coverage | Query Benefit |
|---|---|---|---|
| `tasks_project_id_first_completed_at_idx` | `(project_id, first_completed_at)` | FR-AN-07, FR-AN-08 | Cycle time (`findCompletedForCycleTime`); trends `completed_by_week` CTE + `cumulativeCompleted` correlated subquery |
| `tasks_project_id_created_at_idx` | `(project_id, created_at)` | FR-AN-08 | Trends `created_by_week` CTE; also benefits `tasks.list` ordering (`ORDER BY createdAt DESC`) |
| `tasks_project_id_status_due_date_idx` | `(project_id, status, due_date)` | FR-AN-02 | Overdue `countOverdueTasks` + `findOverdueTasks`; also benefits `kanban.repository.listBoardTasksByStatus` |

**Migration workflow:** Hand-written `migration.sql` matching Prisma auto-generated snake_case names (no `map:`, no `WHERE`, no `IF NOT EXISTS`). Post-apply commands: `npm run prisma:validate` → `npm run prisma:deploy` → `npm run prisma:generate` → `npx prisma migrate status` (expect 0 pending).

**Note:** Per-query `EXPLAIN ANALYZE` verification requires 100+ tasks (PostgreSQL planner chooses Seq Scan on small tables). See Chunk 10.5-B pre-implementation report §4.6.

---

## Section G — Known Limitations & Future Revisit

1. **Multi-assignee full effort:** Each assignee receives the full `estimated_effort` on shared tasks, so summing member workloads can exceed total project task effort (`Decision O`). *Workaround:* Treat member ratios as individual exposure, not additive project hours. *Revisit:* Accepted MVP trade-off. *(Tracked as Debt 19 in Phase 10 audit.)*
2. **Single-week capacity ratio:** `workloadRatio` divides total active effort by one week's `configuredCapacityHours`, so multi-week tasks overstate utilization (`Decision C`). *Workaround:* Interpret ratios above `1.0` alongside task due dates. *Revisit:* Phase 10.5. *(Tracked as Debt 2 in Phase 10 audit.)*
3. **`estimatedCompletedHours` is all-time `DONE`:** Not restricted to a sprint or week window; matches Sprint 11 specification. *Workaround:* Use `/trends` for weekly velocity. *Revisit:* Post-MVP if time-windowed effort is requested.
4. **`weeks` default is `8`:** Differs from Sprint 11's `12` (`Decision J/W`, OpenAPI authority). *Workaround:* Pass `?weeks=12` explicitly. *Revisit:* Frontend API client default alignment.
5. **No snapshot table:** Hard-deleting a task retroactively alters past trend buckets and counts (`FR-AN-06` caveat). *Workaround:* Prefer status updates/archival over hard deletion for historical fidelity. *Revisit:* Phase 10.5 or Phase 11. *(Tracked as Debt 6 in Phase 10 audit.)*
6. **`completedAt` reset on reopen:** Mitigated by `tasks.first_completed_at` (`Decision Y`, `R-01`, `R-02`). *Revisit:* Closed via migration `20261223214724_phase_10_tasks_first_completed_at`. *(Tracked as Debt 4 in Phase 10 audit.)*
7. **No rate-limiting middleware:** Deferred codebase-wide to Production Hardening (`Phase 13`, `DEC-813` in `docs/PHASE_8_DECISION_LOG.md:130-137`). *(Tracked as Debt 17 in Phase 10 audit.)*
8. **No caching layer:** Every request queries PostgreSQL directly. *Workaround:* Parallel `Promise.all` calls minimize round-trips (`NFR-PERF-01`). *Revisit:* Post-MVP / Phase 13 Redis cache. *(Tracked as Debt 7 in Phase 10 audit.)*
9. **Inactive users excluded from `/workload` (addressed):** *(Resolved in Phase 10.5-A per Decision 1B)* — `findWorkloadPerMember` now filters `u.is_active = true`. **Behavioral note:** historical tasks of inactive users remain counted in project-level aggregates (`/summary`, `/overdue`, `/trends`, `/dependencies`, `/risks`) per `FR-AN-06` — only `/workload` excludes them. This is intentional (project-level history vs current-team-view split).
10. **`blockedTasks` sorted by open blocker count (addressed):** *(Resolved in Phase 10.5-A per Decision 2B)* — `getDependencyAnalytics` sorts `blockedTasks` by `openBlockers.length` DESC with `taskId` ASC tie-breaker. JSDoc updated at `analytics.types.ts:282`.
11. **Unrecoverable reopen history for pre-migration tasks:** Tasks completed, reopened, and lacking `audit_logs` rows before migration `20261223214724` backfill as `NULL` (`migration.sql:9-12`). *Revisit:* Accepted FYP limitation.

### UX Recommendations

**Prefer median over average for cycle time displays.** The `CycleTimeSummary` DTO provides both `averageHours` and `medianHours`. For datasets with occasional long-lived tasks (e.g., tasks that remained in `TODO` for weeks before completion), the **average can be heavily skewed**.

**Example from Phase 10 Chunk C smoke test (Project A):**
- `averageHours: 330.65` (skewed by 1 outlier task ≈ 91 days)
- `medianHours: 19.99` (typical task)

**Recommendation:** Frontend should display **`medianHours` prominently** and `averageHours` as secondary information. Always show `sampleSize` alongside to communicate confidence. For deeper insight, future iterations could expose p90/max percentiles.

*(Accepted architectural trade-offs: dedicated `analytics.calculator.ts` pure helper module [Tracked as Debt 12 in Phase 10 audit] and narrow `tasks.service.ts` `firstCompletedAt` coupling [Tracked as Debt 20 in Phase 10 audit].)*

---

## Section H — Cross-Phase Integration Map

| Phase | Module | Access | Tables / Symbols | Notes |
|---|---|---|---|---|
| 1 | Infra / Core | READ | `prisma`, middleware, `AppError`, `ERROR_CODES`, `responses`, `policy.ts` | Shared runtime & `PIRAE_THRESHOLDS` |
| 2 | Auth / Users | READ | `users` | Identity & `configuredCapacityHours` |
| 3 | Teams | READ (indirect) | `projects.teamId` | No direct `teams` query |
| 4 | Projects | READ | `projects`, `project_members` | Existence check, RBAC, workload base |
| 5 / 5.2 | Tasks / Kanban | READ | `tasks` (incl. `firstCompletedAt`), `task_assignees`, `task_dependencies` | `tasks.subtasks` JSONB is not read |
| 7 | Comments | NONE | — | Not read |
| 8 | Notifications | NONE | — | Not read |
| 9 | Attachments | NONE | — | Not read |
| 10 | Analytics | SELF (RO) | — | Pure read-only query surface |
| 11 | Audit | MIGRATION ONLY | `audit_logs` | Read only in migration backfill SQL; zero runtime reads/writes |
| 12 | PIRAE / Risks | READ | `risk_assessments` | Empty table pre-PIRAE → zero-filled buckets + `dataAvailable: false` |
| 13 | Hardening | DEFERRED | — | Rate limiting (`DEC-813`), caching |

**Read-only guarantee:** Static grep across `src/modules/analytics/` confirms `0` matches for `prisma.<model>.(create|update|delete|upsert|createMany|updateMany|deleteMany)`, `auditLog`, `publishRealtime`, `$transaction`, `$queryRawUnsafe`, and `$executeRaw`.

---

## Section I — Test Coverage Summary

### I.1 Test Reconciliation

| Test File | Type | `describe` | `it(` | `it.each` | Total |
|---|---|---:|---:|---:|---:|
| `tests/unit/analytics/analytics.calculator.test.ts` | Pure unit | 10 | 39 | 0 | **39** |
| `tests/unit/analytics/analytics.validation.test.ts` | Pure unit | 3 | 20 | 0 | **20** |
| `tests/unit/analytics/analytics.mapper.test.ts` | Pure unit | 1 | 14 | 2 (`3+4=7`) | **21** |
| `tests/unit/analytics/analytics.repository.test.ts` | Real PG | 19 | 38 | 0 | **38** |
| `tests/unit/tasks/tasks.first-completed.test.ts` | Real PG | 1 | 14 | 0 | **14** |
| `tests/api/analytics.api.test.ts` | Real HTTP + PG | 9 | 51 | 3 (`30+6+6=42`) | **93** |
| **Analytics-only (Chunks A+B+D + 10.5-A + 10.5-C)** | — | — | — | — | **211** (`118` unit/repo + `93` integration) |
| **All Phase 10 + 10.5 (incl. tasks lifecycle)** | — | — | — | — | **225** (`211 + 14`) |

- **Breakdown:** `80` pure unit + `131` analytics real-DB/HTTP (`+ 14` tasks real-DB = `145` real-DB/HTTP total).
- **Skipped / `.only` check:** `NONE` across all 6 test files.
- **Runtime coverage %:** `REQUIRES RUNTIME CHECK` (`npx vitest run tests/unit/analytics/ tests/api/analytics.api.test.ts --coverage --coverage.include='src/modules/analytics/**/*.ts' --coverage.exclude='src/modules/analytics/**/*.types.ts' --coverage.exclude='src/modules/analytics/index.ts'`).

### I.2 Chunk D (`tests/api/analytics.api.test.ts`) — 93 Tests
- Envelope & DTO Shapes: `6`
- RBAC Matrix — 5 open endpoints: `35` (`5 it` + `30 it.each`)
- RBAC Matrix — `/workload` (Viewer privacy): `10`
- Error Handling — 404 + 422: `17` (`5 it` + `12 it.each`)
- Pagination — `/overdue`: `5`
- Decision Verifications (`E, F, H, L, O, S, T, U, Y, G, 1B, 2B, 2B tie-breaker`): `13`
- Edge Cases: `3`
- Cross-Module Integration: `4`

### I.3 Chunk B (`tests/unit/analytics/analytics.repository.test.ts`) — 38 Tests
`singleton` (1), `findProjectBasic` (3), `countTasksByStatus` (3), `countTasksByPriority` (2), `countOverdueTasks` (2), `findCompletedForCycleTime` (2), `findOverdueTasks` (3), `findWorkloadPerMember` (3), `findDependencyBlockingSummary` (2), `findBlockedTasksDetail` (3), `findTrendsBuckets` (4), `findRiskTrendsBuckets` (3), `findRiskBreakdownBySeverity` (2), `findRiskBreakdownByType` (1), `countRisksByStatus` (1), `countTotalRisksForProject` (1), `Concurrency/Consistency` (1), `SQL Injection Safety` (1).

### I.4 Decision → Test Coverage Matrix

| Decision | Verified By |
|---|---|
| `B` | `analytics.repository.test.ts` (ISO week split) |
| `D` | `analytics.calculator.test.ts`, `analytics.repository.test.ts` |
| `E` | `analytics.repository.test.ts`, `analytics.api.test.ts` (L561, L950) |
| `F` | `analytics.api.test.ts` (Suite 3, L581) |
| `G` | `analytics.api.test.ts` (L760) |
| `H` | `analytics.validation.test.ts`, `analytics.api.test.ts` (Suite 5, L605) |
| `J / W` | `analytics.validation.test.ts`, `analytics.api.test.ts` (L828, L845) |
| `L` | `analytics.calculator.test.ts`, `analytics.repository.test.ts`, `analytics.api.test.ts` (L613) |
| `M` | `analytics.api.test.ts` (L424, L436) |
| `N5` | `analytics.repository.test.ts` (L562) |
| `O` | `analytics.repository.test.ts`, `analytics.api.test.ts` (L631) |
| `R-01 / R-02` | `tasks.first-completed.test.ts` (14 tests) |
| `S` | `analytics.repository.test.ts`, `analytics.api.test.ts` (L644) |
| `T` | `analytics.calculator.test.ts`, `analytics.api.test.ts` (L701) |
| `U` | `analytics.calculator.test.ts`, `analytics.api.test.ts` (L717) |
| `V` | `analytics.calculator.test.ts`, `analytics.repository.test.ts` |
| `Y` | `tasks.first-completed.test.ts` (14), `analytics.repository.test.ts`, `analytics.api.test.ts` (L730) |

---

## Section J — Requirement Traceability Matrix

| FR ID | Endpoint(s) | Service Function | Repo Function(s) | DTO Field(s) | Tests |
|---|---|---|---|---|---|
| `FR-AN-01` | `/summary` | `getProjectAnalytics` | `countTasksByStatus` | `completionPercentage`, `totalTasks`, `completedTasks` | calc (5), api L87, L717 |
| `FR-AN-02` | `/summary`, `/overdue` | `getProjectAnalytics`, `getOverdueTasks` | `countOverdueTasks`, `findOverdueTasks` | `overdueTasks`, `OverdueTaskDTO[]` | calc (5), repo (5), api L144, L498–559, L701 |
| `FR-AN-03` | `/summary` | `getProjectAnalytics` | `countTasksByStatus` | `statusDistribution` | repo (3), api L87, L644 |
| `FR-AN-04` | `/summary` | `getProjectAnalytics` | `countTasksByPriority` | `priorityDistribution` | repo (2), api L87, L644 |
| `FR-AN-05` | `/workload` | `getWorkload` | `findWorkloadPerMember` | `WorkloadEntryDTO[]` | calc (5), repo (2), api L119, L333–413, L631 |
| `FR-AN-06` | All 6 | All 6 | All 15 | All DTOs | api Suite 8 (4) |
| `FR-AN-07` | `/summary` | `getProjectAnalytics` | `findCompletedForCycleTime` | `cycleTime` | calc (9), repo (2), tasks.first-completed (14), api L87, L613 |
| `FR-AN-08` | `/trends` | `getTrends` | `findTrendsBuckets` | `TrendsDTO` | validation (8), repo (4), api L168, L730, L828 |
| `FR-AN-09` | `/summary`, `/dependencies` | `getProjectAnalytics`, `getDependencyAnalytics` | `findDependencyBlockingSummary`, `findBlockedTasksDetail` | `dependencyBlocking`, `DependenciesAnalyticsDTO` | calc (4), repo (5), api L186, L613 |
| `FR-AN-10` | `/summary`, `/risks` | `getProjectAnalytics`, `getRiskTrends` | `findRiskTrendsBuckets`, `findRiskBreakdownBySeverity`, `findRiskBreakdownByType`, `countRisksByStatus`, `countTotalRisksForProject` | `riskSummary`, `RiskTrendsDTO` | repo (7), api L206, L561, L845, L950 |

### NFR, Constraint & Cross-Cutting Traceability
- **`NFR-PERF-01`:** `Promise.all` parallelization in `analytics.service.ts:75` (8), `:240` (2), `:302` (4) and `analytics.repository.ts:258` (2), `:553` (2).
- **Phase 10.5-B index coverage:** Three composite B-tree indexes added via `20261224160000_phase_10_5_analytics_indexes` migration:
  - `tasks_project_id_first_completed_at_idx` — serves FR-AN-07 `findCompletedForCycleTime` (`projectId` + `firstCompletedAt IS NOT NULL`) and FR-AN-08 `completed_by_week` CTE + `cumulativeCompleted` correlated subquery
  - `tasks_project_id_created_at_idx` — serves FR-AN-08 `created_by_week` CTE and `tasks.repository.list` ordering
  - `tasks_project_id_status_due_date_idx` — serves FR-AN-02 `countOverdueTasks` + `findOverdueTasks` (`projectId` + `status != DONE` + `dueDate < now`) and `kanban.repository.listBoardTasksByStatus`
  - Existing indexes (`[projectId, status]`, `[projectId, priority]`, `[dueDate]`) preserved — additive only, zero drops
- **`NFR-PRIV-01`:** `/workload` enforces `authorize('Administrator', 'Project Manager', 'Team Member')` + `requireProjectMember` + `requireProjectContributor`.
- **`NFR-SEC-03`:** Zod schemas in `analytics.validation.ts` applied via `validate(...)` middleware; returns `422 VALIDATION_ERROR`.
- **`NFR-DATA-01`:** Strictly read-only module (0 writes, 0 transactions).
- **`NFR-TEST-01`:** 225 automated tests present (post-Phase 10.5-C). Coverage % `REQUIRES RUNTIME CHECK` — measure locally via CLI override: `npx vitest run tests/unit/analytics/ tests/api/analytics.api.test.ts --coverage --coverage.include='src/modules/analytics/**/*.ts' --coverage.exclude='src/modules/analytics/**/*.types.ts' --coverage.exclude='src/modules/analytics/index.ts'`.
- **`CA-01`:** Frozen status keys `TODO`, `IN_PROGRESS`, `DONE`.
- **`CA-09`:** Frozen priority keys `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`.
- **`CA-14`:** Workload severity thresholds imported from `PIRAE_THRESHOLDS` (`0.7 / 0.9 / 1.2`).
- **`FR-RBAC-01..05`:** Enforced across all 6 endpoints via `authenticate` → `authorize` → `requireProjectMember` (+ `requireProjectContributor` on `/workload`).
- **`FR-API-02`, `FR-API-04`, `FR-API-05`:** Standardized `sendSuccess` and `sendPaginated` response envelopes.

---

## Change Log
- **2026-12-24:** Initial version — Phase 10 close-out (Chunk E).

## References
- `docs/SRS_3.0_CONSOLIDATED_BASELINE_e782668d.md` (§4.2, §4.11, §4.14, §5.1, §8.1)
- `docs/Sprint 11 MODULE ANALYTICS (backend + frontend).md` (`ARTIFACT 38`)
- `docs/PHASE_8_DECISION_LOG.md` (`DEC-813`, `DEC-814 #5`)
- `docs/openapi-analytics-patch.json`
- `docs/PHASE_10_DOD.md`
- `src/modules/analytics/*`, `src/modules/tasks/tasks.service.ts`, `src/config/policy.ts`
- `prisma/schema.prisma`, `prisma/migrations/20261223214724_phase_10_tasks_first_completed_at/migration.sql`
- `tests/unit/analytics/*`, `tests/unit/tasks/tasks.first-completed.test.ts`, `tests/api/analytics.api.test.ts`
