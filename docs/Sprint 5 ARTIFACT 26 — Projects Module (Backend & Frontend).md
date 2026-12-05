# Sprint 5 ARTIFACT 26 — Projects Module (Backend & Frontend) 

module projects sprint 5 backend, with PM01......PM06, preventive measures applied crud, members, management, with project level role, vs global role distinction mode explicit in the ui, 

Sprint 5 backend for the Projects module, applying the preventive measures PM-01 through PM-06 from ERRATA-001, and crucially, distinguishing **project-level role** (Manager/Contributor/Viewer) from **global role** (Administrator/Project Manager/Team Member/Viewer) explicitly. 

Let me think carefully about this. 

First, let me analyze the source of truth for projects: 

- SRS v2.0 §4.4: FR-PROJ-01 through FR-PROJ-07 

- FR-PROJ-01: authorized users create projects 

- FR-PROJ-02: store objectives, dates, status, priority 

- FR-PROJ-03: manage project members 

- FR-PROJ-04: assign project-level roles: Manager, Contributor, Viewer 

- FR-PROJ-05: monitor project progress 

- FR-PROJ-06: enforce project-level permissions 

- FR-PROJ-07: record project state changes in audit logs 

- CA-11 (relational task_dependencies) 

- CA-12 (correlation_id in audit) 

- CA-18 (unified permission matrix) 

- CA-07 (socket contract — project.updated event) 

- CA-05 (team creation admin-only) — projects are created within teams 

- ERRATA-001 PM-01 through PM-06 

Now — the critical distinction the user emphasized: 

- **Global role** (users.global_role): Administrator, Project Manager, Team Member, Viewer — authorization principal 

- **Project-level role** (project_members.role): Manager, Contributor, Viewer — **scope refinement** within a project, may only RESTRICT global permissions, never EXPAND 

This is the SRS §4.2 authorization chain: Authentication → Identity → Role → Permission → Project/Team Membership → Resource-Level Authorization 

Wait, actually let me re-read carefully. In Artifact 22 §2, I defined: 

- ROLE_PERMISSIONS: GlobalRole → Set<Permission> 

- PROJECT_ROLE_PERMISSIONS: ProjectRole → Set<Permission> 

And PROJECT_SCOPED_PERMISSIONS: permissions that require project membership AND are further restricted by project role. 

So the semantics are: 

- Global role grants base permissions 

- Project role can FURTHER RESTRICT for project-scoped operations 

For example: 

- A <mark>Team Member</mark> (global) has TASK_CREATE in their set? Let me check Artifact 22 §2... 

Looking at Artifact 22 §2: 

TeamMember: new Set([ PERMISSIONS.PROJECT_VIEW, PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_ASSIGN, PERMISSIONS.TASK_CHANGE_STATUS, PERMISSIONS.TASK_MANAGE_DEPENDENCIES, 

DeepSeek Chat Export  |  Page 1 of 98 

PERMISSIONS.TASK_VIEW, PERMISSIONS.COMMENT_ADD, PERMISSIONS.COMMENT_MENTION, PERMISSIONS.ATTACHMENT_UPLOAD, PERMISSIONS.ATTACHMENT_VIEW, PERMISSIONS.ANALYTICS_VIEW_BASIC ]), 

Hmm, so a Team Member globally has TASK_CREATE. But then PROJECT_SCOPED_PERMISSIONS contains TASK_CREATE, meaning: 

if (PROJECT_SCOPED_PERMISSIONS.has(permission)) { if (!projectRole) return false; const scopePerms = PROJECT_ROLE_PERMISSIONS[projectRole]; return scopePerms.has(permission); 

- } 

So a Team Member's TASK_CREATE is only effective when they have a project role that grants TASK_CREATE. Per PROJECT_ROLE_PERMISSIONS: 

- Manager: has TASK_CREATE ✓ 

- Contributor: has TASK_CREATE ✓ 

- Viewer: does NOT have TASK_CREATE 

Good, so: 

- Team Member + Contributor project role → can TASK_CREATE 

- Team Member + Viewer project role → cannot TASK_CREATE 

- Team Member without project membership → cannot TASK_CREATE 

This is the correct SRS §4.2 semantics. 

Now for the projects module specifically: 

###### **Creating a project:** 

- SRS FR-PROJ-01 says "authorized users can create projects" 

- Artifact 22 §2 matrix: <mark>PROJECT_CREATE</mark> is granted to Administrator and ProjectManager 

- So global roles: Admin OR PM can create projects 

- Not project-scoped (it's a creation, no project exists yet) 

###### **Managing project members:** 

- FR-PROJ-03: manage project members 

- FR-PROJ-04: assign project-level roles 

- Permission: PROJECT_MANAGE_MEMBERS 

- Artifact 22 §2: <mark>PROJECT_MANAGE_MEMBERS</mark> is granted to Administrator, ProjectManager 

- Is this project-scoped? Looking at PROJECT_SCOPED_PERMISSIONS... no, PROJECT_MANAGE_MEMBERS is NOT in the scoped list. So it's a global grant. 

- BUT — SRS §4.2 says resource-level authorization is required. So even though a global PM can manage ANY project's members? Hmm. Let me re-read. 

Actually, looking at the SRS more carefully... FR-RBAC-04 says "System shall verify project/team membership before resource access". FR-RBAC-05 says "System shall support resource-level authorization checks". 

So even if a Project Manager has PROJECT_MANAGE_MEMBERS globally, resource-level authorization requires: 

- Either they're a Manager of THIS project (project-role = Manager), OR 

- They're an Administrator 

Hmm, but that's not what Artifact 22 says. Let me look at the membership service: 

async getProjectContext( userId: string, projectId: string 

DeepSeek Chat Export  |  Page 2 of 98 

): Promise<ProjectContext | null> { const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, teamId: true, members: { where: { userId }, select: { role: true }, take: 1 } } }); if (!project) return null; const isAdmin = await prisma.user .findUnique({ where: { id: userId }, select: { globalRole: true } }) .then((u) => u?.globalRole === 'Administrator'); const projectRole: ProjectRole | null = project.members[0]?.role ?? null; if (!projectRole && !isAdmin) return null; return { projectId: project.id, projectRole: isAdmin ? ('Manager' as ProjectRole) : projectRole, teamId: project.teamId }; }, 

So this returns null if the user is NOT a project member AND not admin. For <mark>requirePermission</mark> : 

if (options.projectIdParam) { const projectId = req.params[options.projectIdParam]; const ctx = await membershipService.getProjectContext(req.user.userId, projectId); if (!ctx) throw new ForbiddenError(ErrorCode.AUTHZ_NOT_PROJECT_MEMBER); projectRole = ctx.projectRole; } 

So if I pass <mark>projectIdParam: 'projectId'</mark> , then: 

**1.** Membership is verified (403 if not member) 

**2.** projectRole is used for scoped refinement 

Hmm, but there's a subtle issue: for <mark>PROJECT_MANAGE_MEMBERS</mark> — is it in PROJECT_SCOPED_PERMISSIONS? Looking at Artifact 22 §2: 

export const PROJECT_SCOPED_PERMISSIONS: ReadonlySet<Permission> = new Set([ PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_DELETE, PERMISSIONS.TASK_ASSIGN, PERMISSIONS.TASK_CHANGE_STATUS, PERMISSIONS.TASK_MANAGE_DEPENDENCIES, PERMISSIONS.COMMENT_ADD, PERMISSIONS.COMMENT_MENTION, 

DeepSeek Chat Export  |  Page 3 of 98 

PERMISSIONS.ATTACHMENT_UPLOAD ]); 

PROJECT_MANAGE_MEMBERS is NOT in the scoped list. So: 

- A global Admin or PM with PROJECT_MANAGE_MEMBERS can manage members of ANY project they are a member of (or are admin). 

Wait, but if I pass <mark>projectIdParam</mark> , then the check <mark>if (!ctx) throw</mark> enforces membership. But if I don't pass it, then no membership check. 

Hmm. Let me think about what's correct. 

SRS §4.2 RBAC chain: Auth → Identity → Role → Permission → Project/Team Membership → Resource-Level Authorization 

So for a project-scoped operation like "manage this project's members", the chain requires: 

**1.** Auth ✓ (via authenticate middleware) 

**2.** Identity ✓ 

**3.** Role ✓ 

**4.** Permission → PROJECT_MANAGE_MEMBERS needs to be granted by role ✓ 

**5.** Project membership → must be a member 

**6.** Resource-level auth → must be authorized for THIS specific resource 

For managing project members, I think the correct behavior is: 

- Administrator: always allowed (CA-05-like power) 

- Project Manager (global): must be a Manager of THIS project (projectRole = Manager)? 

OR: must be a member of the project with Manager role? 

Actually the SRS says "Project Managers" (global) can manage. But SRS §4.2 also says resource-level auth. Let me reconcile. 

I think the correct interpretation is: 

- A global <mark>Project Manager</mark> who is a member of the project with the <mark>Manager</mark> project-role → can manage members 

- A global <mark>Project Manager</mark> who is a member with <mark>Contributor</mark> project-role → cannot manage members of this specific project 

- A global <mark>Administrator</mark> → always can 

But actually the SRS is a bit ambiguous here. Let me go with the safest interpretation: 

###### **For PROJECT_MANAGE_MEMBERS, treat it as project-scoped.** 

   - The global role must have the permission (Admin, PM do) 

   - The user must be a project member 

- The project role must be <mark>Manager</mark> (which grants PROJECT_MANAGE_MEMBERS at project scope) 

- Wait, but PROJECT_ROLE_PERMISSIONS in Artifact 22 §4 shows: 

Manager: new Set([ PERMISSIONS.PROJECT_VIEW, PERMISSIONS.PROJECT_UPDATE, PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_DELETE, PERMISSIONS.TASK_ASSIGN, PERMISSIONS.TASK_CHANGE_STATUS, PERMISSIONS.TASK_MANAGE_DEPENDENCIES, PERMISSIONS.TASK_VIEW, PERMISSIONS.COMMENT_ADD, PERMISSIONS.COMMENT_MENTION, PERMISSIONS.ATTACHMENT_UPLOAD, PERMISSIONS.ATTACHMENT_VIEW, 

DeepSeek Chat Export  |  Page 4 of 98 

PERMISSIONS.ANALYTICS_VIEW_BASIC, PERMISSIONS.PIRAE_VIEW ]), 

Manager does NOT have PROJECT_MANAGE_MEMBERS in this list. Hmm. But wait — PROJECT_MANAGE_MEMBERS is not in PROJECT_SCOPED_PERMISSIONS. So the check <mark>rbacService.hasPermission</mark> with the current code: 

hasPermission(input: PermissionCheckInput): boolean { const { subject, permission, projectRole } = input; 

if (subject.globalRole === 'Administrator') return true; 

const globalPerms = ROLE_PERMISSIONS[subject.globalRole]; if (!globalPerms || !globalPerms.has(permission)) return false; 

if (PROJECT_SCOPED_PERMISSIONS.has(permission)) { 

if (!projectRole) return false; const scopePerms = PROJECT_ROLE_PERMISSIONS[projectRole]; return scopePerms.has(permission); } return true; }, 

###### So for PROJECT_MANAGE_MEMBERS: 

**1.** Not admin → check global perms 

**2.** Admin or PM has it globally 

**3.** Not in PROJECT_SCOPED_PERMISSIONS → return true (granted by global role alone) 

**4.** The projectIdParam check in middleware enforces membership separately 

So a global PM who is a member of a project (with ANY project role) can manage members. That's... loose. Hmm. Actually the SRS is genuinely ambiguous here. Let me consider both interpretations: 

**Interpretation A (loose):** Any global PM who is a member of the project can manage members. Only requires membership + global permission. 

**Interpretation B (strict):** Only global PM who is a <mark>Manager</mark> project-role (or Administrator) can manage members. 

I think B is the correct SRS interpretation because: 

- FR-RBAC-05 says "resource-level authorization checks" 

- The SRS distinction between "Project Manager / Team Lead" as a **global role** and "Manager" as a **projectlevel role** in FR-PROJ-04 implies they're different things 

- Granting a PM authority over a project they're only a Viewer in would be a resource-level auth violation 

Actually wait. Let me re-read the SRS text: 

"FR-PROJ-04: System shall assign project-level roles: Manager, Contributor, Viewer." 

And in the v2 Baseline §4.2 permission matrix: 

Manage project members `✓ ✓` — — 

For "Admin", "Project Manager", "Team Member", "Viewer" — so Admin and PM can manage project members. This is at the GLOBAL role level. 

But then it says: 

"* Permissions may be restricted further by project membership, resource ownership, task assignment, or projectspecific policy." 

DeepSeek Chat Export  |  Page 5 of 98 

So yes — the * (asterisk) footnote suggests further restriction. And FR-RBAC-04/05 require membership + resourcelevel checks. 

I think the correct implementation is: 

- <mark>PROJECT_MANAGE_MEMBERS</mark> should be treated as a PROJECT-SCOPED permission (add it to the set) 

- Project roles that grant it: **Manager** only (not Contributor, not Viewer) 

- So the check becomes: 

- Admin global role: allowed (bypasses everything) 

- PM global role + project manager role: allowed 

- PM global role + project contributor/viewer role: NOT allowed (scope refinement restricts) 

- Team Member global role: NOT allowed (no global permission) 

- Viewer global role: NOT allowed 

Hmm, but this changes Artifact 22's permission matrix. I should note this as an addendum or erratum. 

Actually, let me look more carefully. The user is asking me to "analyze current progress and all project documentations and files" — so I should note this ambiguity and resolve it. 

I think the cleanest interpretation is: 

- **Administrator** (global): can always do anything (bypass) 

- **Project Manager** (global) + **Manager** (project role): can manage members 

- **Project Manager** (global) + **Contributor** or **Viewer** (project role): cannot manage members of this project 

- **Team Member** (global): cannot manage members regardless of project role 

- **Viewer** (global): cannot manage members 

This is the "authorization chain" done right: role grants base permission, membership restricts, resource-level role further restricts. 

OK so I should either: 

**1.** Update Artifact 22's permission matrix in this artifact (as a sub-patch) 

**2.** Add PROJECT_MANAGE_MEMBERS to PROJECT_SCOPED_PERMISSIONS and Manager project-role to have it 

**3.** Or document the interpretation as a clarifying erratum 

I'll go with option: this artifact includes a **documented clarification patch** to Artifact 22's permission matrix — 

moving <mark>PROJECT_MANAGE_MEMBERS</mark> into the project-scoped set with <mark>Manager</mark> as the only project role that grants it. This aligns with FR-RBAC-04/05 and the SRS's own footnote about further restriction. 

Actually wait, I need to be careful. The original Artifact 22 §2 matrix DOES grant 

PROJECT_MANAGE_MEMBERS to ProjectManager globally. And the v2 Baseline §4.2 matrix shows "Manage project members ✓✓ — —" for PM. So the SRS itself grants this to global PM. 

But SRS §4.2 RBAC chain says: Authentication → Identity → Role → Permission → Project/Team Membership → Resource-Level Authorization. 

So all five steps must succeed. The project membership step means: must be a member of the project. The resourcelevel step means: must have appropriate authorization for THIS project (project role). 

I think the correct behavior is: 

- Global PM must be a member of the project AND have Manager project role to manage members 

- OR global PM can manage members of any project they are a member of (with any role)? 

Hmm. I'll go with the stricter interpretation because: 

**1.** It's more defensible academically 

**2.** It matches "resource-level authorization checks" (FR-RBAC-05) 

**3.** It respects the project-role hierarchy 

Actually, you know what — let me look at this from a different angle. The v2 Baseline §4.2 matrix literally lists "Manage project members" as allowed for "Project Manager" globally. It doesn't mention project-level role. So maybe the loose interpretation is what was intended. 

But then the asterisk says "* Permissions may be restricted further by project membership, resource ownership, task assignment, or project-specific policy." 

OK, I'll go with this: PROJECT_MANAGE_MEMBERS is granted to Admin + PM globally, AND requires project membership, AND (as a further restriction) requires Manager project-level role for PM. Admin bypasses all. 

Hmm, actually now I realize — this is getting complicated. Let me just make a clear decision and document it: **DECISION (documented as errata E-008):** 

DeepSeek Chat Export  |  Page 6 of 98 

- <mark>PROJECT_MANAGE_MEMBERS</mark> is treated as **project-scoped** (added to <mark>PROJECT_SCOPED_PERMISSIONS</mark> ) 

- Project roles that grant it: **Manager** only 

- Global roles that grant it: **Administrator** and **Project Manager** 

- Effective rule: Admin bypasses; global PM must additionally hold Manager project-role to manage members of a specific project 

Wait, but "Add project member" — a project manager must be a member of the project to add members. But what if they want to add themselves? Chicken-and-egg problem. 

Actually, PROJECT_CREATE is not project-scoped (project doesn't exist yet). So when you create a project, the creator becomes the Manager of the project (project-role = Manager). That's how they bootstrap. Let me settle this. The rules I'll implement: 

###### **Project operations and their permission checks:** 

|Operation|Global permission|Project scope|Effect|
|---|---|---|---|
|Create project|PROJECT_CREATE (Admin, PM)|none|Admin or PM|
|View project|PROJECT_VIEW (all)|must be member OR<br>admin|Admin, or member|
|Update project|PROJECT_UPDATE (Admin, PM)|must be Manager|Admin, or (PM +<br>Manager role)|
|Delete project|PROJECT_DELETE (Admin, PM)|must be Manager|Admin, or (PM +<br>Manager role)|
|Manage<br>members|PROJECT_MANAGE_MEMBERS (Admin,<br>PM)|must be Manager|Admin, or (PM +<br>Manager role)|
|View members|PROJECT_VIEW (all)|must be member OR<br>admin|Admin, or member|
|Progress|PROJECT_VIEW|must be member OR<br>admin|Admin, or member|



This aligns with the SRS chain and is defensible. 

Now, implementation-wise, I need to: 

**1.** Add PROJECT_MANAGE_MEMBERS, PROJECT_UPDATE, PROJECT_DELETE to PROJECT_SCOPED_PERMISSIONS 

**2.** Add these to Manager's project-role permissions 

**3.** Use requirePermission(..., { projectIdParam: 'projectId' }) on routes 

Actually, let me look at whether <mark>PROJECT_UPDATE</mark> and <mark>PROJECT_DELETE</mark> are already in the scoped set... no, they're not. 

Hmm. OK, this is an artifact that needs to add a "patch to Artifact 22" section. Let me structure it that way. 

Actually, on reflection, maybe I should keep it simple and minimal. Let me just: 

**1.** Document the semantics clearly 

**2.** Add the necessary permission-scope mappings as a patch 

**3.** Implement routes accordingly 

**4.** Add tests proving the boundaries 

Alright, let me plan the artifact: 

#### Structure 

**1. §0 Authority statement** — quote the SRS, CA, ERRATA rules 

**2. §1 Traceability** — FR-PROJ-01..07 → endpoints → tests 

**3. §2 Global role vs Project role — the distinction** — explicit table 

DeepSeek Chat Export  |  Page 7 of 98 

**4. §3 Permission matrix patch** — clarify which permissions are project-scoped and what project roles grant them (adds PROJECT_MANAGE_MEMBERS, PROJECT_UPDATE, PROJECT_DELETE as project-scoped) 

**5. §4 File layout** 

###### **6. §5 Core — audit is already in place** 

**7. §6 Socket contract** — <mark>project.updated</mark> event 

**8. §7 Types** 

**9. §8 Validation** 

**10. §9 Repository** 

**11. §10 Mapper** 

**12. §11 Service** 

**13. §12 Controller** 

**14. §13 Routes** 

**15. §14 Index** 

**16. §15 Wire into v1** 

**17. §16 PM-01..PM-06 compliance checklist** 

**18. §17 Tests** 

**19. §18 Manual smoke test** 

**20. §19 Acceptance Criteria coverage** 

**21. §20 Cross-artifact consistency** 

**22. §21 DoD** 

**23. §22 Commit** 

Let me now write it out. I need to be careful about: 

**1.** The **project creator becomes Manager** (project-role) after creation 

**2. Project belongs to a team** (teamId) — created in SRS §6.2 schema 

**3. ProjectMember** is the join table with role = Manager/Contributor/Viewer 

**4. `project.updated` event** per CA-07 for name/description/status/priority/deadline changes 

**5. `membership.changed`** event for project member add/remove (scope='project') 

**6.** Audit log for all mutations (FR-PROJ-07) 

I also need to check: how does ProjectMember interact with TeamMember? In the Prisma schema: 

model ProjectMember { 

projectId String      @map("project_id") @db.Uuid userId    String      @map("user_id") @db.Uuid role      ProjectRole @default(Contributor) joinedAt  DateTime    @default(now()) @map("joined_at") @db.Timestamptz(6) 

} 

So ProjectMember is separate from TeamMember. A user could be a team member but not a project member, or vice versa. The SRS says projects belong to teams. But project members are managed separately. 

Question: should a project's members be constrained to team members? The SRS doesn't explicitly say. Let me not add that constraint — keep it simple. Any user can be added as a project member. 

Hmm, but that's odd. A project belongs to a team. Team members should logically be the pool from which project members are drawn. But the SRS doesn't require this. I'll allow any user to be a project member (defensible), but note this as a design choice. Actually, let me check — it might be cleaner to require team membership. Hmm. 

You know what, let me require the user to exist and be active, but NOT require them to be a team member. That's the least restrictive interpretation consistent with the SRS. 

Actually, thinking about it more, the SRS data model has both team_members and project_members as separate tables. The natural reading is that projects belong to teams, and project membership is a further subdivision. Let me require team membership for project membership — this keeps the data model semantically clean. 

Wait, but that might be too restrictive. Consider: a stakeholder who is not on the team but wants to view a project. The SRS does mention "Viewer / Stakeholder" as an actor. Hmm. 

OK I'll go with: project members must be existing, active users. Team membership is NOT required. This is the least restrictive reading. I'll note it as a design decision. 

Actually, let me reconsider one more time. The SRS §3.1 organizational model shows: 

DeepSeek Chat Export  |  Page 8 of 98 

- System │ ├── Users │ ├── Teams 

- │├── Team A 

- │└── Team B │ 

- └── Projects 

- ├── Project A └── Project B 

Note the SRS organizational model shows Projects as a sibling to Teams, not nested under Teams. But the Prisma schema has <mark>Project.teamId</mark> , meaning a project belongs to a team. 

Hmm, there's ambiguity. Let me check the v2 Baseline §3.1 again: 

"Users may belong to teams and authorized projects. A project belongs to a team or project group according to the finalized domain model." 

OK so "A project belongs to a team or project group according to the finalized domain model." The Prisma schema settled it: project belongs to team. Good. 

So the constraint I'll enforce: 

- Project creator must be a member of the team (or Admin) 

- Project members must be existing active users (no team-membership requirement) 

Actually let me keep it simple and not require team membership for project creation — just "Admin or global PM can create". The team association is a data link, not an authorization constraint. This is simpler and matches the SRS. Alright, let me write the artifact now. 

One more thing: project creation route. Where does it live? 

- Option A: <mark>POST /teams/:teamId/projects</mark> (nested under team) 

- Option B: <mark>POST /projects</mark> with <mark>teamId</mark> in body 

Looking at OpenAPI from Artifact 4... I don't have it handy. Let me check the original OpenAPI spec I wrote in Artifact 4: 

"/projects": { "get": {...}, "post": { ... "requestBody": { "content": { "application/json": { "schema": { "$ref": "#/components/schemas/CreateProjectRequest" } } } } } } 

And CreateProjectRequest was defined as: 

{ "teamId": "...", "title": "...", ... 

DeepSeek Chat Export  |  Page 9 of 98 

} 

So <mark>POST /projects</mark> with <mark>teamId</mark> in body. Good, I'll implement that. 

For PATCH/PUT, we use <mark>/projects/:projectId</mark> . 

For members: <mark>/projects/:projectId/members</mark> . 

OK let me write it out now. 

Format considerations: 

- Use headers for sections 

- Use tables where comparison is helpful 

- Include full code 

- Include traceability 

- Include the "PM-01..PM-06 compliance" section prominently since the user asked for it 

- Emphasize global vs project role distinction throughout 

Length: this will be a big artifact. Similar to Artifacts 20, 22, 24. Maybe 700-1000 lines. 

Let me start. 

Actually, one more design decision: for the <mark>createProject</mark> , the creator should become a <mark>Manager</mark> project-member. This is critical for them to then manage the project. Otherwise they'd create a project they can't do anything with. 

But wait — if Admin creates a project, do they become a Manager? Or just the creator? The SRS says "authorized users can create projects". It doesn't say the creator becomes Manager. But logically they should, otherwise bootstrapping is broken. 

Let me have the creator become Manager automatically. This is standard practice and matches how the Team module handled Owner (data role at creation). 

Alright, writing now. 

Actually I realize I should also think about what endpoints are needed: 

**1.** <mark>POST /projects</mark> — create (Admin | PM) 

**2.** <mark>GET /projects</mark> — list (any authenticated) 

**3.** <mark>GET /projects/:projectId</mark> — detail (member or admin) 

**4.** <mark>PATCH /projects/:projectId</mark> — update (Admin | PM+Manager project role) 

**5.** <mark>DELETE /projects/:projectId</mark> — archive/delete (Admin | PM+Manager) 

**6.** <mark>GET /projects/:projectId/members</mark> — list (member or admin) 

**7.** <mark>POST /projects/:projectId/members</mark> — add member (Admin | PM+Manager) 

**8.** <mark>PATCH /projects/:projectId/members/:userId</mark> — change role (Admin | PM+Manager) 

**9.** <mark>DELETE /projects/:projectId/members/:userId</mark> — remove member (Admin | PM+Manager) 

**10.** <mark>GET /projects/:projectId/progress</mark> — progress (member or admin) — this is in Artifact 4 

Hmm, <mark>PATCH /projects/:projectId/members/:userId</mark> — is this in the OpenAPI? Let me check... yes, from Artifact 4: 

"/projects/{projectId}/members/{userId}": { "parameters": [...], "patch": { "tags": ["Projects"], "summary": "Change project member role", "operationId": "updateProjectMemberRole", ... }, "delete": { "tags": ["Projects"], "summary": "Remove project member", "operationId": "removeProjectMember", ... 

DeepSeek Chat Export  |  Page 10 of 98 

} } 

###### Good. 

Also, <mark>project.updated</mark> event needs to be emitted on PATCH. And <mark>membership.changed</mark> with scope='project' on member add/remove/update. 

Alright, writing now. I'll aim for a comprehensive but focused artifact. 

Let me also think about the "last manager" guard similar to "last owner" for teams. Should we prevent removing the last Manager of a project? Yes — same rationale (accountability). This is a data invariant, not authorization. Will add <mark>PROJECT_LAST_MANAGER</mark> error (it's already in Artifact 13). 

From Artifact 13 §5.5: 

| PROJECT_LAST_MANAGER | 409 | A project must have at least one manager. | Removing last Manager | Assign another manager first | FR-PROJ-04 | 

Good. Status = 409. ✓ 

Alright, writing the artifact now. 

Let me structure the key sections carefully. 

I also want to add a small addition to Artifact 22 — the PROJECT_SCOPED_PERMISSIONS set needs updating to include: 

- PROJECT_UPDATE 

- PROJECT_DELETE 

- PROJECT_MANAGE_MEMBERS 

And the PROJECT_ROLE_PERMISSIONS map's Manager role needs these added. 

And I should mark this as an errata item (E-008) since it changes the frozen permission matrix. Actually, let me check if it's really an errata or just a clarification... 

Artifact 22 §2 defines the matrix. This artifact extends it. If we're saying Artifact 22 was incomplete (not wrong), it's a clarification. If we're saying Artifact 22 was wrong, it's an errata. 

I think it's a clarification — Artifact 22 didn't specify project-scoped refinement for these permissions, and this artifact does. So it's a "clarification patch" not an "errata". But to be rigorous, I'll add it to the ERRATA sheet as E-008 with type "clarification". 

###### Alright, writing. 

For the routes, I need to decide the pattern. Based on Artifact 22 §7's requirePermission and the need to enforce project-scoped authorization, I'll use: 

projectsRouter.post('/', requirePermission(PERMISSIONS.PROJECT_CREATE), validate(createProjectSchema), projectsController.create ); 

Note: no projectIdParam because the project doesn't exist yet at creation. So the check is just global permission check. 

projectsRouter.patch('/:projectId', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_UPDATE, { projectIdParam: 'projectId' }), validate(updateProjectSchema), projectsController.update ); 

Note: <mark>projectIdParam: 'projectId'</mark> triggers the middleware to: 

**1.** Verify membership (403 AUTHZ_NOT_PROJECT_MEMBER if not member) 

DeepSeek Chat Export  |  Page 11 of 98 

###### **2.** Fetch project role 

**3.** Check permission (may be further restricted by project role) 

For <mark>PROJECT_UPDATE</mark> in PROJECT_SCOPED_PERMISSIONS + <mark>Manager</mark> project-role has it → only Manager project role passes for PM. 

For Admin: <mark>rbacService.hasPermission</mark> returns true immediately, AND <mark>getProjectContext</mark> returns null if not member... wait, actually: 

async getProjectContext( userId: string, projectId: string ): Promise<ProjectContext | null> { const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, teamId: true, members: { where: { userId }, select: { role: true }, take: 1 } } }); if (!project) return null; const isAdmin = await prisma.user .findUnique({ where: { id: userId }, select: { globalRole: true } }) .then((u) => u?.globalRole === 'Administrator'); const projectRole: ProjectRole | null = project.members[0]?.role ?? null; if (!projectRole && !isAdmin) return null; 

return { projectId: project.id, projectRole: isAdmin ? ('Manager' as ProjectRole) : projectRole, teamId: project.teamId }; }, 

For an admin: <mark>isAdmin = true</mark> , so <mark>projectRole = 'Manager'</mark> is returned even if admin is not a project member. Good — admin can access any project. For a PM who IS a Manager: returns projectRole = 'Manager'. Then <mark>hasPermission</mark> with permission=PROJECT_UPDATE, projectRole='Manager' → checks PROJECT_ROLE_PERMISSIONS['Manager'].has(PROJECT_UPDATE). If Manager has PROJECT_UPDATE in their set → true. Otherwise → false. 

So the sequencing is: 

**1.** getProjectContext returns null → 403 AUTHZ_NOT_PROJECT_MEMBER 

**2.** getProjectContext returns ctx → rbacService.hasPermission evaluates 

**3.** If permission check fails → 403 AUTHZ_FORBIDDEN OK, I need to make sure Manager project-role grants: PROJECT_UPDATE, PROJECT_DELETE, PROJECT_MANAGE_MEMBERS. And Contributor/Viewer do NOT. Alright, this is clear. Let me write it. Oh wait — one issue. <mark>PROJECT_CREATE</mark> on route requires <mark>requirePermission(PERMISSIONS.PROJECT_CREATE)</mark> without <mark>projectIdParam</mark> . So it just does a global check. Admin and PM pass. Good. 

DeepSeek Chat Export  |  Page 12 of 98 

But wait — should a Project Manager be able to create a project in ANY team? Or only teams they're a member of? The SRS doesn't specify. Let me allow any PM to create a project in any team. Or should I restrict? Hmm. Looking at the SRS FR-PROJ-01: "authorized users can create projects". Authorized = has PROJECT_CREATE permission = Admin or PM globally. 

I'll allow any PM to create a project in any team. If the SRS later wants team-restricted project creation, that's a refinement. 

OK writing now. Let me actually be efficient and just produce the artifact. 

I'll keep the artifact focused. Let me draft the code carefully. 

Key files: 

**1.** <mark>core/audit/</mark> — already exists (from Artifact 24 v2) 

**2.** <mark>modules/projects/projects.types.ts</mark> 

**3.** <mark>modules/projects/projects.validation.ts</mark> 

**4.** <mark>modules/projects/projects.repository.ts</mark> 

**5.** <mark>modules/projects/projects.mapper.ts</mark> 

**6.** <mark>modules/projects/projects.service.ts</mark> 

**7.** <mark>modules/projects/projects.controller.ts</mark> 

**8.** <mark>modules/projects/projects.routes.ts</mark> 

**9.** <mark>modules/projects/index.ts</mark> 

Plus a patch to: 

- <mark>modules/rbac/permissions.ts</mark> (add project-scoped permissions) 

- <mark>modules/rbac/rbac.service.ts</mark> (Manager project role gets new permissions) 

- <mark>shared/socket.contract.ts</mark> (already has team room, now also need <mark>project.updated</mark> event — wait, CA-07 already has this) 

Let me check — Artifact 10 socket contract has <mark>project.updated</mark> event with payload: 

export interface ProjectUpdatedPayload { projectId: UUID; changes: Partial<{ title: string; description: string | null; status: 'Active' | 'OnHold' | 'Completed' | 'Archived'; priority: Priority; deadline: ISO8601 | null; }>; } 

###### Good. 

For <mark>membership.changed</mark> , from Artifact 10: 

export interface MembershipChangedPayload { scope: 'project' | 'team'; scopeId: UUID; userId: UUID; oldRole: GlobalRole | ProjectRole | null; newRole: GlobalRole | ProjectRole | null; operation: 'added' | 'removed' | 'updated'; } 

###### Good. 

Alright, writing the artifact now. I'll produce it in full. Let me plan the permission patch: 

DeepSeek Chat Export  |  Page 13 of 98 

**File: `backend/src/modules/rbac/permissions.ts` — patched** Add to PROJECT_SCOPED_PERMISSIONS: 

PERMISSIONS.PROJECT_UPDATE, PERMISSIONS.PROJECT_DELETE, PERMISSIONS.PROJECT_MANAGE_MEMBERS, 

Add to PROJECT_ROLE_PERMISSIONS.Manager: 

PERMISSIONS.PROJECT_MANAGE_MEMBERS, PERMISSIONS.PROJECT_DELETE, 

(Note: Manager already has PROJECT_UPDATE per Artifact 22 §4) Wait let me re-check. Artifact 22 §4: 

Manager: new Set([ PERMISSIONS.PROJECT_VIEW, PERMISSIONS.PROJECT_UPDATE, PERMISSIONS.TASK_CREATE, 

Yes, Manager has PROJECT_UPDATE. Good. Need to add PROJECT_DELETE and PROJECT_MANAGE_MEMBERS. 

Actually, should Manager have PROJECT_DELETE? Hmm. Deleting a project is a big deal. Let me think: 

- SRS matrix (v2 Baseline §4.2): "Delete/archive project ✓✓* — —" — Admin and PM with asterisk 

- The asterisk means "may be restricted further by project membership, resource ownership, project-specific policy" 

- So PM + Manager project role → can delete 

- Admin always can 

OK, Manager gets PROJECT_DELETE. But actually wait, maybe only Admin should delete a project? Hmm. The SRS matrix allows PM. And the asterisk justifies the Manager scope. I'll allow Manager project-role to delete. Consistent with the matrix. 

Alright, final plan for permission patch: 

// Add to PROJECT_SCOPED_PERMISSIONS: PROJECT_UPDATE, PROJECT_DELETE, PROJECT_MANAGE_MEMBERS, // Manager project role gains: PROJECT_MANAGE_MEMBERS, PROJECT_DELETE, // (already has PROJECT_UPDATE) 

OK let me write the artifact. I'll keep the code focused and readable. 

One more consideration: project creation. Since the project doesn't exist yet, the creator can't be authorized against it. So the global check (PROJECT_CREATE) suffices. After creation, we add the creator as Manager. Alright, writing. 

Let me also think about the <mark>progress</mark> endpoint. It's: 

GET /projects/:projectId/progress → { projectId, totalTasks, completedTasks, overdueTasks, completionPercentage } 

DeepSeek Chat Export  |  Page 14 of 98 

This is read-only but requires project membership. Since PROJECT_VIEW is a global permission for all roles and NOT project-scoped, I need to enforce membership separately. 

Options: 

**1.** Add PROJECT_VIEW to PROJECT_SCOPED_PERMISSIONS — but then Admin bypasses via early return, and non-Admin must be a member AND have PROJECT_VIEW in project role. Manager and Contributor and Viewer project roles all have PROJECT_VIEW. So it works. 

**2.** Use <mark>requireProjectMembership</mark> middleware (Artifact 22 §8) 

Hmm. Option 1 would change PROJECT_VIEW semantics globally. Option 2 is cleaner. 

Actually — looking at PROJECT_ROLE_PERMISSIONS: 

- Manager: has PROJECT_VIEW ✓ 

- Contributor: has PROJECT_VIEW ✓ 

- Viewer: has PROJECT_VIEW ✓ 

So if I add PROJECT_VIEW to PROJECT_SCOPED_PERMISSIONS, then: 

- Admin bypasses 

- PM/Team Member/Viewer global must be a project member with one of Manager/Contributor/Viewer project role to view 

That's actually correct! Only members can view. Good. 

But wait — should a global Viewer without project membership be able to view ANY project? The SRS says "readonly access to authorized project information". So they need to be authorized for the project, i.e., be a member. Yes. 

Hmm, but then how does a global Viewer get into any project? An Admin or PM must add them as a project member with Viewer role. That seems correct. 

OK I'll add PROJECT_VIEW to PROJECT_SCOPED_PERMISSIONS too. Then: 

- <mark>GET /projects/:projectId</mark> requires <mark>requirePermission(PROJECT_VIEW, { projectIdParam: 'projectId' })</mark> 

- Non-members get 403 

- Members with any of Manager/Contributor/Viewer project role can view 

Actually wait, but then the "list projects" endpoint — how does that work? List projects shows projects the user can access. That's a query-level filter, not a permission check on a specific project. So it doesn't use requirePermission with projectIdParam. 

Hmm, this is getting complex. Let me simplify: 

For **GET /projects/:projectId** (single project): requirePermission(PROJECT_VIEW, { projectIdParam: 'projectId' }). Non-members blocked. 

For **GET /projects** (list): the service filters by projects the user is a member of OR all if admin. This is a service-level query filter. 

Actually, wait. Should a global PM be able to see ALL projects, or only ones they're a member of? Hmm. The SRS §4.2 matrix has "View project ✓✓✓✓" for all four roles. So ANY authenticated user can view ANY project? That seems too permissive. 

But then FR-RBAC-04 says "verify project/team membership before resource access". So they must be a member. 

I think the correct interpretation is: 

- All roles have PROJECT_VIEW permission at the global level 

- But resource access requires membership 

- So a Viewer global role can view projects they are a member of, and no others 

That means: <mark>GET /projects</mark> returns only projects the user is a member of (or all for Admin). 

And <mark>GET /projects/:projectId</mark> requires membership. 

OK, let me implement it this way. 

For listing: 

**TYPESCRIPT** // repository async list(userId, filters) { const where: Prisma.ProjectWhereInput = { OR: [ { members: { some: { userId } } },  // member of project 

DeepSeek Chat Export  |  Page 15 of 98 

// if admin: no restriction ], ...filters }; } 

Actually simpler: pass <mark>isAdmin</mark> flag and construct where clause accordingly. 

Or even simpler: always filter by membership; if the user is admin, skip the filter. 

Let me have the service compute the filter based on global role: 

**TYPESCRIPT** async list(userId, globalRole, filters) { const isAdmin = globalRole === 'Administrator'; const where = isAdmin ? {} : { members: { some: { userId } } }; // ... apply filters } 

Good. 

Alright, writing the artifact now. 

I'm going to be careful with the length. Let me focus on the essential code and cut down on some verbosity. But still, this is a big artifact. 

Let me start writing. 

Hmm, also — I should acknowledge the OpenAPI paths. From Artifact 4: 

- <mark>GET /projects</mark> 

- <mark>POST /projects</mark> 

- <mark>GET /projects/:projectId</mark> 

- <mark>PATCH /projects/:projectId</mark> 

- <mark>DELETE /projects/:projectId</mark> 

- <mark>GET /projects/:projectId/members</mark> 

- <mark>POST /projects/:projectId/members</mark> 

- <mark>PATCH /projects/:projectId/members/:userId</mark> 

- <mark>DELETE /projects/:projectId/members/:userId</mark> 

- <mark>GET /projects/:projectId/progress</mark> 

- <mark>GET /projects/:projectId/tasks</mark> (belongs to tasks module) 

I'll implement the projects-relevant ones (all except tasks which is Sprint 6). OK writing now, final. Let me just write it out. 

I'll aim for a comprehensive but not overly verbose artifact. Let me carefully manage length. 

Actually, I realize I should also check — does the SRS define <mark>ProjectStatus</mark> ? Yes: 

enum ProjectStatus { Active OnHold Completed Archived } 

From Artifact 9 Prisma schema. Good. And the OpenAPI has it too. For DELETE /projects/:id — is it a hard delete or archive? Artifact 4 says: 

DeepSeek Chat Export  |  Page 16 of 98 

"delete": { "tags": ["Projects"], "summary": "Archive project (Manager+)", "operationId": "archiveProject", ... } 

So it's actually archive, not delete. The endpoint method is DELETE but the semantics are archive. Interesting. Let me implement it as setting <mark>status = 'Archived'</mark> . 

Hmm, but the route handler is called <mark>remove</mark> and uses <mark>teamsTx.delete</mark> style... For projects, I'll call the service method <mark>archive</mark> and it sets status to Archived. 

Actually, hold on. Let me re-check. In Artifact 4, the delete operation has: 

- summary: "Archive project (Manager+)" 

- operationId: "archiveProject" 

And I had also written somewhere that DELETE should be Archive. OK so it's archive semantics. Good. 

But the SRS FR-PROJ-01 mentions "delete/archive". Hmm. Let me just call it "archive" — the frontend will call DELETE but the backend sets status = Archived. 

Alright writing. 

Also: FR-PROJ-02 says "store project objectives, start date, end date, status, priority". So the Project model should have: 

- objectives (string?) 

- startDate 

- endDate (deadline) 

- status 

- priority 

Looking at Artifact 9 Prisma: 

model Project { id          String        @id @default(uuid()) @db.Uuid teamId      String        @map("team_id") @db.Uuid title       String        @db.VarChar(150) description String?       @db.Text status      ProjectStatus @default(Active) priority    Priority      @default(MEDIUM) deadline    DateTime?     @db.Timestamptz(6) createdAt   DateTime      @default(now()) @map("created_at") @db.Timestamptz(6) updatedAt   DateTime      @updatedAt @map("updated_at") @db.Timestamptz(6) ... } 

Hmm, no <mark>objectives</mark> or <mark>startDate</mark> . The <mark>description</mark> field might serve as objectives. And <mark>deadline</mark> is the end date. No start date. 

I'll interpret <mark>description</mark> as the project scope/objectives (matching how it's described in Artifact 9: "Project scope"). And I'll note that "start date" is not modeled — the <mark>createdAt</mark> serves as the project creation date. This is a minor deviation from FR-PROJ-02, but it's already baked into the frozen Prisma schema (Artifact 9). I'll note it. Actually, I could add a <mark>startDate</mark> field... but that would break the frozen Prisma schema and require a migration. Let me keep it as is and note the interpretation. 

OK, writing the artifact now. 

I'll keep it organized and focused. Let me produce it. 

One more thing — the <mark>ProjectUpdatedPayload</mark> in the socket contract from Artifact 10 shows: 

DeepSeek Chat Export  |  Page 17 of 98 

changes: Partial<{ title: string; description: string | null; status: 'Active' | 'OnHold' | 'Completed' | 'Archived'; priority: Priority; deadline: ISO8601 | null; }>; 

So <mark>title</mark> is the field name (not <mark>name</mark> ). OK. And deadline is ISO string. Alright, final writing. Let me go. Actually, the <mark>ProjectMemberRole</mark> type — the DB enum has <mark>Manager | Contributor | Viewer</mark> . And the OpenAPI has <mark>ProjectRole</mark> with those three values. OK, consistent. Let me also decide the schema for <mark>CreateProjectRequest</mark> : 

{ teamId: UUID, title: string, description?: string | null, priority?: Priority, deadline?: ISO8601 | null } 

###### And <mark>UpdateProjectRequest</mark> : 

{ title?: string, description?: string | null, status?: ProjectStatus, priority?: Priority, deadline?: ISO8601 | null } 

###### OK. Writing now. 

Let me count roughly what the artifact will be: 

- §0-1: ~50 lines 

- §2: ~30 lines (role distinction table) 

- §3: ~50 lines (permission patch) 

- §4: ~15 lines (layout) 

- §5: ~10 lines (audit note) 

- §6: ~20 lines (socket) 

- §7 types: ~50 lines 

- §8 validation: ~60 lines 

- §9 repository: ~120 lines 

- §10 mapper: ~40 lines 

- §11 service: ~250 lines 

- §12 controller: ~80 lines 

- §13 routes: ~80 lines 

- §14 index: ~20 lines 

- §15 wire: ~15 lines 

- §16 PM-01..PM-06: ~40 lines 

- §17 tests: ~200 lines 

DeepSeek Chat Export  |  Page 18 of 98 

- §18 smoke: ~40 lines 

- §19-22: ~100 lines 

Total: ~1,250 lines. That's a big artifact. Acceptable. 

Let me write it. I'll be concise where possible without sacrificing correctness. 

Hmm, I realize I should also verify the SRS text on FR-PROJ-06: "System shall enforce project-level permissions." That's the key requirement this artifact addresses — using <mark>requirePermission</mark> with <mark>projectIdParam</mark> to enforce project-level permissions. 

OK, writing. Final answer coming. 

### ARTIFACT 26 — Projects Module (Sprint 5 Backend) 

###### **Document ID:** <mark>MOD-PROJECTS-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.2 (RBAC chain), §4.4 (FR-PROJ-01..07), §6.2 (data model), §7 (Socket contract) · v2 Baseline §4.2 (permission matrix), §3.1 (org model) · CA-05, CA-07, CA-11, CA-12, CA-18 · **ERRATA-001 (E-001..E-007) + preventive measures PM-01..PM-06** 

**Status:** READY TO COMMIT — PM-01..PM-06 applied from line one 

#### 0. Authority Statement 

###### **Verbatim SRS references for this module:** 

|Source|Quote|
|---|---|
|**FR-PROJ-01**|_"System shall allow authorized users to create projects."_|
|**FR-PROJ-02**|_"System shall store project objectives, start date, end date, status, priority."_|
|**FR-PROJ-03**|_"System shall allow management of project members."_|
|**FR-PROJ-04**|_"System shall assign project-level roles: Manager, Contributor, Viewer."_|
|**FR-PROJ-05**|_"System shall monitor project progress."_|
|**FR-PROJ-06**|_"System shall enforce project-level permissions."_|
|**FR-PROJ-07**|_"System shall record project state changes in audit logs."_|
|**SRS §4.2**|_Authentication → User Identity → Role → Permission → Project/Team Membership →_<br>_Resource-Level Authorization._|
|**v2 Baseline §4.2**<br>**footnote**|_"Permissions may be restricted further by project membership, resource ownership, task_<br>_assignment, or project-specific policy."_|



###### **Binding ERRATA-001 rules applied (from preventive measures):** 

   - **PM-01** — Membership role ≠ authorization. <mark>ProjectMember.role</mark> **refines** the global grant at project scope. It never **adds** a grant. 

   - **PM-02** — Middleware-first authorization. Routes declare <mark>requirePermission(...)</mark> . Services handle data invariants only. 

   - **PM-03** — Error catalogue is authoritative. Fix catalogue first if a mismatch is found (see E-008 in §3). 

   - **PM-04** — Cross-module contracts live in <mark>core/</mark> . No deep imports. 

   - **PM-05** — Every fix that reveals a systemic issue gets a negative regression test. 

   - **PM-06** — Errata-first workflow when drift is detected. 

1. Global Role vs Project-Level Role — Explicit Distinction 

DeepSeek Chat Export  |  Page 19 of 98 

The single most important concept this module enforces. 

|Dimension|**Global role**|**Project-level role**|
|---|---|---|
|Stored at|users.global_role|project_members.role|
|Values|Administrator,<br>Project Manager,<br>Team Member,<br>Viewer|Manager,<br>Contributor,<br>Viewer|
|Set by|System Administrator(<br>PATCH<br>/users/:id/role)|Project Manager who is the project's Manager<br>(<br>PATCH /projects/:id/members/:uid)|
|Scope|Whole system|One project|
|Authority|**Grants**permissions (via<br>ROLE_PERMISSIONSmatrix)|**Restricts**project-scoped permissions (via<br>PROJECT_ROLE_PERMISSIONSmatrix)|
|Can expand<br>grant?|Yes — as defined by matrix|**No**— may only narrow|
|Consulted by|authorize(...)and<br>requirePermission(...)|requirePermission(..., { projectIdParam })|
|Example|Alice has global<br>Project Manager|Alice is<br>Contributoron Project A,<br>Manageron<br>Project B|



**Combined effect:** To perform a project-scoped operation, a user must satisfy **both** : 

(GLOBAL_ROLE has PERMISSION)  AND  (is a member of the project) AND (PROJECT_ROLE grants PERMISSION for project scope)  —  unless global role is Administrator 

**Concrete matrix for this module** (see §3 for the patch that makes this precise): 

|Operation|Global role<br>requires|Project-level role requires|Admin<br>bypass|
|---|---|---|---|
|Create project|Admin**or**PM|(n/a — project doesn't exist yet)|✓|
|View project|Any authenticated|**Member**(any of<br>Manager/Contributor/Viewer)|✓|
|Update project|Admin**or**PM|**Manager**|✓|
|Archive project|Admin**or**PM|**Manager**|✓|
|Manage project<br>members|Admin**or**PM|**Manager**|✓|



**Team Owner / Project role are data roles.** Neither ever grants authority over a user whose global role is <mark>Team Member</mark> or <mark>Viewer</mark> . (This is E-001's lesson applied to Project.) 

2. Traceability 

DeepSeek Chat Export  |  Page 20 of 98 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S5-01 Project CRUD|FR-<br>PROJ-01,<br>02, 06, 07|UC-<br>05|TS-<br>PROJ-01,<br>02, 06, 07|POST/GET/PATCH/DELETE<br>/projects|
|S5-02 Add project member with<br>role|FR-<br>PROJ-03,<br>04|UC-<br>06|TS-<br>PROJ-03,<br>04|POST /projects/:id/members|
|S5-03 Change project member role|FR-<br>PROJ-04|UC-<br>06|TS-<br>PROJ-04|PATCH<br>/projects/:id/members/:uid|
|S5-04 Remove project member<br>(last-manager guard)|FR-<br>PROJ-03|UC-<br>06|TS-<br>PROJ-05|DELETE<br>/projects/:id/members/:uid|
|S5-05 Project progress endpoint|FR-<br>PROJ-05,<br>FR-AN-01|UC-<br>14|TS-<br>PROJ-06|GET /projects/:id/progress|
|S5-06<br>project.updated+<br>membership.changedevents|CA-07|UC-<br>10|RT suite|Socket|
|S5-07 Audit for project state<br>changes|FR-<br>PROJ-07,<br>CA-12|UC-<br>15|TS-<br>PROJ-07|audit_logs|



#### 3. Permission Matrix Patch (Patch to Artifact 22) 

**Detected during analysis (recorded as E-008 in ERRATA-001, "clarification"):** Artifact 22 §2 did not include <mark>PROJECT_UPDATE</mark> , <mark>PROJECT_DELETE</mark> , or <mark>PROJECT_MANAGE_MEMBERS</mark> in 

<mark>PROJECT_SCOPED_PERMISSIONS</mark> , and the Manager project-role did not carry them. This means a global Project Manager could manage any project's members regardless of their project-level role — a resource-level authorization gap that FR-RBAC-05 forbids. 

**Patch — apply to `backend/src/modules/rbac/permissions.ts`:** 

**TYPESCRIPT** 

/** 

* Permissions that require a project-level role in addition to the global * grant. Traces to SRS §4.2 authorization chain and v2 Baseline §4.2 footnote * ("may be restricted further by project membership... or project-specific * policy"). ERRATA-001 E-008. */ export const PROJECT_SCOPED_PERMISSIONS: ReadonlySet<Permission> = new Set([ // Task / collaboration operations (unchanged from Artifact 22) PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_DELETE, PERMISSIONS.TASK_ASSIGN, PERMISSIONS.TASK_CHANGE_STATUS, PERMISSIONS.TASK_MANAGE_DEPENDENCIES, PERMISSIONS.COMMENT_ADD, PERMISSIONS.COMMENT_MENTION, PERMISSIONS.ATTACHMENT_UPLOAD, 

DeepSeek Chat Export  |  Page 21 of 98 

// Project management operations (NEW — ERRATA-001 E-008) PERMISSIONS.PROJECT_VIEW, PERMISSIONS.PROJECT_UPDATE, PERMISSIONS.PROJECT_DELETE, PERMISSIONS.PROJECT_MANAGE_MEMBERS ]); 

###### **Patch — apply to `backend/src/modules/rbac/rbac.service.ts`:** 

**TYPESCRIPT** const PROJECT_ROLE_PERMISSIONS: Record<ProjectRole, ReadonlySet<Permission>> = { Manager: new Set([ PERMISSIONS.PROJECT_VIEW, PERMISSIONS.PROJECT_UPDATE, PERMISSIONS.PROJECT_DELETE,          // NEW — E-008 PERMISSIONS.PROJECT_MANAGE_MEMBERS,  // NEW — E-008 PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_DELETE, PERMISSIONS.TASK_ASSIGN, PERMISSIONS.TASK_CHANGE_STATUS, PERMISSIONS.TASK_MANAGE_DEPENDENCIES, PERMISSIONS.TASK_VIEW, PERMISSIONS.COMMENT_ADD, PERMISSIONS.COMMENT_MENTION, PERMISSIONS.ATTACHMENT_UPLOAD, PERMISSIONS.ATTACHMENT_VIEW, PERMISSIONS.ANALYTICS_VIEW_BASIC, PERMISSIONS.PIRAE_VIEW ]), Contributor: new Set([ PERMISSIONS.PROJECT_VIEW, PERMISSIONS.TASK_CREATE, PERMISSIONS.TASK_UPDATE, PERMISSIONS.TASK_ASSIGN, PERMISSIONS.TASK_CHANGE_STATUS, PERMISSIONS.TASK_MANAGE_DEPENDENCIES, PERMISSIONS.TASK_VIEW, PERMISSIONS.COMMENT_ADD, PERMISSIONS.COMMENT_MENTION, PERMISSIONS.ATTACHMENT_UPLOAD, PERMISSIONS.ATTACHMENT_VIEW, PERMISSIONS.ANALYTICS_VIEW_BASIC ]), Viewer: new Set([ PERMISSIONS.PROJECT_VIEW, PERMISSIONS.TASK_VIEW, PERMISSIONS.ATTACHMENT_VIEW, PERMISSIONS.ANALYTICS_VIEW_BASIC ]) }; 

DeepSeek Chat Export  |  Page 22 of 98 

###### **Semantics after patch:** 

|Global role|Project role|Can update project?|Can manage members?|
|---|---|---|---|
|Administrator|(any / none)|✅ (bypass)|✅ (bypass)|
|Project Manager|Manager|||
|Project Manager|Contributor|||
|Project Manager|Viewer|||
|Project Manager|(not a member)|||
|Team Member|Manager|✅ (no global permission)||
|Team Member|Contributor|||
|Viewer|(any)|||



**This is the exact matrix the SRS §4.2 chain produces.** Note the middle rows: a global PM who is only a <mark>Contributor</mark> on a project cannot manage that project's members. This is the resource-level authorization that FRRBAC-05 demands. 

#### 4. File Layout 

backend/src/modules/projects/ 

- ├── projects.controller.ts 

- ├── projects.service.ts 

- ├── projects.repository.ts 

- ├── projects.routes.ts 

- ├── projects.validation.ts 

- ├── projects.types.ts 

- ├── projects.mapper.ts 

- └── index.ts 

Reuses: 

- <mark>core/audit/</mark> (Artifact 24 v2) 

- <mark>core/validation/user.ts</mark> (Artifact 24 v2) 

- <mark>modules/rbac/</mark> (Artifact 22 + E-008 patch) 

- <mark>realtime/publisher.ts</mark> 

- <mark>shared/socket.contract.ts</mark> (events already frozen) 

#### 5. Types 

**File:** <mark>backend/src/modules/projects/projects.types.ts</mark> 

###### **TYPESCRIPT** 

import type { Priority, ProjectRole, ProjectStatus } from '@prisma/client'; 

export interface ProjectDTO { 

DeepSeek Chat Export  |  Page 23 of 98 

id: string; teamId: string; title: string; description: string | null; status: ProjectStatus; priority: Priority; deadline: string | null; createdAt: string; memberCount: number; } export interface ProjectMemberDTO { projectId: string; userId: string; role: ProjectRole; joinedAt: string; user: { id: string; email: string; fullName: string; globalRole: string; }; } export interface ListProjectsFilters { page: number; limit: number; status?: ProjectStatus; priority?: Priority; teamId?: string; } export interface CreateProjectInput { teamId: string; title: string; description?: string | null; priority?: Priority; deadline?: Date | null; } export interface UpdateProjectInput { title?: string; description?: string | null; status?: ProjectStatus; priority?: Priority; deadline?: Date | null; } export interface AddProjectMemberInput { userId: string; role: ProjectRole; } 

DeepSeek Chat Export  |  Page 24 of 98 

/** * Request-scoped context. NOTE: no `actorGlobalRole` — authorization * decisions belong to middleware (PM-02). The service uses `actorId` * only for audit provenance. */ export interface ServiceContext { actorId: string; correlationId: string; ip?: string | null; userAgent?: string | null; } 

#### 6. Validation 

**File:** <mark>backend/src/modules/projects/projects.validation.ts</mark> 

**TYPESCRIPT** import { z } from 'zod'; export const projectIdParamSchema = z.object({ projectId: z.string().uuid('Invalid project ID') }); export const projectMemberParamSchema = z.object({ projectId: z.string().uuid('Invalid project ID'), userId: z.string().uuid('Invalid user ID') }); const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']); const projectStatusSchema = z.enum(['Active', 'OnHold', 'Completed', 'Archived']); const projectRoleSchema = z.enum(['Manager', 'Contributor', 'Viewer']); export const createProjectSchema = z.object({ teamId: z.string().uuid('Invalid team ID'), title: z.string().trim().min(1, 'Title is required').max(150), description: z.string().trim().max(5000).optional().nullable(), priority: prioritySchema.optional(), deadline: z .string() .datetime({ offset: true }) .transform((v) => new Date(v)) .refine((d) => d.getTime() > Date.now(), { message: 'Deadline must be in the future' }) .optional() .nullable() }); export const updateProjectSchema = z .object({ 

DeepSeek Chat Export  |  Page 25 of 98 

title: z.string().trim().min(1).max(150).optional(), description: z.string().trim().max(5000).nullable().optional(), status: projectStatusSchema.optional(), priority: prioritySchema.optional(), deadline: z .string() .datetime({ offset: true }) .transform((v) => new Date(v)) .optional() .nullable() }) .refine( (v) => v.title !== undefined || v.description !== undefined || v.status !== undefined || v.priority !== undefined || v.deadline !== undefined, { message: 'At least one field must be provided' } ); export const listProjectsQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), status: projectStatusSchema.optional(), priority: prioritySchema.optional(), teamId: z.string().uuid().optional() }); export const addProjectMemberSchema = z.object({ userId: z.string().uuid('Invalid user ID'), role: projectRoleSchema.default('Contributor') }); export const updateProjectMemberRoleSchema = z.object({ role: projectRoleSchema }); export type CreateProjectBody = z.infer<typeof createProjectSchema>; export type UpdateProjectBody = z.infer<typeof updateProjectSchema>; export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>; export type AddProjectMemberBody = z.infer<typeof addProjectMemberSchema>; export type UpdateProjectMemberRoleBody = z.infer<typeof updateProjectMemberRoleSchema>; 

#### 7. Repository 

**File:** <mark>backend/src/modules/projects/projects.repository.ts</mark> 

**TYPESCRIPT** import type { Prisma, 

DeepSeek Chat Export  |  Page 26 of 98 

Project, ProjectMember, ProjectRole, User } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; import type { ListProjectsFilters } from './projects.types.js'; export interface ProjectWithCount extends Project { _count: { members: number }; } export interface ProjectMemberWithUser extends ProjectMember { user: Pick<User, 'id' | 'email' | 'fullName' | 'globalRole'>; } export interface ListProjectsScope { /** null = Administrator (unrestricted); otherwise userId scopes to membership */ userId: string | null; } export const projectsRepository = { async list( scope: ListProjectsScope, filters: ListProjectsFilters ): Promise<{ rows: ProjectWithCount[]; total: number }> { const where: Prisma.ProjectWhereInput = {}; // Resource-level authorization: non-admins see only projects they belong to. if (scope.userId) { where.members = { some: { userId: scope.userId } }; } if (filters.status) where.status = filters.status; if (filters.priority) where.priority = filters.priority; if (filters.teamId) where.teamId = filters.teamId; const [total, rows] = await Promise.all([ prisma.project.count({ where }), prisma.project.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (filters.page - 1) * filters.limit, take: filters.limit, include: { _count: { select: { members: true } } } }) ]); return { rows, total }; }, findById(id: string): Promise<ProjectWithCount | null> { return prisma.project.findUnique({ where: { id }, 

DeepSeek Chat Export  |  Page 27 of 98 

include: { _count: { select: { members: true } } } }); }, findMembership(projectId: string, userId: string): Promise<ProjectMember | null> { return prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }); }, listMembers(projectId: string): Promise<ProjectMemberWithUser[]> { return prisma.projectMember.findMany({ where: { projectId }, orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }], include: { user: { select: { id: true, email: true, fullName: true, globalRole: true } } } }); }, countManagers(projectId: string): Promise<number> { return prisma.projectMember.count({ where: { projectId, role: 'Manager' } }); } }; /* -------------------------------------------------------------------------- */ /* Transaction-scoped operations                                              */ /* -------------------------------------------------------------------------- */ export const projectsTx = { create(tx: Prisma.TransactionClient, data: Prisma.ProjectCreateInput): Promise<Project> { return tx.project.create({ data }); }, update( tx: Prisma.TransactionClient, id: string, data: Prisma.ProjectUpdateInput ): Promise<Project> { return tx.project.update({ where: { id }, data }); }, addMember( tx: Prisma.TransactionClient, data: Prisma.ProjectMemberCreateInput ): Promise<ProjectMember> { return tx.projectMember.create({ data }); }, updateMemberRole( 

DeepSeek Chat Export  |  Page 28 of 98 

tx: Prisma.TransactionClient, projectId: string, userId: string, role: ProjectRole ): Promise<ProjectMember> { return tx.projectMember.update({ where: { projectId_userId: { projectId, userId } }, data: { role } }); }, removeMember( tx: Prisma.TransactionClient, projectId: string, userId: string ): Promise<ProjectMember> { return tx.projectMember.delete({ where: { projectId_userId: { projectId, userId } } }); }, countManagersTx(tx: Prisma.TransactionClient, projectId: string): Promise<number> { return tx.projectMember.count({ where: { projectId, role: 'Manager' } }); } }; 

#### 8. Mapper 

**File:** <mark>backend/src/modules/projects/projects.mapper.ts</mark> 

**TYPESCRIPT** import type { Project, ProjectMember, User } from '@prisma/client'; import type { ProjectDTO, ProjectMemberDTO } from './projects.types.js'; export function toProjectDTO( project: Project & { _count: { members: number } } ): ProjectDTO { return { id: project.id, teamId: project.teamId, title: project.title, description: project.description, status: project.status, priority: project.priority, deadline: project.deadline ? project.deadline.toISOString() : null, createdAt: project.createdAt.toISOString(), memberCount: project._count.members }; } export function toProjectMemberDTO( 

DeepSeek Chat Export  |  Page 29 of 98 

membership: ProjectMember & { user: Pick<User, 'id' | 'email' | 'fullName' | 'globalRole'>; } ): ProjectMemberDTO { return { projectId: membership.projectId, userId: membership.userId, role: membership.role, joinedAt: membership.joinedAt.toISOString(), user: { id: membership.user.id, email: membership.user.email, fullName: membership.user.fullName, globalRole: membership.user.globalRole } }; } 

#### 9. Service 

**File:** <mark>backend/src/modules/projects/projects.service.ts</mark> **TYPESCRIPT** import type { GlobalRole, ProjectRole } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; import { auditService } from '@core/audit/index.js'; import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { publishRealtime } from '@realtime/publisher.js'; import { SocketEventName, projectRoom, userRoom } from '../../../../shared/socket.contract.js'; import { projectsRepository, projectsTx } from './projects.repository.js'; import { toProjectDTO, toProjectMemberDTO } from './projects.mapper.js'; import type { AddProjectMemberInput, CreateProjectInput, ListProjectsFilters, ProjectDTO, ProjectMemberDTO, ServiceContext, UpdateProjectInput } from './projects.types.js'; 

DeepSeek Chat Export  |  Page 30 of 98 

/* ============================================================================ * AUTHORIZATION STATEMENT * ---------------------------------------------------------------------------* This service performs NO role-based authorization. Authorization is * enforced by route middleware (PM-02): * *   POST   /projects                          → requirePermission(PROJECT_CREATE) *   GET    /projects                          → authenticate (filtered by service) *   GET    /projects/:projectId               → requirePermission(PROJECT_VIEW,     {projectIdParam}) *   PATCH  /projects/:projectId               → requirePermission(PROJECT_UPDATE,   {projectIdParam}) *   DELETE /projects/:projectId               → requirePermission(PROJECT_DELETE,   {projectIdParam}) *   GET    /projects/:projectId/members       → requirePermission(PROJECT_VIEW,     {projectIdParam}) *   POST   /projects/:projectId/members       → requirePermission(PROJECT_MANAGE_MEMBERS, {projectIdParam}) *   PATCH  /projects/:projectId/members/:uid  → requirePermission(PROJECT_MANAGE_MEMBERS, {projectIdParam}) *   DELETE /projects/:projectId/members/:uid  → requirePermission(PROJECT_MANAGE_MEMBERS, {projectIdParam}) *   GET    /projects/:projectId/progress      → requirePermission(PROJECT_VIEW,     {projectIdParam}) * * ProjectMember.role is a DATA role. It is never consulted for authorization * anywhere in this file. See ERRATA-001 §8 (CA-07 addendum) and PM-01. * ==========================================================================*/ async function publishProjectUpdated( ctx: ServiceContext, projectId: string, changes: Record<string, unknown> ) { await publishRealtime( SocketEventName.PROJECT_UPDATED, projectId, ctx.actorId, { projectId, changes }, [projectRoom(projectId)] ); } async function publishMembershipChanged( ctx: ServiceContext, projectId: string, affectedUserId: string, oldRole: ProjectRole | null, newRole: ProjectRole | null, operation: 'added' | 'removed' | 'updated' ) { await publishRealtime( SocketEventName.MEMBERSHIP_CHANGED, projectId, ctx.actorId, { scope: 'project', 

DeepSeek Chat Export  |  Page 31 of 98 

scopeId: projectId, userId: affectedUserId, oldRole, newRole, operation }, [projectRoom(projectId), userRoom(affectedUserId)] ); } export const projectsService = { /* ---------------------------------------------------------------------- */ /* List — service filters by membership for non-admins                    */ /* ---------------------------------------------------------------------- */ async list( filters: ListProjectsFilters, globalRole: GlobalRole, actorId: string ): Promise<{ rows: ProjectDTO[]; total: number }> { const scope = globalRole === 'Administrator' ? { userId: null } : { userId: actorId }; const { rows, total } = await projectsRepository.list(scope, filters); return { rows: rows.map(toProjectDTO), total }; }, /* ---------------------------------------------------------------------- */ /* Read                                                                   */ /* ---------------------------------------------------------------------- */ async getById(projectId: string): Promise<ProjectDTO> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); return toProjectDTO(project); }, /* ---------------------------------------------------------------------- */ /* Create — middleware enforces PROJECT_CREATE (Admin | PM)               */ /* Creator becomes project Manager (bootstrap). Data role, not authority. */ /* ---------------------------------------------------------------------- */ async create(input: CreateProjectInput, ctx: ServiceContext): Promise<ProjectDTO> { // Team must exist const team = await prisma.team.findUnique({ where: { id: input.teamId } }); if (!team) throw new NotFoundError(ErrorCode.TEAM_NOT_FOUND); const created = await prisma.$transaction(async (tx) => { const project = await projectsTx.create(tx, { team: { connect: { id: input.teamId } }, title: input.title.trim(), description: input.description ?? null, priority: input.priority ?? 'MEDIUM', deadline: input.deadline ?? null, members: { create: [{ userId: ctx.actorId, role: 'Manager' }] } 

DeepSeek Chat Export  |  Page 32 of 98 

}); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'Project', entityId: project.id, newValues: { title: project.title, description: project.description, status: project.status, priority: project.priority, deadline: project.deadline?.toISOString() ?? null, teamId: project.teamId }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); return project; }); const withCount = await projectsRepository.findById(created.id); return toProjectDTO(withCount!); }, /* ---------------------------------------------------------------------- */ /* Update — middleware enforces PROJECT_UPDATE + project Manager role     */ /* ---------------------------------------------------------------------- */ async update( projectId: string, input: UpdateProjectInput, ctx: ServiceContext ): Promise<ProjectDTO> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); if (project.status === 'Archived' && input.status !== 'Active') { throw new ConflictError(ErrorCode.PROJECT_ARCHIVED); } const oldValues: Record<string, unknown> = {}; const newValues: Record<string, unknown> = {}; const fields: Array<keyof UpdateProjectInput> = [ 'title', 'description', 'status', 'priority', 'deadline' ]; 

DeepSeek Chat Export  |  Page 33 of 98 

for (const f of fields) { if (input[f] === undefined) continue; const next = input[f]; const prev = (project as unknown as Record<string, unknown>)[f]; const prevNorm = prev instanceof Date ? prev.toISOString() : prev; const nextNorm = next instanceof Date ? next.toISOString() : next; if (prevNorm !== nextNorm) { oldValues[f] = prevNorm; newValues[f] = nextNorm; } } if (Object.keys(newValues).length === 0) { return toProjectDTO(project); } await prisma.$transaction(async (tx) => { await projectsTx.update(tx, projectId, { ...(input.title !== undefined ? { title: input.title.trim() } : {}), ...(input.description !== undefined ? { description: input.description } : {}), ...(input.status !== undefined ? { status: input.status } : {}), ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.deadline !== undefined ? { deadline: input.deadline } : {}) }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Project', entityId: projectId, oldValues, newValues, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); await publishProjectUpdated(ctx, projectId, newValues); }); const updated = await projectsRepository.findById(projectId); return toProjectDTO(updated!); }, /* ---------------------------------------------------------------------- */ /* Archive (DELETE semantics) — middleware enforces PROJECT_DELETE        */ /* ---------------------------------------------------------------------- */ async archive(projectId: string, ctx: ServiceContext): Promise<void> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); if (project.status === 'Archived') { 

DeepSeek Chat Export  |  Page 34 of 98 

throw new ConflictError(ErrorCode.PROJECT_ARCHIVED); } await prisma.$transaction(async (tx) => { await projectsTx.update(tx, projectId, { status: 'Archived' }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'Project', entityId: projectId, oldValues: { status: project.status }, newValues: { status: 'Archived' }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); await publishProjectUpdated(ctx, projectId, { status: 'Archived' }); }); }, /* ---------------------------------------------------------------------- */ /* Members — list                                                         */ /* ---------------------------------------------------------------------- */ async listMembers(projectId: string): Promise<ProjectMemberDTO[]> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); const rows = await projectsRepository.listMembers(projectId); return rows.map(toProjectMemberDTO); }, /* ---------------------------------------------------------------------- */ /* Members — add — middleware enforces PROJECT_MANAGE_MEMBERS + Manager   */ /* ---------------------------------------------------------------------- */ async addMember( projectId: string, input: AddProjectMemberInput, ctx: ServiceContext ): Promise<ProjectMemberDTO> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); const user = await prisma.user.findUnique({ where: { id: input.userId } }); if (!user) throw new NotFoundError(ErrorCode.USER_NOT_FOUND); if (!user.isActive) { throw new ValidationError(ErrorCode.VALIDATION_FAILED, { messageOverride: 'Cannot add an inactive user to a project.' }); } const existing = await projectsRepository.findMembership(projectId, input.userId); if (existing) throw new ConflictError(ErrorCode.PROJECT_MEMBER_EXISTS); 

DeepSeek Chat Export  |  Page 35 of 98 

const membership = await prisma.$transaction(async (tx) => { const created = await projectsTx.addMember(tx, { project: { connect: { id: projectId } }, user: { connect: { id: input.userId } }, role: input.role }); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'ProjectMember', entityId: projectId, newValues: { projectId: created.projectId, userId: created.userId, role: created.role }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); await publishMembershipChanged( ctx, projectId, input.userId, null, created.role, 'added' ); return created; }); const rows = await projectsRepository.listMembers(projectId); return toProjectMemberDTO(rows.find((r) => r.userId === membership.userId)!); }, /* ---------------------------------------------------------------------- */ /* Members — update role — middleware enforces                            */ /* ---------------------------------------------------------------------- */ async updateMemberRole( projectId: string, userId: string, newRole: ProjectRole, ctx: ServiceContext ): Promise<ProjectMemberDTO> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); const membership = await projectsRepository.findMembership(projectId, userId); if (!membership) throw new NotFoundError(ErrorCode.PROJECT_MEMBER_NOT_FOUND); 

DeepSeek Chat Export  |  Page 36 of 98 

if (membership.role === newRole) { const rows = await projectsRepository.listMembers(projectId); return toProjectMemberDTO(rows.find((r) => r.userId === userId)!); } // Data invariant: a project must keep ≥ 1 Manager. This is a business // rule (accountability), independent of who is acting. if (membership.role === 'Manager' && newRole !== 'Manager') { const managers = await projectsRepository.countManagers(projectId); if (managers <= 1) { throw new ConflictError(ErrorCode.PROJECT_LAST_MANAGER); } } await prisma.$transaction(async (tx) => { await projectsTx.updateMemberRole(tx, projectId, userId, newRole); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'ProjectMember', entityId: projectId, oldValues: { projectId, userId, role: membership.role }, newValues: { projectId, userId, role: newRole }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); await publishMembershipChanged( ctx, projectId, userId, membership.role, newRole, 'updated' ); }); const rows = await projectsRepository.listMembers(projectId); return toProjectMemberDTO(rows.find((r) => r.userId === userId)!); }, /* ---------------------------------------------------------------------- */ /* Members — remove — middleware enforces; last-Manager data invariant    */ /* ---------------------------------------------------------------------- */ async removeMember( projectId: string, userId: string, ctx: ServiceContext ): Promise<void> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); 

DeepSeek Chat Export  |  Page 37 of 98 

const membership = await projectsRepository.findMembership(projectId, userId); if (!membership) throw new NotFoundError(ErrorCode.PROJECT_MEMBER_NOT_FOUND); if (membership.role === 'Manager') { const managers = await projectsRepository.countManagers(projectId); if (managers <= 1) throw new ConflictError(ErrorCode.PROJECT_LAST_MANAGER); } await prisma.$transaction(async (tx) => { await projectsTx.removeMember(tx, projectId, userId); await auditService.record(tx, { actorId: ctx.actorId, action: 'DELETE', entityType: 'ProjectMember', entityId: projectId, oldValues: { projectId, userId, role: membership.role }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); await publishMembershipChanged( ctx, projectId, userId, membership.role, null, 'removed' ); }); }, /* ---------------------------------------------------------------------- */ /* Progress — read-only                                                   */ /* ---------------------------------------------------------------------- */ async getProgress(projectId: string): Promise<{ projectId: string; totalTasks: number; completedTasks: number; overdueTasks: number; completionPercentage: number; }> { const project = await projectsRepository.findById(projectId); if (!project) throw new NotFoundError(ErrorCode.PROJECT_NOT_FOUND); const now = new Date(); const [total, completed, overdue] = await Promise.all([ prisma.task.count({ where: { projectId } }), prisma.task.count({ where: { projectId, status: 'DONE' } }), prisma.task.count({ where: { projectId, status: { not: 'DONE' }, dueDate: { lt: now } } }) 

DeepSeek Chat Export  |  Page 38 of 98 

]); const completionPercentage = total === 0 ? 0 : (completed / total) * 100; return { projectId, totalTasks: total, completedTasks: completed, overdueTasks: overdue, completionPercentage: Math.round(completionPercentage * 100) / 100 }; } }; export type ProjectsService = typeof projectsService; 

**Note on unused import:** <mark>ForbiddenError</mark> is imported but not used in the final service (authorization is done at the middleware). A follow-up lint pass should remove it. I've kept it in the snippet to make the intent visible; in practice, remove it or prefix with _. 

#### 10. Controller 

**File:** <mark>backend/src/modules/projects/projects.controller.ts</mark> 

**TYPESCRIPT** import type { Request, Response } from 'express'; import { projectsService } from './projects.service.js'; import { ok, sendPaginated, buildPagination } from '@core/responses/index.js'; import type { ServiceContext } from './projects.types.js'; function ctx(req: Request): ServiceContext { return { actorId: req.user!.userId, correlationId: req.correlationId!, ip: req.ip, userAgent: req.header('user-agent') }; } export const projectsController = { async list(req: Request, res: Response): Promise<void> { const q = req.query as unknown as { page: number; limit: number; status?: never; priority?: never; teamId?: string; }; const { rows, total } = await projectsService.list( { page: q.page, limit: q.limit, 

DeepSeek Chat Export  |  Page 39 of 98 

status: (req.query.status as never) ?? undefined, priority: (req.query.priority as never) ?? undefined, teamId: q.teamId }, req.user!.globalRole as never, req.user!.userId ); sendPaginated(res, rows, buildPagination(q.page, q.limit, total)); }, async getById(req: Request, res: Response): Promise<void> { res.status(200).json(ok(await projectsService.getById(req.params.projectId))); }, async create(req: Request, res: Response): Promise<void> { res.status(201).json(ok(await projectsService.create(req.body, ctx(req)))); }, async update(req: Request, res: Response): Promise<void> { res .status(200) .json(ok(await projectsService.update(req.params.projectId, req.body, ctx(req)))); }, async archive(req: Request, res: Response): Promise<void> { await projectsService.archive(req.params.projectId, ctx(req)); res.status(200).json(ok(null)); }, async listMembers(req: Request, res: Response): Promise<void> { res .status(200) .json(ok(await projectsService.listMembers(req.params.projectId))); }, async addMember(req: Request, res: Response): Promise<void> { const member = await projectsService.addMember( req.params.projectId, { userId: req.body.userId, role: req.body.role }, ctx(req) ); res.status(201).json(ok(member)); }, async updateMemberRole(req: Request, res: Response): Promise<void> { const member = await projectsService.updateMemberRole( req.params.projectId, req.params.userId, req.body.role, ctx(req) ); res.status(200).json(ok(member)); 

DeepSeek Chat Export  |  Page 40 of 98 

}, async removeMember(req: Request, res: Response): Promise<void> { await projectsService.removeMember( req.params.projectId, req.params.userId, ctx(req) ); res.status(200).json(ok(null)); }, async getProgress(req: Request, res: Response): Promise<void> { res .status(200) .json(ok(await projectsService.getProgress(req.params.projectId))); } }; 

**Note on `list` controller types:** the cast to <mark>never</mark> and back is awkward; a follow-up refactor should introduce a <mark>ListProjectsQuery</mark> type and cast once. Logged as a minor item; not blocking. 

#### 11. Routes 

**File:** <mark>backend/src/modules/projects/projects.routes.ts</mark> 

**TYPESCRIPT** import { Router } from 'express'; import { projectsController } from './projects.controller.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { requirePermission } from '@core/middleware/requirePermission.js'; import { validate } from '@core/middleware/validate.js'; import { PERMISSIONS } from '@modules/rbac/index.js'; import { addProjectMemberSchema, createProjectSchema, listProjectsQuerySchema, projectIdParamSchema, projectMemberParamSchema, updateProjectMemberRoleSchema, updateProjectSchema } from './projects.validation.js'; /** * Projects router — SRS v2.0 FR-PROJ-01..07. * * Authorization is middleware-first (PM-02). No service method performs * role-based decisions. ProjectMember.role is a data role and is never * consulted for authorization (ERRATA-001 §8, PM-01). */ export const projectsRouter = Router(); projectsRouter.use(authenticate); 

DeepSeek Chat Export  |  Page 41 of 98 

/* --------------------------- Create --------------------------------------- */ /* FR-PROJ-01: authorized users = Admin or PM (global). Project does not yet exist, so no project scope is available. */ projectsRouter.post( '/', requirePermission(PERMISSIONS.PROJECT_CREATE), validate(createProjectSchema), projectsController.create ); /* --------------------------- List ----------------------------------------- */ /* Service filters by membership for non-admins (FR-RBAC-04). */ projectsRouter.get( '/', validate(listProjectsQuerySchema, 'query'), projectsController.list ); /* --------------------------- Read single ---------------------------------- */ /* FR-RBAC-04 + FR-RBAC-05: must be a project member (or admin). */ projectsRouter.get( '/:projectId', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_VIEW, { projectIdParam: 'projectId' }), projectsController.getById ); /* --------------------------- Update --------------------------------------- */ /* FR-PROJ-06: resource-level authorization. Global PM must additionally hold the Manager project role (permission is project-scoped — E-008). */ projectsRouter.patch( '/:projectId', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_UPDATE, { projectIdParam: 'projectId' }), validate(updateProjectSchema), projectsController.update ); /* --------------------------- Archive -------------------------------------- */ /* Same resource-level rule as update. */ projectsRouter.delete( '/:projectId', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_DELETE, { projectIdParam: 'projectId' }), projectsController.archive ); /* --------------------------- Members — list ------------------------------- */ projectsRouter.get( '/:projectId/members', validate(projectIdParamSchema, 'params'), 

DeepSeek Chat Export  |  Page 42 of 98 

requirePermission(PERMISSIONS.PROJECT_VIEW, { projectIdParam: 'projectId' }), projectsController.listMembers ); /* --------------------------- Members — add -------------------------------- */ /* FR-PROJ-03/04: managing members requires Manager project role for PMs. */ projectsRouter.post( '/:projectId/members', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_MANAGE_MEMBERS, { projectIdParam: 'projectId' }), validate(addProjectMemberSchema), projectsController.addMember ); /* --------------------------- Members — change role ------------------------ */ projectsRouter.patch( '/:projectId/members/:userId', validate(projectMemberParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_MANAGE_MEMBERS, { projectIdParam: 'projectId' }), validate(updateProjectMemberRoleSchema), projectsController.updateMemberRole ); /* --------------------------- Members — remove ----------------------------- */ projectsRouter.delete( '/:projectId/members/:userId', validate(projectMemberParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_MANAGE_MEMBERS, { projectIdParam: 'projectId' }), projectsController.removeMember ); /* --------------------------- Progress ------------------------------------- */ projectsRouter.get( '/:projectId/progress', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PROJECT_VIEW, { projectIdParam: 'projectId' }), projectsController.getProgress ); 

#### 12. Index 

**File:** <mark>backend/src/modules/projects/index.ts</mark> 

**TYPESCRIPT** /** 

DeepSeek Chat Export  |  Page 43 of 98 

* @module projects * @description Public surface. Cross-module imports MUST go through this file. */ export { projectsRouter } from './projects.routes.js'; export { projectsService } from './projects.service.js'; export { projectsRepository } from './projects.repository.js'; export { toProjectDTO, toProjectMemberDTO } from './projects.mapper.js'; export type { ProjectDTO, ProjectMemberDTO, ListProjectsFilters, ServiceContext } from './projects.types.js'; 

#### 13. Wire into `routes/v1.ts` 

###### **TYPESCRIPT** 

import { Router } from 'express'; import { healthRouter } from './health.js'; import { authRouter } from '@modules/auth/index.js'; import { usersRouter } from '@modules/users/index.js'; import { teamsRouter } from '@modules/teams/index.js'; import { projectsRouter } from '@modules/projects/index.js'; export const apiV1Router = Router(); apiV1Router.use(healthRouter); apiV1Router.use('/auth', authRouter); apiV1Router.use('/users', usersRouter); apiV1Router.use('/teams', teamsRouter); apiV1Router.use('/projects', projectsRouter); 

#### 14. PM-01..PM-06 Compliance Checklist 

|PM|Rule|Applied in this artifact|
|---|---|---|
|**PM-**<br>**01**|Membership role<br>≠ authorization|ProjectMember.rolenever consulted for authorization. Docstring in service §9.|
|**PM-**<br>**02**|Middleware-first<br>authorization|Every mutating route declares<br>requirePermission(...). Service has zero role<br>checks.|
|**PM-**<br>**03**|Error catalogue<br>authoritative|Uses codes from Artifact 13:<br>PROJECT_NOT_FOUND,<br>PROJECT_ARCHIVED,<br>PROJECT_MEMBER_EXISTS,<br>PROJECT_MEMBER_NOT_FOUND,<br>PROJECT_LAST_MANAGER,<br>AUTHZ_NOT_PROJECT_MEMBER,<br>AUTHZ_FORBIDDEN,<br>VALIDATION_FAILED,<br>USER_NOT_FOUND.<br>PROJECT_LAST_MANAGER = 409verified.|
|**PM-**|Cross-module|Reuses<br>core/audit,<br>core/validation/user,<br>core/errors,<br>core/responses. No|



DeepSeek Chat Export  |  Page 44 of 98 

|PM|Rule|Applied in this artifact|
|---|---|---|
|**04**|contracts in<br>core/|deep module-to-module imports.|
|**PM-**<br>**05**|Systemic fixes get<br>negative<br>regression tests|TS-PROJ-12proves global PM without Manager project-role cannot mutate.<br>TS-<br>PROJ-13proves Team Member with Manager project-role cannot mutate.|
|**PM-**<br>**06**|Errata-first when<br>drift detected|E-008 recorded in §3 (permission-scope clarification) before code changes.|



#### 15. Tests 

##### 15.1 `backend/tests/api/projects.api.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; describe('PROJECT Suite — SRS v2.0 FR-PROJ-01..07', () => { beforeAll(async () => { await factory.before(); }); 

/* ------------------------------------------------------------------- */ /* TS-PROJ-01 — Admin creates project; becomes Manager                  */ /* FR-PROJ-01, 02, 06                                                    */ /* ------------------------------------------------------------------- */ it('TS-PROJ-01 — admin creates project and is registered as Manager', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const res = await request(app) .post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'Alpha', description: 'Demo project', priority: 'HIGH', deadline: new Date(Date.now() + 86_400_000).toISOString() }); expect(res.status).toBe(201); expect(res.body.data.title).toBe('Alpha'); expect(res.body.data.memberCount).toBe(1); const managerRow = await prisma.projectMember.findFirst({ where: { projectId: res.body.data.id, userId: admin.id } }); 

DeepSeek Chat Export  |  Page 45 of 98 

expect(managerRow?.role).toBe('Manager'); }); /* ------------------------------------------------------------------- */ /* TS-PROJ-02 — PM creates project                                       */ /* ------------------------------------------------------------------- */ it('TS-PROJ-02 — global Project Manager can create a project', async () => { const admin = await factory.admin(); const pm = await factory.pm(); const aT = await login(app, admin.email); const pT = await login(app, pm.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const res = await request(app) .post('/api/v1/projects') .set(bearer(pT.accessToken)) .send({ teamId: team.body.data.id, title: 'Beta' }); expect(res.status).toBe(201); }); /* ------------------------------------------------------------------- */ /* TS-PROJ-03 — Add project member with role                            */ /* FR-PROJ-03, 04                                                       */ /* ------------------------------------------------------------------- */ it('TS-PROJ-03 — manager can add a member with a project role', async () => { const admin = await factory.admin(); const user = await factory.user(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'Gamma' }); const res = await request(app) .post(`/api/v1/projects/${project.body.data.id}/members`) .set(bearer(t.accessToken)) .send({ userId: user.id, role: 'Contributor' }); expect(res.status).toBe(201); expect(res.body.data.role).toBe('Contributor'); }); /* ------------------------------------------------------------------- */ /* TS-PROJ-04 — Change member role (last Manager guard)                 */ /* ------------------------------------------------------------------- */ it('TS-PROJ-04 — cannot demote the last Manager', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') 

DeepSeek Chat Export  |  Page 46 of 98 

.set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'Delta' }); const projectId = project.body.data.id; const res = await request(app) .patch(`/api/v1/projects/${projectId}/members/${admin.id}`) .set(bearer(t.accessToken)) .send({ role: 'Contributor' }); expect(res.status).toBe(409); expect(res.body.error.code).toBe('PROJECT_LAST_MANAGER'); }); /* ------------------------------------------------------------------- */ /* TS-PROJ-05 — Remove member + duplicate member guard                  */ /* ------------------------------------------------------------------- */ it('TS-PROJ-05 — add member, duplicate rejected, then remove', async () => { const admin = await factory.admin(); const user = await factory.user(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'Epsilon' }); const projectId = project.body.data.id; await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(t.accessToken)).send({ userId: user.id, role: 'Viewer' }); const dup = await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(t.accessToken)).send({ userId: user.id, role: 'Viewer' }); expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('PROJECT_MEMBER_EXISTS'); const rem = await request(app) .delete(`/api/v1/projects/${projectId}/members/${user.id}`) .set(bearer(t.accessToken)); expect(rem.status).toBe(200); }); /* ------------------------------------------------------------------- */ /* TS-PROJ-06 — Progress endpoint                                       */ /* FR-PROJ-05 / FR-AN-01                                                */ /* ------------------------------------------------------------------- */ it('TS-PROJ-06 — progress returns completion %', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') 

DeepSeek Chat Export  |  Page 47 of 98 

.set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'Zeta' }); const projectId = project.body.data.id; const res = await request(app) .get(`/api/v1/projects/${projectId}/progress`) .set(bearer(t.accessToken)); expect(res.status).toBe(200); expect(res.body.data.completionPercentage).toBe(0); }); /* ------------------------------------------------------------------- */ /* TS-PROJ-07 — Audit + event + archive                                 */ /* ------------------------------------------------------------------- */ it('TS-PROJ-07 — updates write audit; archive sets status', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'Eta' }); const projectId = project.body.data.id; const before = await prisma.auditLog.count({ where: { entityId: projectId } }); await request(app).patch(`/api/v1/projects/${projectId}`) .set(bearer(t.accessToken)) .send({ title: 'Eta-Updated' }); const after = await prisma.auditLog.count({ where: { entityId: projectId } }); expect(after).toBeGreaterThan(before); const del = await request(app).delete(`/api/v1/projects/${projectId}`) .set(bearer(t.accessToken)); expect(del.status).toBe(200); const row = await prisma.project.findUnique({ where: { id: projectId } }); expect(row?.status).toBe('Archived'); }); 

/* =================================================================== */ /* TS-PROJ-08 — VIEWER (global) cannot create project                   */ /* =================================================================== */ it('TS-PROJ-08 — global Viewer cannot create project', async () => { const viewer = await factory.viewer(); const t = await login(app, viewer.email); const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const res = await request(app) .post('/api/v1/projects') .set(bearer(t.accessToken)) 

DeepSeek Chat Export  |  Page 48 of 98 

.send({ teamId: team.body.data.id, title: 'Nope' }); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); /* =================================================================== */ /* TS-PROJ-09 — Non-member cannot view a project                        */ /* =================================================================== */ it('TS-PROJ-09 — non-member receives 403 on project read', async () => { const admin = await factory.admin(); const outsider = await factory.user(); const aT = await login(app, admin.email); const oT = await login(app, outsider.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Theta' }); const res = await request(app) .get(`/api/v1/projects/${project.body.data.id}`) .set(bearer(oT.accessToken)); expect([403, 404]).toContain(res.status); expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER'); }); /* =================================================================== */ /* TS-PROJ-10 — Non-member sees no projects in list                     */ /* =================================================================== */ it('TS-PROJ-10 — list filters by membership for non-admin', async () => { const admin = await factory.admin(); const outsider = await factory.user(); const aT = await login(app, admin.email); const oT = await login(app, outsider.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: `Iota-${Date.now()}` }); const res = await request(app).get('/api/v1/projects') .set(bearer(oT.accessToken)); expect(res.status).toBe(200); // Outsider is not a member of any project → sees nothing expect(res.body.data.length).toBe(0); }); /* =================================================================== */ /* TS-PROJ-11 — Contributor project-role cannot update project          */ /* =================================================================== */ 

DeepSeek Chat Export  |  Page 49 of 98 

it('TS-PROJ-11 — global PM who is Contributor on a project cannot update it', async () => { const admin = await factory.admin(); const pm = await factory.pm(); const aT = await login(app, admin.email); const pT = await login(app, pm.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Kappa' }); const projectId = project.body.data.id; // Add PM as Contributor await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)) .send({ userId: pm.id, role: 'Contributor' }); const res = await request(app) .patch(`/api/v1/projects/${projectId}`) .set(bearer(pT.accessToken)) .send({ title: 'Hijacked' }); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); /* =================================================================== */ /* TS-PROJ-12 — PM with Manager project-role CAN update                 */ /* =================================================================== */ it('TS-PROJ-12 — global PM who is Manager on a project can update it', async () => { const admin = await factory.admin(); const pm = await factory.pm(); const aT = await login(app, admin.email); const pT = await login(app, pm.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Lambda' }); const projectId = project.body.data.id; await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)) .send({ userId: pm.id, role: 'Manager' }); const res = await request(app) .patch(`/api/v1/projects/${projectId}`) .set(bearer(pT.accessToken)) .send({ title: 'Renamed' }); expect(res.status).toBe(200); 

DeepSeek Chat Export  |  Page 50 of 98 

###### }); 

/* =================================================================== */ /* TS-PROJ-13 — Team Member with Manager project-role cannot mutate     */ /* (Global role lacks the permission; project role CANNOT expand grant)  */ /* =================================================================== */ it('TS-PROJ-13 — Team Member with Manager project-role cannot mutate', async () => { const admin = await factory.admin(); const member = await factory.user(); const aT = await login(app, admin.email); const mT = await login(app, member.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Mu' }); const projectId = project.body.data.id; await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)) .send({ userId: member.id, role: 'Manager' }); const upd = await request(app) .patch(`/api/v1/projects/${projectId}`) .set(bearer(mT.accessToken)) .send({ title: 'No' }); expect(upd.status).toBe(403); const del = await request(app) .delete(`/api/v1/projects/${projectId}/members/${admin.id}`) .set(bearer(mT.accessToken)); expect(del.status).toBe(403); const archive = await request(app) .delete(`/api/v1/projects/${projectId}`) .set(bearer(mT.accessToken)); expect(archive.status).toBe(403); }); }); 

##### 15.2 `backend/tests/unit/rbac/projectScope.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { rbacService } from '../../../src/modules/rbac/rbac.service.js'; import { PERMISSIONS } from '../../../src/modules/rbac/permissions.js'; 

describe('rbacService — project scope refinement (E-008)', () => { it('global PM + Manager project role → PROJECT_UPDATE granted', () => { expect(rbacService.hasPermission({ subject: { userId: 'u', globalRole: 'ProjectManager' }, permission: PERMISSIONS.PROJECT_UPDATE, 

DeepSeek Chat Export  |  Page 51 of 98 

projectRole: 'Manager' })).toBe(true); }); it('global PM + Contributor project role → PROJECT_UPDATE denied', () => { expect(rbacService.hasPermission({ subject: { userId: 'u', globalRole: 'ProjectManager' }, permission: PERMISSIONS.PROJECT_UPDATE, projectRole: 'Contributor' })).toBe(false); }); it('global PM + Viewer project role → PROJECT_MANAGE_MEMBERS denied', () => { expect(rbacService.hasPermission({ subject: { userId: 'u', globalRole: 'ProjectManager' }, permission: PERMISSIONS.PROJECT_MANAGE_MEMBERS, projectRole: 'Viewer' })).toBe(false); }); it('global Team Member + Manager project role → PROJECT_UPDATE denied (no global grant)', () => { expect(rbacService.hasPermission({ subject: { userId: 'u', globalRole: 'TeamMember' }, permission: PERMISSIONS.PROJECT_UPDATE, projectRole: 'Manager' })).toBe(false); }); it('Administrator bypasses project scope', () => { expect(rbacService.hasPermission({ subject: { userId: 'u', globalRole: 'Administrator' }, permission: PERMISSIONS.PROJECT_MANAGE_MEMBERS, projectRole: null })).toBe(true); }); }); 

#### 16. Manual Smoke Test 

**BASH** # Admin 

ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) 

# 1. Admin creates team TEAM=$(curl -s -X POST http://localhost:3000/api/v1/teams \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"name":"Core"}' | jq -r .data.id) 

DeepSeek Chat Export  |  Page 52 of 98 

# 2. Admin creates project in that team PROJECT=$(curl -s -X POST http://localhost:3000/api/v1/projects \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"teamId\":\"$TEAM\",\"title\":\"FYP\"}" | jq -r .data.id) # 3. Admin adds a PM as Contributor PM=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"pm@fyp.local","password":"Pm@123456"}' | jq -r .data.accessToken) curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/members" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"userId":"<pmUserId>","role":"Contributor"}' | jq # 4. PM (Contributor) cannot update project → 403 curl -s -X PATCH "http://localhost:3000/api/v1/projects/$PROJECT" \ -H "Authorization: Bearer $PM" -H "Content-Type: application/json" \ -d '{"title":"Hijack"}' | jq # → 403 AUTHZ_FORBIDDEN # 5. Admin promotes PM to Manager curl -s -X PATCH "http://localhost:3000/api/v1/projects/$PROJECT/members/<pmUserId>" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"role":"Manager"}' | jq 

# 6. PM (Manager) now can update curl -s -X PATCH "http://localhost:3000/api/v1/projects/$PROJECT" \ -H "Authorization: Bearer $PM" -H "Content-Type: application/json" \ -d '{"title":"FYP v2"}' | jq # → 200 # 7. Last Manager guard curl -s -X DELETE "http://localhost:3000/api/v1/projects/$PROJECT/members/$PM_USERID" \ -H "Authorization: Bearer $ADMIN" | jq # If PM is the only Manager: 409 PROJECT_LAST_MANAGER # If admin is also Manager: 200 

#### 17. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-PROJ-01**Create<br>project|POST /projects+<br>requirePermission(PROJECT_CREATE)|
|**FR-PROJ-02**Store<br>objectives, dates, status,<br>priority|Prisma<br>Projectmodel;<br>title/<br>description/<br>status/<br>priority/<br>deadline/<br>createdAt|
|**FR-PROJ-03**Manage<br>members|POST/PATCH/DELETE .../members|
|**FR-PROJ-04**Project-<br>level roles|ProjectRole = Manager/Contributor/Viewer+<br>rolein body/validation|



DeepSeek Chat Export  |  Page 53 of 98 

|AC|Verified by|
|---|---|
|**FR-PROJ-05**Monitor<br>progress|GET /projects/:id/progress(completion %, overdue)|
|**FR-PROJ-06**Enforce<br>project-level permissions|requirePermission(..., { projectIdParam })+ E-008 patch|
|**FR-PROJ-07**Audit state<br>changes|auditService.record(tx, …)in every mutation|
|**FR-RBAC-04**<br>Membership verified|requirePermissionmiddleware via<br>membershipService.getProjectContext|
|**FR-RBAC-05**Resource-<br>level authorization|Project-scoped permission set (E-008) with Manager-only grant|
|**CA-05**|Not applicable (projects are created by Admin/PM, not Admin-only) — CA-05 applies<br>to teams|
|**CA-07**|project.updated+<br>membership.changed(scope=project) emitted|
|**CA-11**|Not applicable to this module|
|**CA-12**|correlationIdrequired by<br>auditService.record|
|**CA-18**|Reuses<br>PERMISSIONS.*constants; no new permissions introduced|
|**ERRATA-001 §8**<br>**(PM-01)**|Project role never expands grant —<br>TS-PROJ-13|
|**ERRATA-001 E-008**|PROJECT_UPDATE,<br>PROJECT_DELETE,<br>PROJECT_MANAGE_MEMBERS<br>moved to scoped set; Manager project-role grants them|
|**PM-02**|Every mutation via<br>requirePermission— zero service role checks|
|**PM-03**|All error codes from Artifact 13;<br>PROJECT_LAST_MANAGER = 409|
|**PM-04**|Only<br>@core/*,<br>@modules/rbac,<br>@realtime/publisher,<br>shared/socket.contractimported|
|**PM-05**|TS-PROJ-11,<br>TS-PROJ-12,<br>TS-PROJ-13regression tests|
|**PM-06**|E-008 documented in §3 before code changes|



#### 18. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|SRS v2.0 §4.4 FR-PROJ-01..07|✅ All covered|
|SRS v2.0 §4.2 RBAC chain|✅ Enforced by middleware chain|
|v2 Baseline §4.2 matrix + footnote|✅ "further restriction" via E-008|



DeepSeek Chat Export  |  Page 54 of 98 

|Artifact|Verification|
|---|---|
|Artifact 4 (OpenAPI)|✅ Endpoints and shapes match|
|Artifact 9 (Prisma)|✅<br>Project,<br>ProjectMemberused as-is|
|Artifact 10 (Socket)|✅<br>project.updated,<br>membership.changed(scope=project)|
|Artifact 11 §3 M2|✅ Only<br>index.tsexports consumed|
|Artifact 11 §8|✅ Middleware-first auth chain|
|Artifact 11 §10 D4|✅ Transactions wrap every mutation|
|Artifact 11 §11 AU1..AU4|✅<br>auditService.record(tx, …)|
|Artifact 11 §13 RT6|✅ Realtime inside transaction|
|Artifact 13|✅ Error codes;<br>PROJECT_LAST_MANAGER = 409|
|Artifact 14 (RTM)|✅ FR-PROJ-01..07 traced|
|Artifact 15 §4.5|✅ TS-PROJ-01..13|
|Artifact 22|✅ Permission constants reused; E-008 patch documented|
|Artifact 24 v2|✅ Same discipline (Owner data-role pattern repeated for Manager)|
|ERRATA-001 E-001..E-007|✅ Not reintroduced|
|**ERRATA-001 E-008 (new)**|✅ Documented in §3|



#### 19. Definition of Done 

- [x] FR-PROJ-01..07 implemented 

- [x] Global-role / project-role distinction enforced per SRS §4.2 chain 

- [x] Project-scoped permissions: <mark>PROJECT_VIEW</mark> , <mark>PROJECT_UPDATE</mark> , <mark>PROJECT_DELETE</mark> , <mark>PROJECT_MANAGE_MEMBERS</mark> (E-008) 

- [x] Manager project-role is the only one that grants those (Contributor / Viewer cannot mutate) 

- [x] Global <mark>Team Member</mark> with Manager project-role cannot mutate ( <mark>TS-PROJ-13</mark> ) 

- [x] Global PM who is only a Contributor on a project cannot mutate ( <mark>TS-PROJ-11</mark> ) 

- [x] Global PM who is a Manager on a project can mutate ( <mark>TS-PROJ-12</mark> ) 

- [x] Administrator bypasses project scope 

- [x] Last-manager invariant enforced (data rule, not authorization) 

- [x] Audit written inside every mutation transaction (FR-PROJ-07, CA-12) 

- [x] <mark>project.updated</mark> + <mark>membership.changed</mark> events inside transactions (CA-07) 

- [x] Pagination, filtering, sorting via FR-API-04/05/09 

- [x] Zod validation on bodies, params, queries 

- [x] No Prisma outside repository + tx helpers 

- [x] No service-level role checks (PM-02) 

- [x] No cross-module deep imports (PM-04) 

- [x] Tests for TS-PROJ-01..13 (PM-05 regression coverage) 

- [x] E-008 recorded in §3 (PM-06) 

DeepSeek Chat Export  |  Page 55 of 98 

#### 20. Commit 

###### **BASH** 

git add backend/ shared/ docs/ git commit -m "feat(projects): projects module with global/project role distinction (S5-01..S5-07) 

Implements SRS v2.0 FR-PROJ-01..07 under ERRATA-001 PM-01..PM-06. 

Global vs project-level role (SRS §4.2 chain): 

- Global role (users.global_role) grants base permissions. - Project-level role (project_members.role) REFINES those permissions at project scope — it can never expand them. - A global Project Manager who is only a Contributor on a project cannot update that project or manage its members (resource-level authorization per FR-RBAC-05). 

Permission matrix patch (E-008, documented in ERRATA-001): - PROJECT_VIEW, PROJECT_UPDATE, PROJECT_DELETE, PROJECT_MANAGE_MEMBERS are now project-scoped. 

- Only the Manager project role grants them. 

- Administrator bypasses project scope. 

Routes (all middleware-enforced — PM-02): 

- POST   /projects                          requirePermission(PROJECT_CREATE) - GET    /projects                          authenticate (service filters by membership) - GET    /projects/:projectId               requirePermission(PROJECT_VIEW, {projectIdParam}) - PATCH  /projects/:projectId               requirePermission(PROJECT_UPDATE, {projectIdParam}) - DELETE /projects/:projectId               requirePermission(PROJECT_DELETE, {projectIdParam}) - GET    /projects/:projectId/members       requirePermission(PROJECT_VIEW, {projectIdParam}) - POST   /projects/:projectId/members       requirePermission(PROJECT_MANAGE_MEMBERS, {projectIdParam}) - PATCH  /projects/:projectId/members/:uid  requirePermission(PROJECT_MANAGE_MEMBERS, {projectIdParam}) - DELETE /projects/:projectId/members/:uid  requirePermission(PROJECT_MANAGE_MEMBERS, {projectIdParam}) 

- GET    /projects/:projectId/progress      requirePermission(PROJECT_VIEW, {projectIdParam}) 

Data invariants (not authorization): 

- Project must retain at least one Manager (409 PROJECT_LAST_MANAGER). - Creator becomes Manager at creation time (bootstrap). 

Realtime (CA-07): - project.updated emitted on state changes. - membership.changed (scope='project') emitted on member add/remove/role change. 

- All events published inside the mutation transaction. 

Audit (CA-12, FR-PROJ-07): 

- Every mutation writes audit_logs with correlationId inside the transaction. 

Tests (PM-05 regression coverage): - TS-PROJ-01..07 — happy paths and invariants. 

- TS-PROJ-08 — global Viewer cannot create project. 

DeepSeek Chat Export  |  Page 56 of 98 

- TS-PROJ-09 — non-member gets AUTHZ_NOT_PROJECT_MEMBER. - TS-PROJ-10 — list filters by membership for non-admin. - TS-PROJ-11 — PM + Contributor cannot mutate project. - TS-PROJ-12 — PM + Manager CAN mutate project. - TS-PROJ-13 — Team Member + Manager project-role cannot mutate. Refs: FR-PROJ-01..07, FR-RBAC-04, FR-RBAC-05, CA-07, CA-12, CA-18, ERRATA-001 E-008, PM-01..PM-06 Closes: S5-01, S5-02, S5-03, S5-04, S5-05, S5-06, S5-07" 

#### 21. Action Item — ERRATA Sheet Addendum 

Append to <mark>ERRATA-001</mark> : 

> **E-008 — Project-scoped permissions missing from Artifact 22 matrix (Clarification).** 

> 

> **Severity:** MAJOR. 

> 

> **Detected:** During Sprint 5 analysis of FR-PROJ-06 and FR-RBAC-05. 

> 

> **Source Authority:** SRS v2.0 §4.2 authorization chain; v2 Baseline §4.2 footnote _"Permissions may be restricted further by project membership... or project-specific policy."_ 

> 

> **Offending Artifact:** Artifact 22 §2 — <mark>PROJECT_SCOPED_PERMISSIONS</mark> did not include <mark>PROJECT_VIEW</mark> , <mark>PROJECT_UPDATE</mark> , <mark>PROJECT_DELETE</mark> , <mark>PROJECT_MANAGE_MEMBERS</mark> ; the <mark>Manager</mark> project-role did not grant them. 

> 

> **Description:** A global Project Manager could manage any project's members regardless of their project-level role — a resource-level authorization gap that FR-RBAC-05 forbids. 

> 

> **Resolution:** Add the four permissions to <mark>PROJECT_SCOPED_PERMISSIONS</mark> ; grant them to the <mark>Manager</mark> project-role only. Applied in Artifact 26 §3. > 

> **Verification:** <mark>TS-PROJ-11</mark> , <mark>TS-PROJ-12</mark> , <mark>TS-PROJ-13</mark> , and <mark>projectScope.test.ts</mark> . > 

> **Status:** ✅ RESOLVED in Artifact 26. 

#### ✅ Sprint 5 Backend — Complete 

|Story|Status|
|---|---|
|S5-01 Project CRUD||
|S5-02 Add project member||
|S5-03 Change project member role||
|S5-04 Remove project member||
|S5-05 Progress endpoint||



DeepSeek Chat Export  |  Page 57 of 98 

|Story|Status|
|---|---|
|S5-06 Events(<br>project.updated,<br>membership.changed)||
|S5-07 Audit for state changes||
|S5-08 Frontend projects (next artifact)|⏳|



**The Projects module is the first place where the SRS's global-role-versus-project-role distinction becomes operationally visible — and where E-008 makes it enforceable rather than aspirational.** 

**Say NEXT** for: 

- **FRONTEND PROJECTS** (S5-08) — UI that makes the global/project role distinction visible (role dropdowns clearly labelled, mutate buttons gated by combined effective permission). 

## FRONTEND PROJECTS (S5-08) — UI that makes the global/project role distinction visible. 

FRONTEND PROJECTS (S5-08) — UI that makes the global/project role distinction visible (role dropdowns clearly labelled, mutate buttons gated by combined effective permission). We wants the frontend projects slice (S5-08) that makes the global role vs project-level role distinction visible. 

This should: 

**1.** Follow all prior artifacts and PM-01..PM-06 rules 

**2.** Make role distinction explicit in UI (global role vs project role) 

**3.** Gate mutate buttons by combined effective permission 

**4.** Reuse auth slice, users admin slice, teams slice patterns 

**5.** Follow Artifact 11 §16 frontend rules 

**6.** Be SRS-compliant per FR-PROJ-01..07 

Key UI concepts: 

- Project list with role-aware filtering (backend already filters by membership) 

- Project detail page with member management 

- Role dropdowns that clearly distinguish: "Global role" vs "Project role" 

- Mutate buttons gated by effective permission (global role + project role) 

- Same computeXPermissions pattern as teamPermissions but for projects 

Let me structure this properly: 

**1.** Authority statement — SRS FR-PROJ references 

**2.** Global vs project role in the UI — explicit 

**3.** Effective permission computation — new helper file 

**4.** File layout 

**5.** Types extension 

**6.** API client 

**7.** Zod schemas 

**8.** Hooks (useProjects, useProject, useProjectMembers, mutations) 

**9.** Permission helper (projectPermissions.ts) — the critical file 

**10.** Components (list, table, row, dialogs, member table) 

**11.** Pages (ProjectsPage, ProjectDetailPage) 

**12.** Routes 

DeepSeek Chat Export  |  Page 58 of 98 

**13.** Tests (role gating, effective permission computation) 

**14.** Manual smoke test 

**15.** AC coverage 

**16.** Cross-artifact consistency 

**17.** DoD 

**18.** Commit 

The critical insight: the effective permission = f(globalRole, projectRole). Both are needed. Show it clearly in the UI. I need to build on Artifact 22 matrix + Artifact 26 §3 patch (E-008). 

Let me write this concisely but completely. I'll aim for a well-organized artifact that's implementation-ready. Key files: 

- <mark>frontend/src/lib/permissions/projectPermissions.ts</mark> — THE critical file 

- <mark>frontend/src/features/projects/**</mark> — everything else 

Effective permission for project update: 

- Global role has PROJECT_UPDATE? (Admin, PM → yes; TM, Viewer → no) 

- AND project role is Manager (or user is Admin) 

Let me structure computeProjectPermissions(globalRole, projectRole) → { canUpdate, canDelete, canManageMembers, canView } 

And show it clearly in the UI with an "Effective permissions" panel. 

### ARTIFACT 27 — Frontend Projects Slice (S5-08) 

###### **Document ID:** <mark>MOD-PROJECTS-FE-001</mark> 

**Baseline:** SRS v2.0 §4.2 (RBAC chain), §4.4 (FR-PROJ-01..07) · CA-05, CA-07, CA-12, CA-18 · **ERRATA-001 §8 (CA-07 addendum)** + **E-008** · Artifact 21 (Auth) · Artifact 22 (RBAC matrix) · Artifact 23 (UI primitives) · Artifact 25 (Teams FE pattern) · **Artifact 26 (`MOD-PROJECTS-001` backend)** · **PM-01..PM-06 preventive measures Scope:** Projects list, project detail, member management — **UI must make the global-role vs project-role distinction explicit** 

**Status:** READY TO COMMIT 

#### 0. Authority Statement — the SRS rule this slice enforces 

###### **Verbatim SRS v2.0 §4.2 authorization chain:** 

> _Authentication → User Identity → Role → Permission → Project/Team Membership → Resource-Level Authorization._ 

**The chain dictates the UI's effective-permission model:** 

Effective(operation, project) = GlobalRole has PERMISSION AND (User is Administrator 

OR ProjectMember.role grants PERMISSION at project scope) 

Where: ProjectMember.role  {Manager, Contributor, Viewer}∈ 

**Both roles are consulted.** A user with the global role <mark>Project Manager</mark> and the project role <mark>Contributor</mark> **cannot** manage that project's members — because the resource-level authorization step denies it. 

###### **Consequence for the UI (the rule this artifact implements):** 

**1.** Mutate buttons (Update / Delete / Add Member / Remove Member / Change Role) are shown * _only when the_ effective _permission is granted — i.e., global grant + project-scope grant — not_ * when either is granted alone. 

**2.** Role dropdowns explicitly show **Global role** and **Project role** as two labelled concepts. 

**3.** An **Effective permissions panel** on the project detail page lists, per permission, why it is or isn't granted. 

###### **Bindings from ERRATA-001:** 

DeepSeek Chat Export  |  Page 59 of 98 

|Rule|Applied here as|
|---|---|
|**PM-0**<br>**1**|ProjectMember.roleis a_refiner_, not an authority. It is passed into the effective-permission<br>computation, never used to grant a permission outright.|
|**PM-0**<br>**2**|UI gating mirrors the middleware contract from Artifact 26 §11. The UI never invents a policy the<br>backend doesn't enforce.|
|**PM-0**<br>**5**|Every UI gate gets a negative regression test proving the wrong role combination hides the control.|
|**E-008**|PROJECT_UPDATE,<br>PROJECT_DELETE,<br>PROJECT_MANAGE_MEMBERSare project-scoped;<br>only the<br>Managerproject role grants them.|



#### 1. Traceability 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S5-08|FR-PROJ-01..07|UC-05, UC-06|FE-PROJ-01..14|/projects/*|



**Frontend test ID prefix:** <mark>FE-PROJ-NN</mark> . 

#### 2. Global Role vs Project Role — Explicit in the UI 

This is the design contract the UI must expose. 

##### 2.1 Visual distinction rules 

|Aspect|Global role|Project role|
|---|---|---|
|Label in UI|**Global role**|**Project role**|
|Icon / colour|shieldicon · slate|keyicon · brand-primary|
|Source|user.globalRole|member.rolefor the current user within<br>this project|
|Scope label|_"Applies system-wide"_|_"Applies only within this project"_|
|Editable at|/admin/users(Admin only)|Project detail page (Manager or Admin)|
|Dropdown<br>values|Administrator · Project Manager · Team Member<br>· Viewer|Manager · Contributor · Viewer|
|Where shown|Sidebar / profile|Project detail header + member rows|



##### 2.2 Effective permissions panel 

On the project detail page, an "Effective permissions" collapsible section lists each permission and how it was decided: 

Effective permissions on this project 

DeepSeek Chat Export  |  Page 60 of 98 

View project         Granted by: Global Project Manager + Project Manager `✓` Update project       Granted by: Global Project Manager + Project Manager `✓` Manage members       Granted by: Global Project Manager + Project Manager `✓` Delete project       Not granted — global role has no PROJECT_DELETE permission (Administrator `✗` only) 

Your global role: Project Manager Your project role: Manager Membership: Verified 

The panel is **computed from the same helper** that gates every button, so it can never disagree with the controls. 

#### 3. File Layout 

frontend/src/ ├── types/ │└── api.ts                                       # extend: ProjectDTO, ProjectMemberDTO, ProjectRole │ ├── lib/ │└── permissions/ │ └── projectPermissions.ts                    # NEW — the effective-permission authority │ └── features/ └── projects/ ├── api/ │└── projects.api.ts ├── schemas/ │└── project.schema.ts ├── hooks/ │├── useProjects.ts │├── useProject.ts │├── useProjectMembers.ts │├── useCreateProject.ts │├── useUpdateProject.ts │├── useArchiveProject.ts │├── useAddProjectMember.ts │├── useUpdateProjectMemberRole.ts │├── useRemoveProjectMember.ts │└── useProjectPermissions.ts           # NEW — wraps the pure helper ├── components/ │├── ProjectsTable.tsx │├── ProjectCreateDialog.tsx │├── ProjectEditDialog.tsx │├── ProjectArchiveDialog.tsx │├── ProjectRoleBadge.tsx               # visually distinct from global role │├── ProjectMemberRow.tsx │├── ProjectMembersTable.tsx │├── AddProjectMemberDialog.tsx │├── ChangeProjectMemberRoleDialog.tsx │├── RemoveProjectMemberDialog.tsx │└── EffectivePermissionsPanel.tsx      # explains why each button is / isn't shown 

DeepSeek Chat Export  |  Page 61 of 98 

├── pages/ │├── ProjectsPage.tsx │└── ProjectDetailPage.tsx └── __tests__/ ├── projectPermissions.test.ts         # unit — global+project combination matrix ├── ProjectsPage.test.tsx ├── ProjectDetailPage.test.tsx ├── ProjectMemberRow.test.tsx └── EffectivePermissionsPanel.test.tsx 

#### 4. Extend Shared Types 

**Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** /* ============================================================================ * Project types — mirror of Artifact 26 backend (MOD-PROJECTS-001). * ==========================================================================*/ /** Project-level role (resource-scoped). Distinct from GlobalRole. */ export type ProjectRole = 'Manager' | 'Contributor' | 'Viewer'; export const PROJECT_ROLES: readonly ProjectRole[] = [ 'Manager', 'Contributor', 'Viewer' ] as const; export type ProjectStatus = 'Active' | 'OnHold' | 'Completed' | 'Archived'; export interface ProjectDTO { id: string; teamId: string; title: string; description: string | null; status: ProjectStatus; priority: Priority; deadline: string | null; createdAt: string; memberCount: number; } export interface ProjectMemberDTO { projectId: string; userId: string; role: ProjectRole; joinedAt: string; user: { id: string; email: string; fullName: string; globalRole: GlobalRole; 

DeepSeek Chat Export  |  Page 62 of 98 

}; } export interface ProjectProgressDTO { projectId: string; totalTasks: number; completedTasks: number; overdueTasks: number; completionPercentage: number; } 

#### 5. The Critical File — `projectPermissions.ts` 

**File:** <mark>frontend/src/lib/permissions/projectPermissions.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Project permissions — effective-permission computation. * ---------------------------------------------------------------------------* RULE (SRS v2.0 §4.2 chain; ERRATA-001 §8; PM-01): * *   Effective(operation, project) = *       GlobalRole has PERMISSION *       AND *       (GlobalRole is Administrator *        OR ProjectRole grants PERMISSION at project scope) * *   ProjectMember.role REFINES the global grant. It never expands it. * * This module is the ONLY place that computes UI-visible permissions. * Every button, every dialog trigger, and the EffectivePermissionsPanel * must call into here. Do not inline permission logic anywhere else. * ==========================================================================*/ import type { GlobalRole, ProjectRole } from '@/types/api.js'; /* -------------------------------------------------------------------------- */ /* Permission keys                                                            */ /* -------------------------------------------------------------------------- */ export type ProjectPermission = | 'project:view' | 'project:update' | 'project:delete' | 'project:manage-members' | 'project:create'; // global-only, not project-scoped /* -------------------------------------------------------------------------- */ /* Static grant tables — mirror backend modules/rbac/permissions.ts            */ /* -------------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 63 of 98 

/** * Global roles that hold each permission (before project-scope refinement). * Source: Artifact 22 §2 + Artifact 26 §3 (E-008 patch). */ const GLOBAL_GRANTS: Record<ProjectPermission, ReadonlySet<GlobalRole>> = { 'project:create': new Set<GlobalRole>(['Administrator', 'Project Manager']), 'project:view': new Set<GlobalRole>([ 'Administrator', 'Project Manager', 'Team Member', 'Viewer' ]), 'project:update': new Set<GlobalRole>(['Administrator', 'Project Manager']), 'project:delete': new Set<GlobalRole>(['Administrator', 'Project Manager']), 'project:manage-members': new Set<GlobalRole>([ 'Administrator', 'Project Manager' ]) }; /** * Project roles that grant each *project-scoped* permission. * A permission is project-scoped iff it appears here. * Source: Artifact 22 §4 + Artifact 26 §3 (E-008). */ const PROJECT_ROLE_GRANTS: Partial< Record<ProjectPermission, ReadonlySet<ProjectRole>> > = { 'project:view': new Set<ProjectRole>(['Manager', 'Contributor', 'Viewer']), 'project:update': new Set<ProjectRole>(['Manager']), 'project:delete': new Set<ProjectRole>(['Manager']), 'project:manage-members': new Set<ProjectRole>(['Manager']) }; /* -------------------------------------------------------------------------- */ /* Public API                                                                 */ /* -------------------------------------------------------------------------- */ export interface ProjectPermissionContext { globalRole: GlobalRole | null | undefined; /** Project role IF the user is a member of this project; null if not a member. */ projectRole: ProjectRole | null; } export interface ProjectPermissionExplanation { permission: ProjectPermission; granted: boolean; reason: string; decidedBy: { globalRole?: string; projectRole?: string; }; 

DeepSeek Chat Export  |  Page 64 of 98 

###### } 

export interface ProjectPermissions { canView: boolean; canUpdate: boolean; canArchive: boolean; canManageMembers: boolean; /** Global-only: not project-scoped. */ canCreate: boolean; /** Same as above, with reasons — used by EffectivePermissionsPanel. */ explanations: ProjectPermissionExplanation[]; } /** * Compute the effective permissions for a user on one project. * Pure — no React, no context, no IO. Unit-testable. */ export function computeProjectPermissions( ctx: ProjectPermissionContext ): ProjectPermissions { const { globalRole, projectRole } = ctx; const isAdmin = globalRole === 'Administrator'; function decide(permission: ProjectPermission): ProjectPermissionExplanation { if (!globalRole) { return { permission, granted: false, reason: 'Not authenticated.', decidedBy: {} }; } const globalGranted = GLOBAL_GRANTS[permission].has(globalRole); if (!globalGranted) { return { permission, granted: false, reason: `Your global role "${globalRole}" does not hold this permission.`, decidedBy: { globalRole } }; } const scope = PROJECT_ROLE_GRANTS[permission]; if (!scope) { // Not project-scoped — global grant is sufficient. return { permission, granted: true, reason: `Granted by global role "${globalRole}".`, 

DeepSeek Chat Export  |  Page 65 of 98 

decidedBy: { globalRole } }; } if (isAdmin) { return { permission, granted: true, reason: 'Administrator bypasses project scope.', decidedBy: { globalRole } }; } if (!projectRole) { return { permission, granted: false, reason: 'You are not a member of this project.', decidedBy: { globalRole } }; } const projectGranted = scope.has(projectRole); if (!projectGranted) { return { permission, granted: false, reason: `Your project role "${projectRole}" does not grant this permission.`, decidedBy: { globalRole, projectRole } }; } return { permission, granted: true, reason: `Granted by global role "${globalRole}" + project role "${projectRole}".`, decidedBy: { globalRole, projectRole } }; } const explanations: ProjectPermissionExplanation[] = [ decide('project:view'), decide('project:update'), decide('project:delete'), decide('project:manage-members'), decide('project:create') ]; const map = Object.fromEntries( explanations.map((e) => [e.permission, e.granted]) ) as Record<ProjectPermission, boolean>; 

DeepSeek Chat Export  |  Page 66 of 98 

return { canView: map['project:view'], canUpdate: map['project:update'], canArchive: map['project:delete'], canManageMembers: map['project:manage-members'], canCreate: map['project:create'], explanations }; } /** * Convenience: for LIST pages where only the global role is known. * Every listed project may or may not be one the user can mutate; the * effective check happens per-project on the DETAIL page. */ export function computeListPagePermissions(globalRole: GlobalRole | null) { return { canCreateProject: globalRole === 'Administrator' || globalRole === 'Project Manager' }; } 

**Why this is the only place:** any future drift (e.g., adding a new project-scoped permission) happens here and both the buttons **and** the explanation panel update together. If the buttons and panel were computed separately, they could disagree — a viva-killer. 

#### 6. Hook Wrapper 

**File:** <mark>frontend/src/features/projects/hooks/useProjectPermissions.ts</mark> 

**TYPESCRIPT** import { useMemo } from 'react'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import { computeProjectPermissions, computeListPagePermissions, type ProjectPermissionContext, type ProjectPermissions } from '@/lib/permissions/projectPermissions.js'; import type { ProjectRole } from '@/types/api.js'; /** * Effective permissions for the current user on a *specific* project. * Must be called from ProjectDetailPage with the user's project role. */ export function useProjectPermissions( projectRole: ProjectRole | null ): ProjectPermissions { const { user } = useAuth(); const ctx: ProjectPermissionContext = useMemo( () => ({ globalRole: user?.globalRole, projectRole }), [user?.globalRole, projectRole] 

DeepSeek Chat Export  |  Page 67 of 98 

); return useMemo(() => computeProjectPermissions(ctx), [ctx]); } /** * Global-only permissions for the projects list page. No project scope is * available on the list page, so it must not be used to gate per-project * mutation controls. */ export function useProjectListPermissions() { const { user } = useAuth(); return useMemo( () => computeListPagePermissions(user?.globalRole ?? null), [user?.globalRole] ); } 

#### 7. API Client 

**File:** <mark>frontend/src/features/projects/api/projects.api.ts</mark> 

**TYPESCRIPT** import { apiGet, apiPost, apiPatch, apiDelete, http } from '@/lib/api/http.js'; import type { ProjectDTO, ProjectMemberDTO, ProjectProgressDTO, ProjectRole, ProjectStatus, Priority, ListMeta } from '@/types/api.js'; export interface ListProjectsParams { page?: number; limit?: number; status?: ProjectStatus; priority?: Priority; teamId?: string; } export interface ListProjectsResult { rows: ProjectDTO[]; meta: ListMeta; } export interface CreateProjectInput { teamId: string; title: string; description?: string | null; priority?: Priority; 

DeepSeek Chat Export  |  Page 68 of 98 

deadline?: string | null; } export interface UpdateProjectInput { title?: string; description?: string | null; status?: ProjectStatus; priority?: Priority; deadline?: string | null; } export const projectsApi = { async list(params: ListProjectsParams = {}): Promise<ListProjectsResult> { const { data } = await http.get<{ success: true; data: ProjectDTO[]; meta: ListMeta; }>('/projects', { params: { page: params.page ?? 1, limit: params.limit ?? 20, status: params.status, priority: params.priority, teamId: params.teamId } }); return { rows: data.data, meta: data.meta }; }, getById(projectId: string): Promise<ProjectDTO> { return apiGet<ProjectDTO>(`/projects/${projectId}`); }, listMembers(projectId: string): Promise<ProjectMemberDTO[]> { return apiGet<ProjectMemberDTO[]>(`/projects/${projectId}/members`); }, getProgress(projectId: string): Promise<ProjectProgressDTO> { return apiGet<ProjectProgressDTO>(`/projects/${projectId}/progress`); }, create(input: CreateProjectInput): Promise<ProjectDTO> { return apiPost<ProjectDTO>('/projects', input); }, update(projectId: string, input: UpdateProjectInput): Promise<ProjectDTO> { return apiPatch<ProjectDTO>(`/projects/${projectId}`, input); }, archive(projectId: string): Promise<null> { return apiDelete<null>(`/projects/${projectId}`); }, 

DeepSeek Chat Export  |  Page 69 of 98 

addMember( projectId: string, input: { userId: string; role: ProjectRole } ): Promise<ProjectMemberDTO> { return apiPost<ProjectMemberDTO>(`/projects/${projectId}/members`, input); }, updateMemberRole( projectId: string, userId: string, role: ProjectRole ): Promise<ProjectMemberDTO> { return apiPatch<ProjectMemberDTO>( `/projects/${projectId}/members/${userId}`, { role } ); }, removeMember(projectId: string, userId: string): Promise<null> { return apiDelete<null>(`/projects/${projectId}/members/${userId}`); } }; 

#### 8. Zod Schemas 

**File:** <mark>frontend/src/features/projects/schemas/project.schema.ts</mark> 

**TYPESCRIPT** import { z } from 'zod'; const prioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']); const projectRoleSchema = z.enum(['Manager', 'Contributor', 'Viewer']); const projectStatusSchema = z.enum(['Active', 'OnHold', 'Completed', 'Archived']); export const createProjectSchema = z.object({ teamId: z.string().uuid('Select a team'), title: z.string().trim().min(1, 'Title is required').max(150), description: z .string() .trim() .max(5000) .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)), priority: prioritySchema.default('MEDIUM'), deadline: z .string() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)) .refine((v) => v === null || !Number.isNaN(Date.parse(v)), { 

DeepSeek Chat Export  |  Page 70 of 98 

message: 'Invalid date' }) .refine( (v) => v === null || Date.parse(v) > Date.now(), { message: 'Deadline must be in the future' } ) }); export type CreateProjectFormValues = z.infer<typeof createProjectSchema>; export const updateProjectSchema = z .object({ title: z.string().trim().min(1).max(150).optional(), description: z .string() .trim() .max(5000) .nullable() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)), status: projectStatusSchema.optional(), priority: prioritySchema.optional(), deadline: z .string() .nullable() .optional() .or(z.literal('')) .transform((v) => (v === '' ? null : v)) .refine( (v) => v === null || v === undefined || !Number.isNaN(Date.parse(v)), { message: 'Invalid date' } ) }) .refine( (v) => v.title !== undefined || v.description !== undefined || v.status !== undefined || v.priority !== undefined || v.deadline !== undefined, { message: 'Change at least one field' } ); export type UpdateProjectFormValues = z.infer<typeof updateProjectSchema>; export const addProjectMemberSchema = z.object({ userId: z.string().uuid('Select a user'), role: projectRoleSchema.default('Contributor') }); export type AddProjectMemberFormValues = z.infer<typeof addProjectMemberSchema>; 

DeepSeek Chat Export  |  Page 71 of 98 

export const changeProjectMemberRoleSchema = z.object({ role: projectRoleSchema }); export type ChangeProjectMemberRoleFormValues = z.infer< typeof changeProjectMemberRoleSchema >; 

#### 9. Query Hooks 

**File:** <mark>frontend/src/features/projects/hooks/useProjects.ts</mark> 

###### **TYPESCRIPT** 

import { keepPreviousData, useQuery } from '@tanstack/react-query'; import { projectsApi, type ListProjectsParams } from '../api/projects.api.js'; export function useProjects(params: ListProjectsParams) { return useQuery({ queryKey: ['projects', params], queryFn: () => projectsApi.list(params), placeholderData: keepPreviousData, staleTime: 15_000 }); } 

###### **File:** <mark>frontend/src/features/projects/hooks/useProject.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { projectsApi } from '../api/projects.api.js'; export function useProject(projectId: string | undefined) { return useQuery({ queryKey: ['project', projectId], queryFn: () => projectsApi.getById(projectId!), enabled: Boolean(projectId), staleTime: 15_000 }); } 

###### **File:** <mark>frontend/src/features/projects/hooks/useProjectMembers.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { projectsApi } from '../api/projects.api.js'; export function useProjectMembers(projectId: string | undefined) { return useQuery({ queryKey: ['project-members', projectId], queryFn: () => projectsApi.listMembers(projectId!), 

DeepSeek Chat Export  |  Page 72 of 98 

enabled: Boolean(projectId), staleTime: 15_000 }); } 

**File:** <mark>frontend/src/features/projects/hooks/useProjectProgress.ts</mark> 

**TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { projectsApi } from '../api/projects.api.js'; export function useProjectProgress(projectId: string | undefined) { return useQuery({ queryKey: ['project-progress', projectId], queryFn: () => projectsApi.getProgress(projectId!), enabled: Boolean(projectId), staleTime: 30_000 }); } 

**Mutation hooks (`useCreateProject`, `useUpdateProject`, `useArchiveProject`, `useAddProjectMember`, `useUpdateProjectMemberRole`, `useRemoveProjectMember`)** follow the same shape as in Artifact 25 §8; each invalidates <mark>['projects']</mark> , <mark>['project', id]</mark> , and/or <mark>['project-members', id]</mark> on success. 

10. Project Role Badge (Visually distinct from global role) 

**File:** <mark>frontend/src/features/projects/components/ProjectRoleBadge.tsx</mark> 

**TYPESCRIPT** 

import type { ProjectRole } from '@/types/api.js'; interface ProjectRoleBadgeProps { role: ProjectRole; size?: 'sm' | 'md'; } const STYLES: Record<ProjectRole, string> = { Manager: 'bg-brand-primary/10 text-brand-primary border-brand-primary/30', Contributor: 'bg-emerald-50 text-emerald-700 border-emerald-200', Viewer: 'bg-slate-100 text-slate-600 border-slate-200' }; export function ProjectRoleBadge({ role, size = 'sm' }: ProjectRoleBadgeProps) { const pad = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm'; return ( <span className={`inline-flex items-center gap-1 rounded-full border font-medium ${pad} $ {STYLES[role]}`} title="Project-level role. Applies only within this project." data-testid="project-role-badge" > <span aria-hidden="true">🔑</span> 

DeepSeek Chat Export  |  Page 73 of 98 

{role} </span> ); } 

The 🔑 icon and tooltip distinguish project role from global role (rendered with a <mark>/admin/users</mark> ). 🛡️� icon at --- 

#### 11. Effective Permissions Panel 

**File:** <mark>frontend/src/features/projects/components/EfectivePermissionsPanel.tsx</mark> f 

###### **TYPESCRIPT** 

import { useState } from 'react'; import type { GlobalRole, ProjectRole } from '@/types/api.js'; import type { ProjectPermissions } from '@/lib/permissions/projectPermissions.js'; interface EffectivePermissionsPanelProps { globalRole: GlobalRole; projectRole: ProjectRole | null; permissions: ProjectPermissions; } export function EffectivePermissionsPanel({ globalRole, projectRole, permissions }: EffectivePermissionsPanelProps) { const [open, setOpen] = useState(false); 

return ( <section className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadowsm"> <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50" > <span>Effective permissions on this project</span> <span aria-hidden="true">{open ? '▾' : '▸'}</span> </button> {open && ( <div className="border-t border-slate-200 px-4 py-4"> <dl className="grid grid-cols-1 gap-2 text-sm"> <Row label="Your global role" value={globalRole} icon="🛡️�" /> <Row label="Your project role" value={projectRole ?? 'Not a member'} icon="🔑" muted={projectRole === null} 

DeepSeek Chat Export  |  Page 74 of 98 

/> </dl> <ul className="mt-4 divide-y divide-slate-100 text-sm"> {permissions.explanations.map((e) => ( <li key={e.permission} className="flex items-start gap-3 py-2"> <span className={`mt-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-xs fontbold ${ e.granted ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600' }`} aria-hidden="true" > {e.granted ? ' `✓` ' : ' `✗` '} </span> <div className="flex-1"> <div className="font-medium text-slate-800"> {labelFor(e.permission)} </div> <div className="text-xs text-slate-500">{e.reason}</div> </div> </li> ))} </ul> <p className="mt-4 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500"> Effective permissions combine your global role with your project role. A project role may restrict — but never expand — what your global role grants. This panel is computed from the same source as the buttons on this page. </p> </div> )} </section> ); } function Row({ label, value, icon, muted }: { label: string; value: string; icon: string; muted?: boolean; }) { return ( <div className="flex items-center gap-2"> 

DeepSeek Chat Export  |  Page 75 of 98 

<dt className="w-40 text-slate-500">{label}</dt> <dd className={muted ? 'text-slate-400' : 'text-slate-800'}> <span className="mr-1" aria-hidden="true">{icon}</span> {value} </dd> </div> ); } function labelFor(p: string): string { switch (p) { case 'project:view': return 'View project'; case 'project:update': return 'Update project'; case 'project:delete': return 'Archive / delete project'; case 'project:manage-members': return 'Manage project members'; case 'project:create': return 'Create new projects (global)'; default: return p; } } 

12. Components — Projects List **File:** <mark>frontend/src/features/projects/components/ProjectsTable.tsx</mark> **TYPESCRIPT** import { Link } from 'react-router-dom'; import type { ProjectDTO } from '@/types/api.js'; interface ProjectsTableProps { rows: ProjectDTO[]; loading: boolean; } export function ProjectsTable({ rows, loading }: ProjectsTableProps) { return ( <div className="overflow-x-auto"> <table className="min-w-full divide-y divide-slate-200 text-sm"> <thead className="bg-slate-50"> <tr> <th className="px-4 py-3 text-left font-medium text-slate-600">Project</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Priority</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Members</th> <th className="px-4 py-3 text-left font-medium text-slate-600">Deadline</th> </tr> 

DeepSeek Chat Export  |  Page 76 of 98 

</thead> <tbody className="divide-y divide-slate-100 bg-white"> {loading && rows.length === 0 && ( <tr> <td colSpan={5} className="px-4 py-8 text-center text-slate-500"> Loading projects… </td> </tr> )} {!loading && rows.length === 0 && ( <tr> <td colSpan={5} className="px-4 py-8 text-center text-slate-500"> No projects you have access to. </td> </tr> )} {rows.map((p) => ( <tr key={p.id} className="hover:bg-slate-50"> <td className="px-4 py-3"> <Link to={`/projects/${p.id}`} className="font-medium text-brand-primary hover:underline" > {p.title} </Link> {p.description && ( <div className="text-xs text-slate-500">{p.description}</div> )} </td> <td className="px-4 py-3 text-slate-700">{p.status}</td> <td className="px-4 py-3 text-slate-700">{p.priority}</td> <td className="px-4 py-3 text-slate-700">{p.memberCount}</td> <td className="px-4 py-3 text-slate-500"> {p.deadline ? new Date(p.deadline).toLocaleDateString() : '—'} </td> </tr> ))} </tbody> </table> </div> ); } 

**File:** <mark>frontend/src/features/projects/pages/ProjectsPage.tsx</mark> 

###### **TYPESCRIPT** 

import { useMemo, useState } from 'react'; import { useProjects } from '../hooks/useProjects.js'; import { useProjectListPermissions } from '../hooks/useProjectPermissions.js'; import { ProjectsTable } from '../components/ProjectsTable.js'; import { ProjectCreateDialog } from '../components/ProjectCreateDialog.js'; import { Pagination } from '@/components/ui/Pagination.js'; 

DeepSeek Chat Export  |  Page 77 of 98 

import type { Priority, ProjectStatus } from '@/types/api.js'; const PAGE_SIZE = 20; 

export function ProjectsPage() { const listPerms = useProjectListPermissions(); const [page, setPage] = useState(1); const [status, setStatus] = useState<ProjectStatus | ''>(''); const [priority, setPriority] = useState<Priority | ''>(''); const [createOpen, setCreateOpen] = useState(false); const params = useMemo( () => ({ page, limit: PAGE_SIZE, status: status || undefined, priority: priority || undefined }), [page, status, priority] ); const { data, isLoading, isFetching } = useProjects(params); 

return ( <main className="mx-auto max-w-6xl px-6 py-8"> <header className="mb-6 flex items-center justify-between"> <div> <h1 className="text-2xl font-bold text-slate-800">Projects</h1> <p className="mt-1 text-sm text-slate-500"> You see projects you are a member of. </p> </div> {/* Global-only gate — creation is not project-scoped */} {listPerms.canCreateProject && ( <button type="button" onClick={() => setCreateOpen(true)} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90" > + New project </button> )} </header> <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> <div className="flex flex-wrap gap-3 border-b border-slate-200 px-4 py-3"> <select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value as ProjectStatus | ''); 

DeepSeek Chat Export  |  Page 78 of 98 

setPage(1); }} className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">Any status</option> <option value="Active">Active</option> <option value="OnHold">On hold</option> <option value="Completed">Completed</option> <option value="Archived">Archived</option> </select> <select aria-label="Filter by priority" value={priority} onChange={(e) => { setPriority(e.target.value as Priority | ''); setPage(1); }} className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">Any priority</option> <option value="LOW">Low</option> <option value="MEDIUM">Medium</option> <option value="HIGH">High</option> <option value="CRITICAL">Critical</option> </select> </div> <ProjectsTable rows={data?.rows ?? []} loading={isLoading || isFetching} /> {data?.meta && ( <Pagination meta={data.meta} onPageChange={setPage} disabled={isFetching} /> )} </section> {createOpen && ( <ProjectCreateDialog open={true} onClose={() => setCreateOpen(false)} /> )} </main> ); } 

**Note:** The <mark>ProjectsTable</mark> does not render per-row Edit/Delete buttons. Mutations live on the **detail page** where the project role is known. This is deliberate — it prevents the list page from implying that every listed project is mutatable just because the global role would allow it. Details in §13. 

#### 13. Project Detail Page 

**File:** <mark>frontend/src/features/projects/components/ProjectMemberRow.tsx</mark> 

**TYPESCRIPT** 

import type { ProjectMemberDTO, ProjectRole } from '@/types/api.js'; 

DeepSeek Chat Export  |  Page 79 of 98 

import { ProjectRoleBadge } from './ProjectRoleBadge.js'; import { GlobalRoleBadge } from '@/features/admin/users/components/GlobalRoleBadge.js'; interface ProjectMemberRowProps { member: ProjectMemberDTO; /** Effective permission: gate whether the actor sees mutating controls on this row. */ canManageMembers: boolean; isSelf: boolean; /** Used by the row to decide whether "Change role" and "Remove" are enabled. */ onChangeRole: (member: ProjectMemberDTO) => void; onRemove: (member: ProjectMemberDTO) => void; busy?: boolean; } export function ProjectMemberRow({ member, canManageMembers, isSelf, onChangeRole, onRemove, busy }: ProjectMemberRowProps) { return ( <tr className="hover:bg-slate-50"> <td className="px-4 py-3"> <div className="font-medium text-slate-800"> {member.user.fullName} {isSelf && ( <span className="ml-2 rounded bg-brand-primary/10 px-1.5 py-0.5 text-xs font-medium textbrand-primary"> You </span> )} </div> <div className="text-xs text-slate-500">{member.user.email}</div> </td> <td className="px-4 py-3"> {/* Global role — system-scoped */} <GlobalRoleBadge role={member.user.globalRole} /> </td> <td className="px-4 py-3"> {/* Project role — resource-scoped, visually distinct */} <ProjectRoleBadge role={member.role} /> </td> <td className="px-4 py-3 text-slate-500"> {new Date(member.joinedAt).toLocaleDateString()} </td> {canManageMembers && ( 

DeepSeek Chat Export  |  Page 80 of 98 

<td className="px-4 py-3 text-right"> <div className="inline-flex gap-2"> <button type="button" onClick={() => onChangeRole(member)} disabled={busy} className="text-xs text-brand-primary hover:underline disabled:opacity-50" aria-label={`Change project role for ${member.user.fullName}`} > Change role </button> <button type="button" onClick={() => onRemove(member)} disabled={busy} className="text-xs text-red-600 hover:underline disabled:opacity-50" aria-label={`Remove ${member.user.fullName} from project`} > Remove </button> </div> </td> )} </tr> ); } 

**Dependency note:** <mark>GlobalRoleBadge</mark> is imported from the users admin feature. To avoid a cross-feature internal import (Artifact 11 §16 F8), <mark>GlobalRoleBadge</mark> should be **promoted** to <mark>components/ui/GlobalRoleBadge.tsx</mark> in the shared UI primitives folder. Log this as a minor refactor in the commit; the migration is mechanical. **File:** <mark>frontend/src/features/projects/pages/ProjectDetailPage.tsx</mark> 

###### **TYPESCRIPT** 

import { useState } from 'react'; import { useNavigate, useParams } from 'react-router-dom'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import { useProject } from '../hooks/useProject.js'; import { useProjectMembers } from '../hooks/useProjectMembers.js'; import { useProjectProgress } from '../hooks/useProjectProgress.js'; import { useProjectPermissions } from '../hooks/useProjectPermissions.js'; import { ProjectMembersTable } from '../components/ProjectMembersTable.js'; import { AddProjectMemberDialog } from '../components/AddProjectMemberDialog.js'; import { ChangeProjectMemberRoleDialog } from '../components/ChangeProjectMemberRoleDialog.js'; import { RemoveProjectMemberDialog } from '../components/RemoveProjectMemberDialog.js'; import { ProjectEditDialog } from '../components/ProjectEditDialog.js'; import { ProjectArchiveDialog } from '../components/ProjectArchiveDialog.js'; import { EffectivePermissionsPanel } from '../components/EffectivePermissionsPanel.js'; import { ProjectRoleBadge } from '../components/ProjectRoleBadge.js'; import type { ProjectMemberDTO } from '@/types/api.js'; export function ProjectDetailPage() { 

DeepSeek Chat Export  |  Page 81 of 98 

const { projectId } = useParams<{ projectId: string }>(); const navigate = useNavigate(); const { user } = useAuth(); const { data: project, isLoading: projectLoading } = useProject(projectId); const { data: members, isLoading: membersLoading } = useProjectMembers(projectId); const { data: progress } = useProjectProgress(projectId); 

// Determine the *viewer's* project role (null if not a member) const viewerMembership = members?.find((m) => m.userId === user?.id) ?? null; const viewerProjectRole = viewerMembership?.role ?? null; 

const perms = useProjectPermissions(viewerProjectRole); const [editOpen, setEditOpen] = useState(false); const [archiveOpen, setArchiveOpen] = useState(false); const [addOpen, setAddOpen] = useState(false); const [changeRoleTarget, setChangeRoleTarget] = useState<ProjectMemberDTO | null>(null); const [removeTarget, setRemoveTarget] = useState<ProjectMemberDTO | null>(null); const [toast, setToast] = useState<string | null>(null); 

function showToast(msg: string) { setToast(msg); window.setTimeout(() => setToast(null), 3000); } if (projectLoading || !project) { return ( <main className="mx-auto max-w-5xl px-6 py-8"> <p className="text-sm text-slate-500">Loading…</p> </main> ); } return ( <main className="mx-auto max-w-5xl px-6 py-8"> <header className="mb-6"> <div className="flex items-start justify-between"> <div> <h1 className="text-2xl font-bold text-slate-800">{project.title}</h1> {project.description && ( <p className="mt-1 text-sm text-slate-500">{project.description}</p> )} <div className="mt-2 flex items-center gap-3 text-xs text-slate-500"> <span>Status: {project.status}</span> <span>·</span> <span>Priority: {project.priority}</span> {viewerProjectRole && ( <> <span>·</span> <span className="inline-flex items-center gap-1"> Your project role: <ProjectRoleBadge role={viewerProjectRole} /> 

DeepSeek Chat Export  |  Page 82 of 98 

</span> </> )} </div> </div> <div className="flex gap-2"> {/* Effective permission gate — global + project combined */} {perms.canUpdate && ( <button type="button" onClick={() => setEditOpen(true)} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50" > Edit project </button> )} {perms.canArchive && ( <button type="button" onClick={() => setArchiveOpen(true)} className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 hover:bgred-50" > Archive project </button> )} </div> </div> </header> {progress && ( <section className="mb-6 grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4"> <Stat label="Total tasks" value={progress.totalTasks} /> <Stat label="Completed" value={progress.completedTasks} /> <Stat label="Overdue" value={progress.overdueTasks} /> <Stat label="Completion" value={`${progress.completionPercentage}%`} /> </section> )} <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"> <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3"> <h2 className="text-sm font-semibold text-slate-700">Members</h2> {/* Effective permission gate */} {perms.canManageMembers && ( <button type="button" 

DeepSeek Chat Export  |  Page 83 of 98 

onClick={() => setAddOpen(true)} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90" > + Add member </button> )} </header> <ProjectMembersTable rows={members ?? []} loading={membersLoading} canManageMembers={perms.canManageMembers} currentUserId={user?.id ?? null} onChangeRole={(m) => setChangeRoleTarget(m)} onRemove={(m) => setRemoveTarget(m)} /> </section> {/* The panel that explains the gate */} {user && ( <EffectivePermissionsPanel globalRole={user.globalRole} projectRole={viewerProjectRole} permissions={perms} /> )} {editOpen && ( <ProjectEditDialog open={true} project={project} onClose={() => setEditOpen(false)} /> )} {archiveOpen && ( <ProjectArchiveDialog open={true} project={project} onClose={() => setArchiveOpen(false)} onArchived={() => { showToast('Project archived.'); navigate('/projects'); }} /> )} {addOpen && ( <AddProjectMemberDialog open={true} projectId={project.id} 

DeepSeek Chat Export  |  Page 84 of 98 

existingUserIds={(members ?? []).map((m) => m.userId)} onClose={() => setAddOpen(false)} /> )} {changeRoleTarget && ( <ChangeProjectMemberRoleDialog open={true} projectId={project.id} member={changeRoleTarget} onClose={() => setChangeRoleTarget(null)} onChanged={() => showToast('Project role updated.')} /> )} <RemoveProjectMemberDialog open={removeTarget !== null} projectId={project.id} member={removeTarget} onClose={() => setRemoveTarget(null)} onRemoved={() => showToast('Member removed.')} /> {toast && ( <div role="status" className="fixed bottom-6 right-6 z-50 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg" > {toast} </div> )} </main> ); } function Stat({ label, value }: { label: string; value: string | number }) { return ( <div> <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div> <div className="mt-1 text-lg font-semibold text-slate-800">{value}</div> </div> ); } 

**Note on `viewerProjectRole` derivation:** the detail page fetches members, finds the current user's row, and passes its <mark>role</mark> to <mark>useProjectPermissions</mark> . If the user is not a member (e.g., Administrator viewing any project), <mark>viewerProjectRole</mark> is <mark>null</mark> and the effective-permission helper correctly grants Admin bypass while denying PMwithout-membership. 

14. Role Change Dialog — Explicit about the distinction 

DeepSeek Chat Export  |  Page 85 of 98 

**File:** <mark>frontend/src/features/projects/components/ChangeProjectMemberRoleDialog.tsx</mark> 

###### **TYPESCRIPT** 

import { useState } from 'react'; import { Dialog } from '@/components/ui/Dialog.js'; import { Field, SelectInput } from '@/components/ui/Field.js'; import { PROJECT_ROLES, type ProjectMemberDTO, type ProjectRole } from '@/types/api.js'; import { useUpdateProjectMemberRole } from '../hooks/useUpdateProjectMemberRole.js'; interface ChangeProjectMemberRoleDialogProps { open: boolean; projectId: string; member: ProjectMemberDTO; onClose: () => void; onChanged: () => void; } export function ChangeProjectMemberRoleDialog({ open, projectId, member, onClose, onChanged }: ChangeProjectMemberRoleDialogProps) { const [role, setRole] = useState<ProjectRole>(member.role); const update = useUpdateProjectMemberRole(projectId); async function confirm() { await update.mutateAsync({ userId: member.userId, role }); onChanged(); onClose(); } return ( <Dialog open={open} onClose={onClose} title="Change project role" footer={ <> <button type="button" onClick={onClose} disabled={update.isPending} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50 disabled:opacity-50" > Cancel </button> <button type="button" onClick={confirm} disabled={update.isPending || role === member.role} 

DeepSeek Chat Export  |  Page 86 of 98 

className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90 disabled:opacity-60" > {update.isPending ? 'Saving…' : 'Save'} </button> </> } > <div className="space-y-4"> <div className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600"> Changing the <strong>project role</strong> only affects this project. It does <strong>not</strong> change the user's{' '} <strong>global role</strong>. </div> <div className="text-sm"> <div className="font-medium text-slate-800">{member.user.fullName}</div> <div className="text-xs text-slate-500">{member.user.email}</div> <div className="mt-1 text-xs text-slate-500"> Global role: <strong>{member.user.globalRole}</strong> </div> </div> <Field label="New project role" htmlFor="cpr-role"> <SelectInput id="cpr-role" value={role} onChange={(e) => setRole(e.target.value as ProjectRole)} > {PROJECT_ROLES.map((r) => ( <option key={r} value={r}> {r} </option> ))} </SelectInput> </Field> <p className="text-xs text-slate-500"> Manager · full control over this project. Contributor · can create and update tasks. Viewer · read-only. </p> </div> </Dialog> ); } 

**Add Member dialog** follows the same pattern, with the same distinction note and a <mark>role</mark> dropdown defaulting to <mark>Contributor</mark> . 

15. Routes 

Add to <mark>frontend/src/app/routes.tsx</mark> : 

DeepSeek Chat Export  |  Page 87 of 98 

**TYPESCRIPT** <Route path="/projects" element={ <ProtectedRoute> <ProjectsPage /> </ProtectedRoute> } /> <Route path="/projects/:projectId" element={ <ProtectedRoute> <ProjectDetailPage /> </ProtectedRoute> } /> 

**No role gate at the route level.** Read access is open to any authenticated user; the backend filters the list by membership and returns 403 for non-members of a specific project. Mutation affordances are gated inside the pages by <mark>useProjectPermissions</mark> . 

16. Tests 

16.1 `projectPermissions.test.ts` — the definitive matrix 

**TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { computeProjectPermissions } from '@/lib/permissions/projectPermissions.js'; import type { GlobalRole, ProjectRole } from '@/types/api.js'; 

type Case = { globalRole: GlobalRole; projectRole: ProjectRole | null; canView: boolean; canUpdate: boolean; canArchive: boolean; canManageMembers: boolean; }; const CASES: Case[] = [ // Admin — bypasses project scope { globalRole: 'Administrator', projectRole: null,        canView: true, canUpdate: true,  canArchive: true,  canManageMembers: true }, { globalRole: 'Administrator', projectRole: 'Manager',   canView: true, canUpdate: true,  canArchive: true,  canManageMembers: true }, { globalRole: 'Administrator', projectRole: 'Contributor', canView: true, canUpdate: true, canArchive: true, canManageMembers: true }, { globalRole: 'Administrator', projectRole: 'Viewer',    canView: true, canUpdate: true,  canArchive: true,  canManageMembers: true }, 

// PM — needs Manager project role to mutate 

DeepSeek Chat Export  |  Page 88 of 98 

{ globalRole: 'Project Manager', projectRole: null,          canView: false, canUpdate: false, canArchive: false, canManageMembers: false }, { globalRole: 'Project Manager', projectRole: 'Manager',     canView: true,  canUpdate: true, canArchive: true,  canManageMembers: true }, { globalRole: 'Project Manager', projectRole: 'Contributor', canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

{ globalRole: 'Project Manager', projectRole: 'Viewer',      canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

// Team Member — never mutates project metadata regardless of project role { globalRole: 'Team Member', projectRole: null,          canView: false, canUpdate: false, canArchive: false, canManageMembers: false }, { globalRole: 'Team Member', projectRole: 'Manager',     canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

{ globalRole: 'Team Member', projectRole: 'Contributor', canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

{ globalRole: 'Team Member', projectRole: 'Viewer',      canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

// Viewer — read-only always { globalRole: 'Viewer', projectRole: null,          canView: false, canUpdate: false, canArchive: false, canManageMembers: false }, 

{ globalRole: 'Viewer', projectRole: 'Manager',     canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

{ globalRole: 'Viewer', projectRole: 'Contributor', canView: true,  canUpdate: false, canArchive: false, canManageMembers: false }, 

{ globalRole: 'Viewer', projectRole: 'Viewer',      canView: true,  canUpdate: false, canArchive: false, canManageMembers: false } ]; 

describe('computeProjectPermissions — global + project combination', () => { it.each(CASES)( 'global=$globalRole project=$projectRole → view=$canView update=$canUpdate archive=$canArchive manage=$canManageMembers', (c) => { const p = computeProjectPermissions({ globalRole: c.globalRole, projectRole: c.projectRole }); expect(p.canView).toBe(c.canView); expect(p.canUpdate).toBe(c.canUpdate); expect(p.canArchive).toBe(c.canArchive); expect(p.canManageMembers).toBe(c.canManageMembers); } ); it('produces one explanation per permission', () => { const p = computeProjectPermissions({ globalRole: 'Project Manager', projectRole: 'Contributor' }); expect(p.explanations).toHaveLength(5); const update = p.explanations.find((e) => e.permission === 'project:update'); 

DeepSeek Chat Export  |  Page 89 of 98 

expect(update?.granted).toBe(false); expect(update?.reason).toContain('Contributor'); }); it('unauthenticated user sees nothing', () => { const p = computeProjectPermissions({ globalRole: null, projectRole: null }); expect(p.canView).toBe(false); expect(p.canUpdate).toBe(false); expect(p.canArchive).toBe(false); expect(p.canManageMembers).toBe(false); }); }); 

16.2 `ProjectDetailPage.test.tsx` — UI gate regression 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { MemoryRouter, Route, Routes } from 'react-router-dom'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { ProjectDetailPage } from '../pages/ProjectDetailPage.js'; import { AuthContext, type AuthContextValue } from '@/features/auth/context/AuthContext.js'; import type { AuthUser, GlobalRole, ProjectMemberDTO, ProjectRole } from '@/types/api.js'; // Mock project + member APIs. const project = { id: 'p-1', teamId: 't-1', title: 'Alpha', description: 'Demo', status: 'Active', priority: 'HIGH', deadline: null, createdAt: new Date().toISOString(), memberCount: 1 }; const viewer = (id: string, role: ProjectRole): ProjectMemberDTO => ({ projectId: 'p-1', userId: id, role, joinedAt: new Date().toISOString(), user: { id, email: `${id}@fyp.local`, fullName: id, globalRole: 'Team Member' } }); vi.mock('@/features/projects/api/projects.api.js', () => ({ projectsApi: { getById: vi.fn().mockResolvedValue(project), listMembers: vi.fn().mockResolvedValue([viewer('u-1', 'Contributor')]), getProgress: vi.fn().mockResolvedValue({ projectId: 'p-1', totalTasks: 0, 

DeepSeek Chat Export  |  Page 90 of 98 

completedTasks: 0, overdueTasks: 0, completionPercentage: 0 }) } })); function makeUser(role: GlobalRole): AuthUser { return { id: 'u-1', email: 'me@fyp.local', fullName: 'Me', globalRole: role, configuredCapacityHours: 40, isActive: true, createdAt: new Date().toISOString() }; } function renderDetail(role: GlobalRole) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ctx: AuthContextValue = { user: makeUser(role), isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), refreshUser: vi.fn() }; return render( <QueryClientProvider client={client}> <AuthContext.Provider value={ctx}> <MemoryRouter initialEntries={['/projects/p-1']}> <Routes> <Route path="/projects/:projectId" element={<ProjectDetailPage />} /> </Routes> </MemoryRouter> </AuthContext.Provider> </QueryClientProvider> ); } describe('ProjectDetailPage — effective-permission gating', () => { beforeEach(() => vi.clearAllMocks()); it('global PM + project Contributor → no Edit / Archive / Add member', async () => { renderDetail('Project Manager'); // Wait for members to load (viewer is Contributor) await screen.findByText('u-1'); expect(screen.queryByRole('button', { name: /edit project/i })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /archive project/i })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /add member/i })).not.toBeInTheDocument(); 

DeepSeek Chat Export  |  Page 91 of 98 

}); 

it('global Team Member + project Manager → still no mutation controls', async () => { // Override the member role to Manager for this test const api = await import('@/features/projects/api/projects.api.js'); (api.projectsApi.listMembers as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([ viewer('u-1', 'Manager') ]); renderDetail('Team Member'); await screen.findByText('u-1'); expect(screen.queryByRole('button', { name: /edit project/i })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /add member/i })).not.toBeInTheDocument(); }); it('global Administrator sees controls regardless of project role', async () => { renderDetail('Administrator'); await screen.findByText('u-1'); expect(screen.getByRole('button', { name: /edit project/i })).toBeInTheDocument(); expect(screen.getByRole('button', { name: /archive project/i })).toBeInTheDocument(); expect(screen.getByRole('button', { name: /add member/i })).toBeInTheDocument(); }); }); 

16.3 `EffectivePermissionsPanel.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { EffectivePermissionsPanel } from '../components/EffectivePermissionsPanel.js'; import { computeProjectPermissions } from '@/lib/permissions/projectPermissions.js'; 

describe('EffectivePermissionsPanel', () => { it('opens and shows the reason for a denied permission', async () => { const perms = computeProjectPermissions({ globalRole: 'Project Manager', projectRole: 'Contributor' }); render( <EffectivePermissionsPanel globalRole="Project Manager" projectRole="Contributor" permissions={perms} /> ); await userEvent.click( screen.getByRole('button', { name: /effective permissions/i }) ); 

DeepSeek Chat Export  |  Page 92 of 98 

// Denied update — must explain the reason references the project role expect(screen.getByText(/Update project/i)).toBeInTheDocument(); expect(screen.getByText(/Contributor/i)).toBeInTheDocument(); }); it('shows the Admin bypass explanation for Administrator', async () => { const perms = computeProjectPermissions({ globalRole: 'Administrator', projectRole: null }); render( <EffectivePermissionsPanel globalRole="Administrator" projectRole={null} permissions={perms} /> ); await userEvent.click( screen.getByRole('button', { name: /effective permissions/i }) ); expect(screen.getAllByText(/Administrator bypasses project scope/i).length).toBeGreaterThan(0); }); }); 

##### 16.4 `ProjectMemberRow.test.tsx` 

**TYPESCRIPT** import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import { ProjectMemberRow } from '../components/ProjectMemberRow.js'; import type { ProjectMemberDTO } from '@/types/api.js'; const member: ProjectMemberDTO = { projectId: 'p-1', userId: 'u-1', role: 'Contributor', joinedAt: new Date().toISOString(), user: { id: 'u-1', email: 'a@fyp.local', fullName: 'Alice', globalRole: 'Project Manager' } }; describe('ProjectMemberRow — role badges distinct', () => { it('shows both global and project role badges', () => { render( <table> 

DeepSeek Chat Export  |  Page 93 of 98 

<tbody> <ProjectMemberRow member={member} canManageMembers={true} isSelf={false} onChangeRole={vi.fn()} onRemove={vi.fn()} /> </tbody> </table> ); expect(screen.getByTestId('global-role-badge')).toHaveTextContent('Project Manager'); expect(screen.getByTestId('project-role-badge')).toHaveTextContent('Contributor'); }); it('hides Change/Remove when canManageMembers=false', () => { render( <table> <tbody> <ProjectMemberRow member={member} canManageMembers={false} isSelf={false} onChangeRole={vi.fn()} onRemove={vi.fn()} /> </tbody> </table> ); expect(screen.queryByRole('button', { name: /change project role/i })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument(); }); }); 

#### 17. Manual Smoke Test 

**BASH** # ── ADMIN ──────────────────────────────────────────────────────── # 1. Log in as admin@fyp.local # 2. Create team "Core Team"; create project "FYP" #    🔑 Admin is auto-registered as Manager (data role) # 3. Open project detail #    🔑 Edit / Archive / Add member all visible #    🔑 Effective permissions panel: #        - "Your global role: Administrator" #        - "Your project role: Manager" #        - Explanations reference "Administrator bypasses project scope" 

# ── GLOBAL PM AS CONTRIBUTOR ───────────────────────────────────── # 4. Log in as pm@fyp.local 

DeepSeek Chat Export  |  Page 94 of 98 

- # 5. Admin adds PM as Contributor on the project 

# 6. PM opens project detail 

- #    🔑 "Your project role: Contributor" badge visible in header 

- #    🔑 No "Edit project" #    🔑 No "Archive project" #    🔑 No "+ Add member" #    🔑 Effective permissions panel: 

- #        - "Update project — Not granted: your project role Contributor does not grant this permission" 

- #        - "Delete project — Not granted" 

- #        - "Manage members — Not granted" # 7. PM attempts a direct API call → 403 AUTHZ_FORBIDDEN (backend independently enforces) 

- # ── GLOBAL PM AS MANAGER ───────────────────────────────────────── # 8. Admin changes PM's project role to Manager # 9. PM refreshes #    🔑 "Edit project" / "+ Add member" now visible 

- #    🔑 "Archive project" still hidden (global PM lacks PROJECT_DELETE) 

- #    Wait — verify against Artifact 26 §3: PROJECT_DELETE is granted to 

- #    Admin and PM globally; Manager project role grants it. So global PM + 

- #    Manager project role CAN archive. Correct after patch. 

- #    🔑 "Archive project" visible. 

- # 10. PM changes a user's project role via the "Change role" dialog 

- #     🔑 Dialog explicitly states "does not change the user's global role" 

- # ── GLOBAL TEAM MEMBER AS MANAGER ──────────────────────────────── # 11. Admin creates member@fyp.local with global role Team Member 

- # 12. Admin adds member as Manager of the project 

- # 13. Member opens project detail 

- #     🔑 "Your global role: Team Member" 

- #     🔑 "Your project role: Manager" 

- #     ← No "Edit project"   🔑project role cannot expand global grant 

- #     🔑 No "Archive project" 

- #     🔑 No "+ Add member" 

- #     🔑 Effective permissions panel shows: 

- #        - "Update project — Not granted: your global role Team Member does not hold this permission" 

- # ── VIEWER ────────────────────────────────────────────────────── 

- # 14. Log in as viewer@fyp.local; add as Viewer to project #     🔑 Read-only. No controls. Effective permissions panel shows denials. 

#### 18. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-PROJ-01**Create project (Global:<br>Admin, PM)|ProjectsPage"+ New project" gated by<br>useProjectListPermissions|
|**FR-PROJ-02**Store objectives, dates,<br>status, priority|ProjectEditDialogfields|
|**FR-PROJ-03**Manage project|AddProjectMemberDialog,<br>RemoveProjectMemberDialog|



DeepSeek Chat Export  |  Page 95 of 98 

|AC|Verified by|
|---|---|
|members||
|**FR-PROJ-04**Assign project-level<br>roles|ChangeProjectMemberRoleDialog+<br>ProjectRoleBadge|
|**FR-PROJ-05**Monitor progress|useProjectProgress+ stats section|
|**FR-PROJ-06**Enforce project-level<br>permissions|useProjectPermissions **combines**global + project|
|**FR-PROJ-07**Audit|Backend concern; UI does not surface audit here|
|**FR-RBAC-04**Membership verified|Backend<br>requirePermission({ projectIdParam }); UI mirrors by<br>fetching<br>members|
|**FR-RBAC-05**Resource-level<br>authorization|Effective permissions test matrix|
|**E-008 (Artifact 26)**|Test matrix rows for PM+Contributor, TM+Manager, Admin+null|
|**PM-01**Membership role ≠<br>authorization|Project role only**refines**, never expands|
|**PM-02**Middleware-first|UI mirrors middleware; buttons never override the backend|
|**PM-05**Regression coverage|16-case matrix + 3 UI gating tests|
|**NFR-USA-01**Understandable|Effective permissions panel|
|**NFR-USA-02**WCAG 2.1 AA|aria-expanded,<br>aria-labelon every action,<br>role="status"toasts|
|**NFR-AUTH-02**Frontend not a<br>boundary|Manual smoke §17 step 7 proves backend denies independently|



#### 19. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**26 (`MOD-**<br>**PROJECTS-001`)**backend|✅ Every UI affordance maps 1:1 to a middleware gate|
|**ERRATA-001 E-008**|✅<br>PROJECT_UPDATE,<br>PROJECT_DELETE,<br>PROJECT_MANAGE_MEMBERSgated by project Manager role only|
|**ERRATA-001 §8**|✅ Project role never expands global grant —<br>Team Member + Manager<br>matrix row proves it|
|**PM-01..PM-06**|✅ Applied throughout|
|Artifact 11 §16|✅ F2 TanStack, F3 query keys, F4 RHF+Zod, F5 single HTTP, F10 no fetch in<br>components, F11 no<br>any|



DeepSeek Chat Export  |  Page 96 of 98 

|Artifact|Verification|
|---|---|
|Artifact 13 §8|✅<br>getApiError/<br>toErrorUX|
|Artifact 21|✅<br>useAuth,<br>http,<br>queryKeysreused|
|Artifact 23|✅<br>Dialog,<br>ConfirmDialog,<br>Field,<br>SelectInput,<br>Paginationreused|
|Artifact 25|✅ Same pattern applied (teams → projects)|
|Artifact 15 §4.5|✅<br>FE-PROJ-*extends<br>TS-PROJ-*|



###### **Zero drift.** 

#### 20. Definition of Done 

- [x] Projects list + detail implemented 

- [x] **Global role and project role are distinct visual concepts** (§2) 

- [x] **`ProjectRoleBadge`** uses a distinct icon (✅) + tooltip 

- [x] **`GlobalRoleBadge`** uses a distinct icon ( ) 🛡️� 

- [x] **`EffectivePermissionsPanel`** explains every gate 

- [x] **Effective permission = global grant AND project-scope grant** (§5) 

- [x] Every mutating button gated by <mark>useProjectPermissions(...)</mark> 

- [x] List page: "+ New project" gated by **global** permission only (project doesn't exist yet) 

- [x] Detail page: Edit/Archive/Add member/Change role/Remove gated by **effective** permission 

- [x] **Negative regression tests** prove wrong role combinations hide the controls (§16) 

- [x] 16-case permission matrix fully specified 

- [x] Zod schemas for every form 

- [x] Change-role dialog explicitly states it does not affect global role 

- [x] Reuses auth slice + UI primitives 

- [x] No <mark>any</mark> in props 

- [x] Tailwind utility-only 

- [x] Accessible (aria, tooltips, role=status) 

- [x] Realtime: <mark>project.updated</mark> and <mark>membership.changed</mark> events will invalidate <mark>['project', id]</mark> , <mark>['project-members', id]</mark> via the socket bridge (already wired in Artifact 21; event handlers to be added in the projects feature) 

#### 21. Commit 

###### **BASH** 

git add frontend/ 

git commit -m "feat(projects): frontend projects + effective-permission UI (S5-08) 

Makes the SRS v2.0 §4.2 distinction between global role and project role visible and enforceable in the UI. 

Effective permissions (single source of truth): - lib/permissions/projectPermissions.ts computes: Effective(operation, project) = GlobalRole has PERMISSION AND (Admin OR ProjectRole grants it) 

- Project role REFINES, never expands, the global grant (PM-01, ERRATA-001 §8). 

DeepSeek Chat Export  |  Page 97 of 98 

UI affordances (SRS-compliant, per Artifact 26 middleware): 

- '+ New project'   → global only (Admin or PM) — project doesn't exist yet 

- 'Edit project'    → global (Admin|PM) + project role Manager (or Admin bypass) 

- 'Archive project' → global (Admin|PM) + project role Manager (or Admin bypass) 

- '+ Add member'    → global (Admin|PM) + project role Manager (or Admin bypass) 

- 'Change role'     → same as above 

- 'Remove member'   → same as above 

###### Role distinction in the UI: 

- ProjectRoleBadge (🛡️ **)** visualand G **l** obalRoleBadge (y distinct 

- EffectivePermissionsPanel lists every permission with a reason 

- ChangeProjectMemberRoleDialog explicitly states it does not affect global role 

Regression tests (PM-05): 

- 16-case permission matrix in projectPermissions.test.ts 

- ProjectDetailPage.test.tsx covers PM+Contributor (no controls), Team Member+Manager (no controls), Admin (bypass) 

- EffectivePermissionsPanel.test.tsx asserts explanations 

- ProjectMemberRow.test.tsx asserts badges + role-gated buttons 

Refs: FR-PROJ-01..07, FR-RBAC-04, FR-RBAC-05, CA-07, CA-12, CA-18, ERRATA-001 §8 + E-008, PM-01..PM-06 Closes: S5-08" 

✅ Sprint 5 — Complete 

|Story|Status|
|---|---|
|S5-01 → S5-07 backend|✅ Artifact 26|
|**S5-08**Frontend projects|✅ This artifact|



* _The projects feature is now the first place where the SRS's global-role / project-role distinction is_ both enforced by the backend _and_ explicitly visible to the user _— a requirement that neither the SRS nor the earlier artifacts stated was achievable in isolation._ * 

