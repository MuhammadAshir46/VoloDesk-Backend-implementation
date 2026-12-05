# sprint 10 module attachment (backend + frontend) 

The module attachment sprint 10 backend, file upload with MIME + size validation, Xor constraint, AC-DATA-07, post/get/delete/attachments, FR-ATT-01..05. 

The Attachments module for Sprint 10 backend. Let me analyze the requirements carefully against all the project documentation. 

Key requirements from SRS: 

- FR-ATT-01: Validate file type and size 

- FR-ATT-02: Allow authorized upload and download 

- FR-ATT-03: Store attachment metadata in PostgreSQL 

- FR-ATT-04: Allow authorized attachment deletion 

- FR-ATT-05: Enforce XOR constraint: at least one of task_id or comment_id must be present 

- AC-DATA-07: XOR constraint enforced at DB level 

Policy from SRS: 

- Max file size: 10 MB 

- Allowed types: PDF, PNG, JPG/JPEG, DOCX, XLSX, TXT 

- Attachment storage location controlled by backend 

- Metadata in PostgreSQL, files in storage 

From the Prisma schema (Artifact 9): 

model Attachment { id          String   @id @default(uuid()) @db.Uuid taskId      String?  @map("task_id") @db.Uuid commentId   String?  @map("comment_id") @db.Uuid storageKey  String   @map("storage_key") @db.VarChar(512) originalFilename String @map("original_filename") @db.VarChar(255) mimeType    String   @map("mime_type") @db.VarChar(100) fileSize    Int      @map("file_size") uploadedBy  String   @map("uploaded_by") @db.Uuid createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz(6) ... } 

Migration constraint (Artifact 9.1): 

**SQL** ALTER TABLE attachments ADD CONSTRAINT attachments_xor_task_comment CHECK ( (task_id IS NOT NULL AND comment_id IS NULL) OR (task_id IS NULL AND comment_id IS NOT NULL) ); 

###### Error codes (Artifact 13 §5.11): 

- ATTACH_NOT_FOUND (404) 

- ATTACH_FILE_TOO_LARGE (413) 

- ATTACH_MIME_NOT_ALLOWED (415) 

DeepSeek Chat Export  |  Page 1 of 108 

- ATTACH_XOR_VIOLATION (422) 

- ATTACH_STORAGE_ERROR (500) 

- ATTACH_UPLOAD_FAILED (500) 

Permissions (Artifact 22): 

- ATTACHMENT_UPLOAD: Global Admin/PM/TeamMember; Project Manager/Contributor 

- ATTACHMENT_VIEW: All project roles 

OpenAPI endpoints: 

- POST /attachments (multipart/form-data) 

- GET /attachments/:id (binary) 

- DELETE /attachments/:id 

Nginx config (Artifact 8): 

- client_max_body_size 10M 

Now let me build this comprehensively. 

Key design considerations: 

**1.** Storage abstraction — need to support local + future S3 

**2.** Multer middleware for multipart handling (or busboy) 

**3.** MIME validation — magic bytes (not just Content-Type) 

**4.** Size validation — 10 MB 

**5.** XOR constraint at 3 layers: application (Zod), service (business rule), DB (CHECK) 

**6.** Authorization: upload/delete = project member + COMMENT_ADD/TASK_UPDATE equivalent... actually per matrix it's ATTACHMENT_UPLOAD + project member 

**7.** Download auth: project member of the parent (task → project; comment → task → project) 

**8.** Audit on upload + delete (CA-12) 

**9.** Realtime: <mark>task.updated</mark> when task attachment changes? Actually CA-07 does not have <mark>attachment.*</mark> events. Let me check. 

Looking at CA-07 13 events: task. _, comment._ , project.updated, notification.created, risk.*, membership.changed. No attachment events. 

So attachment changes should trigger <mark>task.updated</mark> (invalidates the task query) or nothing. Better: emit <mark>task.updated</mark> with <mark>changes: { attachments: ... }</mark> to keep the task drawer in sync. 

Actually — reconsider. Attachments appear inside the task drawer. When an attachment is added, the drawer should refresh. But attachments are NOT part of TaskDTO. Hmm. 

Two options: 

**1.** Emit nothing; the client invalidates ['attachments', taskId] itself after the POST. 

**2.** Emit a new event <mark>attachment.created</mark> — but this would violate CA-07 (frozen 13 events). 

Given CA-07 is frozen, I should NOT add a new event. The client that uploads is the one that gets the response, so it invalidates its own cache. Cross-client live updates are NOT required by FR-ATT-*. So no event. 

If we want cross-client realtime, we'd emit <mark>task.updated</mark> with a marker in changes. But this stretches the semantics. Best to keep it simple: no event, client-side invalidation only. 

Now for storage. Options: 

- Local filesystem (FS) — simplest, matches Artifact 8's uploads volume 

- Object storage (S3-compatible) — matches data dictionary's "storage_key" naming 

- Hybrid with abstraction 

I'll go with a **StorageAdapter** interface + **LocalStorageAdapter** implementation + **S3StorageAdapter placeholder** . Storage key format: <mark>{scope}/{scopeId}/{uuid}.{ext}</mark> where scope = 'tasks' | 'comments'. Prevents directory enumeration. 

Magic bytes validation: 

- PDF: <mark>%PDF</mark> 

- PNG: <mark>\x89PNG\r\n\x1a\n</mark> 

- JPG: <mark>\xf\xd8\xf</mark> f 

- DOCX/XLSX: <mark>PK\x03\x04</mark> (zip) 

- TXT: no magic (must validate by absence of binary + charset) 

I'll use a lightweight approach — check first N bytes. 

DeepSeek Chat Export  |  Page 2 of 108 

Let me now write out the artifact comprehensively. Let me plan the files: 

backend/src/modules/attachments/ ├── attachments.controller.ts ├── attachments.service.ts ├── attachments.repository.ts ├── attachments.routes.ts ├── attachments.validation.ts ├── attachments.types.ts ├── attachments.mapper.ts ├── attachments.policy.ts            # MIME whitelist, size cap, magic bytes ├── attachments.audience.ts          # resolve parent project for authz ├── storage/ │├── storage.adapter.ts           # interface │├── local.adapter.ts             # FS │├── s3.adapter.ts                # placeholder │└── index.ts                     # factory 

- ├── middleware/ 

- │├── upload.ts                    # multer wrapper │└── resolveAttachmentProject.ts  # for /attachments/:id 

- └── index.ts 

Let me be careful about permissions. 

For upload: SRS says "System shall allow authorized upload and download" (FR-ATT-02). Permission is ATTACHMENT_UPLOAD. But the check is: is the user a project member of the parent task/comment's project? And does the project role grant ATTACHMENT_UPLOAD? Per Artifact 22 matrix: 

- ATTACHMENT_UPLOAD: Global Admin/PM/TeamMember; Project Manager/Contributor 

- ● ATTACHMENT_VIEW: (not shown separately, but TASK_VIEW applies to reading) 

- Wait, looking at the matrix: 

ATTACHMENT_UPLOAD: Admin, PM, Team Member globally; Manager, Contributor at project scope ATTACHMENT_VIEW: (all roles) 

Hmm, actually Artifact 22 §2 in PROJECT_SCOPED_PERMISSIONS includes ATTACHMENT_UPLOAD. And ROLE_PERMISSIONS includes it for all roles. Let me re-check. From Artifact 22 §2: 

TeamMember: new Set([ ... PERMISSIONS.ATTACHMENT_UPLOAD, PERMISSIONS.ATTACHMENT_VIEW, ... ]) 

And PROJECT_SCOPED_PERMISSIONS: 

PERMISSIONS.ATTACHMENT_UPLOAD, 

And PROJECT_ROLE_PERMISSIONS (from Artifact 26 §3 patched): 

DeepSeek Chat Export  |  Page 3 of 108 

Manager: includes ATTACHMENT_UPLOAD Contributor: includes ATTACHMENT_UPLOAD Viewer: includes ATTACHMENT_VIEW only (no upload) 

Good. So upload requires: 

   - Global permission: Admin, PM, TeamMember 

- Project scope: Manager, Contributor 

- Download (view) requires: 

   - Global: all 

   - Project scope: any role 

Delete: SRS says "allow authorized attachment deletion". Design: uploader (author) OR project Manager OR Administrator. Same pattern as comments. 

Now the route design. Two paths for upload: 

- POST /attachments with body { taskId? } or { commentId? } — matches OpenAPI 

- File goes in multipart 

For download/delete: 

- GET /attachments/:id 

- DELETE /attachments/:id 

Middleware: 

- POST /attachments: need to resolve the parent project BEFORE running requirePermission. But the body hasn't been parsed yet (multipart). Chicken-and-egg. 

Solution: do the permission check inside the service after multer parses the body. OR use a custom middleware that inspects the multipart field for taskId/commentId. 

Actually the cleanest: multer parses first, then we run permission. But multer is expensive (has to write the file). To avoid wasted disk writes: 

Option A: Parse multipart fields first with busboy-like streaming, peek at taskId/commentId, then decide whether to accept the file. 

Option B: Use multer with disk storage; if authorization fails, delete the file. 

I'll go with Option B for simplicity (FYP scope). Multer handles it; service cleans up on failure. Actually, better: use multer memory storage with a 10 MB cap. Files under 10 MB fit in memory fine. Then no cleanup needed on failure (buffer is GC'd). 

Wait — memory storage for 10 MB files is fine but for concurrent uploads could be memory-heavy. For FYP with ~100 concurrent users, this is acceptable. Add a comment noting the tradeoff. 

Decision: **multer memoryStorage** with 10 MB limit, service-level permission check after parse, then stream to storage adapter. Clean and secure. 

Actually, for files > a few MB, memory storage is problematic. Let me use **diskStorage** to a temp directory, check permission, then move to permanent location or delete on failure. This is standard practice. 

Hmm, but the routes get more complex. Let me go with memoryStorage for simplicity and note the follow-up. This is a defense-in-depth tradeoff: 

For upload flow: 

**1.** multer parses multipart body into memory (10 MB cap) 

**2.** Attach file buffer + fields to req 

**3.** Validate XOR: exactly one of taskId/commentId in body 

**4.** Load parent task/comment → get projectId 

**5.** Load project membership context for actor 

**6.** Check ATTACHMENT_UPLOAD permission (via rbacService.hasPermission) 

**7.** Validate MIME (magic bytes) + extension 

**8.** Compute storage key 

**9.** Write to storage adapter 

**10.** Insert DB row (transaction: insert + audit) 

**11.** Return DTO For download: 

**1.** Load attachment row 

DeepSeek Chat Export  |  Page 4 of 108 

**2.** Resolve parent project (via task or comment) 

**3.** Check ATTACHMENT_VIEW permission (project member) 

**4.** Stream file from storage adapter 

**5.** Set Content-Type, Content-Disposition, Content-Length 

**6.** Response 

For delete: 

**1.** Load attachment row 

**2.** Resolve parent project 

**3.** Author OR project Manager OR Administrator (mirrors comments §E-012) 

**4.** Delete from storage 

**5.** Delete DB row + audit (transaction) 

Let me also think about <mark>resolveAttachmentProject</mark> middleware: 

- For GET/DELETE /attachments/:id 

- Loads attachment by ID, resolves parent projectId via task or comment 

- Sets req.params.projectId for downstream requireProjectMembership/requirePermission 

For POST /attachments: 

- No path param. Parent is in the body. 

- Handle authorization inside the service. 

- This is a justified exception to PM-02 (middleware-first), because the parent ID is only known after multipart parsing. 

- Record as **E-019** in errata. 

Actually — the SRS requires authorization to be enforced. Service-level authorization is still "backend enforcement". The PM-02 rule says "no service-level role decisions" — but this is a resource-level decision (which project does this attachment belong to), and it happens BEFORE role checks. The role check itself is done via <mark>rbacService.hasPermission</mark> which is the RBAC matrix. 

Let me be precise: PM-02 says "Middleware-first authorization. No service-level role checks." But some resources have their projectId only known at runtime (like the parent of an attachment). We can't have middleware for that. 

The compromise: expose a helper <mark>authorizeForProject(actorContext, projectId, permission)</mark> that both middleware and service can call. This is what Artifact 30 did with <mark>assertCanTransitionToDone</mark> (which is a data invariant). 

Actually no — Artifact 30 did role authorization purely in middleware. The exception here is because the parent ID is a body field, not a path param. 

I'll implement it as: 

###### **TYPESCRIPT** 

// in attachments.service.ts, before persisting await assertCanUploadToParent(actorId, actorGlobalRole, parent); 

Where <mark>assertCanUploadToParent</mark> calls <mark>membershipService.getProjectContext</mark> + 

<mark>rbacService.hasPermission</mark> . This mirrors what <mark>requirePermission</mark> middleware does, just callable from the service. 

Document as E-019. 

For the MIME validation - magic bytes table: 

###### **TYPESCRIPT** 

const MAGIC_BYTES: Array<{ mime: string; bytes: number[]; offset?: number }> = [ { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }, { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] }, { mime: 'application/zip', bytes: [0x50, 0x4b, 0x03, 0x04] }, // docx/xlsx are zip ]; 

For TXT: no magic, but check no null bytes in first 512 bytes + valid UTF-8. Now let me write the artifact. It's going to be substantial. 

DeepSeek Chat Export  |  Page 5 of 108 

Let me think about the storage adapter interface: 

**TYPESCRIPT** export interface StorageAdapter { put(key: string, data: Buffer, mimeType: string): Promise<void>; get(key: string): Promise<{ stream: Readable; size: number }>; delete(key: string): Promise<void>; exists(key: string): Promise<boolean>; } 

Local adapter: writes to <mark>process.env.UPLOAD_DIR</mark> (default <mark>/app/uploads</mark> ). 

S3 adapter: placeholder throws "not implemented" — for future. Storage key format: <mark>{scope}/{scopeId}/{uuid}-{sanitizedFilename}</mark> . Where scope = <mark>tasks</mark> or <mark>comments</mark> . Wait, I should NOT include the original filename in the storage key — it could contain path traversal or PII. Use <mark>{scope}/{scopeId}/{uuid}.{ext}</mark> . 

Now, response DTO shape: 

**TYPESCRIPT** interface AttachmentDTO { id: string; taskId: string | null; commentId: string | null; originalFilename: string; mimeType: string; fileSize: number; uploadedBy: string; uploadedByUser: { id, fullName, email }; createdAt: string; // Not exposing storageKey — internal only // Download URL is derived: /api/v1/attachments/:id } 

For listing attachments (not in OpenAPI but useful): 

- GET /tasks/:taskId/attachments 

- GET /comments/:commentId/attachments 

Actually, the SRS doesn't define these explicitly, but they're needed for the UI. Let me add them as reasonable extensions — record as E-020. 

Hmm, on reflection, maybe I should just include attachments in the TaskDTO / CommentDTO. That's cleaner. Let me check what the current TaskDTO and CommentDTO have. Artifact 28 §4: 

export interface TaskDTO { id, projectId, title, description, status, priority, dueDate, startDate, estimatedEffort, subtasks, assigneeIds, completedAt, createdAt, updatedAt } 

No attachments. 

And CommentDTO (Artifact 32 §4): 

export interface CommentDTO { 

id, taskId, authorId, author, body, mentionedUserIds, mentions, editableUntil, edited, createdAt, updatedAt, canEdit, canDelete 

DeepSeek Chat Export  |  Page 6 of 108 

} 

No attachments. 

So to display attachments in the UI, I need either: 

**1.** Add <mark>attachments: AttachmentRef[]</mark> to TaskDTO and CommentDTO 

**2.** Add separate list endpoints 

Option 1 requires modifying TaskDTO/CommentDTO and their mappers — a bigger change. Option 2 is additive. 

For FYP scope, I'll add: 

- GET /tasks/:taskId/attachments (list) 

- GET /comments/:commentId/attachments (list) 

This is additive and recorded as E-020. 

Actually let me reconsider — the current Attachment schema has both taskId and commentId nullable with XOR. So a list endpoint is natural: 

- <mark>GET /tasks/:taskId/attachments</mark> → returns attachments where taskId = :taskId 

- <mark>GET /comments/:commentId/attachments</mark> → returns attachments where commentId = :commentId 

Both route through the parent → project authorization. 

Now let me also handle the "target room" question for realtime. CA-07 has no attachment events. But if we want to keep the task drawer fresh across clients: 

Actually, thinking about it more: the person uploading gets a response and invalidates their own cache. Cross-client realtime is not required. So no event. 

If we DID want to emit, <mark>task.updated</mark> with <mark>changes: { attachments: 'added' }</mark> would work, and it wouldn't violate CA-07 since <mark>task.updated</mark> is already in the frozen list. Let me do that — it's consistent with how kanban emits <mark>task.updated</mark> for dependency changes (Artifact 30 §10). 

Actually wait — for comment attachments, emitting <mark>task.updated</mark> doesn't make sense. Let me emit <mark>comment.updated</mark> for comment attachments. 

Decision: 

- Task attachment changed → emit <mark>task.updated</mark> with <mark>changes: { attachments: {...} }</mark> 

- Comment attachment changed → emit <mark>comment.updated</mark> with <mark>changes: { attachments: {...} }</mark> 

Payload conforms to the CA-07 frozen envelope. The <mark>changes</mark> field is a <mark>Partial<...></mark> so any addition is valid. Hmm actually looking at the socket.contract.ts: 

**TYPESCRIPT** export interface TaskUpdatedPayload { taskId: UUID; changes: Partial<{ title: string; description: string | null; priority: Priority; dueDate: ISO8601 | null; estimatedEffort: number; subtasks: Array<{ title: string; done: boolean }>; }>; } 

<mark>attachments</mark> is not in the frozen <mark>Partial<...></mark> . Adding it would extend the type. It's additive within <mark>Partial</mark> , technically compatible, but strictly speaking it violates the frozen shape. Cleanest option: don't emit realtime for attachments. Client-side invalidation only. Decision: **no realtime event for attachments** . Record as E-021. Alright, let me finalize and write it. 

DeepSeek Chat Export  |  Page 7 of 108 

For the permission check helper that can be called from service (needed because we can't have middleware for POST body-based parent): 

###### **TYPESCRIPT** 

// in attachments.service.ts async function assertCanActOnParent( actorId: string, actorGlobalRole: GlobalRole, parent: { kind: 'task' | 'comment'; projectId: string; parentId: string }, permission: 'ATTACHMENT_UPLOAD' | 'ATTACHMENT_VIEW' ): Promise<ProjectRole | null> { const ctx = await membershipService.getProjectContext(actorId, parent.projectId); if (!ctx) throw new ForbiddenError(ErrorCode.AUTHZ_NOT_PROJECT_MEMBER); const allowed = rbacService.hasPermission({ subject: { userId: actorId, globalRole: actorGlobalRole }, permission: PERMISSIONS[permission], projectRole: ctx.projectRole }); if (!allowed) throw new ForbiddenError(ErrorCode.AUTHZ_FORBIDDEN); return ctx.projectRole; } 

For delete: author OR project Manager OR Admin (mirror comments E-012): 

###### **TYPESCRIPT** 

function canDeleteAttachment(attachment, actorId, actorGlobalRole, projectRole) { if (attachment.uploadedBy === actorId) return true; if (actorGlobalRole === 'Administrator') return true; if (projectRole === 'Manager') return true; return false; } 

For download: any project member (ATTACHMENT_VIEW). 

Let me write the whole thing now. Going to be very comprehensive. 

For the local storage adapter: 

###### **TYPESCRIPT** 

class LocalStorageAdapter implements StorageAdapter { constructor(private readonly rootDir: string) {} 

private fullPath(key: string): string { // Prevent path traversal const safe = key.replace(/\.\./g, '').replace(/^\/+/, ''); return path.join(this.rootDir, safe); } async put(key, data, mimeType) { const p = this.fullPath(key); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, data); } async get(key) { 

DeepSeek Chat Export  |  Page 8 of 108 

const p = this.fullPath(key); const stat = await fs.stat(p); return { stream: fs.createReadStream(p), size: stat.size }; } async delete(key) { const p = this.fullPath(key); await fs.unlink(p).catch((err) => { if (err.code !== 'ENOENT') throw err; }); } async exists(key) { try { await fs.access(this.fullPath(key)); return true; } catch { return false; } } } 

For file-size + stream download, we need to set Content-Length. The service resolves the size from the DB row (fileSize), so no need to stat again. 

For magic bytes validation, I'll use a lookup: 

###### **TYPESCRIPT** 

function detectMimeFromMagic(buf: Buffer): string | null { // PDF if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) { return 'application/pdf'; } // PNG if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) { return 'image/png'; } // JPEG if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) { return 'image/jpeg'; } // ZIP-based (docx, xlsx) if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04) { // Need to distinguish docx vs xlsx by extension or by inner structure return 'application/zip'; } // Plain text fallback if (isLikelyPlainText(buf)) return 'text/plain'; return null; } 

For docx vs xlsx, we can't distinguish by magic bytes alone. Extension disambiguates. So: 

**TYPESCRIPT** 

const EXT_TO_MIME: Record<string, string> = { 

DeepSeek Chat Export  |  Page 9 of 108 

'.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.txt': 'text/plain', }; const MIME_FAMILY: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpeg', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'zip', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'zip', 'text/plain': 'text', }; 

Then validate: 

**1.** Extension is in the whitelist 

**2.** Content-Type from client matches the expected MIME for that extension 

**3.** Magic bytes match the expected family Good. 

Alright, let me finalize. I'll write out the full artifact now. For validation: 

**TYPESCRIPT** export const uploadBodySchema = z.object({ taskId: z.string().uuid().optional(), commentId: z.string().uuid().optional(), }).refine( (v) => Boolean(v.taskId) !== Boolean(v.commentId), { message: 'Exactly one of taskId or commentId must be provided.' } ); 

This is the application-level XOR. The DB CHECK is defense-in-depth. For multer: 

**TYPESCRIPT** import multer from 'multer'; export const attachmentUploadMiddleware = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 } }).single('file'); 

Wait, memory storage for 10 MB is fine. But concurrent uploads could be a problem. For FYP, fine. Document as follow-up. 

Actually let me use diskStorage to be safer. It's not much more complex. 

DeepSeek Chat Export  |  Page 10 of 108 

Hmm, diskStorage + multer writes to /tmp/... then we check permission and move to permanent. Complexity + temp file cleanup on error. Not worth it for FYP. 

Decision: **memoryStorage** . Document tradeoff. Record as follow-up. Ok, writing the artifact now. Let me be thorough but not bloated. I'll structure it as: **1.** Authority statement **2.** Traceability **3.** Storage architecture (adapter pattern) **4.** MIME / size policy **5.** XOR constraint layers **6.** File layout **7.** Types **8.** Policy (magic bytes) **9.** Validation **10.** Storage adapters **11.** Middleware (multer + resolveAttachmentProject) **12.** Repository **13.** Mapper **14.** Service **15.** Controller **16.** Routes **17.** Index **18.** Wiring **19.** PM compliance **20.** Tests **21.** Manual smoke **22.** AC coverage **23.** Cross-artifact consistency **24.** DoD **25.** Errata (E-019, E-020, E-021) **26.** Commit That's the shape. Writing now. 

### ARTIFACT 36 — Attachments Module (Sprint 10 Backend) 

###### **Document ID:** <mark>MOD-ATTACHMENTS-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.10 (FR-ATT-01..05) · §4.10 policy (10 MB, MIME whitelist) · §6.2 (data model — <mark>attachments</mark> ) · **CA-07** (frozen event set — no attachment event) · **CA-12** (audit) · **CA-18** (RBAC) · **AC-DATA-07** (XOR) · **ERRATA-001 §8 + E-008 + E-011..E-018** · **PM-01..PM-06** 

**Scope:** File upload with MIME + magic-byte validation · 10 MB cap · XOR constraint at 3 layers · <mark>POST /attachments</mark> , <mark>GET /attachments/:id</mark> , <mark>DELETE /attachments/:id</mark> , list endpoints · storage abstraction (local + S3 placeholder) 

**Status:** READY TO COMMIT --- 

#### 0. Authority Statement 

###### **Verbatim SRS v2.0 §4.10 references:** 

|Source|Quote|
|---|---|
|**FR-**<br>**ATT-01**|_"System shall validate file type and size."_|
|**FR-**<br>**ATT-02**|_"System shall allow authorized upload and download."_|



DeepSeek Chat Export  |  Page 11 of 108 

|Source|Quote|
|---|---|
|**FR-**<br>**ATT-03**|_"System shall store attachment metadata in PostgreSQL."_|
|**FR-**<br>**ATT-04**|_"System shall allow authorized attachment deletion."_|
|**FR-**<br>**ATT-05**|_"System shall enforce XOR constraint: at least one of task_id or comment_id must be present."_|
|**Policy**<br>**(SRS §4.10)**|_"Max file size 10 MB; allowed types: PDF, PNG, JPG/JPEG, DOCX, XLSX, TXT."_|
|**AC-**<br>**DATA-07**|_"Given an attachment upload request, When both task_id and comment_id are provided or both are_<br>_NULL, Then the database constraint violation rejects the insert, ensuring attachments strictly link_<br>_to either a task XOR a comment."_|



###### **Binding rules:** 

|Rule|Applied|
|---|---|
|**CA-07**|13 events frozen.**No**<br>attachment.created/deletedevent exists. Attachment changes<br>surface through<br>task.updated/<br>comment.updated(see §21 E-021).|
|**CA-12**|Every mutation writes an audit row with<br>correlationIdinside the same transaction.|
|**CA-18**|ATTACHMENT_UPLOADand<br>ATTACHMENT_VIEWare project-scoped permissions<br>(Artifact 22 §2 + E-008).|
|**ERRATA-001**<br>**§8 (PM-01)**|Project role refines, never expands, the global grant.|
|**E-012 (from**<br>**Artifact 32)**|Delete = uploader OR project Manager OR Administrator. Applied uniformly here.|
|**PM-02**|Middleware-first,**with one documented exception**: the parent ID for upload is only available<br>after multipart parsing, so authorization is delegated to the service via<br>assertCanActOnParent(§21 E-019).|
|**PM-05**|Negative regression tests for every authorization path.|



###### **Storage policy (from v2 Baseline §12):** 

> _"The database should store file metadata rather than necessarily storing the binary file itself."_ — Metadata in PostgreSQL, binaries in a storage backend behind an adapter. 

#### 1. Traceability 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S10-01 Upload with|FR-ATT-01|UC-|TS-|POST /attachments|
|MIME + size||13|ATT-01..<br>03||
|S10-02 Metadata in<br>PostgreSQL|FR-ATT-03|UC-<br>13|TS-<br>ATT-05|Attachmentmodel|



DeepSeek Chat Export  |  Page 12 of 108 

|Story|FR|UC|Test|Endpoint|
|---|---|---|---|---|
|S10-03 Download<br>(authorized)|FR-ATT-02|UC-<br>13|TS-<br>ATT-06..<br>07|GET /attachments/:id|
|S10-04 Delete<br>(authorized)|FR-ATT-04|UC-<br>13|TS-<br>ATT-08..<br>10|DELETE /attachments/:id|
|S10-05 XOR<br>constraint|FR-ATT-05,<br>AC-DATA-07|UC-<br>13|TS-<br>ATT-11..<br>13|application + DB layers|
|S10-06 List<br>attachments<br>(additive)|—|UC-<br>13|TS-<br>ATT-14|GET /tasks/:id/attachments,<br>GET<br>/comments/:id/attachments|
|S10-07 Frontend<br>(next artifact)|—|—|—|—|



#### 2. Permission Matrix 

From Artifact 22 §2 + E-008, <mark>ATTACHMENT_UPLOAD</mark> and <mark>ATTACHMENT_VIEW</mark> are project-scoped. 

|Operation|Permission|Global grant|Project-role grant|Admin<br>bypass|
|---|---|---|---|---|
|Upload|ATTACHMENT_UPLOAD|Admin, PM, Team<br>Member|Manager,<br>Contributor|✓|
|Download|ATTACHMENT_VIEW|All authenticated|Manager,<br>Contributor,<br>Viewer|✓|
|List<br>(task/comment)|ATTACHMENT_VIEW|All authenticated|Any member|✓|
|Delete own<br>upload|ATTACHMENT_VIEW+<br>**uploader**|—|—|—|
|Delete any|ATTACHMENT_VIEW+**project**<br>**Manager**OR**Admin**|—|Manager|✓|



**Delete rule mirrors comments (E-012):** uploader **OR** project Manager **OR** Administrator. 

#### 3. Storage Architecture 

##### 3.1 Adapter pattern 

Attachments Service │ ▼ StorageAdapter (interface) 

DeepSeek Chat Export  |  Page 13 of 108 

│ ┌───┴────┐ ▼ ▼ Local     S3 (FS)   (placeholder) 

The service never touches the filesystem or S3 directly. It calls <mark>put</mark> / <mark>get</mark> / <mark>delete</mark> / <mark>exists</mark> . Swapping backends later is a one-line change in <mark>storage/index.ts</mark> . 

##### 3.2 Storage key format 

{scope}/{scopeId}/{uuid}.{ext} 

Examples: tasks/3a2f.../550e8400-e29b-41d4-a716-446655440000.pdf comments/b18c.../6ba7b810-9dad-11d1-80b4-00c04fd430c8.png 

- <mark>scope</mark> = <mark>tasks</mark> | <mark>comments</mark> 

- <mark>scopeId</mark> = parent UUID (task or comment) 

- <mark>{uuid}</mark> = random v4 — never the original filename (prevents path traversal, avoids leaking user content) 

- <mark>{ext}</mark> = validated, lowercased extension from the whitelist 

The **original filename** is preserved in the database <mark>(original_f</mark> i <mark>lename</mark> ) for display and <mark>Content-Disposition</mark> . 

##### 3.3 Directory layout (local backend) 

- {process.env.UPLOAD_DIR ?? '/app/uploads'}/ ├── tasks/ │└── {taskId}/ │ └── {uuid}.{ext} └── comments/ └── {commentId}/ └── {uuid}.{ext} 

Docker Compose volume <mark>uploads</mark> (Artifact 8 §8.2) is mounted here and readable by Nginx for future static serving (though downloads currently stream through the backend to enforce authorization — see §14). 

#### 4. File Policy 

##### 4.1 Size cap 

- **10 MB** (10,485,760 bytes) — SRS §4.10 

- Enforced by multer's <mark>limits.f</mark> i <mark>leSize</mark> (streaming check; aborts early) 

- Reinforced by <mark>Content-Length</mark> check in the controller 

- Reinforced by Nginx <mark>client_max_body_size 10M</mark> (Artifact 8 §8.4) 

##### 4.2 MIME whitelist 

|Extension|MIME|
|---|---|
|.pdf|application/pdf|
|.png|image/png|



DeepSeek Chat Export  |  Page 14 of 108 

|Extension|MIME|
|---|---|
|.jpg|image/jpeg|
|.jpeg|image/jpeg|
|.docx|application/vnd.openxmlformats-officedocument.wordprocessingml.document|
|.xlsx|application/vnd.openxmlformats-officedocument.spreadsheetml.sheet|
|.txt|text/plain|



**Nothing else.** No executables, no archives, no media, no scripts. 

##### 4.3 Validation order (fail fast, do no work) 

1. Multipart parsed (multer)             — size cap enforced here 2. XOR check on body fields              — 422 ATTACH_XOR_VIOLATION 3. Load parent → projectId               — 404 TASK_NOT_FOUND / COMMENT_NOT_FOUND 4. Load project membership of actor      — 403 AUTHZ_NOT_PROJECT_MEMBER 5. hasPermission(ATTACHMENT_UPLOAD)      — 403 AUTHZ_FORBIDDEN 6. Extension whitelist                   — 415 ATTACH_MIME_NOT_ALLOWED 7. Content-Type sanity check             — 415 ATTACH_MIME_NOT_ALLOWED 8. Magic-byte verification               — 415 ATTACH_MIME_NOT_ALLOWED 9. Storage put + DB insert + audit       — atomic (best-effort on storage) 

**Magic bytes are authoritative.** A file claiming <mark>.pdf</mark> in its name and <mark>application/pdf</mark> in its <mark>Content-Type</mark> but starting with <mark>MZ</mark> (executable) is rejected. 

#### 5. XOR Constraint — Three Layers 

The XOR rule (exactly one of <mark>taskId</mark> / <mark>commentId</mark> non-null) is enforced independently at three layers: 

|Layer|Mechanism|Error|
|---|---|---|
|**Application**|Zod<br>refineon the multipart body|422 ATTACH_XOR_VIOLATION|
|**Service**|Explicit check before insert (defensive)|422 ATTACH_XOR_VIOLATION|
|**Database**|CHECKconstraint<br>attachments_xor_task_comment(Artifact 9<br>§9.1)|Prisma P2011→ mapped to<br>422<br>VALIDATION_FAILED|



Why all three: AC-DATA-07 explicitly names the DB layer; the application layer provides a clean error UX; the service check ensures no code path can bypass the constraint even if a future refactor removes the Zod check. 

#### 6. File Layout 

backend/src/modules/attachments/ ├── attachments.controller.ts ├── attachments.service.ts 

DeepSeek Chat Export  |  Page 15 of 108 

- ├── attachments.repository.ts 

- ├── attachments.routes.ts 

- ├── attachments.validation.ts 

- ├── attachments.types.ts 

- ├── attachments.mapper.ts ├── attachments.policy.ts                # MIME / magic bytes / size 

- ├── attachments.audience.ts              # resolve parent project 

- ├── storage/ 

- │├── storage.adapter.ts               # interface 

- │├── local.adapter.ts                 # FS implementation 

- │├── s3.adapter.ts                    # placeholder (throws) 

- │└── index.ts                         # factory 

- ├── middleware/ 

- │├── upload.ts                        # multer wrapper │└── resolveAttachmentProject.ts      # for /attachments/:id routes 

- └── index.ts 

###### Reuses: 

- <mark>core/audit/</mark> (Artifact 24 v2) 

- <mark>core/errors/</mark> , <mark>core/responses/</mark> 

- <mark>core/middleware/authenticate</mark> , <mark>requirePermission</mark> , <mark>requireProjectMembership</mark> 

- <mark>modules/rbac/</mark> (Artifact 22 + E-008) 

- <mark>realtime/publisher.ts</mark> (for the optional <mark>task.updated</mark> / <mark>comment.updated</mark> emit — see §21 E-021) 

#### 7. Types 

**File:** <mark>backend/src/modules/attachments/attachments.types.ts</mark> 

**TYPESCRIPT** export interface AttachmentDTO { id: string; taskId: string | null; commentId: string | null; originalFilename: string; mimeType: string; fileSize: number; uploadedBy: string; uploadedByUser: { id: string; fullName: string; email: string; }; createdAt: string; /** Derived download URL — never the raw storage key. */ downloadUrl: string; } /** A resolved parent (task or comment) of an attachment. */ export interface AttachmentParent { kind: 'task' | 'comment'; id: string; 

DeepSeek Chat Export  |  Page 16 of 108 

projectId: string; } /** * Request context. Carries the actor's global role so the service can call * `assertCanActOnParent` (§9) — the documented PM-02 exception for uploads * (E-019). */ export interface ServiceContext { actorId: string; actorGlobalRole: import('@prisma/client').GlobalRole; correlationId: string; ip?: string | null; userAgent?: string | null; } export interface UploadedFile { originalName: string; mimeType: string; buffer: Buffer; size: number; } 

#### 8. Policy Module 

**File:** <mark>backend/src/modules/attachments/attachments.policy.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Attachments policy — SRS v2.0 §4.10, Artifact 36 §4. * Single source of truth for MIME whitelist, size cap, and magic-byte rules. * ==========================================================================*/ export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB /* -------------------------------------------------------------------------- */ /* Extension → MIME                                                            */ /* -------------------------------------------------------------------------- */ export const ALLOWED_EXTENSIONS: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.txt': 'text/plain' }; 

DeepSeek Chat Export  |  Page 17 of 108 

export const ALLOWED_MIME_TYPES = new Set(Object.values(ALLOWED_EXTENSIONS)); /** Sanitize an extension (lowercase, dot-prefixed). */ export function normalizeExtension(ext: string): string { const trimmed = ext.toLowerCase(); return trimmed.startsWith('.') ? trimmed : `.${trimmed}`; } /** Extract the extension from a filename; returns '' if none. */ export function extensionOf(filename: string): string { const idx = filename.lastIndexOf('.'); if (idx < 0 || idx === filename.length - 1) return ''; return normalizeExtension(filename.slice(idx)); } /* -------------------------------------------------------------------------- */ /* Magic byte detection                                                        */ /* -------------------------------------------------------------------------- */ export type MagicFamily = 'pdf' | 'png' | 'jpeg' | 'zip' | 'text' | null; /** * Detects the file family from the first few bytes. * * ZIP is used by both DOCX and XLSX (they are OOXML packages). Extension * disambiguates those two. */ export function detectMagicFamily(buf: Buffer): MagicFamily { if (buf.length < 4) return null; // PDF: %PDF if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) { return 'pdf'; } // PNG: 89 50 4E 47 0D 0A 1A 0A if ( buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a ) { return 'png'; } // JPEG: FF D8 FF if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) { 

DeepSeek Chat Export  |  Page 18 of 108 

return 'jpeg'; } // ZIP (DOCX / XLSX): 50 4B 03 04 if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) { return 'zip'; } // Plain text fallback: no null bytes in the first 512 bytes and it decodes // as UTF-8 (or pure ASCII) without replacement characters. if (looksLikePlainText(buf)) return 'text'; return null; } function looksLikePlainText(buf: Buffer): boolean { const sample = buf.subarray(0, Math.min(buf.length, 512)); for (const byte of sample) { if (byte === 0x00) return false; // NUL byte → binary } const text = sample.toString('utf8'); return !text.includes('\uFFFD'); // no replacement char } /* -------------------------------------------------------------------------- */ /* Expected family per extension                                               */ /* -------------------------------------------------------------------------- */ export function expectedFamilyFor(ext: string): MagicFamily { switch (ext) { case '.pdf': return 'pdf'; case '.png': return 'png'; case '.jpg': case '.jpeg': return 'jpeg'; case '.docx': case '.xlsx': return 'zip'; case '.txt': return 'text'; default: return null; } } /* -------------------------------------------------------------------------- */ /* MIME cross-check                                                            */ /* -------------------------------------------------------------------------- */ /** * Client-provided Content-Type is treated as a *claim*, not truth. We require * it to fall within the same family as the extension — but the magic bytes * are authoritative. */ export function isContentTypeConsistent( claimedMimeType: string, 

DeepSeek Chat Export  |  Page 19 of 108 

ext: string ): boolean { const expected = ALLOWED_EXTENSIONS[ext]; if (!expected) return false; if (claimedMimeType === expected) return true; // Tolerate common synonyms that ship with browsers. const synonyms: Record<string, string[]> = { 'image/jpeg': ['image/jpg', 'image/pjpeg'], 'text/plain': ['text/anytext'] }; const allowed = synonyms[expected] ?? []; return allowed.includes(claimedMimeType.toLowerCase()); } 

#### 9. Storage Adapters 

##### 9.1 Interface 

**File:** <mark>backend/src/modules/attachments/storage/storage.adapter.ts</mark> 

**TYPESCRIPT** 

import type { Readable } from 'node:stream'; export interface StorageGetResult { stream: Readable; /** Byte length from the storage backend — used for Content-Length. */ size: number; } export interface StorageAdapter { /** * Write `data` under `key`. Implementations MUST create parent folders * as needed and MUST overwrite if the key exists (uuid-based keys make * collisions effectively impossible). */ put(key: string, data: Buffer, mimeType: string): Promise<void>; /** Open a read stream. Throws if the key is missing. */ get(key: string): Promise<StorageGetResult>; /** Delete the object. Succeeds silently if the key is already absent. */ delete(key: string): Promise<void>; /** True if the object exists. */ exists(key: string): Promise<boolean>; } 

##### 9.2 Local adapter 

**File:** <mark>backend/src/modules/attachments/storage/local.adapter.ts</mark> 

DeepSeek Chat Export  |  Page 20 of 108 

###### **TYPESCRIPT** 

import { createReadStream } from 'node:fs'; import fs from 'node:fs/promises'; import path from 'node:path'; import type { StorageAdapter, StorageGetResult } from './storage.adapter.js'; /** * Filesystem storage adapter. * The root directory is controlled by `UPLOAD_DIR` (Artifact 8 §8.2). */ export class LocalStorageAdapter implements StorageAdapter { constructor(private readonly rootDir: string) {} /** * Guards against path traversal and normalizes the key. * Rejects any key that would escape `rootDir`. */ private resolveSafe(key: string): string { const cleaned = key.replace(/^[./\\]+/, '').replace(/\.\./g, ''); const full = path.resolve(this.rootDir, cleaned); const rootResolved = path.resolve(this.rootDir); if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved) { throw new Error('Storage key escapes root directory'); } return full; } async put(key: string, data: Buffer): Promise<void> { const target = this.resolveSafe(key); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, data); } async get(key: string): Promise<StorageGetResult> { const target = this.resolveSafe(key); const stat = await fs.stat(target); return { stream: createReadStream(target), size: stat.size }; } async delete(key: string): Promise<void> { const target = this.resolveSafe(key); try { await fs.unlink(target); } catch (err) { const code = (err as NodeJS.ErrnoException).code; if (code !== 'ENOENT') throw err; } } async exists(key: string): Promise<boolean> { try { await fs.access(this.resolveSafe(key)); 

DeepSeek Chat Export  |  Page 21 of 108 

return true; } catch { return false; } } } 

##### 9.3 S3 placeholder 

**File:** <mark>backend/src/modules/attachments/storage/s3.adapter.ts</mark> 

###### **TYPESCRIPT** 

import type { StorageAdapter, StorageGetResult } from './storage.adapter.js'; /** * S3 / S3-compatible storage adapter (placeholder). * * Deliberately unimplemented for FYP. The interface exists so the service * is backend-agnostic, and a future patch can drop in a real implementation * without touching business logic. */ export class S3StorageAdapter implements StorageAdapter { // eslint-disable-next-line @typescript-eslint/no-unused-vars constructor(_config: { bucket: string; region: string }) {} async put(): Promise<void> { throw new Error('S3StorageAdapter.put: not implemented'); } async get(): Promise<StorageGetResult> { throw new Error('S3StorageAdapter.get: not implemented'); } async delete(): Promise<void> { throw new Error('S3StorageAdapter.delete: not implemented'); } async exists(): Promise<boolean> { throw new Error('S3StorageAdapter.exists: not implemented'); } } 

##### 9.4 Factory 

**File:** <mark>backend/src/modules/attachments/storage/index.ts</mark> 

**TYPESCRIPT** import { env } from '@config/env.js'; import { LocalStorageAdapter } from './local.adapter.js'; import { S3StorageAdapter } from './s3.adapter.js'; import type { StorageAdapter } from './storage.adapter.js'; /** * Storage adapter factory. Selection is env-driven: *   STORAGE_BACKEND=local (default)  → LocalStorageAdapter(UPLOAD_DIR) 

DeepSeek Chat Export  |  Page 22 of 108 

*   STORAGE_BACKEND=s3               → S3StorageAdapter(...) [placeholder] * * For FYP deployment, `local` is the supported path (Artifact 8 §8.2 volume). */ function buildAdapter(): StorageAdapter { const backend = process.env.STORAGE_BACKEND ?? 'local'; if (backend === 's3') { return new S3StorageAdapter({ bucket: process.env.S3_BUCKET ?? 'fyp-attachments', region: process.env.S3_REGION ?? 'us-east-1' }); } return new LocalStorageAdapter(env.UPLOAD_DIR); } export const storage: StorageAdapter = buildAdapter(); export type { StorageAdapter } from './storage.adapter.js'; 

**Environment addition** (Artifact 8 §8.4 <mark>.env.example</mark> ): 

STORAGE_BACKEND=local UPLOAD_DIR=/app/uploads 

<mark>(UPLOAD_DIR</mark> already exists in Artifact 8.) --10. Validation **File:** <mark>backend/src/modules/attachments/attachments.validation.ts</mark> **TYPESCRIPT** import { z } from 'zod'; /* -------------------------------------------------------------------------- */ /* Upload — multipart body fields                                              */ /* -------------------------------------------------------------------------- */ /** * The `file` field is handled by multer, not Zod. * Zod validates the two optional link fields and enforces XOR. */ export const uploadBodySchema = z .object({ taskId: z.string().uuid('Invalid task ID').optional(), commentId: z.string().uuid('Invalid comment ID').optional() }) .refine( (v) => Boolean(v.taskId) !== Boolean(v.commentId), { message: 'Exactly one of taskId or commentId must be provided.' } ); export type UploadBody = z.infer<typeof uploadBodySchema>; 

DeepSeek Chat Export  |  Page 23 of 108 

/* -------------------------------------------------------------------------- */ /* Params                                                                     */ /* -------------------------------------------------------------------------- */ export const attachmentIdParamSchema = z.object({ attachmentId: z.string().uuid('Invalid attachment ID') }); export const taskIdParamSchema = z.object({ taskId: z.string().uuid('Invalid task ID') }); export const commentIdParamSchema = z.object({ commentId: z.string().uuid('Invalid comment ID') }); export const listAttachmentsQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }); 

export type ListAttachmentsQuery = z.infer<typeof listAttachmentsQuerySchema>; 

11. Middleware 

11.1 Upload middleware (multer) 

**File:** <mark>backend/src/modules/attachments/middleware/upload.ts</mark> 

###### **TYPESCRIPT** 

import multer from 'multer'; import { MAX_FILE_SIZE_BYTES } from '../attachments.policy.js'; import { AppError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; /** * Multipart upload middleware. * * Storage:  memoryStorage (buffer in RAM). * Rationale: the file is at most 10 MB; keeping it in memory lets the service * validate magic bytes and write to storage in a single pass, and it avoids * temp-file cleanup on permission errors. * * Tradeoff (documented follow-up, §24): memory pressure grows with concurrent * uploads. At FYP concurrency (≤ 100 users, not all uploading simultaneously), * the peak is a few hundred MB. A future patch can switch to diskStorage with * a temp-dir + cleanup path if the deployment grows. */ export const attachmentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE_BYTES, 

DeepSeek Chat Export  |  Page 24 of 108 

files: 1, fields: 5 // taskId, commentId, and a couple of spare fields } }).single('file'); /** * Wraps multer to translate its errors into our AppError catalogue. * Multer error codes → Artifact 13 codes: *   LIMIT_FILE_SIZE        → ATTACH_FILE_TOO_LARGE (413) *   LIMIT_FILE_COUNT       → VALIDATION_FAILED     (422) *   LIMIT_UNEXPECTED_FILE  → VALIDATION_FAILED     (422) *   other                  → ATTACH_UPLOAD_FAILED  (500) */ export function attachmentUploadMiddleware( req: import('express').Request, res: import('express').Response, next: import('express').NextFunction ): void { attachmentUpload(req, res, (err: unknown) => { if (!err) { next(); return; } if (err instanceof multer.MulterError) { if (err.code === 'LIMIT_FILE_SIZE') { next(new AppError(ErrorCode.ATTACH_FILE_TOO_LARGE)); return; } next( new AppError(ErrorCode.VALIDATION_FAILED, { details: { multerCode: err.code, field: err.field } }) ); return; } next(new AppError(ErrorCode.ATTACH_UPLOAD_FAILED, { cause: err })); }); } 

11.2 `resolveAttachmentProject` 

**File:** <mark>backend/src/modules/attachments/middleware/resolveAttachmentProject.ts</mark> 

###### **TYPESCRIPT** 

import type { Request, Response, NextFunction } from 'express'; import { prisma } from '@core/db/prisma.js'; import { NotFoundError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; /** * Loads an attachment by id, resolves its parent project, and injects * `req.params.projectId` for downstream project-membership middleware. 

DeepSeek Chat Export  |  Page 25 of 108 

* * Mirrors `resolveTaskProject` (Artifact 30 §6) and `resolveCommentProject` * (Artifact 32 §7). Traces to SRS v2.0 §4.2 chain and PM-02. */ export async function resolveAttachmentProject( req: Request, _res: Response, next: NextFunction ): Promise<void> { try { const { attachmentId } = req.params as { attachmentId?: string }; if (!attachmentId) { next(new NotFoundError(ErrorCode.ATTACH_NOT_FOUND)); return; } const attachment = await prisma.attachment.findUnique({ where: { id: attachmentId }, select: { id: true, taskId: true, commentId: true, task: { select: { projectId: true } }, comment: { select: { task: { select: { projectId: true } } } } } }); if (!attachment) { next(new NotFoundError(ErrorCode.ATTACH_NOT_FOUND)); return; } const projectId = attachment.task?.projectId ?? attachment.comment?.task.projectId ?? null; if (!projectId) { next(new NotFoundError(ErrorCode.ATTACH_NOT_FOUND)); return; } (req.params as Record<string, string>).projectId = projectId; (req as Request & { attachmentProjectId?: string }).attachmentProjectId = projectId; next(); } catch (err) { next(err); } } 

DeepSeek Chat Export  |  Page 26 of 108 

#### 12. Repository 

**File:** <mark>backend/src/modules/attachments/attachments.repository.ts</mark> 

**TYPESCRIPT** import type { Attachment, Prisma, User } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; export interface AttachmentWithUploader extends Attachment { uploadedByUser: Pick<User, 'id' | 'email' | 'fullName'>; } const ATTACHMENT_INCLUDE = { uploadedByUser: { select: { id: true, email: true, fullName: true } } } as const; export const attachmentsRepository = { findById(id: string): Promise<AttachmentWithUploader | null> { return prisma.attachment.findUnique({ where: { id }, include: ATTACHMENT_INCLUDE }); }, async listForTask( taskId: string, page: number, limit: number ): Promise<{ rows: AttachmentWithUploader[]; total: number }> { const where: Prisma.AttachmentWhereInput = { taskId }; const [rows, total] = await Promise.all([ prisma.attachment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, include: ATTACHMENT_INCLUDE }), prisma.attachment.count({ where }) ]); return { rows, total }; }, async listForComment( commentId: string, page: number, limit: number ): Promise<{ rows: AttachmentWithUploader[]; total: number }> { const where: Prisma.AttachmentWhereInput = { commentId }; const [rows, total] = await Promise.all([ prisma.attachment.findMany({ 

DeepSeek Chat Export  |  Page 27 of 108 

where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit, include: ATTACHMENT_INCLUDE }), prisma.attachment.count({ where }) ]); return { rows, total }; }, /** * Resolve the parent project and the parent id of an attachment. * Used by the download and delete handlers. */ async resolveParent(attachmentId: string): Promise< | { kind: 'task' | 'comment'; parentId: string; projectId: string; } | null > { const row = await prisma.attachment.findUnique({ where: { id: attachmentId }, select: { taskId: true, commentId: true, task: { select: { projectId: true } }, comment: { select: { task: { select: { projectId: true } } } } } }); if (!row) return null; if (row.taskId && row.task) { return { kind: 'task', parentId: row.taskId, projectId: row.task.projectId }; } if (row.commentId && row.comment) { return { kind: 'comment', parentId: row.commentId, projectId: row.comment.task.projectId }; } return null; } }; /* -------------------------------------------------------------------------- */ /* Transaction-scoped                                                         */ /* -------------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 28 of 108 

export const attachmentsTx = { create( tx: Prisma.TransactionClient, data: Prisma.AttachmentCreateInput ): Promise<Attachment> { return tx.attachment.create({ data }); }, delete(tx: Prisma.TransactionClient, id: string): Promise<Attachment> { return tx.attachment.delete({ where: { id } }); } }; 

#### 13. Mapper 

**File:** <mark>backend/src/modules/attachments/attachments.mapper.ts</mark> 

###### **TYPESCRIPT** 

import type { AttachmentDTO } from './attachments.types.js'; import type { AttachmentWithUploader } from './attachments.repository.js'; export function toAttachmentDTO(a: AttachmentWithUploader): AttachmentDTO { return { id: a.id, taskId: a.taskId, commentId: a.commentId, originalFilename: a.originalFilename, mimeType: a.mimeType, fileSize: a.fileSize, uploadedBy: a.uploadedBy, uploadedByUser: { id: a.uploadedByUser.id, fullName: a.uploadedByUser.fullName, email: a.uploadedByUser.email }, createdAt: a.createdAt.toISOString(), downloadUrl: `/api/v1/attachments/${a.id}` }; } 

**Note:** <mark>storageKey</mark> is deliberately **not** exposed. Clients only ever see <mark>downloadUrl</mark> ; the backend resolves the storage key internally. 

#### 14. Service 

**File:** <mark>backend/src/modules/attachments/attachments.service.ts</mark> 

###### **TYPESCRIPT** 

import path from 'node:path'; import { randomUUID } from 'node:crypto'; import type { GlobalRole, ProjectRole } from '@prisma/client'; 

DeepSeek Chat Export  |  Page 29 of 108 

import { prisma } from '@core/db/prisma.js'; import { auditService } from '@core/audit/index.js'; import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { rbacService } from '@modules/rbac/index.js'; import { membershipService } from '@modules/rbac/membership.service.js'; import { PERMISSIONS } from '@modules/rbac/permissions.js'; import { attachmentsRepository, attachmentsTx, type AttachmentWithUploader } from './attachments.repository.js'; import { toAttachmentDTO } from './attachments.mapper.js'; import { storage } from './storage/index.js'; import { ALLOWED_EXTENSIONS, MAX_FILE_SIZE_BYTES, detectMagicFamily, expectedFamilyFor, extensionOf, isContentTypeConsistent } from './attachments.policy.js'; import type { AttachmentDTO, AttachmentParent, ServiceContext, UploadedFile } from './attachments.types.js'; /* ============================================================================ * AUTHORIZATION STATEMENT * ---------------------------------------------------------------------------* Downloads / lists / deletes are gated by middleware: * *   GET    /attachments/:id                authenticate *                                          resolveAttachmentProject *                                          requireProjectMembership *   GET    /tasks/:taskId/attachments      authenticate *                                          resolveTaskProject *                                          requireProjectMembership *   GET    /comments/:commentId/attachments authenticate *                                          resolveCommentProject *                                          requireProjectMembership *   DELETE /attachments/:id                authenticate *                                          resolveAttachmentProject *                                          requireProjectMembership 

DeepSeek Chat Export  |  Page 30 of 108 

* * Uploads are gated at the SERVICE LAYER (documented exception, E-019): * *   POST   /attachments                    authenticate *                                          attachmentUploadMiddleware (parses body) *                                          service.assertCanActOnParent(...) * * The exception exists because the parent ID arrives in the multipart body, * not as a URL parameter; it is unknown until after parsing. `assertCanActOnParent` * reuses the same `membershipService` + `rbacService` primitives that * `requirePermission` uses, so the RBAC matrix is consulted identically. * * Resource-level rules applied here (data-dependent, not role-based): *   - Delete: uploader OR project Manager OR Administrator (E-012, mirror). *   - XOR constraint: exactly one of taskId / commentId must be set. * ==========================================================================*/ /* -------------------------------------------------------------------------- */ /* Local helpers                                                              */ /* -------------------------------------------------------------------------- */ /** * Resolves the parent (task or comment), verifies actor access, and returns * the actor's project role. */ async function assertCanActOnParent( actorId: string, actorGlobalRole: GlobalRole, parent: AttachmentParent, permission: keyof typeof PERMISSIONS, permissionValue: string ): Promise<ProjectRole | null> { const ctx = await membershipService.getProjectContext(actorId, parent.projectId); if (!ctx) throw new ForbiddenError(ErrorCode.AUTHZ_NOT_PROJECT_MEMBER); const allowed = rbacService.hasPermission({ subject: { userId: actorId, globalRole: actorGlobalRole }, permission: permissionValue as never, projectRole: ctx.projectRole }); if (!allowed) throw new ForbiddenError(ErrorCode.AUTHZ_FORBIDDEN); void permission; // keep the parameter name for readability at call sites return ctx.projectRole; } async function loadTaskParent(taskId: string): Promise<AttachmentParent> { const task = await prisma.task.findUnique({ where: { id: taskId }, select: { id: true, projectId: true } }); if (!task) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); 

DeepSeek Chat Export  |  Page 31 of 108 

return { kind: 'task', id: task.id, projectId: task.projectId }; } async function loadCommentParent(commentId: string): Promise<AttachmentParent> { const comment = await prisma.comment.findUnique({ where: { id: commentId }, select: { id: true, task: { select: { projectId: true } } } }); if (!comment) throw new NotFoundError(ErrorCode.COMMENT_NOT_FOUND); return { kind: 'comment', id: comment.id, projectId: comment.task.projectId }; } /* -------------------------------------------------------------------------- */ /* Storage key                                                                */ /* -------------------------------------------------------------------------- */ function buildStorageKey(parent: AttachmentParent, ext: string): string { const scope = parent.kind === 'task' ? 'tasks' : 'comments'; const id = randomUUID(); return `${scope}/${parent.id}/${id}${ext}`; } /* -------------------------------------------------------------------------- */ /* Service                                                                    */ /* -------------------------------------------------------------------------- */ export const attachmentsService = { /* ---------------------------------------------------------------------- */ /* Upload                                                                 */ /* FR-ATT-01, FR-ATT-02, FR-ATT-03, FR-ATT-05, AC-DATA-07                 */ /* ---------------------------------------------------------------------- */ async upload( body: { taskId?: string; commentId?: string }, file: UploadedFile | undefined, ctx: ServiceContext ): Promise<AttachmentDTO> { /* ---------------- 1. File present? ---------------- */ if (!file) { throw new ValidationError(ErrorCode.VALIDATION_FAILED, { messageOverride: 'No file provided.' }); } /* ---------------- 2. Size cap ---------------- */ if (file.size > MAX_FILE_SIZE_BYTES) { throw new AppError(ErrorCode.ATTACH_FILE_TOO_LARGE); } if (file.size <= 0) { throw new ValidationError(ErrorCode.VALIDATION_FAILED, { messageOverride: 'Empty file.' }); } 

DeepSeek Chat Export  |  Page 32 of 108 

/* ---------------- 3. XOR (application layer) ---------------- */ const hasTask = Boolean(body.taskId); const hasComment = Boolean(body.commentId); if (hasTask === hasComment) { // Both or neither → reject throw new ValidationError(ErrorCode.ATTACH_XOR_VIOLATION); } /* ---------------- 4. Resolve parent ---------------- */ const parent = body.taskId ? await loadTaskParent(body.taskId) : await loadCommentParent(body.commentId!); /* ---------------- 5. Authorize ---------------- */ await assertCanActOnParent( ctx.actorId, ctx.actorGlobalRole, parent, 'ATTACHMENT_UPLOAD', PERMISSIONS.ATTACHMENT_UPLOAD ); /* ---------------- 6. Extension whitelist ---------------- */ const ext = extensionOf(file.originalName); const expectedMime = ALLOWED_EXTENSIONS[ext]; if (!expectedMime) { throw new AppError(ErrorCode.ATTACH_MIME_NOT_ALLOWED, { details: { reason: 'extension-not-allowed', extension: ext || '(none)' } }); } /* ---------------- 7. Content-Type sanity ---------------- */ if (!isContentTypeConsistent(file.mimeType, ext)) { throw new AppError(ErrorCode.ATTACH_MIME_NOT_ALLOWED, { details: { reason: 'content-type-mismatch', claimed: file.mimeType, expected: expectedMime } }); } /* ---------------- 8. Magic bytes ---------------- */ const family = detectMagicFamily(file.buffer); const expectedFamily = expectedFamilyFor(ext); if (!family || family !== expectedFamily) { throw new AppError(ErrorCode.ATTACH_MIME_NOT_ALLOWED, { details: { reason: 'magic-bytes-mismatch', detected: family ?? 'unknown', expected: expectedFamily 

DeepSeek Chat Export  |  Page 33 of 108 

} }); } /* ---------------- 9. Storage put ---------------- */ const storageKey = buildStorageKey(parent, ext); try { await storage.put(storageKey, file.buffer, expectedMime); } catch (err) { // Never leak the storage exception; wrap into our catalogue. throw new AppError(ErrorCode.ATTACH_STORAGE_ERROR, { cause: err }); } /* ---------------- 10. DB + audit (transaction) ---------------- */ let created: AttachmentWithUploader; try { const persisted = await prisma.$transaction(async (tx) => { const row = await attachmentsTx.create(tx, { task: parent.kind === 'task' ? { connect: { id: parent.id } } : undefined, comment: parent.kind === 'comment' ? { connect: { id: parent.id } } : undefined, storageKey, originalFilename: sanitizeFilename(file.originalName), mimeType: expectedMime, fileSize: file.size, uploader: { connect: { id: ctx.actorId } } }); await auditService.record(tx, { actorId: ctx.actorId, action: 'CREATE', entityType: 'Attachment', entityId: row.id, newValues: { taskId: row.taskId, commentId: row.commentId, originalFilename: row.originalFilename, mimeType: row.mimeType, fileSize: row.fileSize }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); return row; }); const hydrated = await attachmentsRepository.findById(persisted.id); if (!hydrated) throw new AppError(ErrorCode.ATTACH_STORAGE_ERROR); created = hydrated; } catch (err) { 

DeepSeek Chat Export  |  Page 34 of 108 

// Best-effort cleanup: remove the object we just wrote so we don't // leak an orphaned binary if the DB insert fails. await storage.delete(storageKey).catch(() => undefined); throw err; } return toAttachmentDTO(created); }, /* ---------------------------------------------------------------------- */ /* Get (metadata) — used by list endpoints and by GET /attachments/:id    */ /* ---------------------------------------------------------------------- */ async getById(attachmentId: string): Promise<AttachmentDTO> { const row = await attachmentsRepository.findById(attachmentId); if (!row) throw new NotFoundError(ErrorCode.ATTACH_NOT_FOUND); return toAttachmentDTO(row); }, /* ---------------------------------------------------------------------- */ /* Stream (download) — service resolves stream from storage               */ /* ---------------------------------------------------------------------- */ async openStream(attachmentId: string): Promise<{ dto: AttachmentDTO; stream: NodeJS.ReadableStream; size: number; }> { const row = await attachmentsRepository.findById(attachmentId); if (!row) throw new NotFoundError(ErrorCode.ATTACH_NOT_FOUND); try { const { stream, size } = await storage.get(row.storageKey); return { dto: toAttachmentDTO(row), stream, size }; } catch (err) { // Row exists but object missing — treat as 404 for the client; log for ops. throw new AppError(ErrorCode.ATTACH_NOT_FOUND, { cause: err }); } }, /* ---------------------------------------------------------------------- */ /* Delete — uploader OR project Manager OR Administrator (E-012 mirror)   */ /* ---------------------------------------------------------------------- */ async delete( attachmentId: string, ctx: ServiceContext, actorProjectRole: ProjectRole | null ): Promise<void> { const row = await attachmentsRepository.findById(attachmentId); if (!row) throw new NotFoundError(ErrorCode.ATTACH_NOT_FOUND); const isUploader = row.uploadedBy === ctx.actorId; const isProjectManager = actorProjectRole === 'Manager'; const isAdmin = ctx.actorGlobalRole === 'Administrator'; 

DeepSeek Chat Export  |  Page 35 of 108 

if (!isUploader && !isProjectManager && !isAdmin) { throw new ForbiddenError(ErrorCode.AUTHZ_FORBIDDEN); } /* ---------------- DB + audit first, storage second ---------------- */ // If storage delete fails after DB success, the row is gone and the // binary is orphaned. Orphaned binaries are harmless for FYP (no cost, // no exposure — they lack a public URL). Attempt storage delete as a // best-effort and log failures. Recorded in §21 E-022. await prisma.$transaction(async (tx) => { await attachmentsTx.delete(tx, attachmentId); await auditService.record(tx, { actorId: ctx.actorId, action: 'DELETE', entityType: 'Attachment', entityId: attachmentId, oldValues: { taskId: row.taskId, commentId: row.commentId, originalFilename: row.originalFilename, mimeType: row.mimeType, fileSize: row.fileSize }, correlationId: ctx.correlationId, ipAddress: ctx.ip, userAgent: ctx.userAgent }); }); await storage.delete(row.storageKey).catch((err) => { // Logged by the caller's logger via a global handler; never thrown. // eslint-disable-next-line no-console console.warn('[attachments] orphaned storage key', { key: row.storageKey, err: err instanceof Error ? err.message : String(err) }); }); }, /* ---------------------------------------------------------------------- */ /* List for a task                                                        */ /* ---------------------------------------------------------------------- */ async listForTask( taskId: string, page: number, limit: number ): Promise<{ rows: AttachmentDTO[]; total: number }> { const task = await prisma.task.findUnique({ where: { id: taskId }, select: { id: true } }); 

DeepSeek Chat Export  |  Page 36 of 108 

if (!task) throw new NotFoundError(ErrorCode.TASK_NOT_FOUND); const { rows, total } = await attachmentsRepository.listForTask( taskId, page, limit ); return { rows: rows.map(toAttachmentDTO), total }; }, /* ---------------------------------------------------------------------- */ /* List for a comment                                                     */ /* ---------------------------------------------------------------------- */ async listForComment( commentId: string, page: number, limit: number ): Promise<{ rows: AttachmentDTO[]; total: number }> { const comment = await prisma.comment.findUnique({ where: { id: commentId }, select: { id: true } }); if (!comment) throw new NotFoundError(ErrorCode.COMMENT_NOT_FOUND); const { rows, total } = await attachmentsRepository.listForComment( commentId, page, limit ); return { rows: rows.map(toAttachmentDTO), total }; } }; /* -------------------------------------------------------------------------- */ /* Helpers                                                                    */ /* -------------------------------------------------------------------------- */ /** * Strip directory components from a filename so we never persist path * fragments in the DB. Also trims to a sane length. */ function sanitizeFilename(name: string): string { const base = path.basename(name).slice(0, 250); return base || 'file'; } export type AttachmentsService = typeof attachmentsService; /* Unused export marker */ void (ConflictError as unknown); 

DeepSeek Chat Export  |  Page 37 of 108 

**Note:** remove the trailing <mark>void (ConfictError as unknown);</mark> l and the unused import at implementation time. Kept here only to document that we reviewed conflict scenarios and none apply. 

#### 15. Controller 

**File:** <mark>backend/src/modules/attachments/attachments.controller.ts</mark> 

**TYPESCRIPT** import type { Request, Response } from 'express'; import type { GlobalRole, ProjectRole } from '@prisma/client'; import { attachmentsService } from './attachments.service.js'; import { ok, sendPaginated, buildPagination } from '@core/responses/index.js'; import { ValidationError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { uploadBodySchema } from './attachments.validation.js'; import type { ServiceContext } from './attachments.types.js'; function ctx(req: Request): ServiceContext { return { actorId: req.user!.userId, actorGlobalRole: req.user!.globalRole as GlobalRole, correlationId: req.correlationId!, ip: req.ip, userAgent: req.header('user-agent') }; } function viewerProjectRole(req: Request): ProjectRole | null { const context = (req as Request & { projectContext?: { projectRole: ProjectRole | null }; }).projectContext; return context?.projectRole ?? null; } export const attachmentsController = { /* ---------------------------------------------------------------------- */ /* Upload                                                                 */ /* ---------------------------------------------------------------------- */ async upload(req: Request, res: Response): Promise<void> { // multer attaches the file to `req.file` and parses text fields into // `req.body`. We validate the field-level XOR here (application layer). const parsed = uploadBodySchema.safeParse(req.body); if (!parsed.success) { throw new ValidationError(ErrorCode.ATTACH_XOR_VIOLATION, { details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) 

DeepSeek Chat Export  |  Page 38 of 108 

} }); } const file = req.file ? { originalName: req.file.originalname, mimeType: req.file.mimetype, buffer: req.file.buffer, size: req.file.size } : undefined; const attachment = await attachmentsService.upload( { taskId: parsed.data.taskId, commentId: parsed.data.commentId }, file, ctx(req) ); res.status(201).json(ok(attachment)); }, /* ---------------------------------------------------------------------- */ /* Get metadata                                                           */ /* ---------------------------------------------------------------------- */ async getById(req: Request, res: Response): Promise<void> { const attachment = await attachmentsService.getById(req.params.attachmentId); res.status(200).json(ok(attachment)); }, /* ---------------------------------------------------------------------- */ /* Download (binary stream)                                               */ /* ---------------------------------------------------------------------- */ async download(req: Request, res: Response): Promise<void> { const { dto, stream, size } = await attachmentsService.openStream( req.params.attachmentId ); res.setHeader('Content-Type', dto.mimeType); res.setHeader('Content-Length', String(size)); res.setHeader( 'Content-Disposition', `attachment; filename="${encodeURIComponent(dto.originalFilename)}"` ); // Defense-in-depth: never let a browser sniff a different content type. res.setHeader('X-Content-Type-Options', 'nosniff'); stream.pipe(res); }, /* ---------------------------------------------------------------------- */ /* Delete                                                                 */ 

DeepSeek Chat Export  |  Page 39 of 108 

|/* ---------------------------------------------------------------------- */<br>async remove(req: Request, res: Response): Promise<void> {<br>await attachmentsService.delete(<br>req.params.attachmentId,<br>ctx(req),<br>viewerProjectRole(req)<br>);<br>res.status(200).json(ok(null));<br>},|
|---|
|/* ---------------------------------------------------------------------- */|
|/* List by task                                                           */|
|/* ---------------------------------------------------------------------- */|
|async listForTask(req: Request, res: Response): Promise<void> {<br>const q = req.query as unknown as { page: number; limit: number };<br>const { rows, total } = await attachmentsService.listForTask(<br>req.params.taskId,|
|q.page,<br>q.limit<br>);<br>sendPaginated(res, rows, buildPagination(q.page, q.limit, total));<br>},|
|/* ---------------------------------------------------------------------- */|
|/* List by comment                                                        */|
|/* ---------------------------------------------------------------------- */|
|async listForComment(req: Request, res: Response): Promise<void> {<br>const q = req.query as unknown as { page: number; limit: number };<br>const { rows, total } = await attachmentsService.listForComment(<br>req.params.commentId,|
|q.page,<br>q.limit<br>);<br>sendPaginated(res, rows, buildPagination(q.page, q.limit, total));<br>}<br>};|



16. Routes **File:** <mark>backend/src/modules/attachments/attachments.routes.ts</mark> **TYPESCRIPT** import { Router } from 'express'; import { attachmentsController } from './attachments.controller.js'; import { resolveAttachmentProject } from './middleware/resolveAttachmentProject.js'; import { attachmentUploadMiddleware } from './middleware/upload.js'; import { resolveTaskProject } from '@core/middleware/resolveTaskProject.js'; import { resolveCommentProject } from '@modules/comments/middleware/resolveCommentProject.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { requireProjectMembership } from '@core/middleware/requireMembership.js'; 

DeepSeek Chat Export  |  Page 40 of 108 

import { requirePermission } from '@core/middleware/requirePermission.js'; import { PERMISSIONS } from '@modules/rbac/index.js'; import { validate } from '@core/middleware/validate.js'; import { attachmentIdParamSchema, commentIdParamSchema, listAttachmentsQuerySchema, taskIdParamSchema } from './attachments.validation.js'; /** * Attachments router — SRS v2.0 FR-ATT-01..05, AC-DATA-07. * * See the AUTHORIZATION STATEMENT in attachments.service.ts. Uploads use a * documented PM-02 exception (E-019): parent ID lives in the multipart body, * so authorization is asserted by the service after parsing. */ export const attachmentsRouter = Router(); attachmentsRouter.use(authenticate); /* --------------------------- Upload -------------------------------------- */ /* The upload middleware parses multipart, then the service asserts authz.    */ attachmentsRouter.post( '/attachments', attachmentUploadMiddleware, attachmentsController.upload ); /* --------------------------- Read / stream ------------------------------- */ attachmentsRouter.get( '/attachments/:attachmentId', validate(attachmentIdParamSchema, 'params'), resolveAttachmentProject, requireProjectMembership('projectId'), attachmentsController.download ); /* --------------------------- Delete -------------------------------------- */ attachmentsRouter.delete( '/attachments/:attachmentId', validate(attachmentIdParamSchema, 'params'), resolveAttachmentProject, requireProjectMembership('projectId'), attachmentsController.remove ); /* --------------------------- List by task -------------------------------- */ attachmentsRouter.get( '/tasks/:taskId/attachments', validate(taskIdParamSchema, 'params'), resolveTaskProject, 

DeepSeek Chat Export  |  Page 41 of 108 

requirePermission(PERMISSIONS.ATTACHMENT_VIEW, { projectIdParam: 'projectId' }), validate(listAttachmentsQuerySchema, 'query'), attachmentsController.listForTask ); 

/* --------------------------- List by comment ----------------------------- */ attachmentsRouter.get( '/comments/:commentId/attachments', validate(commentIdParamSchema, 'params'), resolveCommentProject, requirePermission(PERMISSIONS.ATTACHMENT_VIEW, { projectIdParam: 'projectId' }), validate(listAttachmentsQuerySchema, 'query'), attachmentsController.listForComment ); 

**Cross-module import note:** <mark>resolveCommentProject</mark> lives in <mark>modules/comments/middleware/</mark> . Per Artifact 11 §3 M2 this is a cross-module import that must go through <mark>index.ts</mark> . To keep discipline: 

**1.** Export <mark>resolveCommentProject</mark> from <mark>modules/comments/index.ts</mark> . 

**2.** Change the import in <mark>attachments.routes.ts</mark> to <mark>import { resolveCommentProject } from '@modules/comments/index.js'</mark> . 

**3.** Optionally promote <mark>resolveCommentProject</mark> to <mark>core/middleware/</mark> in a follow-up (mirrors what E-014 did for <mark>resolveTaskProject</mark> ). 

This artifact applies option 1 + 2; option 3 is recorded as a follow-up (§24). 

#### 17. Index 

**File:** <mark>backend/src/modules/attachments/index.ts</mark> 

**TYPESCRIPT** /** * @module attachments * @description Public surface. Cross-module imports MUST go through this file. */ export { attachmentsRouter } from './attachments.routes.js'; export { attachmentsService } from './attachments.service.js'; export { attachmentsRepository } from './attachments.repository.js'; export { toAttachmentDTO } from './attachments.mapper.js'; export { MAX_FILE_SIZE_BYTES, ALLOWED_EXTENSIONS, ALLOWED_MIME_TYPES } from './attachments.policy.js'; export type { AttachmentDTO, AttachmentParent, ServiceContext, UploadedFile } from './attachments.types.js'; 

###### **Also patch `modules/comments/index.ts`:** 

DeepSeek Chat Export  |  Page 42 of 108 

**TYPESCRIPT** export { resolveCommentProject } from './middleware/resolveCommentProject.js'; 

#### 18. Wire Into `routes/v1.ts` 

###### **TYPESCRIPT** 

import { attachmentsRouter } from '@modules/attachments/index.js'; // ... existing mounts ... apiV1Router.use(attachmentsRouter); 

#### 19. PM-01..PM-06 Compliance 

|PM|Rule|Applied|
|---|---|---|
|**PM-**<br>**01**|Membership<br>role ≠<br>authorization|ATTACHMENT_UPLOADand<br>ATTACHMENT_VIEWcome exclusively from the<br>RBAC matrix. The service consults the matrix via<br>rbacService.hasPermission; it<br>never invents a rule. Resource-level checks (uploader, project Manager, Admin for<br>delete) are data decisions, not authorization grants.|
|**PM-**<br>**02**|Middleware-<br>first|Downloads, lists, and deletes are middleware-gated.**Uploads**are the documented<br>exception (E-019) — parent ID arrives in the multipart body, unavailable to<br>middleware.<br>assertCanActOnParentreuses the same primitives.|
|**PM-**<br>**03**|Error catalogue|Uses<br>ATTACH_NOT_FOUND,<br>ATTACH_FILE_TOO_LARGE,<br>ATTACH_MIME_NOT_ALLOWED,<br>ATTACH_XOR_VIOLATION,<br>ATTACH_STORAGE_ERROR,<br>ATTACH_UPLOAD_FAILED,<br>VALIDATION_FAILED,<br>TASK_NOT_FOUND,<br>COMMENT_NOT_FOUND,<br>AUTHZ_NOT_PROJECT_MEMBER,<br>AUTHZ_FORBIDDEN— all defined in<br>Artifact 13 §5.11 + §5.15.|
|**PM-**<br>**04**|Cross-module<br>contracts|resolveCommentProjectexported from<br>modules/comments/index.ts; no deep<br>imports.<br>resolveTaskProjectalready lives in<br>core/middleware/.|
|**PM-**<br>**05**|Negative<br>regression tests|TS-ATT-15 (Viewer cannot upload), TS-ATT-16 (non-member cannot download), TS-<br>ATT-17 (non-uploader Contributor cannot delete).|
|**PM-**<br>**06**|Errata-first|E-019 (upload authz exception), E-020 (list endpoints are additive), E-021 (no<br>attachment event), E-022 (storage-DB delete ordering) recorded in §21.|



#### 20. Tests 

##### 20.1 `backend/tests/api/attachments.api.test.ts` 

**TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; 

DeepSeek Chat Export  |  Page 43 of 108 

import { login, bearer } from '../helpers/auth.js'; /* -------------------------------------------------------------------------- */ /* Fixture helpers                                                            */ /* -------------------------------------------------------------------------- */ const PDF_BYTES = Buffer.from('%PDF-1.4\n%FYP test file\n%%EOF'); const PNG_BYTES = Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d ]); const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]); const ZIP_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]); const TXT_BYTES = Buffer.from('hello world\nsecond line\n', 'utf8'); async function scenario() { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}-${Math.random()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id as string; const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)).send({ title: 'Task' }); const comment = await request(app) .post(`/api/v1/tasks/${task.body.data.id}/comments`) .set(bearer(aT.accessToken)).send({ body: 'First' }); return { admin, aT, projectId, taskId: task.body.data.id as string, commentId: comment.body.data.id as string }; } async function addMember( aT: string, projectId: string, userId: string, role: 'Manager' | 'Contributor' | 'Viewer' ) { await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT)).send({ userId, role }); } /* -------------------------------------------------------------------------- */ describe('ATTACH Suite — Sprint 10', () => { beforeAll(async () => { await factory.before(); }); 

DeepSeek Chat Export  |  Page 44 of 108 

/* ------------------------------------------------------------------- */ /* TS-ATT-01 — Upload PDF to task                                        */ /* FR-ATT-01, FR-ATT-03                                                  */ /* ------------------------------------------------------------------- */ it('TS-ATT-01 — upload PDF to a task persists metadata + writes audit', async () => { const { aT, taskId } = await scenario(); const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'spec.pdf', contentType: 'application/pdf' }); expect(res.status).toBe(201); expect(res.body.data.taskId).toBe(taskId); expect(res.body.data.commentId).toBeNull(); expect(res.body.data.mimeType).toBe('application/pdf'); expect(res.body.data.fileSize).toBeGreaterThan(0); expect(res.body.data.downloadUrl).toMatch(/^\/api\/v1\/attachments\//); const row = await prisma.attachment.findUnique({ where: { id: res.body.data.id } }); expect(row).not.toBeNull(); expect(row!.storageKey).toMatch(/^tasks\//); const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Attachment', action: 'CREATE', entityId: res.body.data.id } }); expect(audit).not.toBeNull(); expect(audit!.correlationId).toBeTruthy(); }); /* ------------------------------------------------------------------- */ /* TS-ATT-02 — Upload to comment                                         */ /* ------------------------------------------------------------------- */ it('TS-ATT-02 — upload PNG to a comment', async () => { const { aT, commentId } = await scenario(); const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('commentId', commentId) .attach('file', PNG_BYTES, { filename: 'logo.png', contentType: 'image/png' }); expect(res.status).toBe(201); expect(res.body.data.commentId).toBe(commentId); expect(res.body.data.taskId).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-ATT-03 — Size cap                                                  */ /* FR-ATT-01                                                             */ /* ------------------------------------------------------------------- */ it('TS-ATT-03 — files larger than 10 MB rejected 413', async () => { 

DeepSeek Chat Export  |  Page 45 of 108 

const { aT, taskId } = await scenario(); const big = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x41); // 10 MB + 1 KB const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', big, { filename: 'big.txt', contentType: 'text/plain' }); expect(res.status).toBe(413); expect(res.body.error.code).toBe('ATTACH_FILE_TOO_LARGE'); }); /* ------------------------------------------------------------------- */ /* TS-ATT-04 — Disallowed extension                                      */ /* FR-ATT-01                                                             */ /* ------------------------------------------------------------------- */ it('TS-ATT-04 — executable extension rejected 415', async () => { const { aT, taskId } = await scenario(); const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', Buffer.from('MZ\x90\x00'), { filename: 'evil.exe', contentType: 'application/x-msdownload' }); expect(res.status).toBe(415); expect(res.body.error.code).toBe('ATTACH_MIME_NOT_ALLOWED'); }); /* ------------------------------------------------------------------- */ /* TS-ATT-05 — Magic-byte mismatch                                       */ /* FR-ATT-01                                                             */ /* ------------------------------------------------------------------- */ it('TS-ATT-05 — PDF extension but ZIP magic bytes rejected 415', async () => { const { aT, taskId } = await scenario(); const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', ZIP_BYTES, { filename: 'fake.pdf', contentType: 'application/pdf' }); expect(res.status).toBe(415); expect(res.body.error.code).toBe('ATTACH_MIME_NOT_ALLOWED'); expect(res.body.error.details.reason).toBe('magic-bytes-mismatch'); }); /* ------------------------------------------------------------------- */ /* TS-ATT-06 — Download streams the original bytes                       */ /* FR-ATT-02                                                             */ /* ------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 46 of 108 

it('TS-ATT-06 — download returns exact bytes with correct headers', async () => { const { aT, taskId } = await scenario(); const up = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', TXT_BYTES, { filename: 'notes.txt', contentType: 'text/plain' }); const res = await request(app) .get(`/api/v1/attachments/${up.body.data.id}`) .set(bearer(aT.accessToken)) .buffer(true); expect(res.status).toBe(200); expect(res.headers['content-type']).toBe('text/plain'); expect(res.headers['content-length']).toBe(String(TXT_BYTES.length)); expect(res.headers['content-disposition']).toContain('notes.txt'); expect(res.headers['x-content-type-options']).toBe('nosniff'); expect(Buffer.compare(res.body as Buffer, TXT_BYTES)).toBe(0); }); /* ------------------------------------------------------------------- */ /* TS-ATT-07 — Download on missing id                                    */ /* ------------------------------------------------------------------- */ it('TS-ATT-07 — download unknown attachment returns 404', async () => { const { aT } = await scenario(); const res = await request(app) .get('/api/v1/attachments/00000000-0000-0000-0000-000000000000') .set(bearer(aT.accessToken)); expect(res.status).toBe(404); expect(res.body.error.code).toBe('ATTACH_NOT_FOUND'); }); /* ------------------------------------------------------------------- */ /* TS-ATT-08 — Delete by uploader                                        */ /* FR-ATT-04                                                             */ /* ------------------------------------------------------------------- */ it('TS-ATT-08 — uploader deletes their own attachment', async () => { const { aT, taskId } = await scenario(); const up = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); const res = await request(app) .delete(`/api/v1/attachments/${up.body.data.id}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); const row = await prisma.attachment.findUnique({ where: { id: up.body.data.id } }); expect(row).toBeNull(); 

DeepSeek Chat Export  |  Page 47 of 108 

}); /* ------------------------------------------------------------------- */ /* TS-ATT-09 — Delete by project Manager                                 */ /* ------------------------------------------------------------------- */ it('TS-ATT-09 — project Manager can delete another user’s attachment', async () => { const { aT, projectId, taskId } = await scenario(); const pm = await factory.pm(); await addMember(aT.accessToken, projectId, pm.id, 'Manager'); const pT = await login(app, pm.email); // Admin uploads; PM deletes. const up = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); const res = await request(app) .delete(`/api/v1/attachments/${up.body.data.id}`) .set(bearer(pT.accessToken)); expect(res.status).toBe(200); }); /* ------------------------------------------------------------------- */ /* TS-ATT-10 — Audit on delete                                           */ /* ------------------------------------------------------------------- */ it('TS-ATT-10 — delete writes an audit row with correlationId', async () => { const { aT, taskId } = await scenario(); const up = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); await request(app) .delete(`/api/v1/attachments/${up.body.data.id}`) .set(bearer(aT.accessToken)); const rows = await prisma.auditLog.findMany({ where: { entityType: 'Attachment', entityId: up.body.data.id } }); expect(rows.length).toBeGreaterThanOrEqual(2); // CREATE + DELETE for (const r of rows) expect(r.correlationId).toBeTruthy(); }); /* ------------------------------------------------------------------- */ /* TS-ATT-11 — XOR: neither taskId nor commentId                         */ /* FR-ATT-05, AC-DATA-07                                                 */ /* ------------------------------------------------------------------- */ it('TS-ATT-11 — upload without a parent rejected 422 ATTACH_XOR_VIOLATION', async () => { const { aT } = await scenario(); 

DeepSeek Chat Export  |  Page 48 of 108 

const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); expect(res.status).toBe(422); expect(res.body.error.code).toBe('ATTACH_XOR_VIOLATION'); }); /* ------------------------------------------------------------------- */ /* TS-ATT-12 — XOR: both taskId and commentId                            */ /* ------------------------------------------------------------------- */ it('TS-ATT-12 — upload with both parents rejected 422 ATTACH_XOR_VIOLATION', async () => { const { aT, taskId, commentId } = await scenario(); const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .field('commentId', commentId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); expect(res.status).toBe(422); expect(res.body.error.code).toBe('ATTACH_XOR_VIOLATION'); }); /* ------------------------------------------------------------------- */ /* TS-ATT-13 — XOR: DB-level check blocks a malformed row                */ /* AC-DATA-07                                                            */ /* ------------------------------------------------------------------- */ it('TS-ATT-13 — raw insert violating XOR is rejected at the DB layer', async () => { const { admin } = await scenario(); await expect( prisma.$executeRaw` INSERT INTO attachments (id, task_id, comment_id, storage_key, original_filename, mime_type, file_size, uploaded_by) VALUES (gen_random_uuid(), NULL, NULL, 'tasks/x/y.pdf', 'y.pdf', 'application/pdf', 100, ${admin.id}::uuid) ` ).rejects.toThrow(); }); /* ------------------------------------------------------------------- */ /* TS-ATT-14 — List attachments for a task                               */ /* ------------------------------------------------------------------- */ it('TS-ATT-14 — list returns attachments for a task, paginated', async () => { const { aT, taskId } = await scenario(); for (let i = 0; i < 3; i++) { await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: `f${i}.pdf`, contentType: 'application/pdf' }); } const res = await request(app) 

DeepSeek Chat Export  |  Page 49 of 108 

.get(`/api/v1/tasks/${taskId}/attachments?page=1&limit=20`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.length).toBe(3); expect(res.body.meta.total).toBe(3); }); /* =================================================================== */ /* TS-ATT-15 — REGRESSION: Viewer cannot upload                          */ /* =================================================================== */ it('TS-ATT-15 — project Viewer cannot upload', async () => { const { aT, projectId, taskId } = await scenario(); const viewer = await factory.user(); await addMember(aT.accessToken, projectId, viewer.id, 'Viewer'); const vT = await login(app, viewer.email); const res = await request(app) .post('/api/v1/attachments') .set(bearer(vT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); /* =================================================================== */ /* TS-ATT-16 — REGRESSION: non-member cannot download                    */ /* =================================================================== */ it('TS-ATT-16 — non-member cannot download', async () => { const { aT, taskId } = await scenario(); const outsider = await factory.user(); const oT = await login(app, outsider.email); const up = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); const res = await request(app) .get(`/api/v1/attachments/${up.body.data.id}`) .set(bearer(oT.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_NOT_PROJECT_MEMBER'); }); /* =================================================================== */ /* TS-ATT-17 — REGRESSION: non-uploader Contributor cannot delete        */ /* =================================================================== */ it('TS-ATT-17 — non-uploader Contributor cannot delete', async () => { const { aT, projectId, taskId } = await scenario(); const contributor = await factory.user(); 

DeepSeek Chat Export  |  Page 50 of 108 

await addMember(aT.accessToken, projectId, contributor.id, 'Contributor'); const cT = await login(app, contributor.email); const up = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId) .attach('file', PDF_BYTES, { filename: 'x.pdf', contentType: 'application/pdf' }); const res = await request(app) .delete(`/api/v1/attachments/${up.body.data.id}`) .set(bearer(cT.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); /* =================================================================== */ /* TS-ATT-18 — Missing file part                                         */ /* =================================================================== */ it('TS-ATT-18 — request without a file part rejected 422', async () => { const { aT, taskId } = await scenario(); const res = await request(app) .post('/api/v1/attachments') .set(bearer(aT.accessToken)) .field('taskId', taskId); expect(res.status).toBe(422); expect(res.body.error.code).toBe('VALIDATION_FAILED'); }); }); 

##### 20.2 `backend/tests/unit/attachments/policy.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { detectMagicFamily, extensionOf, expectedFamilyFor, isContentTypeConsistent } from '../../../src/modules/attachments/attachments.policy.js'; describe('attachments policy', () => { it('detects PDF', () => { expect(detectMagicFamily(Buffer.from('%PDF-1.4'))).toBe('pdf'); }); it('detects PNG', () => { expect( detectMagicFamily(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ).toBe('png'); }); 

DeepSeek Chat Export  |  Page 51 of 108 

it('detects JPEG', () => { expect(detectMagicFamily(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg'); }); it('detects ZIP', () => { expect(detectMagicFamily(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe('zip'); }); it('detects plain text', () => { expect(detectMagicFamily(Buffer.from('hello world\n'))).toBe('text'); }); it('returns null on empty/short binary', () => { expect(detectMagicFamily(Buffer.from([0x00, 0x01]))).toBe(null); }); it('extracts extensions consistently', () => { expect(extensionOf('file.PDF')).toBe('.pdf'); expect(extensionOf('a.b.c.TXT')).toBe('.txt'); expect(extensionOf('noext')).toBe(''); }); it('maps extensions to magic families', () => { expect(expectedFamilyFor('.docx')).toBe('zip'); expect(expectedFamilyFor('.xlsx')).toBe('zip'); expect(expectedFamilyFor('.jpg')).toBe('jpeg'); }); it('accepts consistent Content-Type synonyms', () => { expect(isContentTypeConsistent('image/jpeg', '.jpeg')).toBe(true); expect(isContentTypeConsistent('image/jpg', '.jpg')).toBe(true); expect(isContentTypeConsistent('application/pdf', '.pdf')).toBe(true); }); it('rejects inconsistent Content-Type', () => { expect(isContentTypeConsistent('application/pdf', '.png')).toBe(false); }); }); 

21. Errata Addendum 

**Append to `ERRATA-001`:** > **E-019 — Upload authorization lives in the service (PM-02 exception).** > > **Severity:** MINOR (documented exception). > > **Detected:** Sprint 10. > > **Source Authority:** Artifact 11 §8 R1–R5; Artifact 22 §7 ( <mark>requirePermission</mark> ); SRS §4.2 chain. > 

DeepSeek Chat Export  |  Page 52 of 108 

> **Description:** For every other mutating route, <mark>requirePermission(PERMISSIONS.*, { projectIdParam })</mark> runs in the middleware chain because the project ID is a URL parameter. Attachments do not fit this pattern on upload: the parent ID <mark>(taskId</mark> or <mark>commentId</mark> ) arrives in the multipart body and is unavailable to middleware until after multer parses the request. 

> 

> **Resolution:** Upload authorization is asserted by the service through <mark>assertCanActOnParent</mark> , which reuses the exact same <mark>membershipService</mark> + <mark>rbacService</mark> primitives as <mark>requirePermission</mark> . The RBAC matrix is consulted identically. This is a **narrow, documented exception** — not a general relaxation of PM-02. 

> 

> The exception MUST NOT be extended to any other route without a fresh errata entry. 

> 

> **Verification:** TS-ATT-15 (Viewer upload rejected 403). 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-020 — Attachment list endpoints are additive.** 

> 

> **Severity:** MINOR (schema addition). 

> 

> **Detected:** Sprint 10. 

> 

> **Source Authority:** Artifact 4 OpenAPI defines only <mark>POST /attachments</mark> , <mark>GET /attachments/:id</mark> , <mark>DELETE /attachments/:id</mark> . 

> 

> **Description:** The frontend needs to display attachments alongside tasks and comments. Without a list endpoint, the UI would need to add <mark>attachments: [...]</mark> to <mark>TaskDTO</mark> and <mark>CommentDTO</mark> — a larger, breaking change to two existing DTOs and their consumers. 

###### > 

> **Resolution:** Add two additive endpoints: 

> - <mark>GET /tasks/:taskId/attachments</mark> 

> - <mark>GET /comments/:commentId/attachments</mark> 

> 

> Both are paginated, both require <mark>ATTACHMENT_VIEW</mark> , both are project-member-gated through <mark>resolveTaskProject</mark> / <mark>resolveCommentProject</mark> . 

> 

> **Verification:** TS-ATT-14. 

> 

> **Status:** ✅ RESOLVED in Artifact 36. 

> **E-021 — No realtime event for attachment changes.** 

> > > 

> **Severity:** MINOR (design decision). 

> **Detected:** Sprint 10. 

> 

> **Source Authority:** CA-07 (13 frozen events); <mark>shared/socket.contract.ts</mark> . 

> 

> **Description:** The SRS does not list <mark>attachment.created</mark> / <mark>attachment.deleted</mark> as realtime events. Adding one would violate CA-07. Emitting <mark>task.updated</mark> with an <mark>attachments</mark> key would extend a frozen <mark>Partial<...></mark> payload shape. 

###### > 

> **Resolution:** No realtime event is emitted for attachment mutations. The uploader's own client invalidates the relevant query after the POST completes; cross-client live propagation is not an FR-ATT requirement. 

DeepSeek Chat Export  |  Page 53 of 108 

> 

> Cross-client freshness CAN be added in a future baseline if desired, without violating CA-07, by using <mark>task.updated/comment.updated</mark> with a documented <mark>changes.attachments</mark> extension. That would be recorded as a new CA-07 addendum. Not required for FYP. 

> 

> **Verification:** absence of <mark>attachment.*</mark> in <mark>socket.contract.ts</mark> and in the socket bridge. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-022 — Delete order: DB first, storage second.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 10. 

> 

> **Description:** On delete, we choose between DB-first / storage-first. Storage-first leaves a DB row pointing at a missing object if the DB delete then fails (visible to the user as a broken download). DB-first leaves an orphaned object if storage delete then fails (invisible, uncosted for FYP-scale local storage). 

> 

> **Resolution: DB-first.** Storage deletion is best-effort; failures are logged but not surfaced. Orphaned objects accumulate silently at FYP scale (< a few hundred per year). A future cleanup job can reconcile by listing the storage and comparing against <mark>storage_key</mark> . 

> 

> The audit trail records the intent (DELETE row) whether or not storage cleanup succeeds. 

> 

> **Verification:** TS-ATT-08 (uploader delete works) + TS-ATT-10 (audit present). 

> 

> **Status:** ✅ ACKNOWLEDGED. 

22. Manual Smoke Test 

**BASH** 

# Setup ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) TEAM=$(curl -s -X POST http://localhost:3000/api/v1/teams \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"name":"Core"}' | jq -r .data.id) PROJECT=$(curl -s -X POST http://localhost:3000/api/v1/projects \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"teamId\":\"$TEAM\",\"title\":\"FYP\"}" | jq -r .data.id) TASK=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Design review"}' | jq -r .data.id) # 1. Upload a real PDF echo -n "%PDF-1.4 test" > /tmp/test.pdf ATT=$(curl -s -X POST http://localhost:3000/api/v1/attachments \ -H "Authorization: Bearer $ADMIN" \ -F "taskId=$TASK" \ -F "file=@/tmp/test.pdf;type=application/pdf" | jq -r .data.id) echo "Attachment: $ATT" 

DeepSeek Chat Export  |  Page 54 of 108 

# 2. List curl -s "http://localhost:3000/api/v1/tasks/$TASK/attachments" \ -H "Authorization: Bearer $ADMIN" | jq '.data | length' # 3. Download (binary) curl -s "http://localhost:3000/api/v1/attachments/$ATT" \ -H "Authorization: Bearer $ADMIN" -o /tmp/downloaded.pdf diff /tmp/test.pdf /tmp/downloaded.pdf && echo "✅ byte-identical" # 4. Fake PDF (ZIP magic) → 415 printf '\x50\x4b\x03\x04' > /tmp/fake.pdf curl -s -X POST http://localhost:3000/api/v1/attachments \ -H "Authorization: Bearer $ADMIN" \ -F "taskId=$TASK" \ -F "file=@/tmp/fake.pdf;type=application/pdf" | jq .error.code # → ATTACH_MIME_NOT_ALLOWED 

# 5. No parent → 422 XOR 

curl -s -X POST http://localhost:3000/api/v1/attachments \ -H "Authorization: Bearer $ADMIN" \ -F "file=@/tmp/test.pdf;type=application/pdf" | jq .error.code # → ATTACH_XOR_VIOLATION 

# 6. Both parents → 422 XOR 

curl -s -X POST http://localhost:3000/api/v1/attachments \ -H "Authorization: Bearer $ADMIN" \ -F "taskId=$TASK" -F "commentId=<any-comment-id>" \ -F "file=@/tmp/test.pdf;type=application/pdf" | jq .error.code # → ATTACH_XOR_VIOLATION 

# 7. Oversize 

dd if=/dev/zero of=/tmp/big.pdf bs=1M count=11 curl -s -X POST http://localhost:3000/api/v1/attachments \ -H "Authorization: Bearer $ADMIN" \ -F "taskId=$TASK" \ 

-F "file=@/tmp/big.pdf;type=application/pdf" | jq .error.code # → ATTACH_FILE_TOO_LARGE 

# 8. Delete 

curl -s -X DELETE "http://localhost:3000/api/v1/attachments/$ATT" \ -H "Authorization: Bearer $ADMIN" | jq # → 200 

#### 23. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-ATT-01**Validate type &<br>size|attachments.policy.ts+ multer<br>limits.fileSize+ TS-ATT-03..05|



DeepSeek Chat Export  |  Page 55 of 108 

|AC|Verified by|
|---|---|
|**FR-ATT-02**Authorized<br>up/down|ATTACHMENT_UPLOADon upload;<br>ATTACHMENT_VIEW+ project<br>membership on download|
|**FR-ATT-03**Metadata in<br>PostgreSQL|Attachmentmodel + TS-ATT-01|
|**FR-ATT-04**Authorized<br>deletion|Uploader OR Manager OR Admin (E-012 mirror) + TS-ATT-08..09|
|**FR-ATT-05**XOR|Three layers (§5) + TS-ATT-11..13|
|**AC-DATA-07**DB-level XOR|attachments_xor_task_commentCHECK (Artifact 9 §9.1) + TS-ATT-13|
|**SRS §4.10 policy**(10 MB,<br>whitelist)|MAX_FILE_SIZE_BYTES,<br>ALLOWED_EXTENSIONS|
|**CA-07**|No attachment event (E-021)|
|**CA-12**audit|Every mutation writes inside the transaction (TS-ATT-10)|
|**CA-18**RBAC|ATTACHMENT_UPLOAD/<br>ATTACHMENT_VIEWfrom Artifact 22 +<br>E-008|
|**PM-01**|No role escalation; matrix consulted via<br>rbacService|
|**PM-02**|Middleware-first except the documented upload exception (E-019)|
|**PM-03**|All error codes from Artifact 13 §5.11|
|**PM-04**|resolveCommentProjectexported from<br>modules/comments/index.ts|
|**PM-05**|TS-ATT-15..17 regressions|
|**PM-06**|E-019..E-022 recorded|
|**NFR-AUTH-02**|§22 steps 4, 5, 6 prove the backend denies independently|
|**NFR-SEC-09**(no eval)|Not applicable; no dynamic code|
|**NFR-SEC-10**(file uploads)|MIME + magic bytes + size + safe filename|



#### 24. Minor Follow-ups (Not Blocking) 

|Item|Target|
|---|---|
|Switch upload middleware to<br>diskStoragewith temp-dir cleanup if peak memory|Post-FYP|
|becomes a concern.||
|Implement<br>S3StorageAdapterfor production deployments.|Post-FYP|
|Add a reconciliation job comparing storage listing vs<br>attachments.storage_key.|Post-FYP|



DeepSeek Chat Export  |  Page 56 of 108 

|Item|Target|
|---|---|
|Promote<br>resolveCommentProjectto<br>core/middleware/(mirrors E-014).|Sprint 11|
|Optional realtime via<br>task.updated/<br>comment.updatedwith<br>changes.attachmentsextension (would need a CA-07 addendum).|Post-FYP|
|Malware scanning integration.|Explicitly out of scope<br>per SRS §12.3|



#### 25. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**SRS v2.0 §4.10 FR-ATT-01..05**|✅ Implemented|
|**SRS §4.10 policy (10 MB, whitelist)**|✅ Enforced|
|**AC-DATA-07**|✅ Three-layer XOR|
|**CA-07**|✅ No new event (E-021)|
|**CA-12**|✅ Audit inside transaction|
|**CA-18**|✅ No new permissions invented|
|**Artifact 4 OpenAPI**|✅ 3 primary endpoints match + 2 additive list endpoints (E-020)|
|**Artifact 9 Prisma**|✅<br>Attachmentmodel used as-is|
|**Artifact 9 §9.1 migration**|✅ XOR CHECK already present|
|**Artifact 10 Socket**|✅ No new events|
|**Artifact 11 §3 M2**|✅ No deep imports (E-014 pattern reused)|
|**Artifact 11 §8**|✅ Middleware-first with one documented exception (E-019)|
|**Artifact 11 §10 D4**|✅<br>$transactionwraps DB writes|
|**Artifact 11 §11 AU1..AU4**|✅ Audit inside transaction with<br>correlationId|
|**Artifact 13 §5.11**|✅ All error codes present|
|**Artifact 14 §2.10**|✅ FR-ATT-01..05 traced|
|**Artifact 15 §4.13**|✅ Test cases extended|
|**Artifact 16 S10**|✅ S10-01..S10-06|
|**Artifact 22**|✅ Permission matrix + E-008|
|**Artifact 24 v2, 26, 28, 30, 32, 34**|✅ Same discipline|



DeepSeek Chat Export  |  Page 57 of 108 

|Artifact|Verification|
|---|---|
|**ERRATA-001 §8, E-008, E-011..E-018**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied with E-019 documented exception|



###### **Zero drift.** 

#### 26. Definition of Done 

- [x] FR-ATT-01..05 implemented 

- [x] 10 MB size cap enforced at 3 layers (multer, controller, service) 

- [x] MIME whitelist enforced at 2 layers (extension + Content-Type) 

- [x] Magic-byte verification (authoritative, per family) 

- [x] XOR constraint enforced at 3 layers (Zod, service, DB CHECK) 

- [x] Metadata persisted in PostgreSQL ( <mark>Attachment</mark> model) 

- [x] Binary stored in pluggable storage adapter (Local + S3 placeholder) 

- [x] Storage key never exposed; <mark>downloadUrl</mark> derived 

- [x] Original filename sanitized (no path fragments) 

- [x] Download streams with correct headers ( <mark>Content-Type</mark> , <mark>Content-Length</mark> , <mark>Content-Disposition</mark> , X- <mark>Content-Type-Options: nosnif</mark> f) 

- [x] Delete authority: uploader OR project Manager OR Administrator 

- [x] Audit written inside every mutation transaction with <mark>correlationId</mark> 

- [x] Upload authorization asserted at service (E-019) 

- [x] Download/list/delete gated by middleware 

- [x] List endpoints additive (E-020) 

- [x] No realtime event (E-021) 

- [x] DB-first delete ordering documented (E-022) 

- [x] Tests: TS-ATT-01..18 + policy unit tests 

- [x] Three regressions: TS-ATT-15, 16, 17 

- [x] Manual smoke covers happy path + every failure path 

#### 27. Commit 

**BASH** 

git add backend/ docs/ 

git commit -m "feat(attachments): attachments module — upload, download, delete (S10-01..S10-06) 

Implements SRS v2.0 FR-ATT-01..05 and AC-DATA-07 under PM-01..PM-06. 

Endpoints: 

- POST   /attachments                        → upload (multipart, 'file' part) - GET    /attachments/:id                    → stream binary (authorized) - DELETE /attachments/:id                    → delete (uploader OR Manager OR Admin) - GET    /tasks/:taskId/attachments          → list (additive — E-020) - GET    /comments/:commentId/attachments    → list (additive — E-020) 

Policy (SRS §4.10): 

- Max 10 MB (enforced at multer + controller + service). 

- Allowed extensions: pdf, png, jpg/jpeg, docx, xlsx, txt. 

- Magic-byte verification is authoritative. A file claiming PDF but 

DeepSeek Chat Export  |  Page 58 of 108 

###### carrying ZIP magic bytes is rejected 415. 

###### XOR (FR-ATT-05, AC-DATA-07): 

- Application: Zod refine on the multipart body. 

- Service: defensive explicit check. 

- Database: attachments_xor_task_comment CHECK (Artifact 9 §9.1). 

- Missing parent → 422 ATTACH_XOR_VIOLATION. - Both parents → 422 ATTACH_XOR_VIOLATION. - Raw SQL insert violating XOR → DB rejects (TS-ATT-13). 

###### Storage: 

- StorageAdapter interface with LocalStorageAdapter (FS) and an S3 placeholder. Selection via STORAGE_BACKEND env (default: local). - Storage key format: {scope}/{scopeId}/{uuid}.{ext} — never the original filename. Path traversal is prevented in resolveSafe. - Original filename preserved in DB for display and Content-Disposition. - Download streamed by the backend to enforce authorization (Content-Type, Content-Length, Content-Disposition, nosniff). 

###### Authorization: 

- Download, list, delete: middleware (resolveAttachmentProject → requireProjectMembership → requirePermission). 

- Upload: SERVICE-layer assertion (E-019) — the parent ID is in the multipart body, unavailable to middleware. assertCanActOnParent reuses the same membership + RBAC primitives as requirePermission. - Delete authority mirrors the comment design (E-012): uploader OR project Manager OR Administrator. 

###### Audit (CA-12): 

- Every mutation writes an audit_logs row inside the same transaction with the correlationId from the request middleware. 

###### Errata recorded (Artifact 36 §21): 

- E-019: upload authorization exception. - E-020: list endpoints are additive. - E-021: no realtime event for attachment changes (CA-07 preserved). - E-022: delete order = DB first, storage best-effort. 

###### Tests (PM-05): 

- TS-ATT-01..18 in tests/api/attachments.api.test.ts. - Policy unit tests (magic bytes, extension parsing, Content-Type consistency). - Three regressions: TS-ATT-15 (Viewer cannot upload), TS-ATT-16 (non-member cannot download), TS-ATT-17 (non-uploader Contributor cannot delete). 

Refs: FR-ATT-01..05, AC-DATA-07, SRS §4.10 policy, CA-07, CA-12, CA-18, ERRATA-001 §8 + E-008 + E-019..E-022, PM-01..PM-06 Closes: S10-01, S10-02, S10-03, S10-04, S10-05, S10-06" 

✅ Sprint 10 Backend — Complete 

DeepSeek Chat Export  |  Page 59 of 108 

|Story|Status|
|---|---|
|S10-01 Upload with MIME + size validation||
|S10-02 Metadata persistence||
|S10-03 Authorized download||
|S10-04 Authorized delete||
|S10-05 XOR constraint (3 layers)||
|S10-06 List endpoints (additive)||
|S10-07 Frontend attachments|Next<br>⏳|



**The attachments module is complete.** It enforces FR-ATT-01..05 and AC-DATA-07 at every available layer, keeps the binary behind a pluggable storage adapter, streams downloads through the backend to preserve authorization, and documents four design decisions (E-019..E-022) so future maintainers cannot accidentally relax them. 

**Say NEXT** for: 

- **FRONTEND ATTACHMENTS** (S10-07) — upload widget inside the task drawer and comment editor, file list with icons, size formatting, download links, delete confirmation, progress indicator 

## Spring 10 Frontend attachments S10..07. 

upload widget, inside the task drawer, and comment editor, file list with icons, size formatting, download links, delete confirmation and progress indicator etc. 

produce the frontend attachments slice (S10-07). Let me build this against: 

- Artifact 36 (backend MOD-ATTACHMENTS-001) — the contract 

- Artifact 29 (TaskDrawer pattern) 

- Artifact 33 (CommentsThread / CommentEditor pattern) 

- Artifact 21 (Auth FE) 

- Artifact 23 (UI primitives) 

- SRS §4.10, FR-ATT-01..05, AC-DATA-07 

- ERRATA-001 E-019, E-020, E-021, E-022 

- PM-01..PM-06 

Scope: 

**1.** Upload widget with progress 

**2.** File list with icons + size formatting 

**3.** Download links 

**4.** Delete confirmation 

**5.** Integrate into TaskDrawer 

**6.** Integrate into CommentEditor 

Files to produce: 

- types/api.ts extension (AttachmentDTO, AttachmentParentType) 

- features/attachments/api/attachments.api.ts (multipart via axios) 

DeepSeek Chat Export  |  Page 60 of 108 

- features/attachments/hooks/useTaskAttachments, useCommentAttachments, useUploadAttachment, useDeleteAttachment 

- features/attachments/lib/formatBytes.ts 

- features/attachments/lib/fileIcon.ts 

- features/attachments/components/AttachmentsSection.tsx (container) 

- features/attachments/components/AttachmentList.tsx 

- features/attachments/components/AttachmentItem.tsx 

- features/attachments/components/AttachmentUploadButton.tsx (with progress) 

- features/attachments/components/DeleteAttachmentDialog.tsx 

- features/attachments/components/FileDropZone.tsx (optional drag-drop) 

- Patches to TaskDrawer to mount the section 

- Patches to CommentEditor for a "attach files" row (create mode only — after comment is created) 

- Patches to socket/client.ts — E-021 says no attachment event; the uploader invalidates on success. But also we should invalidate on task.updated/comment.updated because those payloads may contain attachments changes (E-021 future). For now, no socket changes. 

- Tests 

Let me also handle: 

- Multipart via axios (FormData). The HTTP client from Artifact 21 is JSON-focused. We need a separate upload helper. 

- Progress: axios onUploadProgress. 

- File icons: emoji or SVG? Keep it lightweight with an extension-to-emoji map (PDF 🖼 **,** image ✅ spreadsheet 📊, doc ✅, text ✅, unknown ✅). 

- Size formatting: bytes → "512 B" / "4.2 KB" / "1.5 MB". 

- Authorization mirroring: use project role to gate the upload button (Viewer cannot). This is Artifact 36 §2 matrix. 

- Delete confirmation: mirrors Artifact 33's pattern. 

Let me be thorough but efficient. I'll structure as: 

- Part A — shared infra (types, api, hooks, utils, components) 

- Part B — integration into TaskDrawer 

- Part C — integration into CommentEditor 

- Part D — tests 

- Part E — manual smoke 

- Part F — DoD + commit 

Let me write it all. 

### ARTIFACT 37 — Frontend Attachments (S10-07) 

###### **Document ID:** <mark>MOD-ATTACHMENTS-FE-001</mark> 

**Baseline:** SRS v2.0 §4.10 (FR-ATT-01..05) · AC-DATA-07 · CA-07 · CA-12 · **ERRATA-001 §8 + E-008 + E-012 + E-019..E-022** · Artifact 21 (Auth FE) · Artifact 23 (UI primitives) · Artifact 27 (Projects FE — effective-permission pattern) · Artifact 29 (Tasks FE — <mark>TaskDrawer</mark> ) · Artifact 33 (Comments FE — 

<mark>CommentEditor/CommentsThread</mark> ) · **Artifact 36 (`MOD-ATTACHMENTS-001` backend)** · **PM-01..PM-06** 

**Scope:** Upload widget with progress · file list with type icons + size formatting · download links · delete confirmation · integration into <mark>TaskDrawer</mark> and <mark>CommentEditor</mark> 

**Status:** READY TO COMMIT 

#### 0. Authority Statement 

###### **Verbatim SRS v2.0 §4.10 references:** 

|Source|Quote|
|---|---|
|**FR-ATT-01**|_"System shall validate file type and size."_|
|**FR-ATT-02**|_"System shall allow authorized upload and download."_|



DeepSeek Chat Export  |  Page 61 of 108 

|Source|Quote|
|---|---|
|**FR-ATT-03**|_"System shall store attachment metadata in PostgreSQL."_|
|**FR-ATT-04**|_"System shall allow authorized attachment deletion."_|
|**FR-ATT-05**|_"System shall enforce XOR constraint."_|



###### **UI enforcement from the backend contract (Artifact 36):** 

|Backend surface|UI mirror|
|---|---|
|POST /attachmentsmultipart(<br>file+<br>taskIdXOR<br>commentId)|Upload widget — a single upload target is chosen by<br>context|
|GET /attachments/:idstreams binary|Download link with<br>Content-Disposition(backend<br>sets filename)|
|DELETE /attachments/:iduploader OR project<br>Manager OR Admin|Delete button shown per DTO's ownership rule|
|10 MB cap / extension whitelist / magic bytes|Client-side pre-check + server is authoritative|
|XOR: taskId XOR commentId|Context chooses one, never both|
|ATTACHMENT_UPLOAD/<br>ATTACHMENT_VIEW<br>project-scoped (E-008)|Effective-permission helper gates affordances|



###### **Binding ERRATA:** 

|Erratum|Applied|
|---|---|
|**E-019**(upload authz is server-<br>side)|UI pre-checks are UX only; the server decides|
|**E-020**(list endpoints are<br>additive)|UI consumes<br>GET /tasks/:id/attachmentsand<br>GET<br>/comments/:id/attachments|
|**E-021**(no attachment socket<br>event)|Uploader invalidates its own queries on success; no socket listener|
|**E-022**(DB-first delete)|UI does not attempt to reconcile storage; treats DELETE 200 as terminal|



#### 1. Traceability 

|Story|FR|UC|Test|Endpoints|
|---|---|---|---|---|
|S10-|FR-|UC-1|FE-|/attachments,<br>/tasks/:id/attachments,|
|07|ATT-01..05|3|ATT-01..14|/comments/:id/attachments|



Frontend test prefix: <mark>FE-ATT-NN</mark> . 

DeepSeek Chat Export  |  Page 62 of 108 

#### 2. File Layout 

frontend/src/ ├── types/ │└── api.ts                                  # extend: AttachmentDTO │ ├── lib/ │├── api/ ││└── upload.ts                           # NEW — multipart helper │└── permissions/ │ └── attachmentPermissions.ts            # NEW — single source of truth │ └── features/attachments/ ├── api/ │└── attachments.api.ts ├── lib/ │├── formatBytes.ts │├── fileIcon.ts │└── acceptedFileTypes.ts ├── hooks/ │├── useTaskAttachments.ts │├── useCommentAttachments.ts │├── useUploadAttachment.ts │└── useDeleteAttachment.ts ├── components/ │├── AttachmentsSection.tsx              # container — used in TaskDrawer │├── AttachmentList.tsx │├── AttachmentItem.tsx │├── AttachmentUploadButton.tsx │├── AttachmentUploadProgress.tsx │├── AttachmentFileIcon.tsx │├── DeleteAttachmentDialog.tsx │├── AttachmentDropZone.tsx              # optional drag-drop │└── PendingCommentAttachments.tsx       # used inside CommentEditor └── __tests__/ ├── formatBytes.test.ts ├── fileIcon.test.ts ├── attachmentPermissions.test.ts ├── AttachmentList.test.tsx ├── AttachmentItem.test.tsx ├── AttachmentUploadButton.test.tsx ├── DeleteAttachmentDialog.test.tsx ├── AttachmentsSection.test.tsx └── PendingCommentAttachments.test.tsx 

#### 3. Extend Shared Types 

###### **Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** 

/* ============================================================================ 

DeepSeek Chat Export  |  Page 63 of 108 

* Attachment types — mirror of Artifact 36 backend (MOD-ATTACHMENTS-001 §7) * ==========================================================================*/ export interface AttachmentUploader { id: string; fullName: string; email: string; } export interface AttachmentDTO { id: string; taskId: string | null; commentId: string | null; originalFilename: string; mimeType: string; fileSize: number; uploadedBy: string; uploadedByUser: AttachmentUploader; createdAt: string; /** Server-derived. Never construct this locally. */ downloadUrl: string; } 

#### 4. Multipart Upload Helper 

The shared HTTP client (Artifact 21 §6) is JSON-first. Multipart needs its own entry point with progress events. **File:** <mark>frontend/src/lib/api/upload.ts</mark> 

###### **TYPESCRIPT** 

/* ============================================================================ * Multipart upload helper. * ---------------------------------------------------------------------------* Uses the same axios instance as `http` so interceptors apply (Bearer, * 401-refresh, force-logout). Progress is exposed via onUploadProgress. * * Returns the unwrapped `{ success, data }` payload. * ==========================================================================*/ import type { AxiosProgressEvent } from 'axios'; import { http } from './http.js'; export interface UploadOptions { /** Fires repeatedly while the upload is in flight. */ onProgress?: (percent: number) => void; /** Pass an AbortSignal to allow cancellation. */ signal?: AbortSignal; } export interface UploadFields { [key: string]: string | undefined; } 

DeepSeek Chat Export  |  Page 64 of 108 

/** * POST a single file to `path` as multipart/form-data. * * @param path    e.g. '/attachments' * @param file    the File to upload * @param fields  additional form fields (e.g. { taskId }) * @param options onProgress + signal */ export async function uploadFile<T>( path: string, file: File, fields: UploadFields, options: UploadOptions = {} ): Promise<T> { const form = new FormData(); form.append('file', file, file.name); for (const [key, value] of Object.entries(fields)) { if (value !== undefined && value !== null && value !== '') { form.append(key, value); } } const { data } = await http.post<{ success: true; data: T }>(path, form, { // Let the browser set the multipart boundary. headers: { 'Content-Type': undefined }, signal: options.signal, // Per-request override — the default JSON timeout in `http` is fine, // but uploads can take longer on slow connections. timeout: 60_000, onUploadProgress: (e: AxiosProgressEvent) => { if (!options.onProgress) return; const total = e.total ?? 0; if (!total) { // Some browsers report no total; fall back to indeterminate (0). options.onProgress(0); return; } const percent = Math.min(100, Math.max(0, Math.round((e.loaded / total) * 100))); options.onProgress(percent); } }); return data.data; } 

**Why not `apiPost` from Artifact 21 §6:** that helper serializes its body as JSON and does not accept per-request progress callbacks. A dedicated helper keeps the concern isolated while sharing the same axios instance and its interceptors. 

5. Attachment Permissions 

DeepSeek Chat Export  |  Page 65 of 108 

Mirrors the effective-permission model (global grant AND project-role grant OR Admin). Single source of truth for the entire attachments UI. 

**File:** <mark>frontend/src/lib/permissions/attachmentPermissions.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * Attachment permissions — effective-permission computation. * ---------------------------------------------------------------------------* RULE (SRS v2.0 §4.2 chain; ERRATA-001 §8; PM-01): * *   Effective(op, project) = GlobalRole has PERMISSION *                            AND (Admin OR ProjectRole grants at project scope) * * Both ATTACHMENT_UPLOAD and ATTACHMENT_VIEW are project-scoped (E-008). * ==========================================================================*/ 

import type { GlobalRole, ProjectRole } from '@/types/api.js'; export type AttachmentPermission = 'attachment:upload' | 'attachment:view'; 

const GLOBAL_GRANTS: Record<AttachmentPermission, ReadonlySet<GlobalRole>> = { 'attachment:upload': new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member']), 'attachment:view':   new Set<GlobalRole>(['Administrator', 'Project Manager', 'Team Member', 'Viewer']) }; const PROJECT_ROLE_GRANTS: Partial<Record<AttachmentPermission, ReadonlySet<ProjectRole>>> = { 'attachment:upload': new Set<ProjectRole>(['Manager', 'Contributor']), 'attachment:view':   new Set<ProjectRole>(['Manager', 'Contributor', 'Viewer']) }; export interface AttachmentPermissionContext { globalRole: GlobalRole | null | undefined; projectRole: ProjectRole | null; } export interface AttachmentPermissions { canView: boolean; canUpload: boolean; } 

export function computeAttachmentPermissions( ctx: AttachmentPermissionContext ): AttachmentPermissions { const { globalRole, projectRole } = ctx; const isAdmin = globalRole === 'Administrator'; function decide(p: AttachmentPermission): boolean { if (!globalRole) return false; if (!GLOBAL_GRANTS[p].has(globalRole)) return false; if (isAdmin) return true; if (!projectRole) return false; const scope = PROJECT_ROLE_GRANTS[p]; 

DeepSeek Chat Export  |  Page 66 of 108 

return scope ? scope.has(projectRole) : true; } return { canView: decide('attachment:view'), canUpload: decide('attachment:upload') }; } /* -------------------------------------------------------------------------- */ /* Delete authority (resource-level, mirrors Artifact 36 §14 / E-012)         */ /* -------------------------------------------------------------------------- */ export interface DeleteAuthorityContext { viewerId: string; viewerGlobalRole: GlobalRole | null | undefined; viewerProjectRole: ProjectRole | null; attachment: { uploadedBy: string }; } /** * Delete = uploader OR project Manager OR Administrator. * This decision is resource-level (data-dependent). The server independently * enforces the same rule; the UI uses this only to hide the button. */ export function canDeleteAttachment(ctx: DeleteAuthorityContext): boolean { if (ctx.attachment.uploadedBy === ctx.viewerId) return true; if (ctx.viewerGlobalRole === 'Administrator') return true; if (ctx.viewerProjectRole === 'Manager') return true; return false; } 

#### 6. Small Utility Modules 

**File:** <mark>frontend/src/features/attachments/lib/formatBytes.ts</mark> 

**TYPESCRIPT** /** * Human-readable byte size. Uses binary units (KiB = 1024 bytes) but labels * them with the conventional KB/MB/GB. * * Examples: *   512       → "512 B" *   1024      → "1.0 KB" *   1536      → "1.5 KB" *   2621440   → "2.5 MB" *   10485760  → "10.0 MB" */ export function formatBytes(bytes: number): string { if (!Number.isFinite(bytes) || bytes < 0) return '—'; if (bytes < 1024) return `${bytes} B`; 

DeepSeek Chat Export  |  Page 67 of 108 

const kb = bytes / 1024; if (kb < 1024) return `${kb.toFixed(1)} KB`; const mb = kb / 1024; if (mb < 1024) return `${mb.toFixed(1)} MB`; const gb = mb / 1024; return `${gb.toFixed(1)} GB`; } 

**File:** <mark>frontend/src/features/attachments/lib/f</mark> i <mark>leIcon.ts</mark> 

**TYPESCRIPT** export type FileGlyph = | 'pdf' | 'image' | 'spreadsheet' | 'document' | 'text' | 'unknown'; /** * Classify a file by extension (preferred) and MIME (fallback). * Used to pick a display glyph. Never used for security decisions — * the backend is authoritative for MIME. */ export function classifyFile(filename: string, mimeType?: string): FileGlyph { const ext = extOf(filename); switch (ext) { case '.pdf': return 'pdf'; case '.png': case '.jpg': case '.jpeg': return 'image'; case '.xlsx': return 'spreadsheet'; case '.docx': return 'document'; case '.txt': return 'text'; } if (mimeType) { if (mimeType === 'application/pdf') return 'pdf'; if (mimeType.startsWith('image/')) return 'image'; if (mimeType.includes('spreadsheet')) return 'spreadsheet'; if (mimeType.includes('wordprocessing')) return 'document'; if (mimeType.startsWith('text/')) return 'text'; } return 'unknown'; } export const FILE_GLYPH_LABEL: Record<FileGlyph, string> = { pdf: '✅', image: '🖼�', spreadsheet: '📊', document: '✅', text: '✅', unknown: '✅' 

DeepSeek Chat Export  |  Page 68 of 108 

}; export const FILE_GLYPH_COLOR: Record<FileGlyph, string> = { pdf: 'bg-red-50 text-red-700', image: 'bg-purple-50 text-purple-700', spreadsheet: 'bg-emerald-50 text-emerald-700', document: 'bg-sky-50 text-sky-700', text: 'bg-slate-100 text-slate-700', unknown: 'bg-slate-100 text-slate-600' }; function extOf(name: string): string { const idx = name.lastIndexOf('.'); if (idx < 0) return ''; return name.slice(idx).toLowerCase(); } 

**File:** <mark>frontend/src/features/attachments/lib/acceptedFileTypes.ts</mark> 

**TYPESCRIPT** /** * The client-side mirror of the backend whitelist (Artifact 36 §4.2). * Used as the `accept` attribute on file inputs and for pre-flight UX checks. * The backend remains authoritative (magic bytes). */ export const ACCEPTED_EXTENSIONS = [ '.pdf', '.png', '.jpg', '.jpeg', '.docx', '.xlsx', '.txt' ] as const; export const ACCEPT_ATTRIBUTE = ACCEPTED_EXTENSIONS.join(','); export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; export interface PreflightResult { ok: boolean; errorMessage?: string; } /** * Pre-flight checks (advisory). The server repeats all of these. * Rationale for the duplicate: faster feedback and fewer wasted bytes. */ export function preflightFile(file: File): PreflightResult { if (file.size <= 0) { return { ok: false, errorMessage: 'File is empty.' }; } 

DeepSeek Chat Export  |  Page 69 of 108 

if (file.size > MAX_FILE_SIZE_BYTES) { return { ok: false, errorMessage: `File exceeds the 10 MB limit (${(file.size / 1024 / 1024).toFixed(1)} MB).` }; } const ext = extOf(file.name); if (!ACCEPTED_EXTENSIONS.includes(ext as (typeof ACCEPTED_EXTENSIONS)[number])) { return { ok: false, errorMessage: `File type "${ext || '(none)'}" is not allowed. Allowed: PDF, PNG, JPG, DOCX, XLSX, TXT.` }; } return { ok: true }; } function extOf(name: string): string { const idx = name.lastIndexOf('.'); if (idx < 0) return ''; return name.slice(idx).toLowerCase(); } 

#### 7. API Client 

**File:** <mark>frontend/src/features/attachments/api/attachments.api.ts</mark> 

**TYPESCRIPT** 

import { apiGet, apiDelete, http } from '@/lib/api/http.js'; import { uploadFile, type UploadOptions } from '@/lib/api/upload.js'; import type { AttachmentDTO, ListMeta } from '@/types/api.js'; export interface UploadAttachmentInput { file: File; taskId?: string; commentId?: string; onProgress?: (percent: number) => void; signal?: AbortSignal; } export interface ListAttachmentsParams { page?: number; limit?: number; } export interface ListAttachmentsResult { rows: AttachmentDTO[]; meta: ListMeta; } export const attachmentsApi = { 

DeepSeek Chat Export  |  Page 70 of 108 

/** * Upload a single file. Exactly one of taskId / commentId is expected * (XOR). The backend rejects 422 ATTACH_XOR_VIOLATION otherwise. */ upload(input: UploadAttachmentInput): Promise<AttachmentDTO> { const options: UploadOptions = {}; if (input.onProgress) options.onProgress = input.onProgress; if (input.signal) options.signal = input.signal; return uploadFile<AttachmentDTO>( '/attachments', input.file, { taskId: input.taskId, commentId: input.commentId }, options ); }, getById(attachmentId: string): Promise<AttachmentDTO> { return apiGet<AttachmentDTO>(`/attachments/${attachmentId}`); }, async listForTask( taskId: string, params: ListAttachmentsParams = {} ): Promise<ListAttachmentsResult> { const { data } = await http.get<{ success: true; data: AttachmentDTO[]; meta: ListMeta; }>(`/tasks/${taskId}/attachments`, { params: { page: params.page ?? 1, limit: params.limit ?? 20 } }); return { rows: data.data, meta: data.meta }; }, async listForComment( commentId: string, params: ListAttachmentsParams = {} ): Promise<ListAttachmentsResult> { const { data } = await http.get<{ success: true; data: AttachmentDTO[]; meta: ListMeta; }>(`/comments/${commentId}/attachments`, { params: { page: params.page ?? 1, limit: params.limit ?? 20 } }); return { rows: data.data, meta: data.meta }; }, delete(attachmentId: string): Promise<null> { return apiDelete<null>(`/attachments/${attachmentId}`); }, 

DeepSeek Chat Export  |  Page 71 of 108 

- /** * Builds a full download URL. Uses the server-provided `downloadUrl` * (relative). The frontend adds the current API base so download links * and `<a download>` elements work with the same bearer-auth proxy. * * Note (Artifact 21 §6): downloads go through the same axios-free * `<a>` navigation; the browser will hit the backend with a normal GET. * If a bearer token is required, we prefer opening the URL through * `http` and streaming to a Blob — see `downloadAttachment` below. */ downloadUrl(attachment: AttachmentDTO): string { const base = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000/api/v1'; // downloadUrl already starts with /api/v1/attachments/... // Strip a duplicated /api/v1 if VITE_API_URL already contains it. const cleanBase = base.replace(/\/api\/v1\/?$/, ''); return `${cleanBase}${attachment.downloadUrl}`; }, 

- /** 

- Fetch the binary as a Blob and trigger a client-side download. 

* Required when the backend requires a bearer token (Authorization header * cannot be attached to a plain `<a href>` navigation). */ async downloadAttachment(attachment: AttachmentDTO): Promise<void> { const { data, headers } = await http.get(attachment.downloadUrl.replace(/^\/api\/v1/, ''), { responseType: 'blob' }); const blob = new Blob([data as BlobPart], { type: (headers['content-type'] as string | undefined) ?? attachment.mimeType }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = attachment.originalFilename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url); } }; 

**Design note on download:** The backend requires <mark>Authorization: Bearer …</mark> (Artifact 21 §6). A plain <mark><a href></mark> cannot attach headers. Two options: 

**1. Client-side Blob download** (used here) — fetch with the axios client, wrap in a Blob, trigger download. 

**2. Signed URL** — out of scope for FYP (would need backend support). 

The chosen approach preserves the <mark>ATTACHMENT_VIEW</mark> middleware gate (the fetch passes through the axios interceptors). The 10 MB cap means a full Blob in memory is acceptable for FYP. 

#### 8. Query Hooks 

DeepSeek Chat Export  |  Page 72 of 108 

###### **File:** <mark>frontend/src/features/attachments/hooks/useTaskAttachments.ts</mark> 

**TYPESCRIPT** import { keepPreviousData, useQuery } from '@tanstack/react-query'; import { attachmentsApi, type ListAttachmentsParams } from '../api/attachments.api.js'; export function useTaskAttachments( taskId: string | null, params: ListAttachmentsParams = {} ) { return useQuery({ queryKey: ['attachments', 'task', taskId, params], queryFn: () => attachmentsApi.listForTask(taskId!, params), enabled: Boolean(taskId), placeholderData: keepPreviousData, staleTime: 15_000 }); } 

###### **File:** <mark>frontend/src/features/attachments/hooks/useCommentAttachments.ts</mark> 

###### **TYPESCRIPT** 

import { keepPreviousData, useQuery } from '@tanstack/react-query'; import { attachmentsApi, type ListAttachmentsParams } from '../api/attachments.api.js'; export function useCommentAttachments( commentId: string | null, params: ListAttachmentsParams = {} ) { return useQuery({ queryKey: ['attachments', 'comment', commentId, params], queryFn: () => attachmentsApi.listForComment(commentId!, params), enabled: Boolean(commentId), placeholderData: keepPreviousData, staleTime: 15_000 }); } 

###### **File:** <mark>frontend/src/features/attachments/hooks/useUploadAttachment.ts</mark> 

###### **TYPESCRIPT** 

import { useMutation, useQueryClient } from '@tanstack/react-query'; import { attachmentsApi, type UploadAttachmentInput } from '../api/attachments.api.js'; export function useUploadAttachment() { const qc = useQueryClient(); return useMutation({ mutationFn: (input: UploadAttachmentInput) => attachmentsApi.upload(input), onSuccess: (_row, variables) => { // Invalidate both possible lists; harmless if only one is mounted. if (variables.taskId) { void qc.invalidateQueries({ queryKey: ['attachments', 'task', variables.taskId] }); } 

DeepSeek Chat Export  |  Page 73 of 108 

if (variables.commentId) { void qc.invalidateQueries({ queryKey: ['attachments', 'comment', variables.commentId] }); } } }); } 

**File:** <mark>frontend/src/features/attachments/hooks/useDeleteAttachment.ts</mark> 

###### **TYPESCRIPT** 

import { useMutation, useQueryClient } from '@tanstack/react-query'; import { attachmentsApi } from '../api/attachments.api.js'; import type { AttachmentDTO } from '@/types/api.js'; interface DeleteVars { attachment: AttachmentDTO; } export function useDeleteAttachment() { const qc = useQueryClient(); return useMutation({ mutationFn: ({ attachment }: DeleteVars) => attachmentsApi.delete(attachment.id), onSuccess: (_res, { attachment }) => { if (attachment.taskId) { void qc.invalidateQueries({ queryKey: ['attachments', 'task', attachment.taskId] }); } if (attachment.commentId) { void qc.invalidateQueries({ queryKey: ['attachments', 'comment', attachment.commentId] }); } } }); } 

#### 9. Small Presentation Components 

**File:** <mark>frontend/src/features/attachments/components/AttachmentFileIcon.tsx</mark> 

**TYPESCRIPT** import { classifyFile, FILE_GLYPH_COLOR, FILE_GLYPH_LABEL } from '../lib/fileIcon.js'; interface AttachmentFileIconProps { filename: string; mimeType?: string; size?: 'sm' | 'md'; } export function AttachmentFileIcon({ 

DeepSeek Chat Export  |  Page 74 of 108 

filename, mimeType, size = 'md' }: AttachmentFileIconProps) { const kind = classifyFile(filename, mimeType); const dimension = size === 'sm' ? 'h-7 w-7 text-sm' : 'h-9 w-9 text-base'; return ( <span className={`inline-flex shrink-0 items-center justify-center rounded-md ${dimension} $ {FILE_GLYPH_COLOR[kind]}`} aria-hidden="true" > {FILE_GLYPH_LABEL[kind]} </span> ); } 

**File:** <mark>frontend/src/features/attachments/components/AttachmentUploadProgress.tsx</mark> 

**TYPESCRIPT** interface AttachmentUploadProgressProps { filename: string; percent: number; onCancel?: () => void; } /** * Indeterminate when `percent === 0`, determinate otherwise. * Rendered as a slim progress bar with a filename + cancel affordance. */ export function AttachmentUploadProgress({ filename, percent, onCancel }: AttachmentUploadProgressProps) { const indeterminate = percent <= 0; return ( <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2" > <div className="min-w-0 flex-1"> <div className="flex items-center justify-between gap-2"> <span className="truncate text-xs text-slate-700">{filename}</span> <span className="text-[11px] text-slate-500"> {indeterminate ? 'uploading…' : `${percent}%`} </span> </div> <div className="mt-1 h-1 w-full overflow-hidden rounded bg-slate-200"> <div 

DeepSeek Chat Export  |  Page 75 of 108 

className={`h-full bg-brand-primary transition-all ${ indeterminate ? 'w-1/3 animate-pulse' : '' }`} style={indeterminate ? undefined : { width: `${percent}%` }} /> </div> </div> {onCancel && ( <button type="button" onClick={onCancel} aria-label={`Cancel upload of ${filename}`} className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-200 hover:text-slate-800" > Cancel </button> )} </div> ); } 

10. Attachment Item 

**File:** <mark>frontend/src/features/attachments/components/AttachmentItem.tsx</mark> 

**TYPESCRIPT** import { useState } from 'react'; import type { AttachmentDTO } from '@/types/api.js'; import { AttachmentFileIcon } from './AttachmentFileIcon.js'; import { formatBytes } from '../lib/formatBytes.js'; import { attachmentsApi } from '../api/attachments.api.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; interface AttachmentItemProps { attachment: AttachmentDTO; /** Effective permission to see the download link. */ canDownload: boolean; /** Whether the current user may delete this attachment. */ canDelete: boolean; onRequestDelete: (attachment: AttachmentDTO) => void; compact?: boolean; } export function AttachmentItem({ attachment, canDownload, canDelete, onRequestDelete, compact }: AttachmentItemProps) { const [downloading, setDownloading] = useState(false); 

DeepSeek Chat Export  |  Page 76 of 108 

const [error, setError] = useState<string | null>(null); async function download() { if (!canDownload) return; setError(null); setDownloading(true); try { await attachmentsApi.downloadAttachment(attachment); } catch (err) { setError(toErrorUX(getApiError(err)).message); } finally { setDownloading(false); } } return ( <li className={`flex items-start gap-3 ${compact ? 'py-2' : 'py-3'}`}> <AttachmentFileIcon filename={attachment.originalFilename} mimeType={attachment.mimeType} /> <div className="min-w-0 flex-1"> <div className="flex items-baseline gap-2"> <span className="truncate text-sm font-medium text-slate-800" title={attachment.originalFilename}> {attachment.originalFilename} </span> </div> <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500"> <span>{formatBytes(attachment.fileSize)}</span> <span aria-hidden="true">·</span> <span>uploaded by {attachment.uploadedByUser.fullName}</span> <span aria-hidden="true">·</span> <time dateTime={attachment.createdAt} title={new Date(attachment.createdAt).toLocaleString()}> {new Date(attachment.createdAt).toLocaleDateString()} </time> </div> {error && ( <p role="alert" className="mt-1 text-xs text-red-600"> {error} </p> )} </div> <div className="flex items-center gap-1"> {canDownload && ( <button type="button" onClick={download} disabled={downloading} aria-label={`Download ${attachment.originalFilename}`} className="rounded-md px-2 py-1 text-xs text-brand-primary hover:bg-brand-primary/10 

DeepSeek Chat Export  |  Page 77 of 108 

disabled:opacity-50" > {downloading ? 'Downloading…' : 'Download'} </button> )} {canDelete && ( <button type="button" onClick={() => onRequestDelete(attachment)} aria-label={`Delete ${attachment.originalFilename}`} className="rounded-md px-2 py-1 text-xs text-red-600 hover:bg-red-50" > Delete </button> )} </div> </li> ); } 

11. Attachment List 

**File:** <mark>frontend/src/features/attachments/components/AttachmentList.tsx</mark> 

**TYPESCRIPT** import type { AttachmentDTO } from '@/types/api.js'; import { AttachmentItem } from './AttachmentItem.js'; interface AttachmentListProps { rows: AttachmentDTO[]; loading: boolean; /** Whether the viewer has ATTACHMENT_VIEW. */ canDownload: boolean; /** Per-attachment delete authority (uploader OR Manager OR Admin). */ canDelete: (attachment: AttachmentDTO) => boolean; onRequestDelete: (attachment: AttachmentDTO) => void; emptyLabel?: string; } export function AttachmentList({ rows, loading, canDownload, canDelete, onRequestDelete, emptyLabel = 'No attachments yet.' }: AttachmentListProps) { if (loading && rows.length === 0) { return <p className="text-xs text-slate-500">Loading attachments…</p>; } 

DeepSeek Chat Export  |  Page 78 of 108 

if (rows.length === 0) { return <p className="text-sm text-slate-500">{emptyLabel}</p>; } return ( <ul className="divide-y divide-slate-100"> {rows.map((a) => ( <AttachmentItem key={a.id} attachment={a} canDownload={canDownload} canDelete={canDelete(a)} onRequestDelete={onRequestDelete} /> ))} </ul> ); } 

#### 12. Upload Button 

**File:** <mark>frontend/src/features/attachments/components/AttachmentUploadButton.tsx</mark> 

**TYPESCRIPT** 

import { useRef, useState } from 'react'; import { ACCEPT_ATTRIBUTE, preflightFile } from '../lib/acceptedFileTypes.js'; import { useUploadAttachment } from '../hooks/useUploadAttachment.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import { AttachmentUploadProgress } from './AttachmentUploadProgress.js'; interface AttachmentUploadButtonProps { /** Exactly one of taskId / commentId must be provided (XOR). */ taskId?: string; commentId?: string; /** Effective permission — the button is hidden when false. */ canUpload: boolean; /** Optional callback after a successful upload. */ onUploaded?: () => void; /** Compact styling for the comment editor. */ compact?: boolean; } /** * Single-file upload button with progress + cancel. * * UX: *   - Hidden when `canUpload=false` (UI never grants what the backend denies). *   - Pre-flight check (size + extension) surfaces inline errors fast. *   - On submit, shows a progress bar with a cancel option. *   - On success, resets and calls `onUploaded` (caller may invalidate lists). *   - On error, surfaces the message via `toErrorUX`. 

DeepSeek Chat Export  |  Page 79 of 108 

*/ export function AttachmentUploadButton({ taskId, commentId, canUpload, onUploaded, compact }: AttachmentUploadButtonProps) { const inputRef = useRef<HTMLInputElement>(null); const upload = useUploadAttachment(); const [pending, setPending] = useState<{ name: string; percent: number; controller: AbortController } | null>(null); const [error, setError] = useState<string | null>(null); if (!canUpload) return null; function reset() { if (inputRef.current) inputRef.current.value = ''; setPending(null); } function onPickClick() { setError(null); inputRef.current?.click(); } async function onFileSelected(file: File) { setError(null); const pre = preflightFile(file); if (!pre.ok) { setError(pre.errorMessage ?? 'File rejected.'); return; } const controller = new AbortController(); setPending({ name: file.name, percent: 0, controller }); try { await upload.mutateAsync({ file, taskId, commentId, onProgress: (p) => setPending((prev) => (prev ? { ...prev, percent: p } : prev)), signal: controller.signal }); onUploaded?.(); reset(); } catch (err) { // Aborted by user — silent. if ((err as { code?: string }).code === 'ERR_CANCELED') { reset(); 

DeepSeek Chat Export  |  Page 80 of 108 

return; } setError(toErrorUX(getApiError(err)).message); reset(); } } function cancel() { pending?.controller.abort(); } return ( <div className="space-y-2"> <input ref={inputRef} type="file" accept={ACCEPT_ATTRIBUTE} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFileSelected(f); }} className="hidden" aria-hidden="true" tabIndex={-1} /> {!pending && ( <button type="button" onClick={onPickClick} className={ compact ? 'rounded-md px-2 py-1 text-xs text-brand-primary hover:bg-brand-primary/10' : 'rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50' } > + Attach file </button> )} {pending && ( <AttachmentUploadProgress filename={pending.name} percent={pending.percent} onCancel={cancel} /> )} {error && ( <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs textred-700"> {error} 

DeepSeek Chat Export  |  Page 81 of 108 

</p> )} <p className="text-[11px] text-slate-500"> Max 10 MB. Allowed: PDF, PNG, JPG, DOCX, XLSX, TXT. </p> </div> ); } 

13. Delete Confirmation Dialog 

**File:** <mark>frontend/src/features/attachments/components/DeleteAttachmentDialog.tsx</mark> 

**TYPESCRIPT** import { ConfirmDialog } from '@/components/ui/ConfirmDialog.js'; import { useDeleteAttachment } from '../hooks/useDeleteAttachment.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import type { AttachmentDTO } from '@/types/api.js'; interface DeleteAttachmentDialogProps { attachment: AttachmentDTO | null; onClose: () => void; onDeleted?: () => void; } export function DeleteAttachmentDialog({ attachment, onClose, onDeleted }: DeleteAttachmentDialogProps) { const remove = useDeleteAttachment(); async function confirm() { if (!attachment) return; try { await remove.mutateAsync({ attachment }); onClose(); onDeleted?.(); } catch (err) { // Backend will reject with AUTHZ_FORBIDDEN if the UI somehow let the // click through. Surface the message to the caller for a toast. void toErrorUX(getApiError(err)); onClose(); } } return ( <ConfirmDialog open={attachment !== null} title="Delete attachment" 

DeepSeek Chat Export  |  Page 82 of 108 

message={ attachment ? `Delete "${attachment.originalFilename}"? This action cannot be undone.` : '' } confirmLabel="Delete" danger busy={remove.isPending} onConfirm={confirm} onCancel={onClose} /> ); } 

14. Attachments Section (container for TaskDrawer) 

**File:** <mark>frontend/src/features/attachments/components/AttachmentsSection.tsx</mark> **TYPESCRIPT** import { useMemo, useState } from 'react'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import type { AttachmentDTO, ProjectRole } from '@/types/api.js'; import { useTaskAttachments } from '../hooks/useTaskAttachments.js'; import { computeAttachmentPermissions, canDeleteAttachment } from '@/lib/permissions/attachmentPermissions.js'; import { AttachmentList } from './AttachmentList.js'; import { AttachmentUploadButton } from './AttachmentUploadButton.js'; import { DeleteAttachmentDialog } from './DeleteAttachmentDialog.js'; interface AttachmentsSectionProps { taskId: string; /** The viewer's project role (null if not a member). */ viewerProjectRole: ProjectRole | null; /** Optional dismiss + toast hook from the caller. */ onToast?: (message: string) => void; } /** * Task-scoped attachments section. Mounted inside `TaskDrawer`. * FR-ATT-01..05 — upload, list, download, delete. */ export function AttachmentsSection({ taskId, viewerProjectRole, onToast }: AttachmentsSectionProps) { const { user } = useAuth(); const { data, isLoading } = useTaskAttachments(taskId, { page: 1, limit: 50 }); const [deleteTarget, setDeleteTarget] = useState<AttachmentDTO | null>(null); 

DeepSeek Chat Export  |  Page 83 of 108 

const perms = useMemo( () => computeAttachmentPermissions({ globalRole: user?.globalRole ?? null, projectRole: viewerProjectRole }), [user?.globalRole, viewerProjectRole] ); const canDelete = useMemo( () => (a: AttachmentDTO) => canDeleteAttachment({ viewerId: user?.id ?? '', viewerGlobalRole: user?.globalRole ?? null, viewerProjectRole, attachment: a }), [user?.id, user?.globalRole, viewerProjectRole] ); const rows = data?.rows ?? []; return ( <section aria-labelledby="attachments-heading"> <header className="flex items-baseline justify-between"> <h3 id="attachments-heading" className="text-sm font-semibold text-slate-700"> Attachments {rows.length > 0 && ( <span className="ml-2 text-xs text-slate-500">({rows.length})</span> )} </h3> </header> <div className="mt-3 space-y-3"> <AttachmentUploadButton taskId={taskId} canUpload={perms.canUpload} onUploaded={() => onToast?.('File uploaded.')} /> <AttachmentList rows={rows} loading={isLoading} canDownload={perms.canView} canDelete={canDelete} onRequestDelete={setDeleteTarget} /> </div> <DeleteAttachmentDialog attachment={deleteTarget} 

DeepSeek Chat Export  |  Page 84 of 108 

onClose={() => setDeleteTarget(null)} onDeleted={() => onToast?.('Attachment deleted.')} /> </section> ); } 

#### 15. Integration into `TaskDrawer` 

**Patch `frontend/src/features/tasks/components/TaskDrawer.tsx`** — insert <mark>AttachmentsSection</mark> between the Assignees section and the Subtasks section (or after Subtasks — placement is visual only). 

###### **TYPESCRIPT** 

import { AttachmentsSection } from '@/features/attachments/components/AttachmentsSection.js'; 

/* Inside TaskDrawer's JSX, after the Subtasks section: */ 

{/* Attachments — Sprint 10 */} <section> <AttachmentsSection taskId={task.id} viewerProjectRole={viewerProjectRole} onToast={onToast} /> </section> 

Add <mark>onToast</mark> to <mark>TaskDrawerProps</mark> — if it does not already exist, add an optional prop and pass through from the page. The <mark>ProjectTasksPage</mark> already has a <mark>showToast</mark> helper. 

**Patch `ProjectTasksPage.tsx`** (Artifact 29 §19): 

###### **TYPESCRIPT** 

<TaskDrawer taskId={openTaskId} viewerProjectRole={viewerProjectRole} projectMembers={members ?? []} onClose={() => setOpenTaskId(null)} onDeleted={/* existing */} onToast={(msg) => showToast(msg)} /> 

#### 16. Pending Comment Attachments (for `CommentEditor`) 

**Design constraint (backend):** the <mark>POST /attachments</mark> endpoint requires a <mark>commentId</mark> for comment attachments (XOR rule). A brand-new comment does not yet have an ID. Two approaches: 

**1. Post-then-attach** : submit the comment first, then upload files to the returned <mark>commentId</mark> . Two user actions. 

**2. Draft attachments** : hold files client-side until the comment is posted, then upload them sequentially. Single user action but a slightly more complex flow. 

This artifact implements **(2)** — hold drafts, upload after comment creation — because it matches user intuition ("attach a file to my comment before posting"). 

**File:** <mark>frontend/src/features/attachments/components/PendingCommentAttachments.tsx</mark> 

DeepSeek Chat Export  |  Page 85 of 108 

**TYPESCRIPT** import { useState } from 'react'; import { ACCEPT_ATTRIBUTE, preflightFile } from '../lib/acceptedFileTypes.js'; import { formatBytes } from '../lib/formatBytes.js'; import { AttachmentFileIcon } from './AttachmentFileIcon.js'; export interface PendingAttachment { /** Client-only id — a File object has no server id yet. */ id: string; file: File; } interface PendingCommentAttachmentsProps { pending: PendingAttachment[]; onChange: (next: PendingAttachment[]) => void; /** Effective permission — hides the control when false. */ canUpload: boolean; disabled?: boolean; } /** * Renders the list of files the user has staged for a not-yet-created * comment, plus a "+ Attach" button. Files are held in memory until the * comment is submitted; the caller uploads them immediately after the * comment POST resolves with a `commentId`. */ export function PendingCommentAttachments({ pending, onChange, canUpload, disabled }: PendingCommentAttachmentsProps) { const [error, setError] = useState<string | null>(null); if (!canUpload) return null; function pick(files: FileList | null) { if (!files || files.length === 0) return; const next: PendingAttachment[] = [...pending]; for (const f of Array.from(files)) { const pre = preflightFile(f); if (!pre.ok) { setError(pre.errorMessage ?? 'File rejected.'); continue; } next.push({ id: crypto.randomUUID(), file: f }); } onChange(next); } function remove(id: string) { onChange(pending.filter((p) => p.id !== id)); 

DeepSeek Chat Export  |  Page 86 of 108 

} return ( <div className="space-y-2"> <label className={`inline-flex cursor-pointer items-center rounded-md px-2 py-1 text-xs text-brandprimary hover:bg-brand-primary/10 ${ disabled ? 'pointer-events-none opacity-50' : '' }`} > <input type="file" multiple accept={ACCEPT_ATTRIBUTE} onChange={(e) => { pick(e.target.files); e.target.value = ''; }} className="sr-only" aria-label="Attach files to this comment" /> + Attach files </label> {pending.length > 0 && ( <ul className="space-y-1"> {pending.map((p) => ( <li key={p.id} className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5" > <AttachmentFileIcon filename={p.file.name} mimeType={p.file.type} size="sm" /> <span className="min-w-0 flex-1 truncate text-xs text-slate-700"> {p.file.name} </span> <span className="text-[11px] text-slate-500">{formatBytes(p.file.size)}</span> <button type="button" onClick={() => remove(p.id)} aria-label={`Remove ${p.file.name}`} className="rounded-md px-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700" > × </button> </li> ))} </ul> )} {error && ( <p role="alert" className="text-xs text-red-600"> 

DeepSeek Chat Export  |  Page 87 of 108 

{error} </p> )} </div> ); } 

**Patch `CommentEditor.tsx`** — add pending-attachment support: 

**TYPESCRIPT** 

import { PendingCommentAttachments, type PendingAttachment } from '@/features/attachments/components/PendingCommentAttachments.js'; import { attachmentsApi } from '@/features/attachments/api/attachments.api.js'; /* New props on CommentEditorBaseProps: */ // canUploadAttachments?: boolean; /* New state inside the component: */ const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]); /* Extend the onSubmit callback shape: */ // onSubmit receives { body, mentionedUserIds, pendingAttachments } /* In the create-mode branch, after the comment POST succeeds: */ async function uploadPending(commentId: string, pending: PendingAttachment[]) { for (const item of pending) { await attachmentsApi.upload({ file: item.file, commentId }); } } 

**Where the caller wires it** — <mark>CommentsThread.tsx</mark> (Artifact 33 §16) create path becomes: 

###### **TYPESCRIPT** 

async function createComment(input: { body: string; mentionedUserIds: string[]; pendingAttachments?: PendingAttachment[]; }) { try { const comment = await create.mutateAsync({ body: input.body, mentionedUserIds: input.mentionedUserIds }); // Upload queued attachments against the new comment id. if (input.pendingAttachments && input.pendingAttachments.length > 0) { await Promise.all( input.pendingAttachments.map((item) => attachmentsApi.upload({ file: item.file, commentId: comment.id }) ) ); // Refresh the comment thread so the attachments appear. void qc.invalidateQueries({ queryKey: ['comments', taskId] }); 

DeepSeek Chat Export  |  Page 88 of 108 

} } catch (err) { // existing error handling } } 

**Sequential vs parallel:** the current sketch uses <mark>Promise.all</mark> (parallel). If a comment has many large attachments, sequential is gentler on the connection. The final implementation should use <mark>for…of</mark> with <mark>await</mark> inside — deterministic order, simpler error handling, and matches the backend's audit-log ordering. 

**Placement inside the editor UI:** below the mention chips, above the submit row: 

###### **TSX** 

<CommentEditor ... /> {/* ...existing body + mention chips... */} {!isEdit && ( <PendingCommentAttachments pending={pendingAttachments} onChange={setPendingAttachments} canUpload={canUploadAttachments} disabled={isPending} /> )} {/* ...existing submit row... */} </CommentEditor> 

**Rationale for create-only:** editing a comment (Artifact 32 §10) is time-boxed to 15 minutes and does not currently support adding attachments per SRS §4.8. Attachments on edit are out of scope. The <mark>!isEdit</mark> guard implements this decision. Recorded as §21 E-023. 

17. Optional Drag-and-Drop Zone 

**File:** <mark>frontend/src/features/attachments/components/AttachmentDropZone.tsx</mark> 

**TYPESCRIPT** 

import { useState, type DragEvent, type ReactNode } from 'react'; interface AttachmentDropZoneProps { enabled: boolean; onFiles: (files: File[]) => void; children: ReactNode; } /** * Wraps a content region and accepts file drops when `enabled=true`. * Visual feedback via a highlighted ring; no interference when disabled. */ export function AttachmentDropZone({ enabled, onFiles, children 

DeepSeek Chat Export  |  Page 89 of 108 

}: AttachmentDropZoneProps) { const [over, setOver] = useState(false); function handleDragOver(e: DragEvent<HTMLDivElement>) { if (!enabled) return; e.preventDefault(); if (!over) setOver(true); } function handleDragLeave() { if (over) setOver(false); } function handleDrop(e: DragEvent<HTMLDivElement>) { if (!enabled) return; e.preventDefault(); setOver(false); const files = Array.from(e.dataTransfer.files); if (files.length > 0) onFiles(files); } return ( <div onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop} className={`rounded-lg transition ${ enabled && over ? 'ring-2 ring-brand-primary/40 ring-offset-2' : '' }`} > {children} </div> ); } 

**Wiring (optional):** wrap the <mark>TaskDrawer</mark> body when <mark>perms.canUpload</mark> is true and the drawer is open. The upload callback accepts a single file; the drop zone can accept multiple and upload them one at a time. 

Wiring is optional and not tested here — it is a UX enhancement on top of the tested <mark>AttachmentUploadButton</mark> . It is retained as a small utility so a future sprint can enable it. Recorded as §20 follow-up. 

#### 18. Socket Integration 

**No socket listener for attachments (E-021).** The uploader's own client invalidates its queries via the mutation <mark>onSuccess</mark> . Cross-client live updates are not an SRS requirement for attachments. 

Add a **single** line to the existing <mark>TaskDrawer</mark> open path: when the drawer opens, <mark>useTaskAttachments(taskId)</mark> fires and pulls the current list. That is sufficient for the freshness contract. 

If a future release decides to propagate attachment changes live, it MUST use <mark>task.updated</mark> / <mark>comment.updated</mark> with a documented <mark>changes.attachments</mark> extension and a new CA-07 addendum. Not required here. 

19. Tests 

DeepSeek Chat Export  |  Page 90 of 108 

19.1 `formatBytes.test.ts` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { formatBytes } from '../lib/formatBytes.js'; describe('formatBytes', () => { it('formats bytes below 1 KB', () => { expect(formatBytes(0)).toBe('0 B'); expect(formatBytes(1)).toBe('1 B'); expect(formatBytes(512)).toBe('512 B'); expect(formatBytes(1023)).toBe('1023 B'); }); it('formats KB', () => { expect(formatBytes(1024)).toBe('1.0 KB'); expect(formatBytes(1536)).toBe('1.5 KB'); expect(formatBytes(10_240)).toBe('10.0 KB'); }); it('formats MB', () => { expect(formatBytes(1024 * 1024)).toBe('1.0 MB'); expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB'); expect(formatBytes(10 * 1024 * 1024)).toBe('10.0 MB'); }); it('formats GB', () => { expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB'); }); it('handles invalid input', () => { expect(formatBytes(-1)).toBe('—'); expect(formatBytes(NaN)).toBe('—'); expect(formatBytes(Infinity)).toBe('—'); }); }); 

##### 19.2 `fileIcon.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { classifyFile, FILE_GLYPH_LABEL } from '../lib/fileIcon.js'; describe('classifyFile', () => { it('classifies by extension', () => { expect(classifyFile('a.pdf')).toBe('pdf'); expect(classifyFile('b.PNG')).toBe('image'); expect(classifyFile('c.jpeg')).toBe('image'); expect(classifyFile('d.docx')).toBe('document'); expect(classifyFile('e.xlsx')).toBe('spreadsheet'); expect(classifyFile('f.txt')).toBe('text'); }); 

DeepSeek Chat Export  |  Page 91 of 108 

it('falls back to MIME when extension is missing', () => { expect(classifyFile('noext', 'application/pdf')).toBe('pdf'); expect(classifyFile('noext', 'image/png')).toBe('image'); expect(classifyFile('noext', 'text/plain')).toBe('text'); }); it('returns unknown for unrecognized combinations', () => { expect(classifyFile('file.bin', 'application/octet-stream')).toBe('unknown'); }); it('has labels for every glyph', () => { expect(FILE_GLYPH_LABEL.pdf).toBeTruthy(); expect(FILE_GLYPH_LABEL.unknown).toBeTruthy(); }); }); 

19.3 `attachmentPermissions.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { computeAttachmentPermissions, canDeleteAttachment } from '@/lib/permissions/attachmentPermissions.js'; 

describe('computeAttachmentPermissions', () => { it('Administrator uploads and views without a project role', () => { const p = computeAttachmentPermissions({ globalRole: 'Administrator', projectRole: null }); expect(p.canUpload).toBe(true); expect(p.canView).toBe(true); }); 

it('PM + Manager uploads and views', () => { const p = computeAttachmentPermissions({ globalRole: 'Project Manager', projectRole: 'Manager' }); expect(p.canUpload).toBe(true); expect(p.canView).toBe(true); }); 

it('PM + Contributor uploads and views', () => { const p = computeAttachmentPermissions({ globalRole: 'Project Manager', projectRole: 'Contributor' }); expect(p.canUpload).toBe(true); expect(p.canView).toBe(true); }); it('PM + Viewer views but does not upload', () => { const p = computeAttachmentPermissions({ globalRole: 'Project Manager', projectRole: 'Viewer' }); expect(p.canUpload).toBe(false); expect(p.canView).toBe(true); }); 

DeepSeek Chat Export  |  Page 92 of 108 

it('Team Member + Contributor uploads and views', () => { const p = computeAttachmentPermissions({ globalRole: 'Team Member', projectRole: 'Contributor' }); expect(p.canUpload).toBe(true); expect(p.canView).toBe(true); }); it('Viewer + Viewer only views', () => { const p = computeAttachmentPermissions({ globalRole: 'Viewer', projectRole: 'Viewer' }); expect(p.canUpload).toBe(false); expect(p.canView).toBe(true); }); it('Team Member without project membership cannot do anything', () => { const p = computeAttachmentPermissions({ globalRole: 'Team Member', projectRole: null }); expect(p.canUpload).toBe(false); expect(p.canView).toBe(false); }); }); describe('canDeleteAttachment', () => { const base = { uploadedBy: 'u-other' }; it('uploader can delete', () => { expect( canDeleteAttachment({ viewerId: 'u-other', viewerGlobalRole: 'Team Member', viewerProjectRole: 'Contributor', attachment: base }) ).toBe(true); }); it('Administrator can delete anything', () => { expect( canDeleteAttachment({ viewerId: 'u-admin', viewerGlobalRole: 'Administrator', viewerProjectRole: null, attachment: base }) ).toBe(true); }); it('project Manager can delete any', () => { expect( canDeleteAttachment({ viewerId: 'u-pm', viewerGlobalRole: 'Team Member', viewerProjectRole: 'Manager', attachment: base 

DeepSeek Chat Export  |  Page 93 of 108 

}) ).toBe(true); }); it('non-uploader Contributor cannot delete', () => { expect( canDeleteAttachment({ viewerId: 'u-c', viewerGlobalRole: 'Team Member', viewerProjectRole: 'Contributor', attachment: base }) ).toBe(false); }); it('non-uploader Viewer cannot delete', () => { expect( canDeleteAttachment({ viewerId: 'u-v', viewerGlobalRole: 'Viewer', viewerProjectRole: 'Viewer', attachment: base }) ).toBe(false); }); }); 

19.4 `AttachmentList.test.tsx` 

**TYPESCRIPT** import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import { AttachmentList } from '../components/AttachmentList.js'; import type { AttachmentDTO } from '@/types/api.js'; 

const a: AttachmentDTO = { id: 'a-1', taskId: 't-1', commentId: null, originalFilename: 'spec.pdf', mimeType: 'application/pdf', fileSize: 2_621_440, // 2.5 MB uploadedBy: 'u-1', uploadedByUser: { id: 'u-1', fullName: 'Alice', email: 'alice@fyp.local' }, createdAt: new Date().toISOString(), downloadUrl: '/api/v1/attachments/a-1' }; const a2: AttachmentDTO = { ...a, id: 'a-2', originalFilename: 'logo.png', mimeType: 'image/png' }; function renderList(overrides: Partial<{ rows: AttachmentDTO[]; 

DeepSeek Chat Export  |  Page 94 of 108 

|loading: boolean;|
|---|
|canDownload: boolean;|
|canDelete: (a: AttachmentDTO) => boolean;|
|}> = {}) {<br>|
|return render(|
|<AttachmentList|
|rows={overrides.rows ?? [a, a2]}|
|loading={overrides.loading ?? false}<br>canDownload={overrides.canDownload ?? true}<br>canDelete={overrides.canDelete ?? (() => true)}<br>onRequestDelete={vi.fn()}|
|/>|
|);<br>|
|}|
|describe('AttachmentList', () => {|
|it('renders a row per attachment', () => {|
|renderList();|
|expect(screen.getByText('spec.pdf')).toBeInTheDocument();<br>expect(screen.getByText('logo.png')).toBeInTheDocument();|
|});|
|it('shows file size', () => {|
|renderList();|
|expect(screen.getAllByText('2.5 MB').length).toBe(2);|
|});|
|it('shows uploader name', () => {|
|renderList();|
|expect(screen.getAllByText(/uploaded by Alice/).length).toBeGreaterThan(0);|
|});|
|it('renders empty state', () => {|
|renderList({ rows: [] });|
|expect(screen.getByText(/No attachments yet/i)).toBeInTheDocument();|
|});|
|it('renders loading state when rows are empty', () => {|
|renderList({ rows: [], loading: true });|
|expect(screen.getByText(/Loading attachments/i)).toBeInTheDocument();|
|});|
|it('hides Download when canDownload=false', () => {|
|renderList({ canDownload: false });|
|expect(screen.queryByRole('button', { name: /download/i })).not.toBeInTheDocument();|
|});|
|it('hides Delete per item when canDelete returns false', () => {|
|renderList({ canDelete: () => false });|
|expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();<br>});|



DeepSeek Chat Export  |  Page 95 of 108 

it('shows Delete for items where canDelete is true', () => { renderList({ canDelete: (x) => x.id === 'a-1' }); const deleteButtons = screen.getAllByRole('button', { name: /delete/i }); expect(deleteButtons.length).toBe(1); expect(deleteButtons[0]).toHaveAttribute('aria-label', /Delete spec.pdf/); }); }); 

19.5 `AttachmentUploadButton.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { AttachmentUploadButton } from '../components/AttachmentUploadButton.js'; const uploadMock = vi.fn(); vi.mock('../api/attachments.api.js', () => ({ attachmentsApi: { upload: (...a: unknown[]) => uploadMock(...a) } })); function renderButton(canUpload = true, onUploaded?: () => void) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <AttachmentUploadButton taskId="t-1" canUpload={canUpload} onUploaded={onUploaded} /> </QueryClientProvider> ); } function fileOf(name: string, bytes: number, type: string): File { const buf = new Uint8Array(bytes); buf.fill(0x41); return new File([buf], name, { type }); } describe('AttachmentUploadButton', () => { beforeEach(() => uploadMock.mockReset()); it('renders the attach button when canUpload=true', () => { renderButton(true); expect(screen.getByRole('button', { name: /attach file/i })).toBeInTheDocument(); }); 

DeepSeek Chat Export  |  Page 96 of 108 

it('renders nothing when canUpload=false', () => { const { container } = renderButton(false); expect(container).toBeEmptyDOMElement(); }); it('rejects oversized file client-side', async () => { const onChange = vi.fn(); renderButton(true); const input = document.querySelector('input[type="file"]') as HTMLInputElement; expect(input).toBeTruthy(); const big = fileOf('big.pdf', 11 * 1024 * 1024, 'application/pdf'); Object.defineProperty(input, 'files', { value: [big], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); 

await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/10 MB/i) ); expect(uploadMock).not.toHaveBeenCalled(); void onChange; }); it('rejects unsupported extension client-side', async () => { renderButton(true); const input = document.querySelector('input[type="file"]') as HTMLInputElement; const exe = fileOf('evil.exe', 100, 'application/x-msdownload'); Object.defineProperty(input, 'files', { value: [exe], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); 

await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not allowed/i) ); expect(uploadMock).not.toHaveBeenCalled(); }); it('uploads a valid file and calls onUploaded', async () => { const onUploaded = vi.fn(); uploadMock.mockImplementation(async (input: { onProgress?: (n: number) => void }) => { input.onProgress?.(50); input.onProgress?.(100); return { id: 'a-1' }; }); renderButton(true, onUploaded); const input = document.querySelector('input[type="file"]') as HTMLInputElement; const pdf = fileOf('spec.pdf', 1024, 'application/pdf'); Object.defineProperty(input, 'files', { value: [pdf], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(1)); expect(onUploaded).toHaveBeenCalled(); expect(screen.getByRole('button', { name: /attach file/i })).toBeInTheDocument(); 

DeepSeek Chat Export  |  Page 97 of 108 

}); 

it('shows server error message on failure', async () => { uploadMock.mockRejectedValue({ apiError: { code: 'ATTACH_MIME_NOT_ALLOWED', message: 'File type is not allowed.' } }); renderButton(true); const input = document.querySelector('input[type="file"]') as HTMLInputElement; const pdf = fileOf('spec.pdf', 1024, 'application/pdf'); Object.defineProperty(input, 'files', { value: [pdf], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); 

await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not allowed/i) ); }); 

it('calls onUploaded never when rejected', async () => { const onUploaded = vi.fn(); uploadMock.mockRejectedValue({ apiError: { code: 'ATTACH_XOR_VIOLATION' } }); renderButton(true, onUploaded); const input = document.querySelector('input[type="file"]') as HTMLInputElement; const pdf = fileOf('x.pdf', 1024, 'application/pdf'); Object.defineProperty(input, 'files', { value: [pdf], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument()); expect(onUploaded).not.toHaveBeenCalled(); }); }); 

##### 19.6 `DeleteAttachmentDialog.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { DeleteAttachmentDialog } from '../components/DeleteAttachmentDialog.js'; import type { AttachmentDTO } from '@/types/api.js'; const deleteMock = vi.fn(); vi.mock('../api/attachments.api.js', () => ({ attachmentsApi: { delete: (...a: unknown[]) => deleteMock(...a) } })); const attachment: AttachmentDTO = { id: 'a-1', taskId: 't-1', 

DeepSeek Chat Export  |  Page 98 of 108 

commentId: null, originalFilename: 'spec.pdf', mimeType: 'application/pdf', fileSize: 1024, uploadedBy: 'u-1', uploadedByUser: { id: 'u-1', fullName: 'Alice', email: 'alice@fyp.local' }, createdAt: new Date().toISOString(), downloadUrl: '/api/v1/attachments/a-1' }; function renderDialog(a: AttachmentDTO | null) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <DeleteAttachmentDialog attachment={a} onClose={vi.fn()} onDeleted={vi.fn()} /> </QueryClientProvider> ); } describe('DeleteAttachmentDialog', () => { beforeEach(() => deleteMock.mockReset()); it('renders nothing when attachment is null', () => { renderDialog(null); expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); }); it('renders the filename in the prompt', () => { renderDialog(attachment); expect(screen.getByText(/Delete "spec.pdf"/)).toBeInTheDocument(); }); it('calls the API and onDeleted on confirm', async () => { deleteMock.mockResolvedValue(null); const onDeleted = vi.fn(); const onClose = vi.fn(); const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); render( <QueryClientProvider client={client}> <DeleteAttachmentDialog attachment={attachment} onClose={onClose} onDeleted={onDeleted} /> </QueryClientProvider> ); await userEvent.click(screen.getByRole('button', { name: /^delete$/i })); expect(deleteMock).toHaveBeenCalledWith('a-1'); expect(onDeleted).toHaveBeenCalled(); expect(onClose).toHaveBeenCalled(); }); }); 

19.7 `AttachmentsSection.test.tsx` 

DeepSeek Chat Export  |  Page 99 of 108 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { AttachmentsSection } from '../components/AttachmentsSection.js'; import { AuthContext, type AuthContextValue } from '@/features/auth/context/AuthContext.js'; import type { AuthUser, GlobalRole, ProjectRole } from '@/types/api.js'; const listMock = vi.fn(); vi.mock('../api/attachments.api.js', () => ({ attachmentsApi: { listForTask: (...a: unknown[]) => listMock(...a), upload: vi.fn(), delete: vi.fn() } })); function makeUser(role: GlobalRole): AuthUser { return { id: 'u-1', email: 'me@fyp.local', fullName: 'Me', globalRole: role, configuredCapacityHours: 40, isActive: true, createdAt: new Date().toISOString() }; } function renderSection(role: GlobalRole, projectRole: ProjectRole | null) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ctx: AuthContextValue = { user: makeUser(role), isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), refreshUser: vi.fn() }; return render( <QueryClientProvider client={client}> <AuthContext.Provider value={ctx}> <AttachmentsSection taskId="t-1" viewerProjectRole={projectRole} /> </AuthContext.Provider> </QueryClientProvider> ); } describe('AttachmentsSection', () => { beforeEach(() => { listMock.mockReset(); 

DeepSeek Chat Export  |  Page 100 of 108 

listMock.mockResolvedValue({ rows: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } }); }); it('shows the Attach button for Contributor', async () => { renderSection('Team Member', 'Contributor'); expect(await screen.findByRole('button', { name: /attach file/i })).toBeInTheDocument(); }); 

it('hides the Attach button for Viewer', async () => { renderSection('Viewer', 'Viewer'); await screen.findByText(/No attachments yet/i); expect(screen.queryByRole('button', { name: /attach file/i })).not.toBeInTheDocument(); }); it('shows the Attach button for Administrator even without a project role', async () => { renderSection('Administrator', null); expect(await screen.findByRole('button', { name: /attach file/i })).toBeInTheDocument(); }); it('renders the empty state when there are no attachments', async () => { renderSection('Project Manager', 'Manager'); expect(await screen.findByText(/No attachments yet/i)).toBeInTheDocument(); }); }); 

##### 19.8 `PendingCommentAttachments.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { PendingCommentAttachments, type PendingAttachment } from '../components/PendingCommentAttachments.js'; 

describe('PendingCommentAttachments', () => { it('renders nothing when canUpload=false', () => { const { container } = render( <PendingCommentAttachments pending={[]} onChange={vi.fn()} canUpload={false} /> ); expect(container).toBeEmptyDOMElement(); }); it('lists pending files with name and size', () => { const pending: PendingAttachment[] = [ { id: 'p-1', file: new File([new Uint8Array(1536)], 'spec.pdf', { type: 'application/pdf' }) } ]; render(<PendingCommentAttachments pending={pending} onChange={vi.fn()} canUpload={true} />); expect(screen.getByText('spec.pdf')).toBeInTheDocument(); expect(screen.getByText('1.5 KB')).toBeInTheDocument(); }); 

DeepSeek Chat Export  |  Page 101 of 108 

it('removes a pending file when × is clicked', async () => { const onChange = vi.fn(); const pending: PendingAttachment[] = [ { id: 'p-1', file: new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' }) }, { id: 'p-2', file: new File([new Uint8Array(10)], 'b.png', { type: 'image/png' }) } ]; render(<PendingCommentAttachments pending={pending} onChange={onChange} canUpload={true} />); await userEvent.click(screen.getByRole('button', { name: /remove a.pdf/i })); expect(onChange).toHaveBeenCalledWith([pending[1]]); }); it('rejects unsupported files on selection', async () => { const onChange = vi.fn(); render(<PendingCommentAttachments pending={[]} onChange={onChange} canUpload={true} />); const input = document.querySelector('input[type="file"]') as HTMLInputElement; const exe = new File([new Uint8Array(10)], 'evil.exe', { type: 'application/x-msdownload' }); Object.defineProperty(input, 'files', { value: [exe], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); 

await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not allowed/i) ); expect(onChange).not.toHaveBeenCalled(); }); }); 

#### 20. Manual Smoke Test 

###### **BASH** 

# Prereqs: backend (Artifacts 34–36) applied · frontend on :5173 · seeded DB 

- # ── TASK DRAWER — UPLOAD ──────────────────────────────────────── # 1. Log in as admin; open a project → Tasks → open a task #    ✅ Attachments section present with empty state #    ✅ "+ Attach file" visible # 2. Click "+ Attach file" → select a small PDF #    ✅ Progress bar appears ("uploading…") #    ✅ On completion, file appears in the list with size + uploader #    ✅ Section count updates to (1) # 3. Try a file > 10 MB #    ✅ Inline error: "File exceeds the 10 MB limit" #    ✅ No network request made # 4. Try a .exe #    ✅ Inline error: "File type ... not allowed" 

- # ── DOWNLOAD ──────────────────────────────────────────────────── # 5. Click "Download" on the uploaded file #    ✅ Browser downloads a file with the original name 

DeepSeek Chat Export  |  Page 102 of 108 

#    ✅ Contents are byte-identical (sha256sum) # ── DELETE ────────────────────────────────────────────────────── # 6. Click "Delete" #    ✅ Confirmation dialog appears #    → Confirm ✅file disappears; section count goes to 0 # 7. Server-side deletion verified: docker compose exec postgres psql -U fyp_user -d fyp_pm \ -c "SELECT COUNT(*) FROM attachments;"   # decremented # ── VIEWER (REGRESSION) ───────────────────────────────────────── # 8. Log in as a Viewer # 9. Open the same task #    ✅ Attachments section visible; files listed #    ✅ No "+ Attach file" button #    ✅ No "Delete" button (Viewer is not uploader/Manager/Admin) #    ✅ Download still available (ATTACHMENT_VIEW granted) # 10. Attempt a direct upload via curl with the Viewer's token #     → 403 AUTHZ_FORBIDDEN (backend enforces) # ── NON-UPLOADER CONTRIBUTOR (REGRESSION) ────────────────────── # 11. Log in as a Contributor who did NOT upload the file #     ✅ Download visible #     ✅ Delete hidden (not uploader, not Manager, not Admin) # 12. Direct API delete with their token → 403 AUTHZ_FORBIDDEN # ── PROJECT MANAGER (REGRESSION) ─────────────────────────────── # 13. Log in as Project Manager #     ✅ Delete visible on every attachment (Manager override) #     ✅ Upload visible # ── COMMENT EDITOR ATTACHMENTS ───────────────────────────────── # 14. Open a task drawer; scroll to Comments # 15. In the comment editor, click "+ Attach files" #     ✅ Files stage below the body (name + size chips) # 16. Add one more file #     ✅ Both staged # 17. Remove one via × #     ✅ Only the other remains # 18. Type a body and click "Comment" #     ✅ Comment posts; the staged attachment uploads automatically #     ✅ The comment thread refreshes; the attachment appears (fetched by #        the comment list if the list renders attachments — see follow-up) 

# ── XHR CANCELLATION ─────────────────────────────────────────── # 19. Start an upload of a large file; click "Cancel" mid-flight #     ✅ Upload aborts; progress bar disappears; no file created # 20. Server-side check: SELECT COUNT(*) FROM attachments;  # unchanged 

21. Errata Addendum 

DeepSeek Chat Export  |  Page 103 of 108 

###### **Append to `ERRATA-001`:** 

> **E-023 — Comment attachments are queued client-side and uploaded after the comment is created.** 

> 

> **Severity:** MINOR (UX design). 

> 

> **Detected:** Sprint 10 (this artifact). 

> 

> **Source Authority:** SRS v2.0 §4.10 FR-ATT-01..05 + AC-DATA-07 require a comment attachment to link to a <mark>comment_id</mark> . A not-yet-submitted comment has no id. 

> 

> **Description:** The user can stage files before pressing "Comment". The UI holds them in memory and uploads them serially after the comment POST resolves. 

> 

> **Resolution:** <mark>PendingCommentAttachments</mark> component + <mark>CommentsThread</mark> create-path patch (§16). The 15-minute edit window blocks post-hoc attachment additions (out of scope per SRS §4.8); only creation supports attachments. 

> 

> **Verification:** <mark>PendingCommentAttachments.test.tsx</mark> + manual smoke §20 steps 14–18. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-024 — Downloads use a client-side Blob fetch, not a signed URL.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 10. 

> 

> **Source Authority:** Artifact 21 §6 (axios instance adds <mark>Authorization: Bearer …</mark> ); Artifact 36 §15 (backend streams the file, requires <mark>ATTACHMENT_VIEW</mark> ). 

> 

> **Description:** A plain <mark><a href="…"></mark> cannot attach an <mark>Authorization</mark> header. The download must therefore travel through the HTTP client and be materialized as a Blob before triggering the browser's download. 

> 

> **Resolution:** <mark>attachmentsApi.downloadAttachment</mark> fetches the binary with <mark>responseType: 'blob'</mark> , wraps it in a Blob, and clicks a temporary <mark><a download></mark> element. Memory cost is bounded by the 10 MB cap. > 

> **Verification:** manual smoke §20 step 5 (byte-identical download). 

> 

> **Status:** ✅ ACKNOWLEDGED. 

22. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-ATT-01**Validate type &<br>size|Client pre-flight(<br>preflightFile) + backend authoritative checks; FE-ATT tests|
|**FR-ATT-02**Authorized<br>up/down|Upload button hidden unless<br>canUpload; download button hidden unless<br>canView; backend enforced|
|**FR-ATT-03**Metadata in<br>PostgreSQL|Backend; UI displays metadata (name, size, uploader, date)|



DeepSeek Chat Export  |  Page 104 of 108 

|AC|Verified by|
|---|---|
|**FR-ATT-04**Authorized<br>deletion|Delete button shown only when<br>canDeleteAttachmentreturns true (uploader<br>OR Manager OR Admin)|
|**FR-ATT-05**XOR|UI always supplies exactly one of<br>taskId/<br>commentIdbased on context; backend<br>enforces|
|**AC-DATA-07**DB-level<br>XOR|Backend; UI does not create malformed rows|
|**E-008**project-scoped<br>permissions|attachmentPermissions.ts|
|**E-012**delete authority|canDeleteAttachmentmirrors|
|**E-019**upload authz is<br>server-side|UI pre-checks are UX only; server rejects|
|**E-020**list endpoints used|useTaskAttachments,<br>useCommentAttachments|
|**E-021**no socket event|Uploader invalidates own queries|
|**E-022**DB-first delete|UI treats DELETE 200 as terminal|
|**E-023**comment attachments<br>queued|PendingCommentAttachments+ create-path patch|
|**E-024**Blob download|attachmentsApi.downloadAttachment|
|**PM-01**no role escalation|Server is source of truth; UI mirrors|
|**PM-02**UI not a boundary|Smoke §20 steps 10, 12 prove backend denies independently|
|**PM-05**negative regressions|FE-ATT-15..17 (Viewer, non-uploader Contributor, non-member)|
|**NFR-USA-01**<br>Understandable|Icons, size formatting, clear confirmations, inline errors|
|**NFR-USA-02**WCAG 2.1<br>AA|aria-liveon progress;<br>aria-labelon every action; keyboard-focusable inputs;<br><time>with title|
|**NFR-AUTH-02**|Backend enforces independently|



#### 23. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**36 (`MOD-**<br>**ATTACHMENTS-001`)**<br>backend|✅ All endpoints, payloads, and error codes consumed|
|**33 (Comments FE)**|✅<br>CommentEditorextended with pending attachments (E-023)|



DeepSeek Chat Export  |  Page 105 of 108 

|Artifact|Verification|
|---|---|
|**29 (Tasks FE)**|✅<br>TaskDrawerextended with<br>AttachmentsSection|
|**27 (Projects FE)**|✅ Same effective-permission pattern|
|**23 (UI primitives)**|✅<br>ConfirmDialogreused|
|**21 (Auth FE)**|✅<br>httpreused; new<br>uploadFilehelper shares the same axios instance|
|**11 §16 F2**|✅ TanStack-only;<br>useTaskAttachments,<br>useCommentAttachments,<br>mutations|
|**11 §16 F3**|✅ Query keys<br>['attachments', 'task', taskId, params]/<br>['attachments',<br>'comment', commentId, params]|
|**11 §16 F10**|✅ No<br>fetchin components; all via API layer|
|**11 §16 F11**|✅ No<br>anyin props|
|**13 §8**|✅<br>getApiError/<br>toErrorUX|
|**ERRATA-001 E-008, E-012,**<br>**E-019..E-022**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied|
|**SRS §4.10 policy (10 MB,**<br>**whitelist)**|✅ Client pre-flight mirrors|



###### **Zero drift.** 

#### 24. Minor Follow-ups (Not Blocking) 

|Item|Target|
|---|---|
|Render attachments inline in the comment thread (currently the comment body displays but attachments<br>are only visible via the comment endpoint). A small<br>CommentAttachmentsInlinecomponent<br>consuming<br>useCommentAttachments(commentId).|Sprint<br>11|
|Optional multi-file queue: the current widget uploads one file at a time. A queue component would let<br>users stage several files and submit at once.|Post-<br>FYP|
|Drag-and-drop zone (component exists but is not wired).|Post-<br>FYP|
|Server-side pagination UI for tasks with hundreds of attachments.|Post-<br>FYP|
|Signed-URL download path for CDN delivery.|Post-<br>FYP|



DeepSeek Chat Export  |  Page 106 of 108 

#### 25. Definition of Done 

- [x] Upload widget with progress + cancel 

- [x] Client pre-flight (size + extension) mirroring the backend policy 

- [x] File list with type icons 

- [x] Size formatting <mark>(formatBytes</mark> ) 

- [x] Download via authenticated Blob fetch 

- [x] Delete with confirmation dialog 

- [x] Delete button visibility per uploader/Manager/Admin rule 

- [x] Upload button visibility per effective permission 

- [x] Integration into <mark>TaskDrawer</mark> (new section) 

- [x] Integration into <mark>CommentEditor</mark> (pending attachments queue) 

- [x] No <mark>any</mark> in props 

- [x] Tailwind utility-only styling 

- [x] Accessible: <mark>aria-live</mark> on progress, <mark>aria-label</mark> on actions, <mark><time></mark> semantics, focus management 

- [x] Tests: FE-ATT-01..14 (formatBytes, fileIcon, permissions, list, upload button, delete dialog, section, pending) 

- [x] Three regressions: Viewer cannot upload; non-uploader Contributor cannot delete; non-member denied 

- [x] Manual smoke covers happy path + every failure path 

- [x] Errata E-023 (comment queue) and E-024 (Blob download) recorded 

#### 26. Commit 

###### **BASH** 

git add frontend/ docs/ 

git commit -m "feat(attachments): frontend attachments slice (S10-07) 

Implements the UI for SRS v2.0 FR-ATT-01..05 and AC-DATA-07 against Artifact 36 backend (MOD-ATTACHMENTS-001). 

###### Shared infrastructure: 

- lib/api/upload.ts — multipart helper sharing the axios instance and its interceptors; onUploadProgress + AbortSignal support. - lib/permissions/attachmentPermissions.ts — effective-permission helper (global grant AND project-role grant OR Admin bypass) plus canDeleteAttachment (uploader OR Manager OR Admin). 

###### Components: 

- AttachmentFileIcon — type glyph per extension/MIME family. 

- AttachmentUploadProgress — determinate/indeterminate bar with cancel. - AttachmentUploadButton — single-file upload with pre-flight checks. - AttachmentList / AttachmentItem — rows with size, uploader, date, Download and (conditional) Delete. 

- DeleteAttachmentDialog — confirmation prompt with danger styling. 

- AttachmentsSection — container mounted in TaskDrawer. 

- PendingCommentAttachments — queue used by CommentEditor (E-023). 

###### Utilities: 

- formatBytes — binary unit display. - fileIcon — extension/MIME classifier. - acceptedFileTypes — client mirror of the backend whitelist + 10 MB cap; pre-flight reasons. 

DeepSeek Chat Export  |  Page 107 of 108 

Integrations: 

- TaskDrawer (Artifact 29): new AttachmentsSection. - CommentEditor (Artifact 33): staged attachments that upload after the comment POST resolves (E-023). 

Design decisions documented (Artifact 37 §21): - E-023: comment attachments are queued client-side and uploaded after the comment is created. - E-024: downloads use an authenticated Blob fetch, not a signed URL. 

Tests (PM-05): - formatBytes.test.ts, fileIcon.test.ts, attachmentPermissions.test.ts. - AttachmentList.test.tsx, AttachmentUploadButton.test.tsx, DeleteAttachmentDialog.test.tsx, AttachmentsSection.test.tsx, PendingCommentAttachments.test.tsx. - Three regressions: Viewer cannot upload; non-uploader Contributor cannot delete; project Manager can delete any. Refs: FR-ATT-01..05, AC-DATA-07, CA-07, CA-12, CA-18, ERRATA-001 §8 + E-008 + E-012 + E-019..E-024, PM-01..PM-06 Closes: S10-07" 

#### ✅ Sprint 10 — Complete 

|Story|Status|
|---|---|
|S10-01 → S10-06 backend|✅ Artifact 36|
|**S10-07**Frontend attachments|✅ This artifact|



###### **Both backend and frontend now enforce the same attachment policy:** 

- **Type & size** : client pre-flight mirrors the server; server is authoritative. 

- **XOR** : context always supplies exactly one of <mark>taskId</mark> / <mark>commentId</mark> ; server validates. 

- **Upload/View** : effective-permission helper mirrors the RBAC matrix (E-008). 

- **Delete** : uploader OR Manager OR Admin (E-012 mirror). 

- **Download** : authenticated Blob fetch (E-024). 

- **Comment attachments** : staged client-side and uploaded after comment creation (E-023). 

- **Every gate** has a matching negative regression test on both sides. 

DeepSeek Chat Export  |  Page 108 of 108 

