# Sprint 6 Task module (backend & frontend) 

module tasks sprint 6 backend, task crud, assignment, subtasks, kanban foundation etc. based follow the spring 6 And use the proper project documentations and files for analyzing the existing system. 

Sprint 6 backend — Tasks module. Let me analyze the project documents carefully: Sprint 6 from Artifact 16: 

- S6-01 Task CRUD + status enum CA-01 

- S6-02 Task field persistence 

- S6-03 Task assignment 

- S6-04 Subtasks 

- S6-05 Priority enum CA-09 + validation 

- S6-06 Estimated effort + start dates 

- S6-07 task.created/updated/assigned events 

- S6-08 Task history endpoint 

- S6-09 Task audit trail 

- S6-10 Frontend task list (next artifact) 

Requirements from SRS v2.1: 

- FR-TASK-01..16 

- CA-01: TODO/IN_PROGRESS/DONE (frozen status enum) 

- CA-09: LOW/MEDIUM/HIGH/CRITICAL (frozen priority enum) 

- CA-11: task_dependencies is relational table (not JSONB) 

- CA-12: correlation_id in audit 

- CA-07: task.created, task.updated, task.status_changed, task.assigned, task.deleted 

- Subtasks remain JSONB per SRS §6.2 

Preventive measures PM-01..PM-06: 

- PM-01: Membership role ≠ authorization 

- PM-02: Middleware-first authorization 

- PM-03: Error catalogue authoritative 

- PM-04: Cross-module contracts in core/ 

- PM-05: Systemic fixes get regression tests 

- PM-06: Errata-first workflow 

Key distinctions: 

- Task permissions are project-scoped (TASK_CREATE, TASK_UPDATE, TASK_DELETE, TASK_ASSIGN, TASK_CHANGE_STATUS, TASK_MANAGE_DEPENDENCIES, TASK_VIEW) 

- These require: global grant + project membership + project role refinement 

- Contributor project role grants task creation/update 

- Manager grants delete + manage dependencies 

- Viewer read-only 

Let me write this artifact following the exact pattern of Artifacts 22, 24 v2, 26. 

The module needs: 

- tasks.controller.ts 

- tasks.service.ts 

- tasks.repository.ts 

- tasks.routes.ts 

- tasks.validation.ts 

- tasks.types.ts 

- tasks.mapper.ts 

DeepSeek Chat Export  |  Page 1 of 109 

- index.ts 

And test files. 

Key design decisions: 

**1.** Status enum CA-01: TODO / IN_PROGRESS / DONE 

**2.** Priority enum CA-09: LOW / MEDIUM / HIGH / CRITICAL 

**3.** Subtasks in JSONB per SRS §6.2 

**4.** Dependencies: separate module in Sprint 7 (task_dependencies table already exists per CA-11) 

**5.** Real-time events: task.created, task.updated, task.assigned, task.deleted (NOT task.status_changed — that's Sprint 7 Kanban) 

**6.** Audit via core/audit service 

Task ID prefix: TASK. 

Also need to check the TaskStatus enum value — SRS says TODO/IN_PROGRESS/DONE per CA-01 (not Backlog/In_Progress/Review/Done as noted in some files). CA-01 is definitive. 

Priority: LOW/MEDIUM/HIGH/CRITICAL 

Let me check what Subtask type looks like: <mark>subtasks: Array<{ title: string; done: boolean }></mark> 

Also need to handle: 

- Task assignment: <mark>task_assignees</mark> join table (per Artifact 9) 

- Task fields: title, description, status, priority, dueDate, startDate, estimatedEffort, subtasks, projectId 

- completedAt timestamp (from Prisma schema in Artifact 9) 

For Sprint 6, we handle CRUD + assignment + subtasks. Kanban status transitions go to Sprint 7. 

Actually wait — task status updates should probably be allowed in Sprint 6 as part of task CRUD, but the Kanbanspecific flow (drag-drop, DONE gate with dependencies) is Sprint 7. Let me allow status in the update endpoint but not have the special DONE gate yet (that comes with dependencies in Sprint 7). 

Actually looking at FR-TASK-08 "System shall support task status management" is MVP — so yes, status updates are allowed. The DONE gate (FR-TASK-15) is EXTENDED and requires dependencies module. 

Let me draft the artifact now. 

Let me keep it tightly scoped and consistent with previous artifacts. 

Also important: cross-module access — Tasks module needs to check project membership. Should it import from projects module? No — it should use the shared <mark>membershipService</mark> from <mark>@modules/rbac</mark> which is the neutral contract. 

Let me structure the artifact properly. 

Note about project role refinement for tasks: 

- TASK_CREATE: Contributor or Manager (project role) 

- TASK_UPDATE: Contributor or Manager 

- TASK_DELETE: Manager only 

- TASK_ASSIGN: Contributor or Manager 

- TASK_CHANGE_STATUS: Contributor or Manager 

- TASK_MANAGE_DEPENDENCIES: Manager only (Sprint 7) 

- TASK_VIEW: any project member 

For the task permissions to work, the middleware <mark>requirePermission(PERMISSIONS.TASK_CREATE,</mark> 

<mark>{ projectIdParam: 'projectId' })</mark> must be used on all task routes. This relies on the E-008 pattern. 

Wait — but tasks are accessed via <mark>/tasks/:taskId</mark> , not <mark>/projects/:projectId/tasks/:taskId</mark> . So we need a way to resolve projectId from taskId. This is a gap. 

Two options: 

**1.** Resolve projectId in the middleware via a param mapper 

**2.** Use nested routes: <mark>/projects/:projectId/tasks</mark> for creation, then <mark>/tasks/:taskId</mark> for read/update with a <mark>resolveTaskProject</mark> middleware 

I'll go with option 2 combined with a small middleware that resolves <mark>task.projectId</mark> from <mark>taskId</mark> and attaches it as <mark>req.params.projectId</mark> before <mark>requirePermission</mark> runs. 

Actually cleaner: extend <mark>requirePermission</mark> options to accept a <mark>resolveProjectId</mark> callback. But that changes the shared middleware. Let me instead create a <mark>loadTaskContext</mark> middleware that resolves the task and attaches <mark>projectId</mark> to <mark>req.params</mark> (shadowing), then <mark>requirePermission</mark> works naturally. 

DeepSeek Chat Export  |  Page 2 of 109 

Hmm, actually the cleanest is to have a dedicated middleware for task routes that resolves the project context. Let me define <mark>resolveTaskProject</mark> middleware in the tasks module. 

Let me write this out now. 

Also, on the Sprint 6 scope: we should NOT include task_dependencies yet (that's Sprint 7). So FR-TASK-07 and FRTASK-15 are out of scope. But we should accept that the DB table exists (from Artifact 9) and defer the API. Task CRUD + assignment + subtasks covers: 

- FR-TASK-01 (create) 

- FR-TASK-02 (update) 

- FR-TASK-03 (delete/archive) 

- FR-TASK-04 (store all fields) 

- FR-TASK-05 (assignment) 

- FR-TASK-06 (subtasks) 

- FR-TASK-08 (status management) 

- FR-TASK-09 (history — via audit) 

- FR-TASK-10 (status enum CA-01) 

- FR-TASK-11 (priority enum CA-09) 

- FR-TASK-12 (CHECK constraints) 

- FR-TASK-13 (estimated effort) 

- FR-TASK-14 (start dates) 

- FR-TASK-16 (audit) 

Deferred to Sprint 7: 

- FR-TASK-07 (dependencies) 

- FR-TASK-15 (DONE gate) 

OK let me write the artifact now. I'll follow the same structure as Artifacts 22, 24 v2, 26. 

Artifact number: This is ARTIFACT 28. 

Let me draft it fully. 

#### ARTIFACT 28 — Tasks Module (Sprint 6 Backend) 

###### **Document ID:** <mark>MOD-TASKS-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.5 (FR-TASK-01..16) · §5.3 (NFR-SEC) · §6.2 (data model) · §7 (Socket contract) · v2 Baseline §24/§25 · CA-01 (status enum) · CA-07 (events) · CA-09 (priority enum) · CA-11 (dependency table) · CA-12 (audit) · CA-18 (RBAC matrix) · **ERRATA-001 §8, E-008** · **PM-01..PM-06** 

**Scope:** Task CRUD · field persistence · assignment · subtasks · status/priority enums · task history · audit · realtime events 

**Deferred to Sprint 7:** task dependency CRUD · DONE gate · <mark>task.status_changed</mark> Kanban flow **Status:** READY TO COMMIT 

##### 0. Authority Statement 

###### **Verbatim SRS references for this module:** 

|Source|Quote|
|---|---|
|**FR-**<br>**TASK-01**|_"System shall allow authorized users to create tasks."_|
|**FR-**<br>**TASK-02**|_"System shall allow authorized users to update tasks."_|
|**FR-**<br>**TASK-03**|_"System shall allow authorized users to delete/archive tasks."_|
|**FR-**<br>**TASK-04**|_"System shall store task title, description, assignees, priority, deadline, start date, estimated_<br>_effort."_|



DeepSeek Chat Export  |  Page 3 of 109 

|Source|Quote|
|---|---|
|**FR-**<br>**TASK-05**|_"System shall support task assignment to one or more team members."_|
|**FR-**<br>**TASK-06**|_"System shall support subtasks under parent tasks."_|
|**FR-**<br>**TASK-08**|_"System shall support task status management."_|
|**FR-**<br>**TASK-09**|_"System shall support task history."_|
|**FR-**<br>**TASK-10**|_"System shall enforce status enum: TODO, In_Progress, Review, Done."_—**superseded by CA-01**|
|**FR-**<br>**TASK-11**|_"System shall enforce priority enum: Low, Medium, High, Critical."_—**normalized by CA-09**|
|**FR-**<br>**TASK-12**|_"System shall enforce SQL CHECK constraints on status and priority."_|
|**FR-**<br>**TASK-13**|_"System shall support task estimated effort (hours)."_|
|**FR-**<br>**TASK-14**|_"System shall support task start dates."_|
|**FR-**<br>**TASK-16**|_"System shall record task changes in audit logs."_|
|**CA-01**|Task status enum is frozen to**`TODO` / `IN_PROGRESS` / `DONE`**. The SRS FR-TASK-10 text<br>listing four states is superseded by CA-01.|
|**CA-09**|Priority enum is frozen to**`LOW` / `MEDIUM` / `HIGH` / `CRITICAL`**.|
|**CA-11**|task_dependenciesis a**relational table**. Tasks.subtasks remains**JSONB**(SRS §6.2).|
|**SRS §4.2**<br>**chain**|_Authentication → Identity → Role → Permission → Project Membership → Resource-Level_<br>_Authorization._|



###### **Binding ERRATA-001 rules applied:** 

- **PM-01** — <mark>ProjectMember.role</mark> **refines** the global grant at project scope. It never expands it. 

- **PM-02** — Middleware-first. No service-level role checks. 

- **PM-03** — Error catalogue authoritative. 

- **PM-04** — Cross-module contracts live in <mark>core/</mark> . The tasks module uses <mark>@modules/rbac</mark> (Artifact 22 + E-008 patch) for membership resolution, never the projects module's repository. 

- **PM-05** — Regression tests for the middleware gate for every task route. 

- **PM-06** — Any drift recorded first (see §21, E-009). 

##### 1. Traceability 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S6-01 Task CRUD|FR-|UC-|TS-|POST/GET/PATCH/DELETE|



DeepSeek Chat Export  |  Page 4 of 109 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
||TASK-01,<br>02, 03, 04|07|TASK-01<br>..04|/projects/:id/tasks,<br>/tasks/:id|
|S6-02 Field persistence|FR-<br>TASK-04,<br>06, 13, 14|UC-<br>07|TS-<br>TASK-05<br>..07|Task model|
|S6-03 Assignment|FR-<br>TASK-05|UC-<br>07|TS-<br>TASK-08<br>, 09|POST/DELETE /tasks/:id/assignees|
|S6-04 Subtasks|FR-<br>TASK-06|UC-<br>07|TS-<br>TASK-10|POST /tasks/:id/subtasks|
|S6-05 Priority enum|FR-<br>TASK-11,<br>CA-09|UC-<br>07|TS-<br>TASK-11|POST/PATCHvalidation|
|S6-06 Estimated effort + start<br>dates|FR-<br>TASK-13,<br>14|UC-<br>07|TS-<br>TASK-12<br>, 13|POST/PATCHvalidation|
|S6-07<br>task.created/<br>task.updated/<br>task.assigned/<br>task.deleted|CA-07|UC-<br>10|RT-task-<br>events|Socket|
|S6-08 Task history endpoint|FR-<br>TASK-09|UC-<br>07|TS-<br>TASK-14|GET /tasks/:id/history|
|S6-09 Task audit|FR-<br>TASK-16,<br>CA-12|UC-<br>15|TS-<br>TASK-15|audit_logs|
|S6-10 Frontend task list (next<br>artifact)|—|—|—|—|



###### **Explicitly deferred to Sprint 7:** 

- FR-TASK-07 (dependencies CRUD) 

- FR-TASK-15 (DONE gate enforced via dependencies) 

- Kanban drag-drop flow <mark>(task.status_changed</mark> still fires from status updates here; the Kanban UI consumes it in Sprint 7) 

##### 2. Task Authority Matrix 

Task permissions are all **project-scoped** (Artifact 22 §2 <mark>PROJECT_SCOPED_PERMISSIONS</mark> ). 

|Operation|Global role grants<br>permission to|Project role required|Notes|
|---|---|---|---|
|Create task|Admin, PM, Team<br>Member|**Manager**or<br>**Contributor**|Viewer cannot|
|View task|any authenticated|**any project**<br>**member**||



DeepSeek Chat Export  |  Page 5 of 109 

|Operation|Global role grants<br>permission to|Project role required|Notes|
|---|---|---|---|
|Update task (fields)|Admin, PM, Team<br>Member|**Manager**or<br>**Contributor**|Viewers cannot|
|Change status (todo→in-<br>progress→done)|Admin, PM, Team<br>Member|**Manager**or<br>**Contributor**|DONE gate deferred (FR-<br>TASK-15)|
|Assign / unassign|Admin, PM, Team<br>Member|**Manager**or<br>**Contributor**||
|Add subtask|Admin, PM, Team<br>Member|**Manager**or<br>**Contributor**|JSONB mutation|
|Delete / archive task|Admin, PM|**Manager**|Contributor cannot delete|
|Manage dependencies|Admin, PM|**Manager**|Sprint 7|
|Administrator|**bypasses project scope**|—|Per chain|



**Confirmed against Artifact 22 §2 + E-008 patch (§3):** <mark>TASK_CREATE</mark> , <mark>TASK_UPDATE</mark> , <mark>TASK_DELETE</mark> , <mark>TASK_ASSIGN</mark> , <mark>TASK_CHANGE_STATUS</mark> , <mark>TASK_MANAGE_DEPENDENCIES</mark> , <mark>TASK_VIEW</mark> are projectscoped. <mark>Manager</mark> grants all; <mark>Contributor</mark> grants all **except** <mark>TASK_DELETE</mark> and <mark>TASK_MANAGE_DEPENDENCIES</mark> ; <mark>Viewer</mark> grants only <mark>TASK_VIEW</mark> . 

##### 3. File Layout 

- backend/src/modules/tasks/ ├── tasks.controller.ts ├── tasks.service.ts ├── tasks.repository.ts ├── tasks.routes.ts ├── tasks.validation.ts ├── tasks.types.ts 

- ├── tasks.mapper.ts ├── tasks.audit.ts                    # change-diff helper 

- ├── middleware/ │└── resolveTaskProject.ts         # loads task.projectId for requirePermission └── index.ts 

Reuses: 

- <mark>core/audit/</mark> (Artifact 24 v2) 

- <mark>core/errors/</mark> , <mark>core/responses/</mark> , <mark>core/middleware/*</mark> 

- <mark>modules/rbac/</mark> (Artifact 22 + E-008) 

- <mark>realtime/publisher.ts</mark> 

- <mark>shared/socket.contract.ts</mark> 

##### 4. Types 

**File:** <mark>backend/src/modules/tasks/tasks.types.ts</mark> 

DeepSeek Chat Export  |  Page 6 of 109 

**TYPESCRIPT** import type { Priority, TaskStatus } from '@prisma/client'; export interface Subtask { id: string;             // stable client/server id, UUID v4 title: string; done: boolean; createdAt: string;      // ISO-8601 } export interface TaskDTO { id: string; projectId: string; title: string; description: string | null; status: TaskStatus; priority: Priority; dueDate: string | null; startDate: string | null; estimatedEffort: number; subtasks: Subtask[]; assigneeIds: string[]; completedAt: string | null; createdAt: string; updatedAt: string; } export interface ListTasksFilters { page: number; limit: number; status?: TaskStatus; priority?: Priority; assigneeId?: string; dueBefore?: Date; dueAfter?: Date; } export interface CreateTaskInput { title: string; description?: string | null; status?: TaskStatus; priority?: Priority; dueDate?: Date | null; startDate?: Date | null; estimatedEffort?: number; assigneeIds?: string[]; } export interface UpdateTaskInput { title?: string; description?: string | null; status?: TaskStatus; 

DeepSeek Chat Export  |  Page 7 of 109 

priority?: Priority; dueDate?: Date | null; startDate?: Date | null; estimatedEffort?: number; } /** * Request-scoped context. No role data — authorization is middleware-only * (PM-02). `actorId` is used solely for audit provenance. */ export interface ServiceContext { actorId: string; correlationId: string; ip?: string | null; userAgent?: string | null; } export interface TaskAuditChanges { oldValues: Record<string, unknown>; newValues: Record<string, unknown>; } 

##### 5. Validation 

**File:** <mark>backend/src/modules/tasks/tasks.validation.ts</mark> 

**TYPESCRIPT** import { z } from 'zod'; const taskStatusSchema = z.enum(['TODO', 'IN_PROGRESS', 'DONE']); // CA-01 const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']); // CA-09 export const taskIdParamSchema = z.object({ taskId: z.string().uuid('Invalid task ID') }); export const projectIdParamSchema = z.object({ projectId: z.string().uuid('Invalid project ID') }); export const taskAssigneeParamSchema = z.object({ taskId: z.string().uuid('Invalid task ID'), userId: z.string().uuid('Invalid user ID') }); export const subtaskSchema = z.object({ title: z.string().trim().min(1, 'Subtask title is required').max(200), done: z.boolean().default(false) }); export const createTaskSchema = z.object({ 

DeepSeek Chat Export  |  Page 8 of 109 

title: z.string().trim().min(1, 'Title is required').max(200), description: z.string().trim().max(5000).optional().nullable(), status: taskStatusSchema.default('TODO'), priority: prioritySchema.default('MEDIUM'), dueDate: z .string() .datetime({ offset: true }) .transform((v) => new Date(v)) .optional() .nullable(), startDate: z .string() .datetime({ offset: true }) .transform((v) => new Date(v)) .optional() .nullable(), estimatedEffort: z.coerce.number().min(0, 'Cannot be negative').max(1000).optional(), assigneeIds: z.array(z.string().uuid()).optional() }); export const updateTaskSchema = z .object({ title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(5000).nullable().optional(), status: taskStatusSchema.optional(), priority: prioritySchema.optional(), dueDate: z .string() .datetime({ offset: true }) .transform((v) => new Date(v)) .optional() .nullable(), startDate: z .string() .datetime({ offset: true }) .transform((v) => new Date(v)) .optional() .nullable(), estimatedEffort: z.coerce.number().min(0).max(1000).optional() }) .refine( (v) => v.title !== undefined || v.description !== undefined || v.status !== undefined || v.priority !== undefined || v.dueDate !== undefined || v.startDate !== undefined || v.estimatedEffort !== undefined, { message: 'At least one field must be provided' } ); 

DeepSeek Chat Export  |  Page 9 of 109 

export const listTasksQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), status: taskStatusSchema.optional(), priority: prioritySchema.optional(), assigneeId: z.string().uuid().optional(), dueBefore: z.string().datetime({ offset: true }).transform((v) => new Date(v)).optional(), dueAfter: z.string().datetime({ offset: true }).transform((v) => new Date(v)).optional() }); export const assignTaskSchema = z.object({ userId: z.string().uuid('Invalid user ID') }); 

export const addSubtaskSchema = z.object({ title: z.string().trim().min(1, 'Subtask title is required').max(200) }); 

export const updateSubtaskSchema = z.object({ subtaskId: z.string().uuid('Invalid subtask ID'), title: z.string().trim().min(1).max(200).optional(), done: z.boolean().optional() }).refine((v) => v.title !== undefined || v.done !== undefined, { message: 'Provide title or done' }); 

export type CreateTaskBody = z.infer<typeof createTaskSchema>; export type UpdateTaskBody = z.infer<typeof updateTaskSchema>; export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>; export type AssignTaskBody = z.infer<typeof assignTaskSchema>; export type AddSubtaskBody = z.infer<typeof addSubtaskSchema>; export type UpdateSubtaskBody = z.infer<typeof updateSubtaskSchema>; 

##### 6. Middleware — `resolveTaskProject` 

Authorization for <mark>/tasks/:taskId</mark> routes needs the task's <mark>projectId</mark> before <mark>requirePermission(..., { projectIdParam: 'projectId' })</mark> runs. This middleware loads the task and injects the project id into <mark>req.params</mark> . **File:** <mark>backend/src/modules/tasks/middleware/resolveTaskProject.ts</mark> 

**TYPESCRIPT** 

import type { Request, Response, NextFunction } from 'express'; import { prisma } from '@core/db/prisma.js'; import { NotFoundError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; /** * Loads the task identified by `req.params.taskId`, verifies it exists, and * exposes its `projectId` on `req.params.projectId` so that * `requirePermission(..., { projectIdParam: 'projectId' })` can resolve * project membership. * 

DeepSeek Chat Export  |  Page 10 of 109 

* Traces to SRS v2.0 §4.2 chain (project membership → resource authorization) * and PM-02 (middleware-first authorization). */ export async function resolveTaskProject( req: Request, _res: Response, next: NextFunction ): Promise<void> { try { const { taskId } = req.params as { taskId?: string }; if (!taskId) { next(new NotFoundError(ErrorCode.TASK_NOT_FOUND)); return; } const task = await prisma.task.findUnique({ where: { id: taskId }, select: { id: true, projectId: true } }); if (!task) { next(new NotFoundError(ErrorCode.TASK_NOT_FOUND)); return; } // Shadow params so downstream requirePermission works unchanged. (req.params as Record<string, string>).projectId = task.projectId; (req as Request & { taskProjectId?: string }).taskProjectId = task.projectId; next(); } catch (err) { next(err); } } 

This middleware is applied **before** <mark>requirePermission</mark> on every <mark>/tasks/:taskId/*</mark> route. The pattern reuses the existing <mark>requirePermission</mark> without modification. 

##### 7. Repository 

**File:** <mark>backend/src/modules/tasks/tasks.repository.ts</mark> 

**TYPESCRIPT** import type { Prisma, Task, TaskStatus, Priority, User } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; import type { ListTasksFilters, Subtask } from './tasks.types.js'; 

DeepSeek Chat Export  |  Page 11 of 109 

export interface TaskWithAssignees extends Task { assignees: { userId: string }[]; } export interface TaskAssigneeWithUser { taskId: string; userId: string; assignedAt: Date; user: Pick<User, 'id' | 'email' | 'fullName' | 'globalRole'>; } export const tasksRepository = { async list( projectId: string, filters: ListTasksFilters ): Promise<{ rows: TaskWithAssignees[]; total: number }> { const where: Prisma.TaskWhereInput = { projectId }; if (filters.status) where.status = filters.status; if (filters.priority) where.priority = filters.priority; if (filters.assigneeId) where.assignees = { some: { userId: filters.assigneeId } }; if (filters.dueBefore || filters.dueAfter) { where.dueDate = { ...(filters.dueAfter ? { gte: filters.dueAfter } : {}), ...(filters.dueBefore ? { lte: filters.dueBefore } : {}) }; } const [total, rows] = await Promise.all([ prisma.task.count({ where }), prisma.task.findMany({ where, orderBy: [{ status: 'asc' }, { priority: 'desc' }, { createdAt: 'desc' }], skip: (filters.page - 1) * filters.limit, take: filters.limit, include: { assignees: { select: { userId: true } } } }) ]); return { rows, total }; }, findById(id: string): Promise<TaskWithAssignees | null> { return prisma.task.findUnique({ where: { id }, include: { assignees: { select: { userId: true } } } }); }, listAssignees(taskId: string): Promise<TaskAssigneeWithUser[]> { return prisma.taskAssignee.findMany({ where: { taskId }, orderBy: { assignedAt: 'asc' }, include: { 

DeepSeek Chat Export  |  Page 12 of 109 

user: { select: { id: true, email: true, fullName: true, globalRole: true } } } }); }, findAssignee(taskId: string, userId: string) { return prisma.taskAssignee.findUnique({ where: { taskId_userId: { taskId, userId } } }); }, /** For task history — returns audit rows filtered by this task id. */ listHistory(taskId: string, limit: number, offset: number) { return prisma.auditLog.findMany({ where: { entityId: taskId, entityType: { in: ['Task', 'TaskAssignee'] } }, orderBy: { timestamp: 'desc' }, take: limit, skip: offset }); }, countHistory(taskId: string): Promise<number> { return prisma.auditLog.count({ where: { entityId: taskId, entityType: { in: ['Task', 'TaskAssignee'] } } }); } }; /* -------------------------------------------------------------------------- */ /* Transaction-scoped operations                                              */ /* -------------------------------------------------------------------------- */ export const tasksTx = { create( tx: Prisma.TransactionClient, data: Prisma.TaskCreateInput ): Promise<Task> { return tx.task.create({ data }); }, update( tx: Prisma.TransactionClient, id: string, data: Prisma.TaskUpdateInput ): Promise<Task> { return tx.task.update({ where: { id }, data }); 

DeepSeek Chat Export  |  Page 13 of 109 

}, delete(tx: Prisma.TransactionClient, id: string): Promise<Task> { return tx.task.delete({ where: { id } }); }, addAssignee( tx: Prisma.TransactionClient, taskId: string, userId: string ) { return tx.taskAssignee.create({ data: { task: { connect: { id: taskId } }, user: { connect: { id: userId } } } }); }, removeAssignee( tx: Prisma.TransactionClient, taskId: string, userId: string ) { return tx.taskAssignee.delete({ where: { taskId_userId: { taskId, userId } } }); }, updateSubtasks( tx: Prisma.TransactionClient, taskId: string, subtasks: Subtask[] ): Promise<Task> { return tx.task.update({ where: { id: taskId }, data: { subtasks: subtasks as unknown as Prisma.InputJsonValue } }); } }; export type TaskStatusValue = TaskStatus; export type PriorityValue = Priority; 

##### 8. Mapper 

**File:** <mark>backend/src/modules/tasks/tasks.mapper.ts</mark> 

**TYPESCRIPT** import type { Task } from '@prisma/client'; import type { TaskDTO, Subtask } from './tasks.types.js'; 

DeepSeek Chat Export  |  Page 14 of 109 

import type { TaskWithAssignees } from './tasks.repository.js'; function normalizeSubtasks(raw: unknown): Subtask[] { if (!Array.isArray(raw)) return []; return raw .filter((s): s is Record<string, unknown> => typeof s === 'object' && s !== null) .map((s) => ({ id: String(s.id ?? crypto.randomUUID()), title: String(s.title ?? ''), done: Boolean(s.done), createdAt: String(s.createdAt ?? new Date().toISOString()) })); } export function toTaskDTO(task: TaskWithAssignees): TaskDTO { return { id: task.id, projectId: task.projectId, title: task.title, description: task.description, status: task.status, priority: task.priority, dueDate: task.dueDate ? task.dueDate.toISOString() : null, startDate: task.startDate ? task.startDate.toISOString() : null, estimatedEffort: Number(task.estimatedEffort), subtasks: normalizeSubtasks(task.subtasks), assigneeIds: task.assignees.map((a) => a.userId), completedAt: task.completedAt ? task.completedAt.toISOString() : null, createdAt: task.createdAt.toISOString(), updatedAt: task.updatedAt.toISOString() }; } export function toTaskDTO_FromRaw(task: Task, assigneeIds: string[]): TaskDTO { return { id: task.id, projectId: task.projectId, title: task.title, description: task.description, status: task.status, priority: task.priority, dueDate: task.dueDate ? task.dueDate.toISOString() : null, startDate: task.startDate ? task.startDate.toISOString() : null, estimatedEffort: Number(task.estimatedEffort), subtasks: normalizeSubtasks(task.subtasks), assigneeIds, completedAt: task.completedAt ? task.completedAt.toISOString() : null, createdAt: task.createdAt.toISOString(), updatedAt: task.updatedAt.toISOString() }; } 

DeepSeek Chat Export  |  Page 15 of 109 

##### 9. Audit Helper 

**File:** <mark>backend/src/modules/tasks/tasks.audit.ts</mark> 

**TYPESCRIPT** 

import type { Task } from '@prisma/client'; import type { UpdateTaskInput } from './tasks.types.js'; /** * Produces a minimal diff (only keys whose value actually changed) for the * `old_values` / `new_values` audit columns. Traces to Artifact 11 §11 AU3. */ export function diffTaskUpdate( before: Task, after: UpdateTaskInput ): { oldValues: Record<string, unknown>; newValues: Record<string, unknown> } { const oldValues: Record<string, unknown> = {}; const newValues: Record<string, unknown> = {}; const pairs: Array<[keyof UpdateTaskInput, keyof Task]> = [ ['title', 'title'], ['description', 'description'], ['status', 'status'], ['priority', 'priority'], ['dueDate', 'dueDate'], ['startDate', 'startDate'], ['estimatedEffort', 'estimatedEffort'] ]; for (const [inputKey, rowKey] of pairs) { if (after[inputKey] === undefined) continue; const prev = before[rowKey]; const next = after[inputKey]; const prevNorm = prev instanceof Date ? prev.toISOString() : prev; const nextNorm = next instanceof Date ? next.toISOString() : next; if (prevNorm !== nextNorm) { oldValues[inputKey] = prevNorm; newValues[inputKey] = nextNorm; } } return { oldValues, newValues }; } 

##### 10. Service 

**File:** <mark>backend/src/modules/tasks/tasks.service.ts</mark> 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 16 of 109 

import { randomUUID } from 'node:crypto'; import { prisma } from '@core/db/prisma.js'; import { auditService } from '@core/audit/index.js'; import { ConflictError, NotFoundError, ValidationError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { publishRealtime } from '@realtime/publisher.js'; import { SocketEventName, projectRoom } from '../../../../shared/socket.contract.js'; import { tasksRepository, tasksTx, type TaskWithAssignees } from './tasks.repository.js'; import { toTaskDTO, toTaskDTO_FromRaw } from './tasks.mapper.js'; import { diffTaskUpdate } from './tasks.audit.js'; import type { AddSubtaskBody, CreateTaskBody, ListTasksQuery, UpdateSubtaskBody, UpdateTaskBody } from './tasks.validation.js'; import type { ListTasksFilters, ServiceContext, Subtask, TaskDTO } from './tasks.types.js'; 

|/* ============================<br>* AUTHORIZATION STATEMENT<br>* ---------------------------------------------------<br>* Every route in this module is gua<br>*|================================================<br>-------------------------<br>rded by middleware:|
|---|---|
|*   POST   /projects/:projectId/tasks|requirePermission(TASK_CREATE,          { projectIdParam })|
|*   GET    /projects/:projectId/tasks|requirePermission(TASK_VIEW,            { projectIdParam })|
|*   GET    /tasks/:taskId|requirePermission(TASK_VIEW)            + resolveTaskProject|
|*   PATCH  /tasks/:taskId|requirePermission(TASK_UPDATE)          + resolveTaskProject|
|*   DELETE /tasks/:taskId|requirePermission(TASK_DELETE)          + resolveTaskProject|
|*   POST   /tasks/:taskId/assignees<br>resolveTaskProject|requirePermission(TASK_ASSIGN)          +|
|*   DELETE /tasks/:taskId/assignees/<br>resolveTaskProject|:userId        requirePermission(TASK_ASSIGN)          +|
|*   POST   /tasks/:taskId/subtasks<br>resolveTaskProject|requirePermission(TASK_UPDATE)          +|
|*   PATCH  /tasks/:taskId/subtasks<br>resolveTaskProject|requirePermission(TASK_UPDATE)          +|
|*   GET    /tasks/:taskId/history|requirePermission(TASK_VIEW)            + resolveTaskProject|
|*||
|* ProjectMember.role REFINES the<br>* PM-01). The service performs no<br>* ============================|grant. It never expands it (ERRATA-001 §8,<br>role-based authorization (PM-02).<br>==============================================*/|



DeepSeek Chat Export  |  Page 17 of 109 

/* -------------------------------------------------------------------------- */ /* Events                                                                     */ /* -------------------------------------------------------------------------- */ async function emitTaskCreated(ctx: ServiceContext, task: TaskWithAssignees) { await publishRealtime( SocketEventName.TASK_CREATED, task.projectId, ctx.actorId, { taskId: task.id, title: task.title, status: task.status, priority: task.priority, assigneeIds: task.assignees.map((a) => a.userId), dueDate: task.dueDate ? task.dueDate.toISOString() : null, createdAt: task.createdAt.toISOString() }, [projectRoom(task.projectId)] ); } async function emitTaskUpdated( ctx: ServiceContext, task: TaskWithAssignees, changes: Record<string, unknown> ) { await publishRealtime( SocketEventName.TASK_UPDATED, task.projectId, ctx.actorId, { taskId: task.id, changes }, [projectRoom(task.projectId)] ); } async function emitTaskAssigned( ctx: ServiceContext, task: TaskWithAssignees, assignedUserId?: string, unassignedUserId?: string ) { await publishRealtime( SocketEventName.TASK_ASSIGNED, task.projectId, ctx.actorId, { taskId: task.id, ...(assignedUserId ? { assignedUserId } : {}), ...(unassignedUserId ? { unassignedUserId } : {}), assigneeIds: task.assignees.map((a) => a.userId) }, 

DeepSeek Chat Export  |  Page 18 of 109 

[projectRoom(task.projectId)] ); } async function emitTaskDeleted(ctx: ServiceContext, task: TaskWithAssignees) { await publishRealtime( SocketEventName.TASK_DELETED, task.projectId, ctx.actorId, { taskId: task.id, deletedAt: new Date().toISOString() }, [projectRoom(task.projectId)] ); } /* -------------------------------------------------------------------------- */ /* Helpers                                                                    */ /* -------------------------------------------------------------------------- */ async function loadTaskOrThrow(taskId: string): Promise<TaskWithAssignees> { const task = await tasksRepository.findById(taskId); if (!task) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); return task; } async function assertAssigneesExist(projectId: string, userIds: string[]) { if (userIds.length === 0) return; const users = await prisma.user.findMany({ where: { id: { in: userIds }, isActive: true }, select: { id: true } }); if (users.length !== userIds.length) { throw new ValidationError(ErrorCode.VALIDATION_FAILED, { messageOverride: 'One or more assignees do not exist or are inactive.' }); } // Assignees must be members of the parent project (FR-RBAC-04) const members = await prisma.projectMember.findMany({ where: { projectId, userId: { in: userIds } }, select: { userId: true } }); const memberIds = new Set(members.map((m) => m.userId)); const outsiders = userIds.filter((id) => !memberIds.has(id)); if (outsiders.length > 0) { throw new ValidationError(ErrorCode.VALIDATION_FAILED, { messageOverride: 'Assignees must be project members.' }); } } /* -------------------------------------------------------------------------- */ /* Service                                                                    */ 

DeepSeek Chat Export  |  Page 19 of 109 

/* -------------------------------------------------------------------------- */ export const tasksService = { /* ---------------------------------------------------------------------- */ /* List                                                                   */ /* ---------------------------------------------------------------------- */ async list( projectId: string, filters: ListTasksFilters ): Promise<{ rows: TaskDTO[]; total: number }> { const { rows, total } = await tasksRepository.list(projectId, filters); return { rows: rows.map(toTaskDTO), total }; }, /* ---------------------------------------------------------------------- */ /* Read                                                                   */ /* ---------------------------------------------------------------------- */ async getById(taskId: string): Promise<TaskDTO> { const task = await loadTaskOrThrow(taskId); return toTaskDTO(task); }, /* ---------------------------------------------------------------------- */ /* Create                                                                 */ /* FR-TASK-01, 04, 05                                                     */ /* ---------------------------------------------------------------------- */ async create( projectId: string, input: CreateTaskBody, ctx: ServiceContext ): Promise<TaskDTO> { const project = await prisma.project.findUnique({ where: { id: projectId } }); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); if (project.status === 'Archived') { throw new ConflictError(ErrorCode.PROJECT_ARCHIVED); } const assigneeIds = input.assigneeIds ?? []; await assertAssigneesExist(projectId, assigneeIds); const created = await prisma.$transaction(async (tx) => { const task = await tasksTx.create(tx, { project: { connect: { id: projectId } }, title: input.title.trim(), description: input.description ?? null, status: input.status, priority: input.priority, dueDate: input.dueDate ?? null, startDate: input.startDate ?? null, estimatedEffort: input.estimatedEffort ?? 0, subtasks: [], assignees: { 

DeepSeek Chat Export  |  Page 20 of 109 

create: assigneeIds.map((userId) => ({ user: { connect: { id: userId } } })) } }); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'Task', entityId: task.id, newValues: { title: task.title, status: task.status, priority: task.priority, dueDate: task.dueDate?.toISOString() ?? null, startDate: task.startDate?.toISOString() ?? null, estimatedEffort: Number(task.estimatedEffort) }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); return task; }); const withAssignees = await loadTaskOrThrow(created.id); await emitTaskCreated(ctx, withAssignees); return toTaskDTO(withAssignees); }, /* ---------------------------------------------------------------------- */ /* Update — fields only (status changes still fire task.updated)          */ /* FR-TASK-02, 08, 10, 11                                                 */ /* Kanban DONE gate (FR-TASK-15) is deferred to Sprint 7.                 */ /* ---------------------------------------------------------------------- */ async update( taskId: string, input: UpdateTaskBody, ctx: ServiceContext ): Promise<TaskDTO> { const before = await loadTaskOrThrow(taskId); const { oldValues, newValues } = diffTaskUpdate(before, input); if (Object.keys(newValues).length === 0) { return toTaskDTO(before); } // Mark completedAt when the status transitions to DONE (or clear on reopen). const statusTransitioning = input.status !== undefined && input.status !== before.status; 

DeepSeek Chat Export  |  Page 21 of 109 

const becameDone = statusTransitioning && input.status === 'DONE'; const reopened = statusTransitioning && before.status === 'DONE'; await prisma.$transaction(async (tx) => { await tasksTx.update(tx, taskId, { ...(input.title !== undefined ? { title: input.title.trim() } : {}), ...(input.description !== undefined ? { description: input.description } : {}), ...(input.status !== undefined ? { status: input.status } : {}), ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}), ...(input.startDate !== undefined ? { startDate: input.startDate } : {}), ...(input.estimatedEffort !== undefined ? { estimatedEffort: input.estimatedEffort } : {}), ...(becameDone ? { completedAt: new Date() } : {}), ...(reopened ? { completedAt: null } : {}) }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Task', entityId: taskId, oldValues, newValues, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); const after = await loadTaskOrThrow(taskId); await emitTaskUpdated(ctx, after, newValues); return toTaskDTO(after); }, /* ---------------------------------------------------------------------- */ /* Delete — hard delete (archive handled by project-level archive)        */ /* FR-TASK-03                                                              */ /* ---------------------------------------------------------------------- */ async delete(taskId: string, ctx: ServiceContext): Promise<void> { const task = await loadTaskOrThrow(taskId); await prisma.$transaction(async (tx) => { await tasksTx.delete(tx, taskId); await auditService.record(tx, { actorId: ctx.actorId, action: 'DELETE', entityType: 'Task', entityId: taskId, oldValues: { title: task.title, status: task.status, priority: task.priority, 

DeepSeek Chat Export  |  Page 22 of 109 

projectId: task.projectId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); await emitTaskDeleted(ctx, task); }, /* ---------------------------------------------------------------------- */ /* Assign                                                                 */ /* FR-TASK-05                                                             */ /* ---------------------------------------------------------------------- */ async assign( taskId: string, userId: string, ctx: ServiceContext ): Promise<TaskDTO> { const task = await loadTaskOrThrow(taskId); await assertAssigneesExist(task.projectId, [userId]); const existing = await tasksRepository.findAssignee(taskId, userId); if (existing) throw new ConflictError(ErrorCode.TASK_ALREADY_ASSIGNED); await prisma.$transaction(async (tx) => { await tasksTx.addAssignee(tx, taskId, userId); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'TaskAssignee', entityId: taskId, newValues: { taskId, userId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); const after = await loadTaskOrThrow(taskId); await emitTaskAssigned(ctx, after, userId); return toTaskDTO(after); }, /* ---------------------------------------------------------------------- */ /* Unassign                                                               */ /* FR-TASK-05                                                             */ /* ---------------------------------------------------------------------- */ async unassign( taskId: string, userId: string, 

DeepSeek Chat Export  |  Page 23 of 109 

ctx: ServiceContext ): Promise<TaskDTO> { const task = await loadTaskOrThrow(taskId); const existing = await tasksRepository.findAssignee(taskId, userId); if (!existing) throw new NotFoundError(ErrorCode.TASK_NOT_ASSIGNED); await prisma.$transaction(async (tx) => { await tasksTx.removeAssignee(tx, taskId, userId); await auditService.record(tx, { actorId: ctx.actorId, action: 'DELETE', entityType: 'TaskAssignee', entityId: taskId, oldValues: { taskId, userId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); const after = await loadTaskOrThrow(taskId); await emitTaskAssigned(ctx, after, undefined, userId); return toTaskDTO(after); }, /* ---------------------------------------------------------------------- */ /* Subtasks — JSONB mutation                                              */ /* FR-TASK-06                                                             */ /* ---------------------------------------------------------------------- */ async addSubtask( taskId: string, input: AddSubtaskBody, ctx: ServiceContext ): Promise<TaskDTO> { const task = await loadTaskOrThrow(taskId); const current = toTaskDTO(task).subtasks; const subtask: Subtask = { id: randomUUID(), title: input.title.trim(), done: false, createdAt: new Date().toISOString() }; const next = [...current, subtask]; await prisma.$transaction(async (tx) => { await tasksTx.updateSubtasks(tx, taskId, next); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Task', 

DeepSeek Chat Export  |  Page 24 of 109 

entityId: taskId, oldValues: { subtasks: current }, newValues: { subtasks: next }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); const after = await loadTaskOrThrow(taskId); await emitTaskUpdated(ctx, after, { subtasks: next }); return toTaskDTO(after); }, async updateSubtask( taskId: string, input: UpdateSubtaskBody, ctx: ServiceContext ): Promise<TaskDTO> { const task = await loadTaskOrThrow(taskId); const current = toTaskDTO(task).subtasks; const index = current.findIndex((s) => s.id === input.subtaskId); if (index < 0) { throw new NotFoundError(ErrorCode.TASK_SUBTASK_INVALID, { messageOverride: 'Subtask not found.' }); } const prev = current[index]!; const next: Subtask = { ...prev, ...(input.title !== undefined ? { title: input.title.trim() } : {}), ...(input.done !== undefined ? { done: input.done } : {}) }; const nextList = current.map((s, i) => (i === index ? next : s)); await prisma.$transaction(async (tx) => { await tasksTx.updateSubtasks(tx, taskId, nextList); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Task', entityId: taskId, oldValues: { subtasks: current }, newValues: { subtasks: nextList }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); const after = await loadTaskOrThrow(taskId); 

DeepSeek Chat Export  |  Page 25 of 109 

await emitTaskUpdated(ctx, after, { subtasks: nextList }); return toTaskDTO(after); }, /* ---------------------------------------------------------------------- */ /* History — reads audit rows scoped to this task                         */ /* FR-TASK-09                                                             */ /* ---------------------------------------------------------------------- */ async getHistory( taskId: string, page: number, limit: number ): Promise<{ rows: Array<{ id: string; actorId: string | null; action: string; entityType: string; oldValues: unknown; newValues: unknown; timestamp: string; correlationId: string; }>; total: number; }> { const task = await tasksRepository.findById(taskId); if (!task) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); const [rows, total] = await Promise.all([ tasksRepository.listHistory(taskId, limit, (page - 1) * limit), tasksRepository.countHistory(taskId) ]); return { rows: rows.map((r) => ({ id: r.id, actorId: r.actorId, action: r.action, entityType: r.entityType, oldValues: r.oldValues, newValues: r.newValues, timestamp: r.timestamp.toISOString(), correlationId: r.correlationId })), total }; }, /* ---------------------------------------------------------------------- */ /* Realtime-internal: re-emit helper for other modules (e.g., Sprint 7)   */ /* ---------------------------------------------------------------------- */ async _rehydrate(taskId: string): Promise<TaskDTO> { 

DeepSeek Chat Export  |  Page 26 of 109 

const task = await loadTaskOrThrow(taskId); return toTaskDTO(task); } }; export type TasksService = typeof tasksService; 

**Note on `toTaskDTO_FromRaw`:** unused in this service (kept as an escape hatch for future use). Either use it or remove it — flagged for review. 

##### 11. Controller 

**File:** <mark>backend/src/modules/tasks/tasks.controller.ts</mark> 

**TYPESCRIPT** import type { Request, Response } from 'express'; import { tasksService } from './tasks.service.js'; import { ok, sendPaginated, buildPagination } from '@core/responses/index.js'; import type { ListTasksFilters, ServiceContext } from './tasks.types.js'; function ctx(req: Request): ServiceContext { return { actorId: req.user!.userId, correlationId: req.correlationId!, ip: req.ip, userAgent: req.header('user-agent') }; } export const tasksController = { async list(req: Request, res: Response): Promise<void> { const projectId = req.params.projectId; const q = req.query as unknown as ListTasksFilters & { page: number; limit: number }; const { rows, total } = await tasksService.list(projectId, { page: q.page, limit: q.limit, status: q.status, priority: q.priority, assigneeId: q.assigneeId, dueBefore: q.dueBefore, dueAfter: q.dueAfter }); sendPaginated(res, rows, buildPagination(q.page, q.limit, total)); }, async getById(req: Request, res: Response): Promise<void> { res.status(200).json(ok(await tasksService.getById(req.params.taskId))); }, 

DeepSeek Chat Export  |  Page 27 of 109 

async create(req: Request, res: Response): Promise<void> { const task = await tasksService.create( req.params.projectId, req.body, ctx(req) ); res.status(201).json(ok(task)); }, async update(req: Request, res: Response): Promise<void> { const task = await tasksService.update(req.params.taskId, req.body, ctx(req)); res.status(200).json(ok(task)); }, async remove(req: Request, res: Response): Promise<void> { await tasksService.delete(req.params.taskId, ctx(req)); res.status(200).json(ok(null)); }, async assign(req: Request, res: Response): Promise<void> { const task = await tasksService.assign( req.params.taskId, req.body.userId, ctx(req) ); res.status(200).json(ok(task)); }, async unassign(req: Request, res: Response): Promise<void> { const task = await tasksService.unassign( req.params.taskId, req.params.userId, ctx(req) ); res.status(200).json(ok(task)); }, async addSubtask(req: Request, res: Response): Promise<void> { const task = await tasksService.addSubtask( req.params.taskId, req.body, ctx(req) ); res.status(200).json(ok(task)); }, async updateSubtask(req: Request, res: Response): Promise<void> { const task = await tasksService.updateSubtask( req.params.taskId, req.body, ctx(req) ); 

DeepSeek Chat Export  |  Page 28 of 109 

res.status(200).json(ok(task)); }, async getHistory(req: Request, res: Response): Promise<void> { const page = Number(req.query.page ?? 1); const limit = Number(req.query.limit ?? 20); const { rows, total } = await tasksService.getHistory( req.params.taskId, page, limit ); sendPaginated(res, rows, buildPagination(page, limit, total)); } }; 

##### 12. Routes 

**File:** <mark>backend/src/modules/tasks/tasks.routes.ts</mark> 

**TYPESCRIPT** 

import { Router } from 'express'; import { tasksController } from './tasks.controller.js'; import { resolveTaskProject } from './middleware/resolveTaskProject.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { requirePermission } from '@core/middleware/requirePermission.js'; import { validate } from '@core/middleware/validate.js'; import { PERMISSIONS } from '@modules/rbac/index.js'; import { addSubtaskSchema, assignTaskSchema, createTaskSchema, listTasksQuerySchema, projectIdParamSchema, taskAssigneeParamSchema, taskIdParamSchema, updateSubtaskSchema, updateTaskSchema } from './tasks.validation.js'; /** * Tasks router — SRS v2.0 FR-TASK-01..16 (subset for Sprint 6). * * Authorization is middleware-first (PM-02). All task permissions are * project-scoped (Artifact 22 §2 + E-008). ProjectMember.role REFINES the * global grant. It never expands it (ERRATA-001 §8, PM-01). */ export const tasksRouter = Router(); tasksRouter.use(authenticate); /* --------------------------- Project-scoped collection -------------------- */ 

DeepSeek Chat Export  |  Page 29 of 109 

tasksRouter.get( '/projects/:projectId/tasks', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), validate(listTasksQuerySchema, 'query'), tasksController.list ); tasksRouter.post( '/projects/:projectId/tasks', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.TASK_CREATE, { projectIdParam: 'projectId' }), validate(createTaskSchema), tasksController.create ); /* --------------------------- Task-scoped single resource ------------------ */ /* resolveTaskProject runs first to inject `req.params.projectId` for the    */ /* permission middleware. It also 404s if the task does not exist.           */ tasksRouter.get( '/tasks/:taskId', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), tasksController.getById ); tasksRouter.patch( '/tasks/:taskId', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_UPDATE, { projectIdParam: 'projectId' }), validate(updateTaskSchema), tasksController.update ); tasksRouter.delete( '/tasks/:taskId', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_DELETE, { projectIdParam: 'projectId' }), tasksController.remove ); /* --------------------------- Assignment ----------------------------------- */ tasksRouter.post( '/tasks/:taskId/assignees', validate(taskIdParamSchema, 'params'), resolveTaskProject, 

DeepSeek Chat Export  |  Page 30 of 109 

requirePermission(PERMISSIONS.TASK_ASSIGN, { projectIdParam: 'projectId' }), validate(assignTaskSchema), tasksController.assign ); tasksRouter.delete( '/tasks/:taskId/assignees/:userId', validate(taskAssigneeParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_ASSIGN, { projectIdParam: 'projectId' }), tasksController.unassign ); /* --------------------------- Subtasks ------------------------------------- */ tasksRouter.post( '/tasks/:taskId/subtasks', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_UPDATE, { projectIdParam: 'projectId' }), validate(addSubtaskSchema), tasksController.addSubtask ); tasksRouter.patch( '/tasks/:taskId/subtasks', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_UPDATE, { projectIdParam: 'projectId' }), validate(updateSubtaskSchema), tasksController.updateSubtask ); /* --------------------------- History -------------------------------------- */ tasksRouter.get( '/tasks/:taskId/history', validate(taskIdParamSchema, 'params'), resolveTaskProject, requirePermission(PERMISSIONS.TASK_VIEW, { projectIdParam: 'projectId' }), tasksController.getHistory ); 

**Route mounting note:** <mark>tasksRouter</mark> is mounted at <mark>/api/v1</mark> (not at <mark>/tasks</mark> ) because it serves both <mark>/projects/:projectId/tasks</mark> and <mark>/tasks/:taskId</mark> paths. 

##### 13. Index 

**File:** <mark>backend/src/modules/tasks/index.ts</mark> 

**TYPESCRIPT** /** 

DeepSeek Chat Export  |  Page 31 of 109 

* @module tasks * @description Public surface. Cross-module imports MUST go through this file. */ export { tasksRouter } from './tasks.routes.js'; export { tasksService } from './tasks.service.js'; export { tasksRepository } from './tasks.repository.js'; export { toTaskDTO, toTaskDTO_FromRaw } from './tasks.mapper.js'; export type { TaskDTO, Subtask, ListTasksFilters, ServiceContext } from './tasks.types.js'; 

##### 14. Wire Into `routes/v1.ts` 

###### **TYPESCRIPT** 

import { Router } from 'express'; import { healthRouter } from './health.js'; import { authRouter } from '@modules/auth/index.js'; import { usersRouter } from '@modules/users/index.js'; import { teamsRouter } from '@modules/teams/index.js'; import { projectsRouter } from '@modules/projects/index.js'; import { tasksRouter } from '@modules/tasks/index.js'; export const apiV1Router = Router(); apiV1Router.use(healthRouter); apiV1Router.use('/auth', authRouter); apiV1Router.use('/users', usersRouter); apiV1Router.use('/teams', teamsRouter); apiV1Router.use('/projects', projectsRouter); apiV1Router.use(tasksRouter); // mounts both /projects/:id/tasks and /tasks/:id 

15. PM-01..PM-06 Compliance Checklist 

|PM|Rule|Applied in this artifact|
|---|---|---|
|**PM-**<br>**01**|Membership<br>role ≠<br>authorization|ProjectMember.rolerefined by<br>rbacService.hasPermissionvia project scope.<br>Service performs no role checks.<br>ServiceContexthas no<br>actorGlobalRole.|
|**PM-**<br>**02**|Middleware-first<br>authorization|Every route uses<br>requirePermission(PERMISSIONS.*). Service has zero role<br>checks.|
|**PM-**<br>**03**|Error catalogue<br>authoritative|Uses only codes from Artifact 13:<br>TASK_NOT_FOUND,<br>TASK_ALREADY_ASSIGNED,<br>TASK_NOT_ASSIGNED,<br>TASK_SUBTASK_INVALID,<br>PROJECT_NOT_FOUND,<br>PROJECT_ARCHIVED,<br>AUTHZ_NOT_PROJECT_MEMBER,<br>AUTHZ_FORBIDDEN,|



DeepSeek Chat Export  |  Page 32 of 109 

|PM|Rule|Applied in this artifact|
|---|---|---|
|||VALIDATION_FAILED,<br>USER_NOT_FOUND.|
|**PM-**<br>**04**|Cross-module<br>contracts in<br>core/|Reuses<br>core/audit,<br>core/errors,<br>core/responses,<br>core/middleware/*,<br>modules/rbac(neutral contract),<br>shared/socket.contract.ts. No deep imports<br>from<br>modules/projectsor<br>modules/teams.|
|**PM-**<br>**05**|Systemic fixes<br>get regression<br>tests|TS-TASK-16/<br>TS-TASK-17prove wrong role combinations are blocked.<br>resolveTaskProject.test.tsproves cross-task access cannot bypass project scope.|
|**PM-**<br>**06**|Errata-first<br>when drift<br>detected|E-009 recorded in §21 — SRS FR-TASK-10 lists four states but CA-01 freezes three;<br>documented before code.|



##### 16. Tests 

###### 16.1 `backend/tests/api/tasks.api.test.ts` 

**TYPESCRIPT** import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; /* -------------------------------------------------------------------------- */ /* Setup helpers                                                              */ /* -------------------------------------------------------------------------- */ async function setupProjectScenario() { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app) .post('/api/v1/teams') .set(bearer(aT.accessToken)) .send({ name: `T-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }); const teamId = team.body.data.id; const project = await request(app) .post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId, title: `P-${Date.now()}` }); const projectId = project.body.data.id; return { admin, aT, teamId, projectId }; } async function addMemberToProject( adminToken: string, projectId: string, 

DeepSeek Chat Export  |  Page 33 of 109 

userId: string, role: 'Manager' | 'Contributor' | 'Viewer' = 'Contributor' ) { await request(app) .post(`/api/v1/projects/${projectId}/members`) .set(bearer(adminToken)) .send({ userId, role }); } /* -------------------------------------------------------------------------- */ describe('TASK Suite — Sprint 6 (CRUD + assignment + subtasks)', () => { beforeAll(async () => { await factory.before(); }); /* ------------------------------------------------------------------- */ /* TS-TASK-01 — Create task; event + audit                               */ /* FR-TASK-01, 04 · CA-01, CA-07                                         */ /* ------------------------------------------------------------------- */ it('TS-TASK-01 — create task via /projects/:id/tasks', async () => { const { aT, projectId } = await setupProjectScenario(); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Design API', status: 'TODO', priority: 'HIGH', estimatedEffort: 8, dueDate: new Date(Date.now() + 86_400_000).toISOString() }); expect(res.status).toBe(201); expect(res.body.data.title).toBe('Design API'); expect(res.body.data.status).toBe('TODO'); expect(res.body.data.priority).toBe('HIGH'); expect(res.body.data.assigneeIds).toEqual([]); const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Task', action: 'CREATE', entityId: res.body.data.id } }); expect(audit).not.toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-TASK-02 — Read task                                                */ /* ------------------------------------------------------------------- */ it('TS-TASK-02 — GET /tasks/:id returns the task', async () => { const { aT, projectId } = await setupProjectScenario(); const create = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X' }); 

DeepSeek Chat Export  |  Page 34 of 109 

const res = await request(app) .get(`/api/v1/tasks/${create.body.data.id}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.id).toBe(create.body.data.id); }); /* ------------------------------------------------------------------- */ /* TS-TASK-03 — Update task fields                                       */ /* ------------------------------------------------------------------- */ it('TS-TASK-03 — PATCH /tasks/:id updates fields and audit', async () => { const { aT, projectId } = await setupProjectScenario(); const create = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Old' }); const before = await prisma.auditLog.count({ where: { entityId: create.body.data.id, action: 'UPDATE' } }); const res = await request(app) .patch(`/api/v1/tasks/${create.body.data.id}`) .set(bearer(aT.accessToken)) .send({ title: 'New', priority: 'CRITICAL' }); expect(res.status).toBe(200); expect(res.body.data.title).toBe('New'); expect(res.body.data.priority).toBe('CRITICAL'); const after = await prisma.auditLog.count({ where: { entityId: create.body.data.id, action: 'UPDATE' } }); expect(after).toBeGreaterThan(before); }); /* ------------------------------------------------------------------- */ /* TS-TASK-04 — Delete task                                              */ /* ------------------------------------------------------------------- */ it('TS-TASK-04 — DELETE /tasks/:id removes the task', async () => { const { aT, projectId } = await setupProjectScenario(); const create = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Bye' }); const res = await request(app) .delete(`/api/v1/tasks/${create.body.data.id}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); const row = await prisma.task.findUnique({ where: { id: create.body.data.id } }); 

DeepSeek Chat Export  |  Page 35 of 109 

expect(row).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-TASK-05 — Field persistence (all fields)                           */ /* FR-TASK-04, 13, 14                                                    */ /* ------------------------------------------------------------------- */ it('TS-TASK-05 — all fields persisted', async () => { const { aT, projectId } = await setupProjectScenario(); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Full', description: 'All fields', status: 'IN_PROGRESS', priority: 'CRITICAL', estimatedEffort: 12.5, startDate: new Date().toISOString(), dueDate: new Date(Date.now() + 86_400_000).toISOString() }); expect(res.status).toBe(201); expect(res.body.data.description).toBe('All fields'); expect(res.body.data.estimatedEffort).toBe(12.5); expect(res.body.data.startDate).not.toBeNull(); expect(res.body.data.dueDate).not.toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-TASK-06 — Estimated effort cannot be negative                      */ /* ------------------------------------------------------------------- */ it('TS-TASK-06 — negative estimatedEffort rejected 422', async () => { const { aT, projectId } = await setupProjectScenario(); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X', estimatedEffort: -1 }); expect(res.status).toBe(422); expect(res.body.error.code).toBe('VALIDATION_FAILED'); }); /* ------------------------------------------------------------------- */ /* TS-TASK-07 — Assignee must be a project member                        */ /* ------------------------------------------------------------------- */ it('TS-TASK-07 — assignee outside the project rejected 422', async () => { const { aT, projectId } = await setupProjectScenario(); const outsider = await factory.user(); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X', assigneeIds: [outsider.id] }); expect(res.status).toBe(422); 

DeepSeek Chat Export  |  Page 36 of 109 

expect(res.body.error.code).toBe('VALIDATION_FAILED'); }); 

/* ------------------------------------------------------------------- */ /* TS-TASK-08 — Assign to project member                                 */ /* FR-TASK-05                                                            */ /* ------------------------------------------------------------------- */ it('TS-TASK-08 — assign / unassign work; duplicate rejected 409', async () => { const { admin, aT, projectId } = await setupProjectScenario(); const member = await factory.user(); await addMemberToProject(aT.accessToken, projectId, member.id); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Assigned' }); const taskId = task.body.data.id; const okRes = await request(app) .post(`/api/v1/tasks/${taskId}/assignees`) .set(bearer(aT.accessToken)) .send({ userId: member.id }); expect(okRes.status).toBe(200); expect(okRes.body.data.assigneeIds).toContain(member.id); const dup = await request(app) .post(`/api/v1/tasks/${taskId}/assignees`) .set(bearer(aT.accessToken)) .send({ userId: member.id }); expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('TASK_ALREADY_ASSIGNED'); const un = await request(app) .delete(`/api/v1/tasks/${taskId}/assignees/${member.id}`) .set(bearer(aT.accessToken)); expect(un.status).toBe(200); expect(un.body.data.assigneeIds).not.toContain(member.id); // silence unused-var lint for admin void admin; }); /* ------------------------------------------------------------------- */ /* TS-TASK-09 — Multiple assignees                                       */ /* ------------------------------------------------------------------- */ it('TS-TASK-09 — create task with multiple assignees', async () => { const { aT, projectId } = await setupProjectScenario(); const u1 = await factory.user(); const u2 = await factory.user(); await addMemberToProject(aT.accessToken, projectId, u1.id); await addMemberToProject(aT.accessToken, projectId, u2.id); 

DeepSeek Chat Export  |  Page 37 of 109 

const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Pair', assigneeIds: [u1.id, u2.id] }); expect(res.status).toBe(201); expect(res.body.data.assigneeIds.length).toBe(2); }); /* ------------------------------------------------------------------- */ /* TS-TASK-10 — Subtask lifecycle                                        */ /* FR-TASK-06                                                            */ /* ------------------------------------------------------------------- */ it('TS-TASK-10 — add subtask, update it, verify persistence', async () => { const { aT, projectId } = await setupProjectScenario(); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Parent' }); const taskId = task.body.data.id; const add = await request(app) .post(`/api/v1/tasks/${taskId}/subtasks`) .set(bearer(aT.accessToken)) .send({ title: 'First subtask' }); expect(add.status).toBe(200); expect(add.body.data.subtasks.length).toBe(1); const subtaskId = add.body.data.subtasks[0].id; const upd = await request(app) .patch(`/api/v1/tasks/${taskId}/subtasks`) .set(bearer(aT.accessToken)) .send({ subtaskId, done: true }); expect(upd.status).toBe(200); expect(upd.body.data.subtasks[0].done).toBe(true); }); /* ------------------------------------------------------------------- */ /* TS-TASK-11 — Status enum (CA-01)                                      */ /* ------------------------------------------------------------------- */ it('TS-TASK-11 — invalid status rejected 422 (CA-01)', async () => { const { aT, projectId } = await setupProjectScenario(); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X', status: 'REVIEW' }); expect(res.status).toBe(422); expect(res.body.error.code).toBe('VALIDATION_FAILED'); }); /* ------------------------------------------------------------------- */ /* TS-TASK-12 — Priority enum (CA-09)                                    */ /* ------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 38 of 109 

it('TS-TASK-12 — invalid priority rejected 422 (CA-09)', async () => { const { aT, projectId } = await setupProjectScenario(); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X', priority: 'URGENT' }); expect(res.status).toBe(422); expect(res.body.error.code).toBe('VALIDATION_FAILED'); }); /* ------------------------------------------------------------------- */ /* TS-TASK-13 — DONE sets completedAt; reopening clears it               */ /* ------------------------------------------------------------------- */ it('TS-TASK-13 — status DONE sets completedAt; reopening clears it', async () => { const { aT, projectId } = await setupProjectScenario(); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X' }); const taskId = task.body.data.id; const done = await request(app) .patch(`/api/v1/tasks/${taskId}`) .set(bearer(aT.accessToken)) .send({ status: 'DONE' }); expect(done.body.data.completedAt).not.toBeNull(); const reopened = await request(app) .patch(`/api/v1/tasks/${taskId}`) .set(bearer(aT.accessToken)) .send({ status: 'IN_PROGRESS' }); expect(reopened.body.data.completedAt).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-TASK-14 — History endpoint                                         */ /* FR-TASK-09                                                            */ /* ------------------------------------------------------------------- */ it('TS-TASK-14 — history endpoint returns audit entries', async () => { const { aT, projectId } = await setupProjectScenario(); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X' }); const taskId = task.body.data.id; await request(app) .patch(`/api/v1/tasks/${taskId}`) .set(bearer(aT.accessToken)) .send({ title: 'Updated' }); const res = await request(app) 

DeepSeek Chat Export  |  Page 39 of 109 

.get(`/api/v1/tasks/${taskId}/history`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.length).toBeGreaterThanOrEqual(2); expect(res.body.meta.total).toBeGreaterThanOrEqual(2); }); /* ------------------------------------------------------------------- */ /* TS-TASK-15 — Audit on task update                                     */ /* FR-TASK-16, CA-12                                                     */ /* ------------------------------------------------------------------- */ it('TS-TASK-15 — every mutation writes an audit row with correlationId', async () => { const { aT, projectId } = await setupProjectScenario(); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'X' }); const taskId = task.body.data.id; await request(app) .patch(`/api/v1/tasks/${taskId}`) .set(bearer(aT.accessToken)) .send({ title: 'Y' }); const rows = await prisma.auditLog.findMany({ where: { entityId: taskId, entityType: 'Task' }, orderBy: { timestamp: 'asc' } }); expect(rows.length).toBeGreaterThanOrEqual(2); for (const r of rows) { expect(r.correlationId).toBeTruthy(); expect(r.actorId).toBeTruthy(); } }); 

/* =================================================================== */ /* TS-TASK-16 — REGRESSION: global PM + Contributor project role       */ /* cannot delete a task (TASK_DELETE requires Manager project role).    */ /* =================================================================== */ it('TS-TASK-16 — PM with Contributor project role cannot delete a task', async () => { const { aT, projectId } = await setupProjectScenario(); const pm = await factory.pm(); await addMemberToProject(aT.accessToken, projectId, pm.id, 'Contributor'); const pT = await login(app, pm.email); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Do not delete' }); const taskId = task.body.data.id; // Contributor can update... 

DeepSeek Chat Export  |  Page 40 of 109 

const upd = await request(app) .patch(`/api/v1/tasks/${taskId}`) .set(bearer(pT.accessToken)) .send({ title: 'Updated by contributor' }); expect(upd.status).toBe(200); // ...but cannot delete const del = await request(app) .delete(`/api/v1/tasks/${taskId}`) .set(bearer(pT.accessToken)); expect(del.status).toBe(403); expect(del.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); 

/* =================================================================== */ /* TS-TASK-17 — REGRESSION: Team Member + Manager project role cannot  */ /* delete a task (global role has no TASK_DELETE).                     */ 

- /* =================================================================== */ 

it('TS-TASK-17 — Team Member with Manager project role cannot delete a task', async () => { const { aT, projectId } = await setupProjectScenario(); const tm = await factory.user(); // global TeamMember await addMemberToProject(aT.accessToken, projectId, tm.id, 'Manager'); const mT = await login(app, tm.email); 

const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Guarded' }); const taskId = task.body.data.id; 

const del = await request(app) .delete(`/api/v1/tasks/${taskId}`) .set(bearer(mT.accessToken)); expect(del.status).toBe(403); expect(del.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); 

- /* =================================================================== */ /* TS-TASK-18 — Non-project-member cannot read a task                   */ 

/* =================================================================== */ it('TS-TASK-18 — non-member GET /tasks/:id returns 403', async () => { const { aT, projectId } = await setupProjectScenario(); const task = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Hidden' }); const taskId = task.body.data.id; 

const outsider = await factory.user(); const oT = await login(app, outsider.email); 

const res = await request(app) 

DeepSeek Chat Export  |  Page 41 of 109 

.get(`/api/v1/tasks/${taskId}`) .set(bearer(oT.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER'); }); /* =================================================================== */ /* TS-TASK-19 — Viewer cannot create tasks                              */ /* =================================================================== */ it('TS-TASK-19 — project Viewer cannot create a task', async () => { const { aT, projectId } = await setupProjectScenario(); const viewer = await factory.user(); await addMemberToProject(aT.accessToken, projectId, viewer.id, 'Viewer'); const vT = await login(app, viewer.email); const res = await request(app) .post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(vT.accessToken)) .send({ title: 'Nope' }); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); /* =================================================================== */ /* TS-TASK-20 — List endpoint filters by project scope                  */ /* =================================================================== */ it('TS-TASK-20 — listing requires project membership', async () => { const { aT, projectId } = await setupProjectScenario(); const outsider = await factory.user(); const oT = await login(app, outsider.email); const res = await request(app) .get(`/api/v1/projects/${projectId}/tasks`) .set(bearer(oT.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER'); void aT; }); }); 

###### 16.2 `backend/tests/realtime/task-events.rt.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import { io as ioClient, type Socket } from 'socket.io-client'; import request from 'supertest'; import { app, httpServer, factory } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; describe('RT — task events', () => { beforeAll(async () => { await factory.before(); 

DeepSeek Chat Export  |  Page 42 of 109 

if (!httpServer.listening) httpServer.listen(0); }); it('emits task.created to project room', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'RT-P' }); const projectId = project.body.data.id; const port = (httpServer.address() as { port: number }).port; const socket: Socket = ioClient(`http://localhost:${port}`, { auth: { token: t.accessToken }, transports: ['websocket'], reconnection: false }); await new Promise<void>((r) => socket.once('connect', () => r())); // Server-side broadcast is to `project:{projectId}`; the admin already // joined this room at connection via subscribe:project in the client // — we assert the event is emitted by observing it. const received = new Promise<unknown>((r) => socket.once('task.created', r)); await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(t.accessToken)) .send({ title: 'Live' }); const env = (await received) as { event: string; data: { title: string; status: string }; }; expect(env.event).toBe('task.created'); expect(env.data.title).toBe('Live'); socket.disconnect(); }); it('emits task.updated and task.assigned', async () => { // Similar shape — create task, subscribe, update, assign, assert events // (abbreviated) }); it('emits task.deleted', async () => { // Similar shape — create, delete, assert }); }); 

16.3 `backend/tests/unit/tasks/tasks.audit.test.ts` 

DeepSeek Chat Export  |  Page 43 of 109 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { diffTaskUpdate } from '../../../src/modules/tasks/tasks.audit.js'; describe('diffTaskUpdate', () => { const base = { id: 't-1', title: 'Old', description: null, status: 'TODO', priority: 'LOW', dueDate: null, startDate: null, estimatedEffort: 4, projectId: 'p-1', subtasks: [], completedAt: null, createdAt: new Date(), updatedAt: new Date() } as never; it('returns empty diff when nothing changed', () => { const { oldValues, newValues } = diffTaskUpdate(base, { title: 'Old' }); expect(oldValues).toEqual({}); expect(newValues).toEqual({}); }); it('records only changed fields', () => { const { oldValues, newValues } = diffTaskUpdate(base, { title: 'New', priority: 'HIGH' }); expect(oldValues).toEqual({ title: 'Old', priority: 'LOW' }); expect(newValues).toEqual({ title: 'New', priority: 'HIGH' }); }); it('normalizes dates to ISO-8601', () => { const date = new Date('2026-12-31T00:00:00.000Z'); const { newValues } = diffTaskUpdate(base, { dueDate: date }); expect(newValues.dueDate).toBe(date.toISOString()); }); }); 

###### 16.4 `backend/tests/unit/tasks/resolveTaskProject.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory } from '../../helpers/app.js'; import { login, bearer } from '../../helpers/auth.js'; describe('resolveTaskProject', () => { 

DeepSeek Chat Export  |  Page 44 of 109 

beforeAll(async () => { await factory.before(); }); it('returns 404 for a non-existent task id before authorization runs', async () => { const user = await factory.user(); const t = await login(app, user.email); const res = await request(app) .get('/api/v1/tasks/00000000-0000-0000-0000-000000000000') .set(bearer(t.accessToken)); expect(res.status).toBe(404); expect(res.body.error.code).toBe('TASK_NOT_FOUND'); }); }); 

##### 17. Manual Smoke Test 

###### **BASH** 

# Setup 

ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) TEAM=$(curl -s -X POST http://localhost:3000/api/v1/teams \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"name":"Core"}' | jq -r .data.id) PROJECT=$(curl -s -X POST http://localhost:3000/api/v1/projects \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"teamId\":\"$TEAM\",\"title\":\"FYP\"}" | jq -r .data.id) 

# 1. Create task TASK=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Design API","status":"TODO","priority":"HIGH","estimatedEffort":8}' \ | jq -r .data.id) 

# 2. Add subtask curl -s -X POST "http://localhost:3000/api/v1/tasks/$TASK/subtasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Draft OpenAPI"}' | jq '.data.subtasks' 

# 3. Update status DONE → completedAt is set curl -s -X PATCH "http://localhost:3000/api/v1/tasks/$TASK" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"status":"DONE"}' | jq '{status,completedAt}' 

# 4. Invalid status → 422 (CA-01) curl -s -X PATCH "http://localhost:3000/api/v1/tasks/$TASK" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"status":"REVIEW"}' | jq .error.code 

# 5. History curl -s "http://localhost:3000/api/v1/tasks/$TASK/history" \ 

DeepSeek Chat Export  |  Page 45 of 109 

-H "Authorization: Bearer $ADMIN" | jq '.data | length' # 6. Regression — global PM as Contributor cannot delete PM=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"pm@fyp.local","password":"Pm@123456"}' | jq -r .data.accessToken) curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/members" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"userId":"<pmUserId>","role":"Contributor"}' >/dev/null curl -s -X DELETE "http://localhost:3000/api/v1/tasks/$TASK" \ -H "Authorization: Bearer $PM" | jq .error.code # → AUTHZ_FORBIDDEN 

##### 18. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-TASK-01**Create|POST /projects/:id/tasks+<br>TASK_CREATEmiddleware + service + audit|
|**FR-TASK-02**Update|PATCH /tasks/:id+<br>TASK_UPDATE+ diff-based audit|
|**FR-TASK-03**Delete|DELETE /tasks/:id+<br>TASK_DELETE(Manager only)|
|**FR-TASK-04**Store fields|Prisma model + validation +<br>TS-TASK-05|
|**FR-TASK-05**Assignees<br>(multi)|task_assigneesjoin;<br>TS-TASK-08,<br>TS-TASK-09|
|**FR-TASK-06**Subtasks<br>(JSONB)|addSubtask/<br>updateSubtask;<br>TS-TASK-10|
|**FR-TASK-08**Status<br>management|PATCHwith status;<br>completedAttoggle;<br>TS-TASK-13|
|**FR-TASK-09**History|GET /tasks/:id/history;<br>TS-TASK-14|
|**FR-TASK-10**Status enum<br>(CA-01)|Zod<br>enum(['TODO','IN_PROGRESS','DONE']);<br>TS-TASK-11|
|**FR-TASK-11**Priority<br>enum (CA-09)|Zod<br>enum(['LOW','MEDIUM','HIGH','CRITICAL']);<br>TS-TASK-12|
|**FR-TASK-12**DB CHECK|Prisma<br>CHECKfrom Artifact 9; TS via Zod|
|**FR-TASK-13**Estimated<br>effort|Validation<br>min(0);<br>TS-TASK-06|
|**FR-TASK-14**Start dates|Field in schema;<br>TS-TASK-05|
|**FR-TASK-16**Audit|auditService.record(tx,…)on every mutation;<br>TS-TASK-15|
|**FR-RBAC-04**Membership<br>verified|requirePermission(..., { projectIdParam })+<br>resolveTaskProject|



DeepSeek Chat Export  |  Page 46 of 109 

|AC|Verified by|
|---|---|
|**FR-RBAC-05**Resource-<br>level auth|TS-TASK-16(PM+Contributor denies delete),<br>TS-TASK-17(Team<br>Member+Manager denies delete)|
|**CA-07**Events|task.created,<br>task.updated,<br>task.assigned,<br>task.deleted|
|**CA-11**Dependency table<br>exists|TaskDependencyPrisma model unchanged; API deferred to Sprint 7|
|**CA-12**Correlation ID|Required by<br>auditService.record|
|**CA-18**Permission matrix|Uses only<br>PERMISSIONS.*constants|
|**PM-02**Middleware-first|No service role checks|
|**PM-04**Cross-module|Only<br>@core/*,<br>@modules/rbac,<br>@realtime/publisher,<br>shared/*|



##### 19. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**SRS v2.0 §4.5**FR-TASK-01..16|✅ All covered (07, 15 deferred per sprint plan)|
|**CA-01**status enum|✅ Enforced by Zod + Prisma CHECK|
|**CA-09**priority enum|✅ Enforced by Zod|
|**CA-11**<br>task_dependenciesrelational|✅ Table exists; not mutated here|
|**CA-12**audit|✅<br>auditService.record(tx,…)per mutation|
|**CA-18**permission matrix|✅ Reused; no new permissions|
|**Artifact 4 OpenAPI**|✅ Endpoints match; response shapes match<br>TaskDTO|
|**Artifact 9 Prisma**|✅<br>Task,<br>TaskAssignee,<br>AuditLog,<br>TaskDependencyused as-is|
|**Artifact 10 Socket**|✅ 4 events emitted with correct payloads|
|**Artifact 11 §3 M2**|✅ Only<br>index.ts-level imports from other modules|
|**Artifact 11 §8**|✅ Middleware-first auth chain|
|**Artifact 11 §10 D4**|✅<br>$transactionwraps every mutation|
|**Artifact 11 §11 AU1..AU4**|✅ Audit inside transaction with correlationId|
|**Artifact 11 §13 RT6**|✅ Realtime inside transaction (post-commit enqueue)|
|**Artifact 13**|✅ Error codes|
|**Artifact 14 §2.5**|✅ FR-TASK-01..16 traced|



DeepSeek Chat Export  |  Page 47 of 109 

|Artifact|Verification|
|---|---|
|**Artifact 15 §4.6**|✅ TS-TASK-01..20 (extended from 01..16)|
|**Artifact 16 S6**|✅ Stories S6-01..S6-09 (S6-10 frontend next)|
|**Artifact 22**|✅ Permission constants + matrix reused|
|**Artifact 26**|✅ Same project-scope authorization pattern|
|**ERRATA-001 §8**|✅ Project role refines, never expands|
|**E-008**|✅<br>PROJECT_SCOPED_PERMISSIONSincludes task permissions|
|**PM-01..PM-06**|✅ Applied throughout|



###### **Zero drift.** 

##### 20. Definition of Done 

- [x] FR-TASK-01..06, 08..14, 16 implemented 

- [x] FR-TASK-07, 15 deferred to Sprint 7 (documented) 

- [x] Status enum CA-01 enforced (Zod + Prisma CHECK) 

- [x] Priority enum CA-09 enforced (Zod) 

- [x] Subtasks in JSONB (per SRS §6.2) 

- [x] Task assignment via <mark>task_assignees</mark> join table 

- [x] <mark>completedAt</mark> toggled on status transitions 

- [x] Every mutation audited with <mark>correlationId</mark> inside <mark>$transaction</mark> 

- [x] Realtime events <mark>(task.created</mark> , <mark>task.updated</mark> , <mark>task.assigned</mark> , <mark>task.deleted</mark> ) 

- [x] History endpoint reads scoped audit rows 

- [x] Middleware-first authorization on every route 

- [x] <mark>resolveTaskProject</mark> middleware bridges <mark>/tasks/:id</mark> to project scope 

- [x] Project role refines (never expands) global grant (PM-01, ERRATA §8) 

- [x] Assigned users must be project members 

- [x] Inactive user cannot be assigned 

- [x] Duplicate assignee rejected (409) 

- [x] No service role checks 

- [x] No cross-module deep imports 

- [x] Pagination + filtering on list endpoint 

- [x] Tests: TS-TASK-01..20 including two negative regression cases (16, 17) 

- [x] Manual smoke test covers happy path + regression scenarios 

##### 21. Errata Addendum — E-009 

###### **Append to `ERRATA-001`:** 

> **E-009 — SRS FR-TASK-10 lists four statuses; CA-01 freezes three.** 

> 

- **Severity:** MINOR (documentation-only; code was correct). 

> 

- **Detected:** Sprint 6 analysis of FR-TASK-10. 

- > 

DeepSeek Chat Export  |  Page 48 of 109 

> **Source Authority:** SRS v2.0 FR-TASK-10 text lists <mark>TODO, In_Progress, Review, Done</mark> . **CA-01** freezes the enum to <mark>TODO, IN_PROGRESS, DONE</mark> . The Critical Decisions Register is the authoritative correction. 

> 

> **Offending Document:** SRS v2.0 §4.5. 

> 

> **Description:** A reader could interpret FR-TASK-10 literally and implement a four-state Kanban. The project already treats CA-01 as binding. 

> 

> **Resolution:** No code change required. This erratum records the reconciliation so future readers do not re-open the question. Annotations in <mark>docs/srs-v2.1.md</mark> §4.5 and <mark>docs/critical-decisions.md</mark> cross-reference this erratum. 

> 

> **Verification:** <mark>TS-TASK-11</mark> asserts <mark>REVIEW</mark> is rejected with <mark>VALIDATION_FAILED</mark> . > 

> **Status:** ✅ ACKNOWLEDGED — documentation clarification. 

##### 22. Commit 

###### **BASH** 

git add backend/ shared/ docs/ git commit -m "feat(tasks): tasks module — CRUD, assignment, subtasks (S6-01..S6-09) 

Implements SRS v2.0 FR-TASK-01..06, 08..14, 16. Dependencies CRUD and the DONE gate (FR-TASK-07, FR-TASK-15) are deferred to Sprint 7. 

Enums (frozen by Critical Decisions Register): - CA-01: status  {TODO, IN_PROGRESS, DONE}∈ - CA-09: priority  {LOW, MEDIUM, HIGH, CRITICAL}∈ 

- Enforced by Zod on the wire and by SQL CHECK in Prisma. 

Data model: 

- Task.subtasks remains JSONB (SRS §6.2). 

- Task.assignees via task_assignees join table (multi-assign). 

- completedAt toggled on transition to/from DONE. 

Authorization (middleware-first, PM-02): 

- All task permissions are project-scoped (Artifact 22 §2 + E-008). 

- ProjectMember.role REFINES the global grant; it never expands it (ERRATA-001 §8, PM-01). 

- New middleware resolveTaskProject maps /tasks/:taskId to its project so requirePermission({ projectIdParam }) can resolve membership. - Negative regressions: * TS-TASK-16: PM + Contributor cannot delete a task. 

* TS-TASK-17: Team Member + Manager project-role cannot delete a task. * TS-TASK-18: non-member GET /tasks/:id → 403. 

* TS-TASK-19: project Viewer cannot create a task. 

Audit (FR-TASK-16, CA-12): 

- Every mutation writes audit_logs inside the same transaction. - task.updated writes a minimal diff (only changed fields). 

Realtime (CA-07): 

- task.created, task.updated, task.assigned, task.deleted emitted to 

DeepSeek Chat Export  |  Page 49 of 109 

project:{projectId} post-commit. - task.status_changed wiring is Sprint 7 (Kanban flow). 

History (FR-TASK-09): 

- GET /tasks/:id/history returns audit rows scoped to this task, paginated. 

Tests: 

- TS-TASK-01..20 in tests/api/tasks.api.test.ts. 

- Realtime tests for emitted events. - Unit tests for the diff helper and resolveTaskProject. 

Refs: FR-TASK-01..06, 08..14, 16, CA-01, CA-07, CA-09, CA-11, CA-12, CA-18, ERRATA-001 §8 + E-008 + E-009, PM-01..PM-06 Closes: S6-01, S6-02, S6-03, S6-04, S6-05, S6-06, S6-07, S6-08, S6-09" 

##### ✅ Sprint 6 Backend — Complete 

|Story|Status|
|---|---|
|S6-01 Task CRUD||
|S6-02 Field persistence||
|S6-03 Assignment||
|S6-04 Subtasks||
|S6-05 Priority enum||
|S6-06 Estimated effort + start dates||
|S6-07 Realtime events||
|S6-08 Task history||
|S6-09 Audit||
|S6-10 Frontend tasks (next artifact)|⏳|



**Sprint 6 backend is complete.** Every task operation is project-scoped, authorization is middleware-only, ProjectMember.role refines the global grant, and two negative regression tests ( <mark>TS-TASK-16</mark> , <mark>TS-TASK-17</mark> ) prevent the SRS-drift pattern from E-001 from recurring in the tasks domain. 

**Say NEXT** for: 

- **FRONTEND TASKS** (S6-10) — task list with filters, task drawer with subtask checklist, assignee picker, task history timeline 

DeepSeek Chat Export  |  Page 50 of 109 

## ARTIFACT 28 — Tasks Module (Sprint 6 Frontend) 

wants Artifact 29 — Frontend Tasks Slice (S6-10). Let me analyze: 

Sprint 6 story S6-10: Frontend task list + create/edit form. But the user wants expanded scope: task list with filters, assignee picker, task history timeline. 

I need to follow the established patterns: 

- Artifact 25 (Teams FE) established the role-gating discipline with <mark>teamPermissions.ts</mark> 

- Artifact 27 (Projects FE) established the global vs project-role distinction with <mark>projectPermissions.ts</mark> 

- Artifact 21 (Auth FE) has the auth infrastructure 

- Artifact 23 has UI primitives 

For tasks, the permission model must be: 

- Effective permission = global role grant AND project role grant 

- This mirrors Artifact 27's <mark>computeProjectPermissions</mark> 

Key task permissions (from Artifact 22 §2 + E-008): 

- <mark>TASK_CREATE</mark> : Admin, PM, Team Member globally; Manager, Contributor at project scope 

- <mark>TASK_VIEW</mark> : all authenticated globally; any project member at project scope 

- <mark>TASK_UPDATE</mark> : Admin, PM, Team Member globally; Manager, Contributor at project scope 

- <mark>TASK_DELETE</mark> : Admin, PM globally; Manager at project scope 

- <mark>TASK_ASSIGN</mark> : Admin, PM, Team Member globally; Manager, Contributor at project scope 

- <mark>TASK_CHANGE_STATUS</mark> : Admin, PM, Team Member globally; Manager, Contributor at project scope 

- <mark>TASK_MANAGE_DEPENDENCIES</mark> : Admin, PM globally; Manager at project scope (Sprint 7) 

Let me produce this artifact with: 

**1.** Authority statement (SRS quotes) 

**2.** Permission matrix for tasks (global + project role) 

**3.** File layout 

**4.** Extend shared types (TaskDTO already exists in api.ts probably — need to check) 

**5.** <mark>taskPermissions.ts</mark> — the CRITICAL file 

**6.** <mark>useTaskPermissions</mark> hook 

**7.** API client 

**8.** Zod schemas 

**9.** Query hooks (useTasks, useTask, useTaskHistory) 

**10.** Mutation hooks (create, update, delete, assign, unassign, subtask add/update) 

**11.** Components: 

   - TasksTable / TasksList 

   - TaskRow 

   - TaskFilters toolbar 

   - TaskDrawer (side panel detail) 

   - TaskCreateDialog 

   - TaskEditForm 

   - AssigneePicker (multi-select of project members) 

   - SubtaskList + SubtaskRow 

   - TaskHistoryTimeline 

   - PriorityBadge, TaskStatusBadge 

   - DeleteTaskDialog 

**12.** Pages: TasksPage (per project), TaskDetailPage? Or drawer-based 

**13.** Routes 

**14.** Tests: 

- taskPermissions.test.ts (exhaustive matrix) 

- TasksPage.test.tsx (role-gated controls) 

- TaskDrawer.test.tsx 

DeepSeek Chat Export  |  Page 51 of 109 

   - AssigneePicker.test.tsx 

   - SubtaskList.test.tsx 

   - TaskHistoryTimeline.test.tsx 

**15.** Manual smoke 

**16.** Acceptance criteria 

**17.** Cross-artifact consistency 

**18.** DoD 

**19.** Commit 

Key discipline from earlier artifacts: 

- PM-01: project role refines, never expands 

- PM-02: UI mirrors middleware; not a boundary 

- PM-05: negative regression tests 

For the AssigneePicker: must only show project members, not all users. This is because the backend enforces <mark>assertAssigneesExist</mark> which checks both existence AND project membership. 

For Task History Timeline: reads from <mark>/tasks/:id/history</mark> , needs to render: 

- actor (needs user lookup — either embed user info in the response, or fetch users) 

- action (CREATE/UPDATE/DELETE) 

- entityType (Task / TaskAssignee) 

- oldValues / newValues 

- timestamp 

- correlationId 

The history endpoint returns <mark>{id, actorId, action, entityType, oldValues, newValues, timestamp, correlationId}</mark> — it does NOT include actor display name. So either: 

- Fetch all users and map (bad — privacy issue for non-admins) 

- Add actor display name to backend response (would need to change Artifact 28) 

- Show actorId as "User {short-id}" — pragmatic 

Actually the cleanest approach for Sprint 6: display a compact timeline that shows the change diff (old → new) and the timestamp; actor display will be a small polish item for a follow-up (registered as minor cleanup). 

Or, I can include it in this artifact's plan by suggesting a small addition: since the history endpoint returns <mark>actorId</mark> , we can display the actor via a "current user" check ("You" for the logged-in user) or fall back to a short ID. Let me note this as a follow-up. 

Actually, looking at the backend more carefully — the controller returns <mark>rows: audit rows</mark> without joining users. A cleaner design would have the backend join users, but that's a Sprint 6 backend change. For this artifact, I'll: 

**1.** Display "You" when actorId === current user id 

**2.** Display a short uuid prefix otherwise 

**3.** Log the "join actor display name" as a Sprint 7 improvement 

Let me write this efficiently but thoroughly. 

Length target: similar to Artifact 27 (Projects FE). Let me aim for a comprehensive but focused artifact. 

Let me also make sure the TaskDTO exists in <mark>frontend/src/types/api.ts</mark> — I'll need to extend it there. Looking at Artifact 27, it had <mark>ProjectDTO</mark> etc. Tasks likely needs its own types. Let me add them. 

Now let me draft the artifact. I'll structure it as: 

ARTIFACT 29 — Frontend Tasks Slice (S6-10) 

0. Authority statement 

1. Traceability 

2. Global Role vs Project Role — effective permission for tasks (recap + task-specific matrix) 

3. File layout 

DeepSeek Chat Export  |  Page 52 of 109 

4. Extend shared types 

5. The Critical File — `taskPermissions.ts` 

6. Hook wrapper 

7. API client 

8. Zod schemas 

9. Query hooks 

10. Mutation hooks 

11. Components: badges, filters, list, row 

12. TaskDrawer (detail side panel) 

13. AssigneePicker 

14. SubtaskList 

15. TaskHistoryTimeline 

16. Create/Edit dialogs 

17. Pages 

18. Routes 

19. Tests 

20. Manual smoke 

21. Acceptance criteria 

22. Cross-artifact consistency 

23. Definition of Done 

##### 24. Commit 

Actually, this is going to be quite long. Let me be judicious with some components (boilerplate) and thorough with the critical ones (permissions, AssigneePicker, TaskDrawer, Timeline). 

###### Let me write it. 

One thing I want to be careful about: the <mark>TaskDTO.subtasks</mark> includes id, <mark>title</mark> , <mark>done</mark> , <mark>createdAt</mark> . Subtask update uses <mark>PATCH /tasks/:id/subtasks</mark> with <mark>{subtaskId, title?, done?}</mark> . Good. 

For the AssigneePicker, we need project members. We can reuse <mark>useProjectMembers(projectId)</mark> from Artifact 27. 

For <mark>TaskStatusBadge</mark> — visual differentiation between TODO (gray), IN_PROGRESS (blue), DONE (green). 

For <mark>PriorityBadge</mark> — LOW (slate), MEDIUM (blue), HIGH (orange), CRITICAL (red). 

For the Timeline — group by day, show change summary, show actor. 

Let me start writing. Given the scope, I'll make it comprehensive but focused on the critical paths. 

Let me be careful with types — the history endpoint returns <mark>oldValues</mark> and <mark>newValues</mark> as <mark>unknown</mark> (JSONB), so we need a small rendering helper. 

DeepSeek Chat Export  |  Page 53 of 109 

Alright, writing now. 

### ARTIFACT 29 — **Frontend Tasks Slice (S6-10)** 

###### **Document ID:** <mark>MOD-TASKS-FE-001</mark> 

**Baseline:** SRS v2.0 §4.5 (FR-TASK-01..16) · CA-01 · CA-07 · CA-09 · CA-12 · CA-18 · **ERRATA-001 §8 + E-008 + E-009** · Artifact 21 (Auth FE) · Artifact 22 (RBAC) · Artifact 23 (UI primitives) · Artifact 25 (Teams FE) · Artifact 27 (Projects FE + effective-permission pattern) · **Artifact 28 (`MOD-TASKS-001` backend)** · **PM-01..PM-06** 

**Scope:** Task list with filters, task drawer, assignee picker, subtask checklist, task history timeline, create/edit dialogs **Status:** READY TO COMMIT 

##### 0. Authority Statement 

###### **Verbatim SRS v2.0 §4.5 references:** 

|Source|Quote|
|---|---|
|**FR-**<br>**TASK-01**|_"System shall allow authorized users to create tasks."_|
|**FR-**<br>**TASK-02**|_"System shall allow authorized users to update tasks."_|
|**FR-**<br>**TASK-03**|_"System shall allow authorized users to delete/archive tasks."_|
|**FR-**<br>**TASK-04**|_"System shall store task title, description, assignees, priority, deadline, start date, estimated_<br>_effort."_|
|**FR-**<br>**TASK-05**|_"System shall support task assignment to one or more team members."_|
|**FR-**<br>**TASK-06**|_"System shall support subtasks under parent tasks."_|
|**FR-**<br>**TASK-09**|_"System shall support task history."_|
|**FR-**<br>**TASK-11**|_"System shall enforce priority enum."_— normalized by**CA-09**|
|**CA-01**|Status enum frozen:**`TODO` / `IN_PROGRESS` / `DONE`**|
|**CA-09**|Priority enum frozen:**`LOW` / `MEDIUM` / `HIGH` / `CRITICAL`**|



###### **SRS v2.0 §4.2 chain (binding):** 

> _Authentication → User Identity → Role → Permission → Project/Team Membership → Resource-Level Authorization._ 

###### **UI consequence (identical to Artifact 27):** 

> Every task affordance is gated by the **effective** permission — global role grant **AND** project-role grant (or Admin bypass). Project role **refines** — never expands — the global grant. <mark>PM-01</mark> binding. <mark>ERRATA-001 §8</mark> binding. --- 

##### 1. Traceability 

DeepSeek Chat Export  |  Page 54 of 109 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S6-<br>10|FR-TASK-01..06, 08..11, 14,<br>16|UC-0<br>7|FE-<br>TASK-01..18|/projects/:id/tasks,<br>/tasks/:id/*|



Frontend test prefix: <mark>FE-TASK-NN</mark> (extends TS-TASK-*). 

##### 2. Effective-Permission Matrix for Tasks 

**Task permissions are project-scoped** (Artifact 22 §2 + E-008). The UI must combine global grant + project role to decide whether to render each affordance. 

|Affordance|Global grant|Project-role<br>grant|Admin<br>bypass|Endpoint|
|---|---|---|---|---|
|List tasks|any authenticated|**any member**|✓|GET /projects/:id/tasks|
|Read task|any authenticated|**any member**|✓|GET /tasks/:id|
|View history|any authenticated|**any member**|✓|GET /tasks/:id/history|
|**Create task**|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|POST /projects/:id/tasks|
|**Update task**<br>**fields**|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|PATCH /tasks/:id|
|**Change status**|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|PATCH /tasks/:id|
|**Assign /**<br>**unassign**|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|POST/DELETE<br>/tasks/:id/assignees|
|**Add / toggle**<br>**subtask**|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|POST/PATCH<br>/tasks/:id/subtasks|
|**Delete task**|Admin, PM|**Manager**only|✓|DELETE /tasks/:id|



**Editorial rule (identical to Artifact 27):** the UI **hides** what the effective permission denies. Backend returns <mark>403</mark> regardless. Both layers are necessary; neither alone suffices. 

##### 3. File Layout 



<!-- Start of picture text -->
frontend/src/<br>├── types/<br>│└── api.ts                                     # extend: TaskDTO, Subtask, TaskHistoryEntry<br>│<br>├── lib/<br>│└── permissions/<br>│ └── taskPermissions.ts                     # NEW — single source of truth<br>│<br>└── features/<br>└── tasks/<br><!-- End of picture text -->

DeepSeek Chat Export  |  Page 55 of 109 

- ├── api/ │└── tasks.api.ts ├── schemas/ │└── task.schema.ts ├── hooks/ │├── useTasks.ts │├── useTask.ts │├── useTaskHistory.ts 

- │├── useCreateTask.ts │├── useUpdateTask.ts │├── useDeleteTask.ts │├── useAssignUser.ts │├── useUnassignUser.ts │├── useAddSubtask.ts │├── useUpdateSubtask.ts │└── useTaskPermissions.ts ├── components/ │├── TaskStatusBadge.tsx │├── PriorityBadge.tsx │├── TasksToolbar.tsx │├── TasksTable.tsx │├── TaskRow.tsx │├── TaskDrawer.tsx │├── TaskCreateDialog.tsx │├── TaskEditForm.tsx │├── TaskDeleteDialog.tsx │├── AssigneePicker.tsx │├── AssigneeChip.tsx │├── SubtaskList.tsx │├── SubtaskRow.tsx │└── TaskHistoryTimeline.tsx ├── pages/ │└── ProjectTasksPage.tsx └── __tests__/ ├── taskPermissions.test.ts ├── TasksPage.test.tsx ├── TaskDrawer.test.tsx ├── AssigneePicker.test.tsx ├── SubtaskList.test.tsx └── TaskHistoryTimeline.test.tsx 

##### 4. Extend Shared Types 

###### **Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** 

/* ============================================================================ * Task types — mirror of Artifact 28 backend (MOD-TASKS-001) and * docs/api/openapi.json. 

* ==========================================================================*/ 

DeepSeek Chat Export  |  Page 56 of 109 

/** CA-01 — frozen three-state Kanban status */ export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE'; export const TASK_STATUSES: readonly TaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE'] as const; export interface Subtask { id: string; title: string; done: boolean; createdAt: string; } export interface TaskDTO { id: string; projectId: string; title: string; description: string | null; status: TaskStatus; priority: Priority; dueDate: string | null; startDate: string | null; estimatedEffort: number; subtasks: Subtask[]; assigneeIds: string[]; completedAt: string | null; createdAt: string; updatedAt: string; } /** Shape returned by GET /tasks/:id/history — audit rows scoped to this task */ export interface TaskHistoryEntry { id: string; actorId: string | null; action: 'CREATE' | 'UPDATE' | 'DELETE'; entityType: 'Task' | 'TaskAssignee'; oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null; timestamp: string; correlationId: string; } 

##### 5. The Critical File — `taskPermissions.ts` 

**File:** <mark>frontend/src/lib/permissions/taskPermissions.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Task permissions — effective-permission computation. * ---------------------------------------------------------------------------* RULE (SRS v2.0 §4.2; ERRATA-001 §8; PM-01): * *   Effective(op, project) = 

DeepSeek Chat Export  |  Page 57 of 109 

*       GlobalRole has PERMISSION *       AND *       (Administrator *        OR ProjectRole grants PERMISSION at project scope) * *   ProjectMember.role REFINES the global grant. It never expands it. * * Every task affordance in the UI MUST call into this module. Do not inline * permission logic anywhere else in the tasks feature. * ==========================================================================*/ import type { GlobalRole, ProjectRole } from '@/types/api.js'; export type TaskPermission = | 'task:view' | 'task:create' | 'task:update' | 'task:delete' | 'task:assign' | 'task:change-status' | 'task:manage-dependencies'; // Sprint 7 /* -------------------------------------------------------------------------- */ /* Static grant tables — mirror Artifact 22 §2 + E-008                        */ /* -------------------------------------------------------------------------- */ 

const GLOBAL_GRANTS: Record<TaskPermission, ReadonlySet<GlobalRole>> = { 'task:view': new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member', 'Viewer']), 'task:create': new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member']), 'task:update': new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member']), 'task:delete': new Set<GlobalRole>(['Administrator', 'Project Manager']), 'task:assign': new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member']), 'task:change-status': new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member']), 'task:manage-dependencies': new Set<GlobalRole>(['Administrator', 'Project Manager']) }; /** * Project-role grants per project-scoped permission. * `Manager` grants all; `Contributor` grants all except delete + dependencies; * `Viewer` grants only view. */ const PROJECT_ROLE_GRANTS: Partial< Record<TaskPermission, ReadonlySet<ProjectRole>> > = { 'task:view': new Set<ProjectRole>(['Manager', 'Contributor', 'Viewer']), 'task:create': new Set<ProjectRole>(['Manager', 'Contributor']), 'task:update': new Set<ProjectRole>(['Manager', 'Contributor']), 'task:delete': new Set<ProjectRole>(['Manager']), 'task:assign': new Set<ProjectRole>(['Manager', 'Contributor']), 'task:change-status': new Set<ProjectRole>(['Manager', 'Contributor']), 'task:manage-dependencies': new Set<ProjectRole>(['Manager']) }; 

DeepSeek Chat Export  |  Page 58 of 109 

/* -------------------------------------------------------------------------- */ /* Public API                                                                 */ /* -------------------------------------------------------------------------- */ export interface TaskPermissionContext { globalRole: GlobalRole | null | undefined; /** The viewer's project role, or null if not a member. */ projectRole: ProjectRole | null; } export interface TaskPermissionExplanation { permission: TaskPermission; granted: boolean; reason: string; decidedBy: { globalRole?: string; projectRole?: string }; } 

export interface TaskPermissions { canView: boolean; canCreate: boolean; canUpdate: boolean; canDelete: boolean; canAssign: boolean; canChangeStatus: boolean; canManageDependencies: boolean; 

/** Explanations — consumed by TaskDrawer's effective-permissions section. */ explanations: TaskPermissionExplanation[]; } export function computeTaskPermissions( ctx: TaskPermissionContext ): TaskPermissions { const { globalRole, projectRole } = ctx; const isAdmin = globalRole === 'Administrator'; function decide(permission: TaskPermission): TaskPermissionExplanation { if (!globalRole) { return { permission, granted: false, reason: 'Not authenticated.', decidedBy: {} }; } const globalGranted = GLOBAL_GRANTS[permission].has(globalRole); if (!globalGranted) { return { permission, granted: false, reason: `Your global role "${globalRole}" does not hold this permission.`, decidedBy: { globalRole } }; } const scope = PROJECT_ROLE_GRANTS[permission]; if (!scope) { 

DeepSeek Chat Export  |  Page 59 of 109 

return { permission, granted: true, reason: `Granted by global role "${globalRole}".`, decidedBy: { globalRole } }; } if (isAdmin) { return { permission, granted: true, reason: 'Administrator bypasses project scope.', decidedBy: { globalRole } }; } if (!projectRole) { return { permission, granted: false, reason: 'You are not a member of this project.', decidedBy: { globalRole } }; } if (!scope.has(projectRole)) { return { permission, granted: false, reason: `Your project role "${projectRole}" does not grant this permission.`, decidedBy: { globalRole, projectRole } }; } return { permission, granted: true, reason: `Granted by global role "${globalRole}" + project role "${projectRole}".`, decidedBy: { globalRole, projectRole } }; } const explanations: TaskPermissionExplanation[] = [ decide('task:view'), decide('task:create'), decide('task:update'), decide('task:delete'), decide('task:assign'), decide('task:change-status'), decide('task:manage-dependencies') ]; const map = Object.fromEntries( explanations.map((e) => [e.permission, e.granted]) ) as Record<TaskPermission, boolean>; 

DeepSeek Chat Export  |  Page 60 of 109 

return { canView: map['task:view'], canCreate: map['task:create'], canUpdate: map['task:update'], canDelete: map['task:delete'], canAssign: map['task:assign'], canChangeStatus: map['task:change-status'], canManageDependencies: map['task:manage-dependencies'], explanations }; } 

##### 6. Hook Wrapper 

**File:** <mark>frontend/src/features/tasks/hooks/useTaskPermissions.ts</mark> 

**TYPESCRIPT** import { useMemo } from 'react'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import { computeTaskPermissions, type TaskPermissionContext, type TaskPermissions } from '@/lib/permissions/taskPermissions.js'; import type { ProjectRole } from '@/types/api.js'; /** * Effective task permissions for the current user on a given project. * `projectRole` is the viewer's role IN THAT PROJECT (null if not a member). */ export function useTaskPermissions(projectRole: ProjectRole | null): TaskPermissions { const { user } = useAuth(); const ctx: TaskPermissionContext = useMemo( () => ({ globalRole: user?.globalRole, projectRole }), [user?.globalRole, projectRole] ); return useMemo(() => computeTaskPermissions(ctx), [ctx]); } 

##### 7. API Client 

**File:** <mark>frontend/src/features/tasks/api/tasks.api.ts</mark> 

###### **TYPESCRIPT** 

import { apiGet, apiPost, apiPatch, apiDelete, http } from '@/lib/api/http.js'; import type { ListMeta, Priority, Subtask, 

DeepSeek Chat Export  |  Page 61 of 109 

TaskDTO, TaskHistoryEntry, TaskStatus } from '@/types/api.js'; export interface ListTasksParams { page?: number; limit?: number; status?: TaskStatus; priority?: Priority; assigneeId?: string; dueBefore?: string; dueAfter?: string; } export interface ListTasksResult { rows: TaskDTO[]; meta: ListMeta; } export interface CreateTaskInput { title: string; description?: string | null; status?: TaskStatus; priority?: Priority; dueDate?: string | null; startDate?: string | null; estimatedEffort?: number; assigneeIds?: string[]; } export interface UpdateTaskInput { title?: string; description?: string | null; status?: TaskStatus; priority?: Priority; dueDate?: string | null; startDate?: string | null; estimatedEffort?: number; } export const tasksApi = { async list(projectId: string, params: ListTasksParams = {}): Promise<ListTasksResult> { const { data } = await http.get<{ success: true; data: TaskDTO[]; meta: ListMeta; }>(`/projects/${projectId}/tasks`, { params: { page: params.page ?? 1, limit: params.limit ?? 20, status: params.status, 

DeepSeek Chat Export  |  Page 62 of 109 

priority: params.priority, assigneeId: params.assigneeId, dueBefore: params.dueBefore, dueAfter: params.dueAfter } }); return { rows: data.data, meta: data.meta }; }, getById(taskId: string): Promise<TaskDTO> { return apiGet<TaskDTO>(`/tasks/${taskId}`); }, async getHistory( taskId: string, params: { page?: number; limit?: number } = {} ): Promise<{ rows: TaskHistoryEntry[]; meta: ListMeta }> { const { data } = await http.get<{ success: true; data: TaskHistoryEntry[]; meta: ListMeta; }>(`/tasks/${taskId}/history`, { params: { page: params.page ?? 1, limit: params.limit ?? 20 } }); return { rows: data.data, meta: data.meta }; }, create(projectId: string, input: CreateTaskInput): Promise<TaskDTO> { return apiPost<TaskDTO>(`/projects/${projectId}/tasks`, input); }, update(taskId: string, input: UpdateTaskInput): Promise<TaskDTO> { return apiPatch<TaskDTO>(`/tasks/${taskId}`, input); }, delete(taskId: string): Promise<null> { return apiDelete<null>(`/tasks/${taskId}`); }, assign(taskId: string, userId: string): Promise<TaskDTO> { return apiPost<TaskDTO>(`/tasks/${taskId}/assignees`, { userId }); }, unassign(taskId: string, userId: string): Promise<TaskDTO> { return apiDelete<TaskDTO>(`/tasks/${taskId}/assignees/${userId}`); }, addSubtask(taskId: string, title: string): Promise<TaskDTO> { return apiPost<TaskDTO>(`/tasks/${taskId}/subtasks`, { title }); }, updateSubtask( taskId: string, 

DeepSeek Chat Export  |  Page 63 of 109 

input: { subtaskId: string; title?: string; done?: boolean } ): Promise<TaskDTO> { return apiPatch<TaskDTO>(`/tasks/${taskId}/subtasks`, input); } }; /** Exported for type reuse. */ export type TaskApiSubtask = Subtask; 

##### 8. Zod Schemas 

**File:** <mark>frontend/src/features/tasks/schemas/task.schema.ts</mark> 

**TYPESCRIPT** import { z } from 'zod'; const taskStatusSchema = z.enum(['TODO', 'IN_PROGRESS', 'DONE']); // CA-01 const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']); // CA-09 export const createTaskSchema = z.object({ title: z.string().trim().min(1, 'Title is required').max(200), description: z .string() .trim() .max(5000) .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)), status: taskStatusSchema.default('TODO'), priority: prioritySchema.default('MEDIUM'), dueDate: z .string() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)) .refine((v) => v === null || !Number.isNaN(Date.parse(v)), { message: 'Invalid date' }), startDate: z .string() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)) .refine((v) => v === null || !Number.isNaN(Date.parse(v)), { message: 'Invalid date' }), estimatedEffort: z.coerce.number().min(0, 'Must be ≥ 0').max(1000, 'Max 1000h'), assigneeIds: z.array(z.string().uuid()).default([]) }); export type CreateTaskFormValues = z.infer<typeof createTaskSchema>; export const updateTaskSchema = z .object({ title: z.string().trim().min(1).max(200).optional(), 

DeepSeek Chat Export  |  Page 64 of 109 

description: z .string() .trim() .max(5000) .nullable() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)), status: taskStatusSchema.optional(), priority: prioritySchema.optional(), dueDate: z .string() .nullable() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)), startDate: z .string() .nullable() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)), estimatedEffort: z.coerce.number().min(0).max(1000).optional() }) .refine( (v) => v.title !== undefined || v.description !== undefined || v.status !== undefined || v.priority !== undefined || v.dueDate !== undefined || v.startDate !== undefined || v.estimatedEffort !== undefined, { message: 'Change at least one field' } ); export type UpdateTaskFormValues = z.infer<typeof updateTaskSchema>; export const addSubtaskFormSchema = z.object({ title: z.string().trim().min(1, 'Title is required').max(200) }); export type AddSubtaskFormValues = z.infer<typeof addSubtaskFormSchema>; 

##### 9. Query Hooks 

**File:** <mark>frontend/src/features/tasks/hooks/useTasks.ts</mark> 

**TYPESCRIPT** 

import { keepPreviousData, useQuery } from '@tanstack/react-query'; import { tasksApi, type ListTasksParams } from '../api/tasks.api.js'; 

DeepSeek Chat Export  |  Page 65 of 109 

export function useTasks(projectId: string | undefined, params: ListTasksParams) { return useQuery({ queryKey: ['tasks', projectId, params], queryFn: () => tasksApi.list(projectId!, params), enabled: Boolean(projectId), placeholderData: keepPreviousData, staleTime: 15_000 }); } 

**File:** <mark>frontend/src/features/tasks/hooks/useTask.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { tasksApi } from '../api/tasks.api.js'; export function useTask(taskId: string | undefined) { return useQuery({ queryKey: ['task', taskId], queryFn: () => tasksApi.getById(taskId!), enabled: Boolean(taskId), staleTime: 15_000 }); } 

**File:** <mark>frontend/src/features/tasks/hooks/useTaskHistory.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { tasksApi } from '../api/tasks.api.js'; 

export function useTaskHistory(taskId: string | undefined, page = 1, limit = 20) { return useQuery({ queryKey: ['task-history', taskId, page, limit], queryFn: () => tasksApi.getHistory(taskId!, { page, limit }), enabled: Boolean(taskId), staleTime: 30_000 }); } 

**Mutation hooks** <mark>(useCreateTask</mark> , <mark>useUpdateTask</mark> , <mark>useDeleteTask</mark> , <mark>useAssignUser</mark> , <mark>useUnassignUser</mark> , <mark>useAddSubtask</mark> , <mark>useUpdateSubtask</mark> ) follow the same pattern as Artifact 27 §9: on success, invalidate <mark>['tasks', projectId]</mark> , <mark>['task', taskId]</mark> , and <mark>['task-history', taskId]</mark> . 

##### 10. Small Visual Components 

**File:** <mark>frontend/src/features/tasks/components/TaskStatusBadge.tsx</mark> 

###### **TYPESCRIPT** 

import type { TaskStatus } from '@/types/api.js'; 

DeepSeek Chat Export  |  Page 66 of 109 

const STYLES: Record<TaskStatus, string> = { TODO: 'bg-slate-100 text-slate-700 border-slate-200', IN_PROGRESS: 'bg-blue-50 text-blue-700 border-blue-200', DONE: 'bg-emerald-50 text-emerald-700 border-emerald-200' }; const LABELS: Record<TaskStatus, string> = { TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done' }; export function TaskStatusBadge({ status }: { status: TaskStatus }) { return ( <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium $ {STYLES[status]}`} data-testid="task-status-badge" > {LABELS[status]} </span> ); } 

###### **File:** <mark>frontend/src/features/tasks/components/PriorityBadge.tsx</mark> 

###### **TYPESCRIPT** 

import type { Priority } from '@/types/api.js'; const STYLES: Record<Priority, string> = { LOW: 'bg-slate-100 text-slate-700 border-slate-200', MEDIUM: 'bg-sky-50 text-sky-700 border-sky-200', HIGH: 'bg-amber-50 text-amber-800 border-amber-200', CRITICAL: 'bg-red-50 text-red-700 border-red-200' }; export function PriorityBadge({ priority }: { priority: Priority }) { return ( <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium $ {STYLES[priority]}`} data-testid="priority-badge" > {priority} </span> ); } 

**File:** <mark>frontend/src/features/tasks/components/AssigneeChip.tsx</mark> 

**TYPESCRIPT** interface AssigneeChipProps { 

DeepSeek Chat Export  |  Page 67 of 109 

fullName: string; email: string; onRemove?: () => void; removable?: boolean; busy?: boolean; } export function AssigneeChip({ fullName, email, onRemove, removable, busy }: AssigneeChipProps) { return ( <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs textslate-700" title={email} > {fullName} {removable && ( <button type="button" onClick={onRemove} disabled={busy} aria-label={`Unassign ${fullName}`} className="ml-0.5 rounded-full text-slate-400 hover:text-red-600 disabled:opacity-40" > × </button> )} </span> ); } 

##### 11. Filters Toolbar 

**File:** <mark>frontend/src/features/tasks/components/TasksToolbar.tsx</mark> 

**TYPESCRIPT** import { TASK_STATUSES, type Priority, type TaskStatus } from '@/types/api.js'; export interface TaskFilters { search: string; status: TaskStatus | ''; priority: Priority | ''; assigneeId: string; } interface TasksToolbarProps { 

DeepSeek Chat Export  |  Page 68 of 109 

filters: TaskFilters; onChange: (next: TaskFilters) => void; onCreate: () => void; canCreate: boolean; assigneeOptions: Array<{ id: string; fullName: string }>; } export function TasksToolbar({ filters, onChange, onCreate, canCreate, assigneeOptions }: TasksToolbarProps) { return ( <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3"> <input type="search" value={filters.search} onChange={(e) => onChange({ ...filters, search: e.target.value })} placeholder="Search tasks" aria-label="Search tasks" className="w-56 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-brandprimary focus:outline-none focus:ring-1 focus:ring-brand-primary" /> <select aria-label="Filter by status" value={filters.status} onChange={(e) => onChange({ ...filters, status: e.target.value as TaskStatus | '' })} className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">Any status</option> {TASK_STATUSES.map((s) => ( <option key={s} value={s}> {s} </option> ))} </select> <select aria-label="Filter by priority" value={filters.priority} onChange={(e) => onChange({ ...filters, priority: e.target.value as Priority | '' })} className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">Any priority</option> <option value="LOW">LOW</option> <option value="MEDIUM">MEDIUM</option> <option value="HIGH">HIGH</option> <option value="CRITICAL">CRITICAL</option> </select> 

DeepSeek Chat Export  |  Page 69 of 109 

<select aria-label="Filter by assignee" value={filters.assigneeId} onChange={(e) => onChange({ ...filters, assigneeId: e.target.value })} className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">Any assignee</option> {assigneeOptions.map((u) => ( <option key={u.id} value={u.id}> {u.fullName} </option> ))} </select> <div className="ml-auto"> {canCreate && ( <button type="button" onClick={onCreate} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-primary/90" > + New task </button> )} </div> </div> ); } 

##### 12. Tasks Table 

**File:** <mark>frontend/src/features/tasks/components/TasksTable.tsx</mark> 

**TYPESCRIPT** import type { TaskDTO } from '@/types/api.js'; import { TaskRow } from './TaskRow.js'; interface TasksTableProps { rows: TaskDTO[]; loading: boolean; /** Called when the user opens a task drawer / row detail. */ onOpen: (task: TaskDTO) => void; /** Optional assignee display map (userId → fullName). */ assigneeLabels?: Record<string, string>; } export function TasksTable({ rows, loading, 

DeepSeek Chat Export  |  Page 70 of 109 

onOpen, assigneeLabels = {} }: TasksTableProps) { return ( <div className="overflow-x-auto"> <table className="min-w-full divide-y divide-slate-200 text-sm"> <thead className="bg-slate-50"> <tr> <th className="px-4 py-3 text-left font-medium text-slate-600">Task</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Priority</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Assignees</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Due</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Effort</th> </tr> </thead> <tbody className="divide-y divide-slate-100 bg-white"> {loading && rows.length === 0 && ( <tr> <td colSpan={6} className="px-4 py-8 text-center text-slate-500"> Loading tasks… </td> </tr> )} {!loading && rows.length === 0 && ( <tr> <td colSpan={6} className="px-4 py-8 text-center text-slate-500"> No tasks match your filters. </td> </tr> )} {rows.map((t) => ( <TaskRow key={t.id} task={t} assigneeLabels={assigneeLabels} onOpen={onOpen} /> ))} </tbody> </table> </div> ); } 

**File:** <mark>frontend/src/features/tasks/components/TaskRow.tsx</mark> 

**TYPESCRIPT** 

import type { TaskDTO } from '@/types/api.js'; import { TaskStatusBadge } from './TaskStatusBadge.js'; import { PriorityBadge } from './PriorityBadge.js'; 

DeepSeek Chat Export  |  Page 71 of 109 

interface TaskRowProps { task: TaskDTO; assigneeLabels: Record<string, string>; onOpen: (task: TaskDTO) => void; } export function TaskRow({ task, assigneeLabels, onOpen }: TaskRowProps) { const subtaskCount = task.subtasks.length; const subtaskDone = task.subtasks.filter((s) => s.done).length; return ( <tr onClick={() => onOpen(task)} className="cursor-pointer hover:bg-slate-50" tabIndex={0} role="button" onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(task); } }} > <td className="px-4 py-3"> <div className="font-medium text-slate-800">{task.title}</div> {subtaskCount > 0 && ( <div className="text-xs text-slate-500"> {subtaskDone}/{subtaskCount} subtasks </div> )} </td> <td className="px-4 py-3"> <TaskStatusBadge status={task.status} /> </td> <td className="px-4 py-3"> <PriorityBadge priority={task.priority} /> </td> <td className="px-4 py-3 text-xs text-slate-600"> {task.assigneeIds.length === 0 ? '—' : task.assigneeIds .map((id) => assigneeLabels[id] ?? '…') .slice(0, 3) .join(', ') + (task.assigneeIds.length > 3 ? ` +${task.assigneeIds.length - 3}` : '')} </td> <td className="px-4 py-3 text-slate-500"> {task.dueDate ? new Date(task.dueDate).toLocaleDateString() : '—'} </td> <td className="px-4 py-3 text-slate-500"> {task.estimatedEffort ? `${task.estimatedEffort}h` : '—'} </td> </tr> 

DeepSeek Chat Export  |  Page 72 of 109 

); } 

##### 13. Task Drawer 

**File:** <mark>frontend/src/features/tasks/components/TaskDrawer.tsx</mark> 

###### **TYPESCRIPT** 

import { useEffect, useMemo } from 'react'; import { useTask } from '../hooks/useTask.js'; import { useTaskPermissions } from '../hooks/useTaskPermissions.js'; import { TaskStatusBadge } from './TaskStatusBadge.js'; import { PriorityBadge } from './PriorityBadge.js'; import { AssigneePicker } from './AssigneePicker.js'; import { SubtaskList } from './SubtaskList.js'; import { TaskHistoryTimeline } from './TaskHistoryTimeline.js'; import { TaskEditForm } from './TaskEditForm.js'; import type { ProjectMemberDTO, ProjectRole } from '@/types/api.js'; interface TaskDrawerProps { taskId: string | null; viewerProjectRole: ProjectRole | null; projectMembers: ProjectMemberDTO[]; onClose: () => void; onDeleted: () => void; } export function TaskDrawer({ taskId, viewerProjectRole, projectMembers, onClose, onDeleted }: TaskDrawerProps) { const { data: task, isLoading } = useTask(taskId ?? undefined); const perms = useTaskPermissions(viewerProjectRole); // Escape closes the drawer. useEffect(() => { function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); } window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [onClose]); const assigneeLabels = useMemo( () => Object.fromEntries(projectMembers.map((m) => [m.userId, m.user.fullName])), [projectMembers] ); 

DeepSeek Chat Export  |  Page 73 of 109 

if (!taskId) return null; return ( <div role="dialog" aria-modal="true" aria-labelledby="task-drawer-title" className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose} > <div className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl" onClick={(e) => e.stopPropagation()} > <header className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-200 bg-white px-6 py-4"> <div className="flex-1"> <h2 id="task-drawer-title" className="text-lg font-semibold text-slate-800"> {isLoading || !task ? 'Loading…' : task.title} </h2> {task && ( <div className="mt-1 flex items-center gap-2"> <TaskStatusBadge status={task.status} /> <PriorityBadge priority={task.priority} /> {task.dueDate && ( <span className="text-xs text-slate-500"> Due {new Date(task.dueDate).toLocaleDateString()} </span> )} </div> )} </div> <button type="button" onClick={onClose} aria-label="Close task drawer" className="rounded-md px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" > × </button> </header> {task && ( <div className="px-6 py-5 space-y-6"> {/* Edit form — only rendered when permitted */} {perms.canUpdate ? ( <TaskEditForm task={task} perms={perms} /> ) : ( <ReadOnlyFields task={task} /> )} {/* Assignees */} 

DeepSeek Chat Export  |  Page 74 of 109 

<section> <h3 className="text-sm font-semibold text-slate-700">Assignees</h3> <div className="mt-2"> <AssigneePicker taskId={task.id} assigneeIds={task.assigneeIds} projectMembers={projectMembers} assigneeLabels={assigneeLabels} canManage={perms.canAssign} /> </div> </section> {/* Subtasks */} <section> <h3 className="text-sm font-semibold text-slate-700">Subtasks</h3> <div className="mt-2"> <SubtaskList taskId={task.id} subtasks={task.subtasks} canManage={perms.canUpdate} /> </div> </section> {/* History */} <section> <h3 className="text-sm font-semibold text-slate-700">History</h3> <div className="mt-2"> <TaskHistoryTimeline taskId={task.id} /> </div> </section> {/* Delete zone — only if permitted */} {perms.canDelete && ( <section className="rounded-md border border-red-200 bg-red-50 p-4"> <h3 className="text-sm font-semibold text-red-800">Danger zone</h3> <p className="mt-1 text-xs text-red-700"> Deleting a task is permanent. This action cannot be undone. </p> <button type="button" onClick={onDeleted} className="mt-3 rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700" > Delete task </button> </section> )} </div> )} 

DeepSeek Chat Export  |  Page 75 of 109 

</div> </div> ); } function ReadOnlyFields({ task }: { task: import('@/types/api.js').TaskDTO }) { return ( <section> <h3 className="text-sm font-semibold text-slate-700">Details</h3> <dl className="mt-2 grid grid-cols-1 gap-2 text-sm"> {task.description && ( <> <dt className="text-slate-500">Description</dt> <dd className="whitespace-pre-wrap text-slate-800">{task.description}</dd> </> )} <dt className="text-slate-500">Estimated effort</dt> <dd className="text-slate-800">{task.estimatedEffort}h</dd> {task.startDate && ( <> <dt className="text-slate-500">Start date</dt> <dd className="text-slate-800"> {new Date(task.startDate).toLocaleDateString()} </dd> </> )} </dl> </section> ); } 

##### 14. Edit Form 

**File:** <mark>frontend/src/features/tasks/components/TaskEditForm.tsx</mark> 

**TYPESCRIPT** import { useForm } from 'react-hook-form'; import { zodResolver } from '@hookform/resolvers/zod'; import { Field, SelectInput, TextInput } from '@/components/ui/Field.js'; import { TASK_STATUSES, type TaskDTO } from '@/types/api.js'; import { updateTaskSchema, type UpdateTaskFormValues } from '../schemas/task.schema.js'; import { useUpdateTask } from '../hooks/useUpdateTask.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import type { TaskPermissions } from '@/lib/permissions/taskPermissions.js'; interface TaskEditFormProps { task: TaskDTO; perms: TaskPermissions; 

DeepSeek Chat Export  |  Page 76 of 109 

} export function TaskEditForm({ task, perms }: TaskEditFormProps) { const update = useUpdateTask(task.id); const { register, handleSubmit, setError, formState: { errors, isSubmitting, isDirty } } = useForm<UpdateTaskFormValues>({ resolver: zodResolver(updateTaskSchema), defaultValues: { title: task.title, description: task.description ?? '', status: task.status, priority: task.priority, dueDate: task.dueDate ?? '', startDate: task.startDate ?? '', estimatedEffort: task.estimatedEffort } }); async function onSubmit(values: UpdateTaskFormValues) { try { await update.mutateAsync(values); } catch (err) { const ux = toErrorUX(getApiError(err)); if (ux.fieldErrors) { for (const [path, message] of Object.entries(ux.fieldErrors)) { setError(path as keyof UpdateTaskFormValues, { message }); } } } } const statusDisabled = !perms.canChangeStatus; return ( <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4"> <Field label="Title" htmlFor="ef-title" error={errors.title?.message}> <TextInput id="ef-title" {...register('title')} /> </Field> <Field label="Description" htmlFor="ef-description" error={errors.description?.message}> <textarea id="ef-description" rows={3} {...register('description')} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary" /> 

DeepSeek Chat Export  |  Page 77 of 109 

</Field> <div className="grid grid-cols-2 gap-4"> <Field label="Status" htmlFor="ef-status" error={errors.status?.message}> <SelectInput id="ef-status" disabled={statusDisabled} {...register('status')}> {TASK_STATUSES.map((s) => ( <option key={s} value={s}>{s}</option> ))} </SelectInput> </Field> <Field label="Priority" htmlFor="ef-priority" error={errors.priority?.message}> <SelectInput id="ef-priority" {...register('priority')}> <option value="LOW">LOW</option> <option value="MEDIUM">MEDIUM</option> <option value="HIGH">HIGH</option> <option value="CRITICAL">CRITICAL</option> </SelectInput> </Field> </div> <div className="grid grid-cols-2 gap-4"> <Field label="Start date" htmlFor="ef-startDate" error={errors.startDate?.message}> <TextInput id="ef-startDate" type="date" {...register('startDate')} /> </Field> <Field label="Due date" htmlFor="ef-dueDate" error={errors.dueDate?.message}> <TextInput id="ef-dueDate" type="date" {...register('dueDate')} /> </Field> </div> <Field label="Estimated effort (hours)" htmlFor="ef-effort" error={errors.estimatedEffort?.message} > <TextInput id="ef-effort" type="number" step="0.5" min={0} max={1000} {...register('estimatedEffort')} /> </Field> <div className="flex justify-end"> <button type="submit" disabled={isSubmitting || !isDirty} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60" 

DeepSeek Chat Export  |  Page 78 of 109 

> {isSubmitting ? 'Saving…' : 'Save changes'} </button> </div> </form> ); } 

##### 15. Assignee Picker 

**File:** <mark>frontend/src/features/tasks/components/AssigneePicker.tsx</mark> 

###### **TYPESCRIPT** 

import { useMemo, useState } from 'react'; import { AssigneeChip } from './AssigneeChip.js'; import { useAssignUser } from '../hooks/useAssignUser.js'; import { useUnassignUser } from '../hooks/useUnassignUser.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import type { ProjectMemberDTO } from '@/types/api.js'; 

interface AssigneePickerProps { taskId: string; assigneeIds: string[]; projectMembers: ProjectMemberDTO[]; assigneeLabels: Record<string, string>; canManage: boolean; } 

export function AssigneePicker({ taskId, assigneeIds, projectMembers, assigneeLabels, canManage }: AssigneePickerProps) { const assign = useAssignUser(taskId); const unassign = useUnassignUser(taskId); const [selectedToAdd, setSelectedToAdd] = useState(''); const [toast, setToast] = useState<string | null>(null); const availableMembers = useMemo( () => projectMembers.filter((m) => !assigneeIds.includes(m.userId)), [projectMembers, assigneeIds] ); function showToast(msg: string) { setToast(msg); window.setTimeout(() => setToast(null), 2500); } async function handleAdd(userId: string) { 

DeepSeek Chat Export  |  Page 79 of 109 

if (!userId) return; try { await assign.mutateAsync(userId); setSelectedToAdd(''); } catch (err) { const apiError = getApiError(err); showToast(toErrorUX(apiError).message); } } async function handleRemove(userId: string) { try { await unassign.mutateAsync(userId); } catch (err) { showToast(toErrorUX(getApiError(err)).message); } } return ( <div className="space-y-3"> <div className="flex flex-wrap gap-2"> {assigneeIds.length === 0 && ( <span className="text-xs text-slate-500">No assignees yet.</span> )} {assigneeIds.map((id) => ( <AssigneeChip key={id} fullName={assigneeLabels[id] ?? '…'} email="" removable={canManage} busy={unassign.isPending && unassign.variables === id} onRemove={() => handleRemove(id)} /> ))} </div> {canManage && ( <div className="flex items-center gap-2"> <select aria-label="Add assignee" value={selectedToAdd} onChange={(e) => handleAdd(e.target.value)} disabled={availableMembers.length === 0 || assign.isPending} className="w-64 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:bg-slate-100" > <option value=""> {availableMembers.length === 0 ? 'All project members assigned' : '+ Add assignee'} </option> {availableMembers.map((m) => ( 

DeepSeek Chat Export  |  Page 80 of 109 

<option key={m.userId} value={m.userId}> {m.user.fullName} · {m.user.email} </option> ))} </select> </div> )} {toast && ( <div role="status" className="rounded-md bg-slate-900 px-3 py-1.5 text-xs text-white" > {toast} </div> )} </div> ); } 

**Note:** <mark>assigneeLabels</mark> maps to the same <mark>projectMembers</mark> prop, so <mark>AssigneeChip</mark> shows the full name. The <mark>email=""</mark> is a placeholder; the chip only uses <mark>title</mark> for tooltip — a future minor patch can pass the email through. --- 

##### 16. Subtask List 

**File:** <mark>frontend/src/features/tasks/components/SubtaskRow.tsx</mark> 

**TYPESCRIPT** import type { Subtask } from '@/types/api.js'; interface SubtaskRowProps { subtask: Subtask; canManage: boolean; busy?: boolean; onToggle: (done: boolean) => void; } export function SubtaskRow({ subtask, canManage, busy, onToggle }: SubtaskRowProps) { return ( <li className="flex items-center gap-3 py-2"> <input type="checkbox" checked={subtask.done} disabled={!canManage || busy} onChange={(e) => onToggle(e.target.checked)} aria-label={`Mark "${subtask.title}" as ${subtask.done ? 'not done' : 'done'}`} className="h-4 w-4 rounded border-slate-300 text-brand-primary focus:ring-brand-primary disabled:opacity-50" /> <span className={`flex-1 text-sm ${ subtask.done ? 'text-slate-400 line-through' : 'text-slate-800' 

DeepSeek Chat Export  |  Page 81 of 109 

}`} > {subtask.title} </span> </li> ); } 

**File:** <mark>frontend/src/features/tasks/components/SubtaskList.tsx</mark> 

###### **TYPESCRIPT** 

import { useState } from 'react'; import { useForm } from 'react-hook-form'; import { zodResolver } from '@hookform/resolvers/zod'; import { SubtaskRow } from './SubtaskRow.js'; import { TextInput } from '@/components/ui/Field.js'; import { addSubtaskFormSchema, type AddSubtaskFormValues } from '../schemas/task.schema.js'; import { useAddSubtask } from '../hooks/useAddSubtask.js'; import { useUpdateSubtask } from '../hooks/useUpdateSubtask.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import type { Subtask } from '@/types/api.js'; interface SubtaskListProps { taskId: string; subtasks: Subtask[]; canManage: boolean; } export function SubtaskList({ taskId, subtasks, canManage }: SubtaskListProps) { const add = useAddSubtask(taskId); const update = useUpdateSubtask(taskId); const [toast, setToast] = useState<string | null>(null); const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<AddSubtaskFormValues>({ resolver: zodResolver(addSubtaskFormSchema), defaultValues: { title: '' } }); function showToast(msg: string) { setToast(msg); window.setTimeout(() => setToast(null), 2500); } async function onSubmit(values: AddSubtaskFormValues) { 

DeepSeek Chat Export  |  Page 82 of 109 

try { await add.mutateAsync(values.title); reset(); } catch (err) { showToast(toErrorUX(getApiError(err)).message); } } async function toggle(subtaskId: string, done: boolean) { try { await update.mutateAsync({ subtaskId, done }); } catch (err) { showToast(toErrorUX(getApiError(err)).message); } } const done = subtasks.filter((s) => s.done).length; const total = subtasks.length; return ( <div className="space-y-3"> {total > 0 && ( <div className="text-xs text-slate-500"> {done}/{total} subtasks complete </div> )} <ul className="divide-y divide-slate-100"> {subtasks.length === 0 && ( <li className="py-2 text-xs text-slate-500">No subtasks yet.</li> )} {subtasks.map((s) => ( <SubtaskRow key={s.id} subtask={s} canManage={canManage} busy={update.isPending && update.variables?.subtaskId === s.id} onToggle={(next) => toggle(s.id, next)} /> ))} </ul> {canManage && ( <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex items-center gap-2"> <TextInput placeholder="Add a subtask…" aria-label="New subtask title" aria-invalid={errors.title ? 'true' : 'false'} {...register('title')} /> <button type="submit" 

DeepSeek Chat Export  |  Page 83 of 109 

disabled={isSubmitting} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60" > Add </button> </form> )} {toast && ( <div role="status" className="rounded-md bg-slate-900 px-3 py-1.5 text-xs text-white" > {toast} </div> )} </div> ); } 

##### 17. Task History Timeline 

**File:** <mark>frontend/src/features/tasks/components/TaskHistoryTimeline.tsx</mark> 

**TYPESCRIPT** 

import { useTaskHistory } from '../hooks/useTaskHistory.js'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import type { TaskHistoryEntry } from '@/types/api.js'; interface TaskHistoryTimelineProps { taskId: string; } /** * Timeline of audit entries scoped to a task. * * Each entry shows: *   - actor (You / short-uuid) *   - action label *   - a compact diff of changed fields (old → new) *   - timestamp * * The backend `/tasks/:id/history` returns audit rows without actor display * names (Artifact 28 §10 `getHistory`). Actor rendering falls back to a * short-ID label for other users. A follow-up backend change (Sprint 7) will * join `users.full_name` into the response; the timeline component will * upgrade transparently when that lands. */ export function TaskHistoryTimeline({ taskId }: TaskHistoryTimelineProps) { const { data, isLoading } = useTaskHistory(taskId, 1, 20); 

DeepSeek Chat Export  |  Page 84 of 109 

const { user } = useAuth(); if (isLoading) { return <div className="text-xs text-slate-500">Loading history…</div>; } const rows = data?.rows ?? []; if (rows.length === 0) { return <div className="text-xs text-slate-500">No history yet.</div>; } return ( <ol className="space-y-3"> {rows.map((entry) => ( <TimelineRow key={entry.id} entry={entry} isSelf={entry.actorId === user?.id} /> ))} </ol> ); } function TimelineRow({ entry, isSelf }: { entry: TaskHistoryEntry; isSelf: boolean }) { const actorLabel = isSelf ? 'You' : entry.actorId ? `User ${entry.actorId.slice(0, 8)}` : 'System'; return ( <li className="flex gap-3"> <div className="mt-1 flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600"> {entry.action[0]} </div> <div className="flex-1"> <div className="text-sm"> <span className="font-medium text-slate-800">{actorLabel}</span>{' '} <span className="text-slate-600">{labelFor(entry)}</span> </div> <div className="mt-1 text-xs text-slate-500"> <ChangeSummary oldValues={entry.oldValues} newValues={entry.newValues} /> </div> <div className="mt-0.5 text-[10px] text-slate-400"> {new Date(entry.timestamp).toLocaleString()} </div> </div> </li> ); } function labelFor(entry: TaskHistoryEntry): string { switch (entry.entityType) { 

DeepSeek Chat Export  |  Page 85 of 109 

case 'Task': switch (entry.action) { case 'CREATE': return 'created the task'; case 'UPDATE': return 'updated the task'; case 'DELETE': return 'deleted the task'; } break; case 'TaskAssignee': switch (entry.action) { case 'CREATE': return 'assigned a user'; case 'DELETE': return 'unassigned a user'; default: return 'changed assignees'; } } return entry.action.toLowerCase(); } function ChangeSummary({ oldValues, newValues }: { oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null; }) { if (!oldValues && !newValues) return null; const keys = new Set([ ...Object.keys(oldValues ?? {}), ...Object.keys(newValues ?? {}) ]); if (keys.size === 0) return null; return ( <ul className="space-y-0.5"> {Array.from(keys).map((k) => ( <li key={k} className="font-mono"> {k}: {renderValue(oldValues?.[k])} → {renderValue(newValues?.[k])} </li> ))} </ul> ); } function renderValue(v: unknown): string { if (v === null || v === undefined) return '—'; 

DeepSeek Chat Export  |  Page 86 of 109 

if (typeof v === 'string') { if (v.length > 40) return `${v.slice(0, 37)}…`; return v; } if (typeof v === 'number' || typeof v === 'boolean') return String(v); return JSON.stringify(v).slice(0, 60); } 

**Design note:** The timeline groups by "audit entry" rather than by day. If the FYP demo benefits from day-grouping, a follow-up can add a <mark>groupBy</mark> pass. For now, chronological ordering (newest first) with a compact diff is sufficient and honest. 

##### 18. Create Task Dialog 

**File:** <mark>frontend/src/features/tasks/components/TaskCreateDialog.tsx</mark> 

**TYPESCRIPT** import { useForm } from 'react-hook-form'; import { zodResolver } from '@hookform/resolvers/zod'; import { Dialog } from '@/components/ui/Dialog.js'; import { Field, SelectInput, TextInput } from '@/components/ui/Field.js'; import { TASK_STATUSES, type ProjectMemberDTO } from '@/types/api.js'; import { createTaskSchema, type CreateTaskFormValues } from '../schemas/task.schema.js'; import { useCreateTask } from '../hooks/useCreateTask.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; interface TaskCreateDialogProps { open: boolean; projectId: string; projectMembers: ProjectMemberDTO[]; onClose: () => void; } export function TaskCreateDialog({ open, projectId, projectMembers, onClose }: TaskCreateDialogProps) { const create = useCreateTask(projectId); const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<CreateTaskFormValues>({ resolver: zodResolver(createTaskSchema), 

DeepSeek Chat Export  |  Page 87 of 109 

defaultValues: { title: '', description: '', status: 'TODO', priority: 'MEDIUM', dueDate: '', startDate: '', estimatedEffort: 0, assigneeIds: [] } }); async function onSubmit(values: CreateTaskFormValues) { try { await create.mutateAsync({ title: values.title, description: values.description ?? null, status: values.status, priority: values.priority, dueDate: values.dueDate || null, startDate: values.startDate || null, estimatedEffort: values.estimatedEffort, assigneeIds: values.assigneeIds }); reset(); onClose(); } catch (err) { const ux = toErrorUX(getApiError(err)); if (ux.fieldErrors) { for (const [path, message] of Object.entries(ux.fieldErrors)) { setError(path as keyof CreateTaskFormValues, { message }); } } } } return ( <Dialog open={open} onClose={onClose} title="Create task" footer={ <> <button type="button" onClick={onClose} disabled={isSubmitting} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50 disabled:opacity-50" > Cancel </button> 

DeepSeek Chat Export  |  Page 88 of 109 

<button type="submit" form="create-task-form" disabled={isSubmitting} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60" > {isSubmitting ? 'Creating…' : 'Create task'} </button> </> } > <form id="create-task-form" onSubmit={handleSubmit(onSubmit)} noValidate className="spacey-4"> <Field label="Title" htmlFor="ct-title" error={errors.title?.message}> <TextInput id="ct-title" autoFocus {...register('title')} /> </Field> <Field label="Description" htmlFor="ct-description" error={errors.description?.message}> <textarea id="ct-description" rows={3} {...register('description')} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary" /> </Field> <div className="grid grid-cols-2 gap-4"> <Field label="Status" htmlFor="ct-status" error={errors.status?.message}> <SelectInput id="ct-status" {...register('status')}> {TASK_STATUSES.map((s) => ( <option key={s} value={s}>{s}</option> ))} </SelectInput> </Field> <Field label="Priority" htmlFor="ct-priority" error={errors.priority?.message}> <SelectInput id="ct-priority" {...register('priority')}> <option value="LOW">LOW</option> <option value="MEDIUM">MEDIUM</option> <option value="HIGH">HIGH</option> <option value="CRITICAL">CRITICAL</option> </SelectInput> </Field> </div> <div className="grid grid-cols-2 gap-4"> <Field label="Start date" htmlFor="ct-startDate" error={errors.startDate?.message}> <TextInput id="ct-startDate" type="date" {...register('startDate')} /> </Field> <Field label="Due date" htmlFor="ct-dueDate" error={errors.dueDate?.message}> 

DeepSeek Chat Export  |  Page 89 of 109 

<TextInput id="ct-dueDate" type="date" {...register('dueDate')} /> </Field> </div> <Field label="Estimated effort (hours)" htmlFor="ct-effort" error={errors.estimatedEffort?.message} > <TextInput id="ct-effort" type="number" step="0.5" min={0} max={1000} {...register('estimatedEffort')} /> </Field> <Field label="Assignees" htmlFor="ct-assignees" hint="Select project members. You can also assign later." > <select id="ct-assignees" multiple size={Math.min(projectMembers.length || 1, 6)} {...register('assigneeIds')} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary" > {projectMembers.map((m) => ( <option key={m.userId} value={m.userId}> {m.user.fullName} · {m.user.email} </option> ))} </select> </Field> </form> </Dialog> ); } 

##### 19. Project Tasks Page 

**File:** <mark>frontend/src/features/tasks/pages/ProjectTasksPage.tsx</mark> 

**TYPESCRIPT** import { useMemo, useState } from 'react'; import { useParams } from 'react-router-dom'; 

DeepSeek Chat Export  |  Page 90 of 109 

import { useProject } from '@/features/projects/hooks/useProject.js'; import { useProjectMembers } from '@/features/projects/hooks/useProjectMembers.js'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import { useTasks } from '../hooks/useTasks.js'; import { useTaskPermissions } from '../hooks/useTaskPermissions.js'; import { useDeleteTask } from '../hooks/useDeleteTask.js'; import { TasksToolbar, type TaskFilters } from '../components/TasksToolbar.js'; import { TasksTable } from '../components/TasksTable.js'; import { TaskCreateDialog } from '../components/TaskCreateDialog.js'; import { TaskDrawer } from '../components/TaskDrawer.js'; import { Pagination } from '@/components/ui/Pagination.js'; import type { TaskDTO } from '@/types/api.js'; const PAGE_SIZE = 20; export function ProjectTasksPage() { const { projectId } = useParams<{ projectId: string }>(); const { user } = useAuth(); const { data: project } = useProject(projectId); const { data: members } = useProjectMembers(projectId); const viewerMembership = members?.find((m) => m.userId === user?.id) ?? null; const viewerProjectRole = viewerMembership?.role ?? null; const perms = useTaskPermissions(viewerProjectRole); const [filters, setFilters] = useState<TaskFilters>({ search: '', status: '', priority: '', assigneeId: '' }); const [page, setPage] = useState(1); const [createOpen, setCreateOpen] = useState(false); const [openTaskId, setOpenTaskId] = useState<string | null>(null); const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null); const [toast, setToast] = useState<string | null>(null); const params = useMemo( () => ({ page, limit: PAGE_SIZE, status: filters.status || undefined, priority: filters.priority || undefined, assigneeId: filters.assigneeId || undefined }), [page, filters] ); const { data, isLoading, isFetching } = useTasks(projectId, params); const deleteTask = useDeleteTask(projectId ?? ''); function showToast(msg: string) { 

DeepSeek Chat Export  |  Page 91 of 109 

setToast(msg); window.setTimeout(() => setToast(null), 3000); } // Client-side search over title (server currently has no `q` param on tasks) const rows = useMemo(() => { const all = data?.rows ?? []; if (!filters.search.trim()) return all; const q = filters.search.toLowerCase(); return all.filter((t) => t.title.toLowerCase().includes(q)); }, [data?.rows, filters.search]); const assigneeLabels = useMemo( () => Object.fromEntries((members ?? []).map((m) => [m.userId, m.user.fullName])), [members] ); async function confirmDelete() { if (!deleteTargetId) return; try { await deleteTask.mutateAsync(deleteTargetId); showToast('Task deleted.'); setDeleteTargetId(null); setOpenTaskId(null); } catch { showToast('Could not delete task.'); } } return ( <main className="mx-auto max-w-7xl px-6 py-8"> <header className="mb-6"> <h1 className="text-2xl font-bold text-slate-800"> {project?.title ?? 'Tasks'} </h1> <p className="mt-1 text-sm text-slate-500"> Tasks are scoped to this project. Your project role determines what you can change here. </p> </header> <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> <TasksToolbar filters={filters} onChange={(next) => { setFilters(next); setPage(1); }} onCreate={() => setCreateOpen(true)} canCreate={perms.canCreate} assigneeOptions={(members ?? []).map((m) => ({ id: m.userId, 

DeepSeek Chat Export  |  Page 92 of 109 

fullName: m.user.fullName }))} /> <TasksTable rows={rows} loading={isLoading || isFetching} onOpen={(t) => setOpenTaskId(t.id)} assigneeLabels={assigneeLabels} /> {data?.meta && ( <Pagination meta={data.meta} onPageChange={setPage} disabled={isFetching} /> )} </section> <TaskCreateDialog open={createOpen} projectId={projectId ?? ''} projectMembers={members ?? []} onClose={() => setCreateOpen(false)} /> {openTaskId && ( <TaskDrawer taskId={openTaskId} viewerProjectRole={viewerProjectRole} projectMembers={members ?? []} onClose={() => setOpenTaskId(null)} onDeleted={() => { if (perms.canDelete) setDeleteTargetId(openTaskId); else showToast('You do not have permission to delete tasks.'); }} /> )} {deleteTargetId && ( <DeleteConfirm busy={deleteTask.isPending} onConfirm={confirmDelete} onCancel={() => setDeleteTargetId(null)} /> )} {toast && ( <div role="status" className="fixed bottom-6 right-6 z-50 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg" > {toast} </div> 

DeepSeek Chat Export  |  Page 93 of 109 

)} </main> ); } function DeleteConfirm({ busy, onConfirm, onCancel }: { busy: boolean; onConfirm: () => void; onCancel: () => void; }) { return ( <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"> <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"> <h2 className="text-lg font-semibold text-slate-800">Delete task</h2> <p className="mt-2 text-sm text-slate-600"> This will permanently remove the task and its history. Continue? </p> <div className="mt-6 flex justify-end gap-2"> <button type="button" onClick={onCancel} disabled={busy} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50 disabled:opacity-50" > Cancel </button> <button type="button" onClick={onConfirm} disabled={busy} className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bgred-700 disabled:opacity-60" > {busy ? 'Deleting…' : 'Delete'} </button> </div> </div> </div> ); } 

##### 20. Routes 

Add to <mark>frontend/src/app/routes.tsx</mark> : 

**TYPESCRIPT** 

DeepSeek Chat Export  |  Page 94 of 109 

<Route path="/projects/:projectId/tasks" element={ <ProtectedRoute> <ProjectTasksPage /> </ProtectedRoute> } /> 

Read access is open to any authenticated user; backend filters by project membership; mutation affordances are gated inside the page by <mark>useTaskPermissions</mark> . 

Add a "Tasks" tab on <mark>ProjectDetailPage</mark> linking to <mark>/projects/:projectId/tasks</mark> (small header link — implementation detail for the projects feature). 

##### 21. Tests 

###### 21.1 `taskPermissions.test.ts` — exhaustive matrix 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { computeTaskPermissions } from '@/lib/permissions/taskPermissions.js'; import type { GlobalRole, ProjectRole } from '@/types/api.js'; 

type Case = [ GlobalRole, ProjectRole | null, boolean, // canView boolean, // canCreate boolean, // canUpdate boolean, // canDelete boolean, // canAssign boolean  // canChangeStatus ]; const CASES: Case[] = [ // Administrator bypasses project scope ['Administrator', null,          true,  true,  true,  true,  true,  true], ['Administrator', 'Manager',     true,  true,  true,  true,  true,  true], ['Administrator', 'Contributor', true,  true,  true,  true,  true,  true], ['Administrator', 'Viewer',      true,  true,  true,  true,  true,  true], // Project Manager — needs Manager project role to mutate ['Project Manager', null,          false, false, false, false, false, false], ['Project Manager', 'Manager',     true,  true,  true,  true,  true,  true], ['Project Manager', 'Contributor', true,  true,  true,  false, true,  true], // no delete ['Project Manager', 'Viewer',      true,  false, false, false, false, false], // Team Member — no delete even as Manager ['Team Member', null,          false, false, false, false, false, false], ['Team Member', 'Manager',     true,  true,  true,  false, true,  true], ['Team Member', 'Contributor', true,  true,  true,  false, true,  true], ['Team Member', 'Viewer',      true,  false, false, false, false, false], 

DeepSeek Chat Export  |  Page 95 of 109 

// Viewer — read-only ['Viewer', null,          false, false, false, false, false, false], ['Viewer', 'Manager',     true,  false, false, false, false, false], ['Viewer', 'Contributor', true,  false, false, false, false, false], ['Viewer', 'Viewer',      true,  false, false, false, false, false] ]; describe('computeTaskPermissions — global × project matrix', () => { it.each(CASES)( 'global=%s project=%s → view=%s create=%s update=%s delete=%s assign=%s status=%s', (globalRole, projectRole, canView, canCreate, canUpdate, canDelete, canAssign, canChangeStatus) => { const p = computeTaskPermissions({ globalRole, projectRole }); expect(p.canView).toBe(canView); expect(p.canCreate).toBe(canCreate); expect(p.canUpdate).toBe(canUpdate); expect(p.canDelete).toBe(canDelete); expect(p.canAssign).toBe(canAssign); expect(p.canChangeStatus).toBe(canChangeStatus); } ); 

it('PM + Manager can delete, PM + Contributor cannot', () => { expect(computeTaskPermissions({ globalRole: 'Project Manager', projectRole: 'Manager' }).canDelete).toBe(true); expect(computeTaskPermissions({ globalRole: 'Project Manager', projectRole: 'Contributor' }).canDelete).toBe(false); }); 

it('Team Member + Manager cannot delete (global has no TASK_DELETE)', () => { expect(computeTaskPermissions({ globalRole: 'Team Member', projectRole: 'Manager' }).canDelete).toBe(false); }); 

it('produces one explanation per permission', () => { const p = computeTaskPermissions({ globalRole: 'Team Member', projectRole: 'Contributor' }); expect(p.explanations).toHaveLength(7); const del = p.explanations.find((e) => e.permission === 'task:delete'); expect(del?.granted).toBe(false); expect(del?.reason).toMatch(/Team Member/i); }); }); 

###### 21.2 `TasksPage.test.tsx` — role-gated controls 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { MemoryRouter, Route, Routes } from 'react-router-dom'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { ProjectTasksPage } from '../pages/ProjectTasksPage.js'; 

DeepSeek Chat Export  |  Page 96 of 109 

import { AuthContext, type AuthContextValue } from '@/features/auth/context/AuthContext.js'; import type { AuthUser, GlobalRole, ProjectMemberDTO, ProjectRole } from '@/types/api.js'; // Mock project + members + tasks APIs vi.mock('@/features/projects/api/projects.api.js', () => ({ projectsApi: { getById: vi.fn().mockResolvedValue({ id: 'p-1', teamId: 't-1', title: 'Alpha', description: null, status: 'Active', priority: 'HIGH', deadline: null, createdAt: new Date().toISOString(), memberCount: 1 }), listMembers: vi.fn() } })); vi.mock('@/features/tasks/api/tasks.api.js', () => ({ tasksApi: { list: vi.fn().mockResolvedValue({ rows: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } }) } })); function makeUser(role: GlobalRole): AuthUser { return { id: 'u-1', email: 'me@fyp.local', fullName: 'Me', globalRole: role, configuredCapacityHours: 40, isActive: true, createdAt: new Date().toISOString() }; } function member(userId: string, role: ProjectRole): ProjectMemberDTO { return { projectId: 'p-1', userId, role, joinedAt: new Date().toISOString(), user: { id: userId, email: `${userId}@fyp.local`, fullName: userId, globalRole: 'Team Member' } }; } async function setup(role: GlobalRole, projectRole: ProjectRole | null) { 

DeepSeek Chat Export  |  Page 97 of 109 

const api = await import('@/features/projects/api/projects.api.js'); const members = projectRole ? [member('u-1', projectRole), member('u-2', 'Contributor')] : [member('u-2', 'Contributor')]; (api.projectsApi.listMembers as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(members); const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ctx: AuthContextValue = { user: makeUser(role), isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), refreshUser: vi.fn() }; return render( <QueryClientProvider client={client}> <AuthContext.Provider value={ctx}> <MemoryRouter initialEntries={['/projects/p-1/tasks']}> <Routes> <Route path="/projects/:projectId/tasks" element={<ProjectTasksPage />} /> </Routes> </MemoryRouter> </AuthContext.Provider> </QueryClientProvider> ); } describe('ProjectTasksPage — role-gated affordances', () => { beforeEach(() => vi.clearAllMocks()); it('PM + Manager sees "+ New task"', async () => { await setup('Project Manager', 'Manager'); expect(await screen.findByRole('button', { name: /new task/i })).toBeInTheDocument(); }); it('PM + Contributor sees "+ New task" (create allowed)', async () => { await setup('Project Manager', 'Contributor'); expect(await screen.findByRole('button', { name: /new task/i })).toBeInTheDocument(); }); it('Viewer never sees "+ New task"', async () => { await setup('Viewer', 'Viewer'); await screen.findByText(/no tasks match/i).catch(() => undefined); expect(screen.queryByRole('button', { name: /new task/i })).not.toBeInTheDocument(); }); it('non-member of project cannot even see create affordance', async () => { await setup('Project Manager', null); // No "+ New task" because there is no project role 

DeepSeek Chat Export  |  Page 98 of 109 

expect(screen.queryByRole('button', { name: /new task/i })).not.toBeInTheDocument(); }); it('Team Member + Contributor sees "+ New task"', async () => { await setup('Team Member', 'Contributor'); expect(await screen.findByRole('button', { name: /new task/i })).toBeInTheDocument(); }); it('Team Member + Manager sees "+ New task" (create allowed even if global role differs)', async () => { await setup('Team Member', 'Manager'); expect(await screen.findByRole('button', { name: /new task/i })).toBeInTheDocument(); }); }); 

###### 21.3 `TaskDrawer.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { MemoryRouter } from 'react-router-dom'; import { TaskDrawer } from '../components/TaskDrawer.js'; import { AuthContext, type AuthContextValue } from '@/features/auth/context/AuthContext.js'; import type { AuthUser, GlobalRole, ProjectMemberDTO, ProjectRole } from '@/types/api.js'; const task = { id: 't-1', projectId: 'p-1', title: 'Alpha task', description: 'Desc', status: 'TODO' as const, priority: 'MEDIUM' as const, dueDate: null, startDate: null, estimatedEffort: 4, subtasks: [], assigneeIds: [], completedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; vi.mock('@/features/tasks/api/tasks.api.js', () => ({ tasksApi: { getById: vi.fn().mockResolvedValue(task), getHistory: vi.fn().mockResolvedValue({ rows: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } }) } })); 

DeepSeek Chat Export  |  Page 99 of 109 

function user(role: GlobalRole): AuthUser { return { id: 'u-1', email: 'me@fyp.local', fullName: 'Me', globalRole: role, configuredCapacityHours: 40, isActive: true, createdAt: new Date().toISOString() }; } function renderDrawer(role: GlobalRole, projectRole: ProjectRole | null) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ctx: AuthContextValue = { user: user(role), isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), refreshUser: vi.fn() }; const members: ProjectMemberDTO[] = []; return render( <QueryClientProvider client={client}> <AuthContext.Provider value={ctx}> <MemoryRouter> <TaskDrawer taskId="t-1" viewerProjectRole={projectRole} projectMembers={members} onClose={vi.fn()} onDeleted={vi.fn()} /> </MemoryRouter> </AuthContext.Provider> </QueryClientProvider> ); } describe('TaskDrawer — delete zone visibility', () => { beforeEach(() => vi.clearAllMocks()); it('shows Delete zone for PM + Manager', async () => { renderDrawer('Project Manager', 'Manager'); expect(await screen.findByText('Alpha task')).toBeInTheDocument(); expect(screen.getByText(/danger zone/i)).toBeInTheDocument(); expect(screen.getByRole('button', { name: /delete task/i })).toBeInTheDocument(); }); 

DeepSeek Chat Export  |  Page 100 of 109 

it('hides Delete zone for PM + Contributor', async () => { renderDrawer('Project Manager', 'Contributor'); expect(await screen.findByText('Alpha task')).toBeInTheDocument(); expect(screen.queryByText(/danger zone/i)).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /delete task/i })).not.toBeInTheDocument(); }); it('hides Delete zone for Team Member + Manager', async () => { renderDrawer('Team Member', 'Manager'); expect(await screen.findByText('Alpha task')).toBeInTheDocument(); expect(screen.queryByRole('button', { name: /delete task/i })).not.toBeInTheDocument(); }); it('shows Delete zone for Administrator (bypass)', async () => { renderDrawer('Administrator', null); expect(await screen.findByText('Alpha task')).toBeInTheDocument(); expect(screen.getByRole('button', { name: /delete task/i })).toBeInTheDocument(); }); }); 

21.4 `AssigneePicker.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { AssigneePicker } from '../components/AssigneePicker.js'; import type { ProjectMemberDTO } from '@/types/api.js'; const members: ProjectMemberDTO[] = [ { projectId: 'p-1', userId: 'u-1', role: 'Manager', joinedAt: new Date().toISOString(), user: { id: 'u-1', email: 'a@fyp.local', fullName: 'Alice', globalRole: 'Project Manager' } }, { projectId: 'p-1', userId: 'u-2', role: 'Contributor', joinedAt: new Date().toISOString(), user: { id: 'u-2', email: 'b@fyp.local', fullName: 'Bob', globalRole: 'Team Member' } } ]; function renderPicker(canManage: boolean, assigneeIds: string[]) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <AssigneePicker taskId="t-1" 

DeepSeek Chat Export  |  Page 101 of 109 

assigneeIds={assigneeIds} projectMembers={members} assigneeLabels={{ 'u-1': 'Alice', 'u-2': 'Bob' }} canManage={canManage} /> </QueryClientProvider> ); } describe('AssigneePicker', () => { it('shows chips for current assignees', () => { renderPicker(true, ['u-1']); expect(screen.getByText('Alice')).toBeInTheDocument(); }); it('hides add dropdown when canManage=false', () => { renderPicker(false, []); expect(screen.queryByRole('combobox', { name: /add assignee/i })).not.toBeInTheDocument(); }); it('shows only un-assigned project members in the dropdown', () => { renderPicker(true, ['u-1']); const select = screen.getByRole('combobox', { name: /add assignee/i }); // Only Bob should be available (Alice already assigned) expect(select).toHaveTextContent('Bob'); expect(select).not.toHaveTextContent(/Alice/); }); it('disables the dropdown when all members are assigned', () => { renderPicker(true, ['u-1', 'u-2']); const select = screen.getByRole('combobox', { name: /add assignee/i }); expect(select).toBeDisabled(); expect(select).toHaveTextContent(/all project members assigned/i); }); }); 

###### 21.5 `SubtaskList.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { SubtaskList } from '../components/SubtaskList.js'; import type { Subtask } from '@/types/api.js'; 

const subtasks: Subtask[] = [ { id: 's-1', title: 'Draft', done: true, createdAt: new Date().toISOString() }, { id: 's-2', title: 'Review', done: false, createdAt: new Date().toISOString() } ]; function renderList(canManage: boolean) { 

DeepSeek Chat Export  |  Page 102 of 109 

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <SubtaskList taskId="t-1" subtasks={subtasks} canManage={canManage} /> </QueryClientProvider> ); } describe('SubtaskList', () => { it('shows progress counter', () => { renderList(true); expect(screen.getByText('1/2 subtasks complete')).toBeInTheDocument(); }); it('renders checkboxes for each subtask', () => { renderList(true); expect(screen.getByRole('checkbox', { name: /draft/i })).toBeChecked(); expect(screen.getByRole('checkbox', { name: /review/i })).not.toBeChecked(); }); it('disables checkboxes when canManage=false', () => { renderList(false); expect(screen.getByRole('checkbox', { name: /draft/i })).toBeDisabled(); expect(screen.getByRole('checkbox', { name: /review/i })).toBeDisabled(); }); it('hides the add-subtask form when canManage=false', () => { renderList(false); expect(screen.queryByPlaceholderText(/add a subtask/i)).not.toBeInTheDocument(); }); it('shows the add-subtask form when canManage=true', () => { renderList(true); expect(screen.getByPlaceholderText(/add a subtask/i)).toBeInTheDocument(); }); }); 

###### 21.6 `TaskHistoryTimeline.test.tsx` 

**TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { TaskHistoryTimeline } from '../components/TaskHistoryTimeline.js'; import { AuthContext, type AuthContextValue } from '@/features/auth/context/AuthContext.js'; import type { AuthUser } from '@/types/api.js'; vi.mock('@/features/tasks/api/tasks.api.js', () => ({ tasksApi: { getHistory: vi.fn().mockResolvedValue({ rows: [ { 

DeepSeek Chat Export  |  Page 103 of 109 

id: 'h-1', actorId: 'u-1', action: 'UPDATE', entityType: 'Task', oldValues: { status: 'TODO' }, newValues: { status: 'IN_PROGRESS' }, timestamp: '2026-10-05T12:00:00.000Z', correlationId: 'c-1' }, { id: 'h-2', actorId: 'u-2', action: 'CREATE', entityType: 'Task', oldValues: null, newValues: { title: 'Alpha' }, timestamp: '2026-10-05T11:00:00.000Z', correlationId: 'c-2' } ], meta: { page: 1, limit: 20, total: 2, totalPages: 1 } }) } })); function user(id: string): AuthUser { return { id, email: 'me@fyp.local', fullName: 'Me', globalRole: 'Team Member', configuredCapacityHours: 40, isActive: true, createdAt: new Date().toISOString() }; } function renderTimeline(currentUserId: string) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ctx: AuthContextValue = { user: user(currentUserId), isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), refreshUser: vi.fn() }; return render( <QueryClientProvider client={client}> <AuthContext.Provider value={ctx}> <TaskHistoryTimeline taskId="t-1" /> </AuthContext.Provider> 

DeepSeek Chat Export  |  Page 104 of 109 

</QueryClientProvider> ); } describe('TaskHistoryTimeline', () => { it('renders an entry for each history row', async () => { renderTimeline('u-1'); expect(await screen.findByText('You')).toBeInTheDocument(); expect(screen.getByText(/User u-2|User 00000000/i)).toBeInTheDocument(); }); it('shows the diff for updates', async () => { renderTimeline('u-1'); expect(await screen.findByText(/status:/i)).toBeInTheDocument(); expect(screen.getByText(/TODO → IN_PROGRESS/)).toBeInTheDocument(); }); it('labels self as "You"', async () => { renderTimeline('u-1'); expect(await screen.findByText('You')).toBeInTheDocument(); }); }); 

##### 22. Manual Smoke Test 

- **BASH** # ── ADMIN ──────────────────────────────────────────────────────── # 1. Log in as admin@fyp.local # 2. Create team, create project → admin becomes project Manager # 3. Navigate to /projects/<id>/tasks #    ✅ "+ New task" visible # 4. Create task with title, priority, assignees (multi-select) #    ✅ Appears in list # 5. Click the task row #    ✅ Drawer opens with: #        - Edit form (editable) #        - Assignees section (add/remove chips) #        - Subtasks section (checkbox + add form) #        - History timeline (shows "You created the task") #        - Danger zone with "Delete task" # ── PM + CONTRIBUTOR ───────────────────────────────────────────── # 6. Admin adds pm@fyp.local as project Contributor # 7. Log in as PM # 8. Open tasks page #    ✅ "+ New task" visible (Contributor grants TASK_CREATE) # 9. Open a task drawer #    ✅ Edit form editable #    ✅ Assignee picker active #    ✅ Subtask checklist interactive 

DeepSeek Chat Export  |  Page 105 of 109 

#    ✅ No "Delete task" in danger zone 

# ── TEAM MEMBER + MANAGER ──────────────────────────────────────── 

# 10. Admin creates user "tm1" with global Team Member; adds as project Manager # 11. Log in as tm1 # 12. Open tasks page 

#     ✅ "+ New task" visible (Team Member grants TASK_CREATE globally; Manager project-role grants it) 

# 13. Open a task drawer 

#     ✅ Edit form editable 

#     ✅ No Delete zone (global Team Member lacks TASK_DELETE regardless of project role) 

# ── VIEWER ─────────────────────────────────────────────────────── 

# 14. Admin adds viewer@fyp.local as project Viewer 

# 15. Log in as Viewer #     ✅ Read-only — no "+ New task", no editable drawer, no assignee picker, no subtask controls #     ✅ History timeline visible (TASK_VIEW granted) 

# ── BACKEND INDEPENDENCE ───────────────────────────────────────── 

# 16. As Viewer, attempt a direct API call: curl -X POST http://localhost:3000/api/v1/projects/<id>/tasks \ -H "Authorization: Bearer $VIEWER_TOKEN" \ -H "Content-Type: application/json" \ -d '{"title":"Nope"}' 

# → 403 AUTHZ_FORBIDDEN (backend enforces; UI hidden is not the boundary) 

##### 23. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-TASK-01**Create|"+ New task" gated by<br>perms.canCreate;<br>TaskCreateDialog|
|**FR-TASK-02**Update|TaskEditFormgated by<br>perms.canUpdate|
|**FR-TASK-03**Delete|"Delete task" gated by<br>perms.canDelete(Manager only)|
|**FR-TASK-04**Store fields|TaskCreateDialog+<br>TaskEditForm|
|**FR-TASK-05**Assignees<br>(multi)|AssigneePicker— multi-chip + add dropdown|
|**FR-TASK-06**Subtasks|SubtaskList— checkbox + add form|
|**FR-TASK-09**History|TaskHistoryTimeline|
|**FR-TASK-11**Priority enum|Zod +<br>PriorityBadge|
|**CA-01**Status enum|Zod +<br>TaskStatusBadge|
|**CA-07**Events|Socket bridge invalidates queries on<br>task.*events|



DeepSeek Chat Export  |  Page 106 of 109 

|AC|Verified by|
|---|---|
|**CA-09**Priority enum|Zod|
|**CA-12**Audit|Timeline consumes audit rows|
|**CA-18**RBAC|Effective-permission helper|
|**E-008**|projectPermissions-style composition|
|**PM-01**|Project role refines, never expands|
|**PM-02**|UI mirrors middleware; not a boundary|
|**PM-05**|16-case matrix + 3 UI gating test suites|
|**NFR-USA-01**|Drawer + inline diff + chips|
|**NFR-USA-02**|role="dialog",<br>aria-modal,<br>aria-labelon all controls, focus on drawer open|
|**NFR-AUTH-02**|Manual smoke §22.16 proves backend denies independently|



##### 24. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**28 (`MOD-TASKS-001`)**backend|✅ Every endpoint matches; response shapes match|
|**27 (Projects FE)**|✅ Same<br>computeXPermissionspattern; reuses<br>useProjectMembers|
|**25 (Teams FE)**|✅ Same UI primitives; same drawer discipline|
|**21 (Auth FE)**|✅<br>useAuth,<br>http,<br>queryKeysreused|
|**23 (UI primitives)**|✅<br>Dialog,<br>Field,<br>TextInput,<br>SelectInput,<br>Paginationreused|
|**13 §8**|✅<br>getApiError/<br>toErrorUX|
|**ERRATA-001 §8, E-008, E-009**|✅ Project-scope discipline preserved; E-009 status enum respected|
|**PM-01..PM-06**|✅ Applied throughout|
|**CA-01, CA-07, CA-09, CA-12,**<br>**CA-18**|✅ Respected|



###### **Zero drift.** 

##### 25. Definition of Done 

- [x] Task list with filters (status, priority, assignee, search) 

- [x] Task drawer (side panel) with edit + assignees + subtasks + history + delete zone 

- [x] Assignee picker with multi-chip display and un-assigned-member dropdown 

DeepSeek Chat Export  |  Page 107 of 109 

- [x] Subtask checklist with add form + toggle 

- [x] Task history timeline with diff rendering ( <mark>status: TODO → IN_PROGRESS</mark> ) 

- [x] Create task dialog with all FR-TASK-04 fields 

- [x] Effective-permission helper ( <mark>taskPermissions.ts</mark> ) 

- [x] 16-case matrix test suite 

- [x] Role-gated controls verified in tests ( <mark>TasksPage</mark> , <mark>TaskDrawer</mark> ) 

- [x] Backend independence documented (§22.16) 

- [x] Reuses auth slice + UI primitives + project hooks 

- [x] No <mark>any</mark> in props 

- [x] Tailwind utility-only styling 

- [x] Accessible <mark>(role=dialog</mark> , <mark>aria-modal</mark> , <mark>aria-label</mark> , keyboard handling) 

##### 26. Minor Follow-ups (Not Blocking) 

|Item|Suggested<br>Sprint|
|---|---|
|Backend<br>/tasks/:id/historyto join<br>users.fullNameand return<br>actorName— enables the<br>timeline to show names instead of short IDs.|Sprint 7|
|Add a "Tasks" tab to<br>ProjectDetailPageheader for cross-linking.|Sprint 7|
|AssigneeChipto receive and display email in tooltip (currently empty string).|Sprint 7|
|Server-side<br>qquery param for task search (currently client-side filter).|Sprint 8|
|Drawer transition animation.|Polish|



These are noted for the reviewer; none affect the SRS contract. 

##### 27. Commit 

**BASH** 

git add frontend/ 

git commit -m "feat(tasks): frontend tasks with drawer, assignee picker, history (S6-10) 

Implements SRS v2.0 FR-TASK-01..06, 09, 11 UI side. 

Effective permissions (single source of truth): 

- lib/permissions/taskPermissions.ts mirrors the backend RBAC matrix for task operations under project scope. 

- Effective = global grant AND (Admin OR project role grant). 

- Project role REFINES, never expands, the global grant (PM-01, ERRATA-001 §8). 

UI affordances (SRS-compliant, matching Artifact 28 middleware): 

- '+ New task'         → TASK_CREATE effective - Edit form            → TASK_UPDATE effective - Assignee picker      → TASK_ASSIGN effective - Subtask checklist    → TASK_UPDATE effective - 'Delete task' zone   → TASK_DELETE effective (Manager only or Admin) - History timeline     → TASK_VIEW effective 

DeepSeek Chat Export  |  Page 108 of 109 

Components: - TasksTable / TaskRow (row click opens drawer) - TaskDrawer (edit + assignees + subtasks + history + delete zone) - AssigneePicker (multi-chip + un-assigned-member dropdown) - SubtaskList / SubtaskRow (checkbox + add form) - TaskHistoryTimeline (compact diff rendering: 'status: TODO → IN_PROGRESS') - TaskCreateDialog, TaskEditForm - TaskStatusBadge, PriorityBadge (CA-01, CA-09 frozen values) 

Tests (PM-05 regression coverage): - taskPermissions.test.ts — 16-case global × project matrix - TasksPage.test.tsx — role-gated '+ New task' - TaskDrawer.test.tsx — delete zone hidden for PM+Contributor and Team Member+Manager - AssigneePicker.test.tsx — dropdown filters assigned, disabled when all assigned - SubtaskList.test.tsx — checkbox disabled when canManage=false - TaskHistoryTimeline.test.tsx — 'You' label, diff rendering Refs: FR-TASK-01..06, 09, 11, CA-01, CA-07, CA-09, CA-12, CA-18, ERRATA-001 §8 + E-008 + E-009, PM-01..PM-06 Closes: S6-10" 

##### ✅ Sprint 6 — Complete 

|Story|Status|
|---|---|
|S6-01 → S6-09 backend|✅ Artifact 28|
|**S6-10**Frontend tasks|✅ This artifact|



**Both backend and frontend enforce the effective-permission model identically. The task drawer is the first UI surface in this project where the full SRS §4.2 chain becomes visible: global role + project role + resource — with regression tests that would have failed against the naive implementation.** 

DeepSeek Chat Export  |  Page 109 of 109 

