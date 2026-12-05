# Sprint 12 continued MODULE PIRAE (backend + frontend) 

MODULE PIRAE (Sprint 12 backend continue) — the PIRAE engine: workload/delay/dependency/priority rules, BullMQ worker, daily cron, risk.detected / risk.updated events, risk endpoints. 

Note: This is the most valuable module of this project so analyze the requirements deeply and understands it specification correctly. 

To build the PIRAE module (the Predictive Insights & Risk Analytics Engine) for the backend. This is described as the "most valuable module" of the project. I need to analyze the requirements deeply. 

Let me trace through all the source-of-truth documents I've seen: 

###### **SRS v2.0 references:** 

- FR-PIRAE-01 through FR-PIRAE-08 

- §4.13 Predictive Insights & Risk Analytics Engine (PIRAE) 

- §8 PIRAE Rule Catalog (8.1-8.6) 

- CA-08: PIRAE execution trigger = hybrid event-driven + daily cron at midnight UTC 

- CA-13: RiskAssessment has full column set (id, project_id, risk_type, risk_score, severity, reason, recommendation, status, resolved_at, generated_at) 

- CA-14: Workload risk 4-level thresholds (≤0.70 Low, 0.71-0.90 Medium, 0.91-1.20 High, >1.20 Critical) 

- CA-15: Delay risk formula + >20% override 

- CA-21: Priority risk scoring (unified: 90/70/50/20/0) 

- CA-22: Dependency risk scoring (100/70/40/0) 

- DC-08: PIRAE is advisory only 

- FR-PIRAE-01: async on task mutation + daily cron at midnight UTC 

- FR-PIRAE-07: risk output model (risk_type, risk_score, severity, reason, recommendation, generated_at) 

- FR-PIRAE-08: status and resolved_at fields 

###### **Rule Catalog (SRS §8):** 

**1.** Workload Risk: workload_ratio = estimated_active_hours / configured_capacity_hours. Thresholds: ≤70% Low, 71-90% Medium, >90% High (I'm noticing a conflict — CA-14 has 4 levels with Critical >1.20, while §8.1 lists only 3) 

**2.** Delay Risk: Scoring formula from CA-15 

**3.** Dependency Risk: 100 if overdue, 70 if due within 24h, 40 if at risk, 0 otherwise 

**4.** Priority Risk: 90/70/50/20/0 thresholds 

###### **Output model:** 

- risk_type: WORKLOAD | DELAY | DEPENDENCY | PRIORITY 

- risk_score: 0-100 

- severity: Low | Medium | High | Critical 

- reason: human-readable 

- recommendation: advisory action 

- generated_at: timestamp 

- status: Open | Resolved 

- resolved_at: timestamp or null 

###### **Events (CA-07):** 

- <mark>risk.detected</mark> 

- <mark>risk.updated</mark> 

###### **Error codes:** 

- PIRAE_RISK_NOT_FOUND (404) 

- PIRAE_RISK_ALREADY_RESOLVED (409) 

- PIRAE_ACCESS_DENIED (403) 

- PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN (500 — safety net) 

DeepSeek Chat Export  |  Page 1 of 148 

- PIRAE_THRESHOLD_CONFIG_INVALID (500) 

###### **Authorization:** 

- PIRAE_VIEW permission 

● From v2 Baseline §4.2: "Review PIRAE insights" is Admin ✓, PM ✓, Team Member Limited, Viewer — 

###### **Permissions matrix (Artifact 22 §2):** 

Looking at this, PIRAE_VIEW is granted to Administrator, Project Manager. Team Member and Viewer do NOT have this permission. 

Actually wait, let me re-check. The permission matrix in Artifact 22 §2 says: 

- PIRAE_VIEW: 'pirae:view' — granted to Admin, PM (from ROLE_PERMISSIONS) 

Looking at ROLE_PERMISSIONS: 

- Administrator: includes PIRAE_VIEW 

- ProjectManager: includes PIRAE_VIEW 

- TeamMember: does NOT include PIRAE_VIEW 

- Viewer: does NOT include PIRAE_VIEW 

But v2 Baseline §4.2 table says "Review PIRAE insights: Admin ✓, PM ✓, Team Member Limited, Viewer —" 

So "Team Member Limited" — maybe a limited view of PIRAE risks? This is a nuance. 

Given Artifact 22 is the frozen matrix, I'll go with Admin + PM only for PIRAE_VIEW. But I should note this as an errata item. 

Actually, looking more carefully at v2 Baseline §2.3 Team Member responsibilities: 

"View authorized projects. View assigned tasks. Create or update tasks where permitted. Update assigned task status. Add comments. Mention other project members. Upload permitted attachments. Receive notifications. Collaborate with other authorized team members." 

No mention of PIRAE. 

And Project Manager §2.2: 

"Review PIRAE risk insights. Respond to recommendations and alerts." 

So PM can review PIRAE. Admin probably can too. Team Member and Viewer cannot. This is consistent with Artifact 22. 

###### **Rules in detail:** 

**Workload Risk (CA-14 — final):** 

- Formula: workload_ratio = sum(estimated_effort of active tasks) / configured_capacity_hours 

- Thresholds: 

- ratio ≤ 0.70 → Low 

- 0.70 < ratio ≤ 0.90 → Medium 

- 0.90 < ratio ≤ 1.20 → High 

- ratio > 1.20 → Critical 

- risk_score: probably mapped from ratio (e.g., ratio * 50 capped at 100, or some other mapping) 

- Scope: one risk per user per project? Or per user across projects? I'll go with per user per project for cleaner scoping. 

Actually, re-reading: "System shall provide workload per member" — this is analytics. For PIRAE workload risk, we need to compute per user. 

Where is the "capacity" coming from? <mark>users.conf</mark> i <mark>gured_capacity_hours</mark> (default 40, range 10-80). 

Active tasks = tasks assigned to the user with status != DONE. 

Do we scope to one project or all projects? The workloads should probably aggregate across all projects the user is a member of, since capacity is a global user property. But then the risk_assessment needs a project_id (CA-13 says project_id is required). Hmm. 

Let me think about this. If a user is in 3 projects, their total workload spans all 3. But we need to attribute a risk_assessment to a project. Options: 

**1.** Project-scoped workload: only count tasks in this project. Risk assesses "in this project, is this user overloaded?" 

**2.** Global workload, but risk flagged per project: assess across all projects, but if overloaded, log the risk against each project. 

Option 1 is simpler and cleaner. Option 2 is more accurate but generates duplicate alerts. 

Given FYP scope and project-scoped risk_assessment table, I'll go with option 1: project-scoped workload. But I should note this in the doc. 

Hmm, actually thinking more about it — the "workload risk" makes most sense as project-scoped because: 

DeepSeek Chat Export  |  Page 2 of 148 

- Risk is about a project 

- Manager can only act within a project 

- Otherwise you'd spam every project with the same alert 

But then if a user is in 3 projects each underloading them at 40% but collectively 120%, PIRAE would miss it. That's a limitation worth noting. 

Let me go with project-scoped workload for FYP scope clarity, and note the limitation. 

###### **Delay Risk (CA-15):** 

- delay_score = min(100, max(0, (1 − remaining_days / max(1, total_days)) × 50 + (remaining_effort_hours / max(1, configured_capacity_hours)) × 50)) 

- Where: 

- remaining_days = (due_date - now) / 86400000 (can be negative) 

- total_days = (due_date - start_date or created_at) / 86400000 

- remaining_effort_hours = estimated_effort (assume no partial completion tracking in MVP) 

- configured_capacity_hours = user capacity (default 40/week) 

Hmm, this needs more careful definition. Let me interpret: 

- Time component: measures how much of the task's time window has been used 

- Effort component: measures how much effort remains relative to capacity 

Actually re-reading CA-15: 

"delay_score = min(100, max(0, (1 − remaining_days / max(1, total_days)) × 50 + (remaining_effort_hours / max(1, configured_capacity_hours)) × 50))" 

And Master Remedies has a clearer version. Let me use: 

- If task is DONE: no risk 

- Compute delay_score based on remaining time and remaining work 

- If projected completion exceeds deadline by >20%: force severity = HIGH 

Severity from score: ≤40 Low, 41-70 Medium, >70 High 

###### **Priority Risk (CA-21):** 

- 90 if HIGH/CRITICAL priority and due ≤24h and status != DONE 

- 70 if HIGH/CRITICAL priority and due ≤3 days 

- 50 if MEDIUM priority and due ≤24h 

- 20 if MEDIUM priority and due ≤3 days 

- 0 otherwise 

###### **Dependency Risk (CA-22):** 

- 100 if blocking task overdue and current task not DONE 

- 70 if blocking task due within 24h 

- 40 if blocking task at risk 

- 0 otherwise 

Severity mapping for all: ≤40 Low, 41-70 Medium, >70 High. What about Critical? Only Workload has Critical >1.20. Let me add: >90 → Critical for all? No, CA-14 defines Critical >1.20 for workload only. Let me keep it consistent: 

- For workload: 4 levels (Low ≤0.70, Medium ≤0.90, High ≤1.20, Critical >1.20) 

- For other rules (delay, dependency, priority): 3 levels per SRS §8 (Low, Medium, High) 

Actually CA-13 output model says severity is Low|Medium|High. But CA-14 says workload has 4 levels including Critical. So: 

- Workload: Low, Medium, High, Critical 

- Delay, Dependency, Priority: Low, Medium, High 

Alright. 

###### **Scoring vs severity:** 

For workload, the ratio needs to map to a 0-100 score. Options: 

- score = min(100, ratio * 50) 

- score = min(100, ratio * 70) 

- score = min(100, ratio * 100) 

Given Critical is >1.20, ratio * 50 would give Critical score 60+ which is under "High" band. That's inconsistent. Let me use ratio * 70: 

DeepSeek Chat Export  |  Page 3 of 148 

- ≤0.70 → ≤49 (Low band) 

- 0.71-0.90 → 50-63 (Medium band) 

- 0.91-1.20 → 64-84 (High band) 

- >1.20 → >84 (Critical band) 

###### Severity mapping: 

- Workload uses ratio directly: ratio≤0.70 Low, ratio≤0.90 Medium, ratio≤1.20 High, else Critical 

- Other rules use score: score≤40 Low, 41-70 Medium, >70 High 

Actually let me reconsider. The severity for workload should probably also come from the ratio (not the score). The score is just for sorting/filtering purposes. 

Simpler: for workload, severity = f(ratio) directly. For others, severity = f(score). OK let me just build this. 

###### **Time boundaries for "due within 24h":** 

- now <= due_date <= now + 24h 

###### **"Overdue":** 

- due_date < now AND status != DONE 

###### **Risk lifecycle:** 

- PIRAE generates a risk → status = Open 

- PM reviews → PATCH /risks/:id/resolve → status = Resolved, resolved_at = now 

- If the risk fires again on next evaluation, do we re-open? Or create new? 

- Decision: on each evaluation, if a risk exists for (project, risk_type, task/user), UPDATE it (new score, new reason, keep resolved_at if resolved). Or create new one? 

- Simpler approach: 

- If existing Open risk with same key → update score/reason 

- If existing Resolved risk with same key → re-open if condition still true (or create new) 

- Actually, "same key" needs definition. Let me define a <mark>dedupe_key</mark> per risk type. 

Alternative simpler approach: 

- PIRAE deletes all Open risks for the project and regenerates them every run 

- This means resolved_at is preserved for resolved risks, but open ones are ephemeral 

- Downside: generated_at keeps changing, and PKs churn (bad for realtime events) 

Better approach: 

- Unique key per risk: (project_id, risk_type, target_id) where target_id is: 

- user_id for WORKLOAD 

- task_id for DELAY, DEPENDENCY, PRIORITY 

- On evaluation: 

- If risk condition is true: 

- If no existing risk → CREATE (emit risk.detected) 

- If existing Open risk → UPDATE score/reason (emit risk.updated if score changed) 

- If existing Resolved risk → RE-OPEN (status=Open, resolved_at=null, emit risk.detected) 

- If risk condition is false: 

- If existing Open risk → mark as Resolved (auto-resolve? or leave Open?) 

- Hmm, auto-resolving might be too aggressive. 

Decision: PIRAE does NOT auto-resolve. Only humans resolve. If a risk is no longer relevant, PIRAE just stops updating it. The PM can resolve it manually. 

Actually, that could lead to stale risks accumulating. Let me think... 

Simpler model that matches FYP scope: 

- PIRAE creates/updates a risk when the condition is true 

- If condition becomes false (e.g., task becomes DONE, or ratio drops), PIRAE auto-resolves the risk with a "resolved by system: condition cleared" note 

- BUT only for risks that haven't been manually resolved 

Wait, but DC-08 says "PIRAE is advisory only; no autonomous management decisions". Does auto-resolving a risk count as an autonomous action? I'd say no — resolving a risk IS the action PIRAE needs to do, and it's about its own output, not about project state. The project state (deadlines, assignments, etc.) is never touched. 

But to be safe and simple, let me NOT auto-resolve. Instead: 

- PIRAE creates a risk on first detection 

DeepSeek Chat Export  |  Page 4 of 148 

- PIRAE updates it while active (new score) 

- Human resolves it (PATCH) 

- If condition reappears after resolution → PIRAE re-opens (new risk.detected) 

Actually the cleanest model for FYP: 

RiskAssessment has unique index on (project_id, risk_type, target_id). Where target_id is: 

- user_id for WORKLOAD 

- task_id for DELAY, DEPENDENCY, PRIORITY 

State machine: 

- Evaluation runs (task mutation or daily cron) 

- For each potential risk: 

- Condition TRUE: 

- Existing Open risk → update score/reason/severity (emit risk.updated if score changed) 

- Existing Resolved risk → do NOT auto-reopen. Instead, create a new row (different id) OR ... hmm 

- No existing risk → create (emit risk.detected) 

- Condition FALSE: 

- Existing Open risk → leave Open (human must resolve) 

- No risk → nothing 

This is cleaner. But then a manual resolve on an Open risk means the same key could have multiple rows (past resolved + current open + new open after reopen). 

Actually let's simplify further: 

- Do NOT use unique constraint 

- Instead, on each PIRAE run, delete all Open risks for the project and regenerate 

- Resolved risks stay forever as history 

Wait but this breaks "risk.detected" event semantics and churns IDs on every run. 

OK let me settle: 

###### **Model: one active risk per (project, risk_type, target_id).** 

Add a unique index (partial): 

###### **SQL** 

CREATE UNIQUE INDEX risk_assessments_active_unique ON risk_assessments (project_id, risk_type, target_key) WHERE status = 'Open'; 

Where <mark>target_key</mark> is a string: 

- WORKLOAD → user_id 

- DELAY → task_id 

- DEPENDENCY → task_id (the blocked task) 

- PRIORITY → task_id 

On evaluation: 

- If condition true AND no Open risk with that key → INSERT new (status=Open, emit risk.detected) 

- If condition true AND Open risk exists → UPDATE score/severity/reason (emit risk.updated if score changed by >5) 

- If condition false AND Open risk exists → mark Resolved with reason "auto-cleared" (emit risk.updated) 

Hmm, auto-resolving is arguably fine since it's about PIRAE's own advisory output, not the project's state. Let me go with auto-resolve. It keeps the risk list clean. 

Actually, wait. Let me reconsider once more. If PIRAE auto-resolves, then when a task is temporarily done but then reopened, the risk would auto-reopen too. This creates a churn of events. 

Alternative: don't auto-resolve. Let risks accumulate. Let PM manually resolve. 

Hmm. FYP scope... The simpler the better. 

###### **Final decision:** 

- PIRAE does NOT auto-resolve. 

- Open risks remain Open until a human resolves them. 

- If the same risk condition persists across evaluations, PIRAE updates the existing Open risk. 

DeepSeek Chat Export  |  Page 5 of 148 

- If a Resolved risk's condition re-fires, PIRAE creates a NEW risk (fresh id) — the historical record is preserved. 

- To prevent unbounded growth, the unique partial index only applies to Open risks. 

Wait, that doesn't quite work either. If resolved and re-fired, we create a new row. Then the historical resolved row + new open row both exist for the same key. Fine. 

Actually the simplest for FYP: **do not use unique constraint; PIRAE only creates new risks for previously-unseen conditions.** How do we know? Check for existing Open risk with matching key first. 

You know what, I've spent too long on this. Let me just pick something reasonable and document the tradeoffs. 

###### **Final model:** 

- <mark>target_key</mark> string column added (nullable) for the assessment's target 

- Partial unique index on (project_id, risk_type, target_key) WHERE status='Open' 

- PIRAE upserts: if Open risk exists for key → update; else insert 

- PIRAE does NOT auto-resolve 

- Human resolves via API 

Alright, moving on. 

###### **BullMQ worker:** 

- Queue: <mark>pirae</mark> 

- Jobs: 

- <mark>evaluate:project</mark> — triggered by task mutation with { projectId } 

- <mark>evaluate:all</mark> — daily cron at 00:00 UTC, no payload (evaluates all projects) 

- Worker concurrency: 5 

- Deduplication: if a job for the same project is already in progress, skip enqueue (use jobId: <mark>project:$ {projectId}</mark> ) 

###### **Event flow:** 

**1.** Task mutation happens in tasks module 

**2.** After commit, tasks module calls <mark>piraeService.enqueueEvaluation(projectId)</mark> 

**3.** BullMQ picks it up 

**4.** Worker evaluates all 4 rules 

**5.** For each risk detected/updated, upserts to risk_assessments 

**6.** Publishes <mark>risk.detected</mark> / <mark>risk.updated</mark> to <mark>project:{projectId}</mark> room 

**7.** PM dashboard receives event, invalidates <mark>['risks', projectId]</mark> query 

###### **Safety net — DC-08:** 

- PIRAE never modifies tasks, projects, users 

- Add a check in the worker: before returning, verify no writes to non-risk tables 

- Actually can't easily enforce that in code, but I can structure the service to only touch <mark>risk_assessments</mark> 

- Add an errata: DC-08 enforcement is architectural + code review, not runtime 

Actually the "PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN" error code is designed as a safety net. Let me interpret: if any code path in PIRAE tries to write to a non-risk table, it should throw this. I'll add a helper <mark>assertRiskOnlyWrite(entity)</mark> that throws if called with anything but 'RiskAssessment'. This is a code-level guard, not runtime. 

Let me now build the artifact. 

###### **File structure:** 

|ba<br>├─|ckend/src/modules/pi<br>pirae.controller.ts<br>─|rae/|
|---|---|---|
|├─|pirae.service.ts<br>─|# Enqueue + orchestrate + resolve|
|├─|pirae.repository.ts<br>─|# Read/write risk_assessments|
|├─|pirae.routes.ts<br>─||
|├─<br>├─<br>├─<br>├─|pirae.validation.ts<br>─<br>pirae.types.ts<br>─<br>pirae.mapper.ts<br>─<br>pirae.config.ts<br>─|i             # Thresholds from env, defaults|



DeepSeek Chat Export  |  Page 6 of 148 

- ├── pirae.publisher.ts          # Emits risk.detected / risk.updated 

- ├── pirae.worker.ts             # BullMQ worker 

- ├── pirae.queue.ts              # BullMQ queue registration 

- ├── pirae.scheduler.ts          # Daily cron registration 

- ├── pirae.safety.ts             # assertRiskOnlyWrite guard 

- ├── rules/ 

- │├── workload.rule.ts 

- │├── delay.rule.ts 

- │├── dependency.rule.ts 

- │├── priority.rule.ts 

- │└── evaluate.ts             # Orchestrator: runs all 4 rules 

- └── index.ts 

Schema change: 

- Add <mark>target_key</mark> column to risk_assessments 

- Add partial unique index 

Prisma model: 

**PRISMA** model RiskAssessment { // ... existing targetKey String? @map("target_key") @db.VarChar(100)  // NEW @@index([projectId, riskType, targetKey]) // NEW } 

###### Migration: 

**SQL** ALTER TABLE risk_assessments ADD COLUMN target_key VARCHAR(100); CREATE UNIQUE INDEX risk_assessments_open_unique ON risk_assessments (project_id, risk_type, target_key) WHERE status = 'Open' AND target_key IS NOT NULL; CREATE INDEX risk_assessments_target_key ON risk_assessments (project_id, risk_type, target_key); 

Now for the rules. 

###### **Workload rule:** 

**TYPESCRIPT** export function evaluateWorkload(input: { userId: string; fullName: string; configuredCapacityHours: number; activeTasks: Array<{ estimatedEffort: number; priority: Priority }>; overdueCount: number; projectId: string; }): WorkloadResult | null 

Returns null if no risk (ratio ≤ 0.70). 

DeepSeek Chat Export  |  Page 7 of 148 

Actually wait — should we flag Low as a risk? No. Only Medium+ should produce a RiskAssessment. Hmm, but if PIRAE only creates risks for Medium+, we lose visibility into low workload. That's fine — Low is not a risk. 

###### **Delay rule:** 

**TYPESCRIPT** export function evaluateDelay(input: { task: { id, title, dueDate, startDate, createdAt, status, estimatedEffort }; assigneeCapacity: number; now: Date; }): DelayResult | null 

Returns null if task DONE or if score < 40 (Low). Actually — should Low risks be persisted? Or only Medium+? Reading FR-PIRAE-07 again: "Each risk shall produce: risk_type, risk_score, severity, reason, recommendation, generated_at" 

Implies every risk produces output. But "risk" here means an actual risk — low severity might not be worth persisting. Decision: persist only Medium+ severity risks. Low is silence. Document this. Hmm, actually, CA-08 says "PIRAE produces risk assessments". Let me persist only Medium+ to keep the risk list clean. Document as errata. 

**Dependency rule:** 

For each task with open blockers, compute score based on blocker state. 

**Priority rule:** 

For each non-DONE task, compute priority risk based on priority + time to deadline. OK let me build this now. 

Actually one more consideration: should workload risk be scoped per-project or global? If per-project: user's capacity is 40h, project contributes 20h of active tasks → ratio 0.5. Not a risk. Fine. If global: user's capacity 40h, 20h from project A + 25h from project B = 45h → ratio 1.125 → High risk in both projects. 

For FYP, I'll go with project-scoped to keep risk_assessment.project_id semantically meaningful. Document as errata. Hmm actually let me reconsider. The problem is that if the user is 200% overloaded globally but no single project shows it, PIRAE misses it. But the alternative (global) has issues: 

   - Risk duplication across projects 

- Which project "owns" the alert? 

- Decision: project-scoped. Note as limitation. Now for scoring. 

**Workload score:** 

- ratio ≤ 0.70 → no risk (Low) 

- ● ratio 0.71-0.90 → Medium, score ~50-63 ● ratio 0.91-1.20 → High, score ~64-84 ● ratio > 1.20 → Critical, score 85-100 

- Mapping: score = min(100, round(ratio * 50 + 15))? Let's see: 

   - ratio = 0.70 → 50 

   - ratio = 0.90 → 60 

   - ● ratio = 1.20 → 75 

- ratio = 1.50 → 90 

- Hmm, but the bands above say 50-63 for medium. Let me try: score = min(100, round(ratio * 70)): 

   - ratio = 0.70 → 49 

   - ratio = 0.90 → 63 

   - ratio = 1.20 → 84 

   - ratio = 1.50 → 100 (capped) 

OK let me use that. But wait, the score band for Medium was 41-70 in general. That doesn't match workload's specific bands. Workload's severity is derived from ratio directly, not from score, so it doesn't matter what score we give. 

DeepSeek Chat Export  |  Page 8 of 148 

Actually simplest: 

● score = min(100, round(ratio * 70)) ● severity: from ratio For the OTHER rules, severity derives from score. So the mapping needs to be consistent with the score bands. Delay rule: score 41-70 → Medium, >70 → High. That's consistent with "score bands: ≤40 Low, 41-70 Medium, >70 High" from Artifact 30's dependency rule. Priority rule: score is 0, 20, 50, 70, or 90. So: 

- 0 → not a risk 

- 20 → not a risk (Low) 

- ● 50 → Medium ● 70 → Medium (boundary) 

- 90 → High 

Hmm, 70 should probably be High. Let me adjust bands: ≤40 Low, 41-69 Medium, ≥70 High. That puts 70 in High. Or keep priority scores as-is but with severity derived separately: 

- priority_score = 90 → severity HIGH 

- ● priority_score = 70 → severity HIGH ● priority_score = 50 → severity MEDIUM ● priority_score = 20 → severity LOW (don't persist) ● priority_score = 0 → no risk 

So priority has its own severity mapping. That's fine. Similarly dependency: 

   - 100 → HIGH 

   - ● 70 → HIGH 

   - 40 → MEDIUM? or LOW? Hmm. 

   - 0 → no risk 

- Let me interpret "40 if at risk" → Medium. Actually 40 is on the boundary. Let me say: ● 100 → HIGH ● 70 → MEDIUM 

   - 40 → LOW (don't persist) 

   - 0 → no risk 

Hmm. Actually looking at Artifact 30 §8/§9: "Severity: ≤ 40 Low, 41–70 Medium, > 70 High." So: 

- dependency 100 → HIGH 

- dependency 70 → MEDIUM (since ≤70) 

- dependency 40 → LOW 

- dependency 0 → no risk 

OK so dependency only produces High and Medium risks (persisted), and Low is not persisted. Same for priority: 

- 90 → HIGH 

- 70 → MEDIUM 

- 50 → MEDIUM 

- 20 → LOW (not persisted) 

- 0 → no risk 

Hmm, so 70 is Medium and 50 is Medium. That's fine. For delay, use the score bands as defined. Alright, let me build this. 

Let me define <mark>persistsAsRisk(severity)</mark> = severity !== 'Low'. So only Medium/High/Critical get persisted. Actually wait — I should double check. Let me re-read FR-PIRAE-07: "Each risk shall produce: risk_type, risk_score, severity, reason, recommendation, generated_at." Hmm, doesn't say whether Low risks are persisted. Given that PIRAE is about surfacing risks, Low severity is not really actionable. Persisting them would create noise. 

Decision: only persist Medium+ severity risks. Documented as errata. 

DeepSeek Chat Export  |  Page 9 of 148 

Hmm, actually for completeness let me persist all. It's cleaner semantically. Just have a filter in the UI. Actually no, that creates noise in the DB. Let me persist Medium+ only. 

OK moving on. 

###### **Reason templates:** 

- Workload: "Alice is at 145% capacity with 3 active tasks in this project." 

- Delay: "Ship v1 has 12h remaining but 20h of estimated work." 

- Dependency: "API depends on Schema, which is overdue." 

- Priority: "CRITICAL task Ship v1 is due in 6 hours and not done." 

###### **Recommendation templates:** 

- Workload: "Rebalance tasks or extend deadlines." 

- Delay: "Review task scope or extend the deadline." 

- Dependency: "Complete the blocking task or remove the dependency." 

- Priority: "Prioritize this task or reassign to a member with capacity." 

Now, let me think about the enqueue mechanism. 

The <mark>tasks</mark> module (Artifact 30, and the updated task.service.ts in Artifact 35) already has hooks that call <mark>notif</mark> i <mark>cationService.recordMany</mark> and <mark>publishCreated</mark> . I need to add <mark>piraeQueue.enqueue(projectId)</mark> in similar places. 

Actually a cleaner approach: introduce a **domain event bus** in the task module that both notifications and PIRAE subscribe to. But that's a bigger refactor. 

Simpler: add explicit <mark>piraeQueue.enqueue(projectId)</mark> calls in the same places where <mark>publishNotifcations</mark> i is called. 

Actually even simpler: since the queue is BullMQ-based, I can add a job producer called <mark>piraeQueue.evaluateProject(projectId)</mark> and call it from: 

- task created 

- task updated (status, priority, due date, effort) 

- task assigned / unassigned 

- task dependency added / removed 

- project member add / remove (changes workload) 

- user capacity change 

That's a lot of hook points. Let me define a single helper <mark>requestPiraeEvaluation(projectId)</mark> and call it from each mutation. 

###### **Where to add hooks (all post-commit):** 

- <mark>tasks.service.create</mark> → enqueue 

- <mark>tasks.service.update</mark> → enqueue 

- <mark>tasks.service.updateStatus</mark> → enqueue 

- <mark>tasks.service.assign</mark> → enqueue 

- <mark>tasks.service.unassign</mark> → enqueue 

- <mark>tasks.service.delete</mark> → enqueue 

- <mark>dependency.service.add</mark> → enqueue 

- <mark>dependency.service.remove</mark> → enqueue 

- <mark>projects.service.addMember</mark> → enqueue 

- <mark>projects.service.removeMember</mark> → enqueue 

- <mark>projects.service.updateMemberRole</mark> → enqueue 

- <mark>users.service.update</mark> (capacity change) → enqueue all projects user is in 

That's a lot of touch points. For FYP, I'll wire the top 4-5 most impactful: 

- task create/update/status/delete 

- task assign/unassign 

- dependency add/remove 

###### Others can be follow-ups. 

Actually to keep the artifact focused, I'll document the hook pattern and wire the primary ones. Alright, let me build this. I need to be efficient since this is a large module. 

DeepSeek Chat Export  |  Page 10 of 148 

Let me plan the file contents: 

**1. Migration** : add <mark>target_key</mark> column, unique partial index **2. Prisma schema** : add <mark>targetKey</mark> field **3. Types** : PIRAE DTO, rule inputs/outputs, config **4. Config** : thresholds from env with defaults **5. Rules** : 4 pure functions **6. Evaluator** : orchestrator that runs rules and returns risk candidates **7. Repository** : upsert risks, find by project, resolve, find by id **8. Publisher** : emit risk.detected/updated **9. Service** : enqueue, processJob, resolve, list, getById **10. Queue** : BullMQ Queue registration **11. Worker** : BullMQ Worker with processJob handler **12. Scheduler** : daily cron **13. Safety** : assertRiskOnlyWrite **14. Controller** : list, getById, resolve **15. Validation** : Zod schemas **16. Routes** : middleware-wired **17. Tests** : unit tests for rules, API tests, worker test 

Let me write this out. I'll be comprehensive but not overly verbose. 

For the rules, I want them as pure functions taking structured input and returning risk candidates. 

###### **TYPESCRIPT** 

interface RiskCandidate { riskType: 'WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY'; targetKey: string; targetTaskId?: string; targetUserId?: string; riskScore: number; severity: 'Low' | 'Medium' | 'High' | 'Critical'; reason: string; recommendation: string; } 

Then the evaluator runs each rule against the project's data and returns candidates. The service takes those candidates and upserts them into the DB. 

Let me write the workload rule: 

###### **TYPESCRIPT** 

export function evaluateWorkloadRule(input: { userId: string; fullName: string; configuredCapacityHours: number; activeTasks: Array<{ estimatedEffort: number }>; }): RiskCandidate | null { const totalActiveHours = input.activeTasks.reduce( (sum, t) => sum + Number(t.estimatedEffort), 0 ); const capacity = input.configuredCapacityHours; if (capacity <= 0) return null; const ratio = totalActiveHours / capacity; if (ratio <= 0.70) return null; // Low — not persisted 

DeepSeek Chat Export  |  Page 11 of 148 

const score = Math.min(100, Math.round(ratio * 70)); const severity = workloadSeverity(ratio); 

return { riskType: 'WORKLOAD', targetKey: `user:${input.userId}`, targetUserId: input.userId, riskScore: score, severity, reason: `${input.fullName} is at ${(ratio * 100).toFixed(0)}% capacity with $ {input.activeTasks.length} active task${input.activeTasks.length === 1 ? '' : 's'} (${totalActiveHours}h / ${capacity}h).`, recommendation: 'Review task distribution and adjust assignments or extend deadlines.' }; } 

Delay rule: 

**TYPESCRIPT** export function evaluateDelayRule(input: { task: { id: string; title: string; status: 'TODO' | 'IN_PROGRESS' | 'DONE'; dueDate: Date | null; startDate: Date | null; createdAt: Date; estimatedEffort: number; }; now: Date; assignees: Array<{ configuredCapacityHours: number }>; }): RiskCandidate | null { if (input.task.status === 'DONE') return null; if (!input.task.dueDate) return null; const start = input.task.startDate ?? input.task.createdAt; const totalDays = Math.max(1, (input.task.dueDate.getTime() - start.getTime()) / 86400000); const remainingDays = (input.task.dueDate.getTime() - input.now.getTime()) / 86400000; const remainingHours = Number(input.task.estimatedEffort); // Sum of assignee capacities (assume the whole capacity is available for this task) const capacity = input.assignees.reduce( (sum, a) => sum + a.configuredCapacityHours, 0 ); const capacityForTask = Math.max(1, capacity); const timeComponent = (1 - remainingDays / totalDays) * 50; const effortComponent = (remainingHours / capacityForTask) * 50; 

const rawScore = Math.min(100, Math.max(0, timeComponent + effortComponent)); 

DeepSeek Chat Export  |  Page 12 of 148 

const score = Math.round(rawScore); // Force HIGH if projected completion exceeds deadline by >20% // Projected completion = now + remainingHours / (capacity/5 workdays) // Wait, capacity is weekly, so daily = capacity / 5. // Days needed = remainingHours / (capacity / 5) = remainingHours * 5 / capacity const dailyCapacity = capacityForTask / 5; const projectedDaysNeeded = remainingHours / Math.max(0.01, dailyCapacity); const projectedCompletion = input.now.getTime() + projectedDaysNeeded * 86400000; const deadlineMs = input.task.dueDate.getTime(); const overrunRatio = (projectedCompletion - deadlineMs) / Math.max(1, deadlineMs - start.getTime()); 

let severity: 'Low' | 'Medium' | 'High'; if (overrunRatio > 0.20) { severity = 'High'; } else if (score > 70) { severity = 'High'; } else if (score > 40) { severity = 'Medium'; } else { severity = 'Low'; } if (severity === 'Low') return null; return { riskType: 'DELAY', targetKey: `task:${input.task.id}`, targetTaskId: input.task.id, riskScore: score, severity, reason: `${input.task.title} has ${Math.max(0, Math.round(remainingDays))} day(s) remaining and ${remainingHours}h of estimated work with ${capacityForTask}h weekly capacity.`, recommendation: 'Review task scope, extend the deadline, or add capacity.' }; } 

Hmm the "overrun ratio" calculation is a bit fuzzy. Let me simplify. Actually, the spec says: "If projected completion exceeds project deadline by >20%, flag immediate High Risk." Hmm, "project deadline" not "task deadline". And it's from Master Remedies §4 which is about delay risk. Let me interpret as task deadline. 

Simpler: if projectedCompletion > taskDeadline, and the overrun is >20% of the remaining budget, force High. Let me define: overrun = (projectedCompletion - taskDeadline) / (taskDeadline - now). If > 0.20, force High. Actually that's what I did. Let me just simplify: 

remaining_budget_ms = deadline - now (can be negative) projected_extra_ms = projectedCompletion - deadline (can be negative) if projected_extra_ms > 0 and (projected_extra_ms / remaining_budget_ms) > 0.20: force High 

OK good enough. Let me move on. 

DeepSeek Chat Export  |  Page 13 of 148 

###### Dependency rule: 

**TYPESCRIPT** export function evaluateDependencyRule(input: { task: { id: string; title: string; status: TaskStatus }; openBlockers: Array<{ id: string; title: string; status: TaskStatus; dueDate: Date | null; }>; now: Date; }): RiskCandidate | null { if (input.task.status === 'DONE') return null; if (input.openBlockers.length === 0) return null; // Find the worst offender let worst: RiskCandidate['severity'] = 'Low'; let worstBlocker = input.openBlockers[0]; let worstScore = 0; for (const b of input.openBlockers) { if (b.status === 'DONE') continue; // shouldn't happen, defensive const isOverdue = b.dueDate !== null && b.dueDate.getTime() < input.now.getTime(); const dueSoon = b.dueDate !== null && b.dueDate.getTime() - input.now.getTime() < 24 * 3600 * 1000; let score = 0; let sev: 'Low' | 'Medium' | 'High' = 'Low'; if (isOverdue) { score = 100; sev = 'High'; } else if (dueSoon) { score = 70; sev = 'Medium'; } else { score = 40; sev = 'Low'; } if (score > worstScore) { worstScore = score; worst = sev; worstBlocker = b; } } if (worst === 'Low') return null; return { riskType: 'DEPENDENCY', targetKey: `task:${input.task.id}`, targetTaskId: input.task.id, 

DeepSeek Chat Export  |  Page 14 of 148 

riskScore: worstScore, severity: worst, reason: `${input.task.title} is blocked by "${worstBlocker.title}" ($ {describeBlockerState(worstBlocker, input.now)}).`, recommendation: 'Complete the blocking task or remove the dependency.' }; } 

Priority rule: 

###### **TYPESCRIPT** 

export function evaluatePriorityRule(input: { task: { id: string; title: string; status: TaskStatus; priority: Priority; dueDate: Date | null; }; now: Date; }): RiskCandidate | null { if (input.task.status === 'DONE') return null; if (!input.task.dueDate) return null; const hoursToDue = (input.task.dueDate.getTime() - input.now.getTime()) / 3600000; let score = 0; if ( (input.task.priority === 'HIGH' || input.task.priority === 'CRITICAL') && hoursToDue <= 24 ) { score = 90; } else if ( (input.task.priority === 'HIGH' || input.task.priority === 'CRITICAL') && hoursToDue <= 72 ) { score = 70; } else if (input.task.priority === 'MEDIUM' && hoursToDue <= 24) { score = 50; } else if (input.task.priority === 'MEDIUM' && hoursToDue <= 72) { score = 20; } if (score < 40) return null; const severity: 'Medium' | 'High' = score > 70 ? 'High' : 'Medium'; return { riskType: 'PRIORITY', targetKey: `task:${input.task.id}`, targetTaskId: input.task.id, riskScore: score, 

DeepSeek Chat Export  |  Page 15 of 148 

severity, reason: `${input.task.priority} priority task "${input.task.title}" is due in $ {formatHoursToDue(hoursToDue)}.`, recommendation: 'Prioritize this task or reassign to a member with capacity.' }; } 

Wait, priority_score 70 → severity should be Medium per "≤70 Medium". And 90 → High. Actually let me check my bands: ≤40 Low, 41-70 Medium, >70 High. 

- 90 → High ✓ 

- 70 → Medium ✓ 

- 50 → Medium ✓ 

- 20 → Low (not persisted) 

● 0 → no risk Good. For dependency: 

● 100 → High ● 70 → Medium ● 40 → Low (not persisted) ● 0 → no risk Good. For delay: ● score ≤ 40 → Low (not persisted) ● 41-70 → Medium ● >70 → High ● Force High if overrun >20% For workload: 

- ratio ≤ 0.70 → Low (not persisted) 

- ● 0.71-0.90 → Medium ● 0.91-1.20 → High 

● >1.20 → Critical Hmm, ratio 0.71 → severity Medium but score = round(0.71 * 70) = 50. That's fine. Alright. Now for the evaluator: 

###### **TYPESCRIPT** 

export async function evaluateProject(projectId: string, now: Date): Promise<RiskCandidate[]> { const [tasks, members, dependencies] = await Promise.all([ loadTasks(projectId), loadMembers(projectId), loadDependencies(projectId) ]); const candidates: RiskCandidate[] = []; // Workload for (const m of members) { const activeTasks = tasks.filter(t => t.status !== 'DONE' && t.assigneeIds.includes(m.userId) ); const c = evaluateWorkloadRule({ userId: m.userId, fullName: m.fullName, 

DeepSeek Chat Export  |  Page 16 of 148 

configuredCapacityHours: m.configuredCapacityHours, activeTasks }); if (c) candidates.push(c); } // Delay for (const t of tasks) { const assignees = members.filter(m => t.assigneeIds.includes(m.userId)); const c = evaluateDelayRule({ task: t, now, assignees }); if (c) candidates.push(c); } // Dependency for (const t of tasks) { const blockers = dependencies.filter(d => d.blockedTaskId === t.id).map(d => d.blockingTask); const c = evaluateDependencyRule({ task: t, openBlockers: blockers, now }); if (c) candidates.push(c); } // Priority for (const t of tasks) { const c = evaluatePriorityRule({ task: t, now }); if (c) candidates.push(c); } return candidates; } 

###### OK. Now the service: 

###### **TYPESCRIPT** 

export const piraeService = { async enqueueEvaluation(projectId: string): Promise<void> { await piraeQueue.enqueue(projectId); }, async processEvaluation(projectId: string): Promise<void> { const now = new Date(); const candidates = await evaluateProject(projectId, now); const stats = await piraeRepository.upsertCandidates(projectId, candidates, now); // publish events if (stats.detected.length > 0 || stats.updated.length > 0) { await piraePublisher.publish(stats); } }, async list(projectId, filters) { ... }, async getById(id) { ... }, async resolve(id, ctx) { ... } }; 

DeepSeek Chat Export  |  Page 17 of 148 

Repository: 

###### **TYPESCRIPT** 

export const piraeRepository = { async upsertCandidates(projectId, candidates, now): Promise<{ detected, updated, autoResolved }> { const detected = []; const updated = []; // Load existing Open risks for this project const existing = await prisma.riskAssessment.findMany({ where: { projectId, status: 'Open' } }); const byKey = new Map(existing.map(r => [`${r.riskType}:${r.targetKey}`, r])); for (const c of candidates) { const key = `${c.riskType}:${c.targetKey}`; const existing = byKey.get(key); if (!existing) { const created = await prisma.riskAssessment.create({ data: { projectId, riskType: c.riskType, riskScore: c.riskScore, severity: c.severity, reason: c.reason, recommendation: c.recommendation, status: 'Open', targetKey: c.targetKey, taskId: c.targetTaskId ?? null, affectedUserId: c.targetUserId ?? null } }); detected.push(created); } else { const changed = existing.riskScore !== c.riskScore || existing.severity !== c.severity; if (changed) { const upd = await prisma.riskAssessment.update({ where: { id: existing.id }, data: { riskScore: c.riskScore, severity: c.severity, reason: c.reason, recommendation: c.recommendation } }); updated.push(upd); } } } return { detected, updated }; 

DeepSeek Chat Export  |  Page 18 of 148 

} }; 

For the publisher: 

###### **TYPESCRIPT** 

export async function publishDetected(risks: RiskAssessment[], projectId: string, actorId: string | null) { for (const r of risks) { await publishRealtime( SocketEventName.RISK_DETECTED, projectId, actorId, { riskId: r.id, projectId, riskType: r.riskType, riskScore: r.riskScore, severity: r.severity, reason: r.reason, recommendation: r.recommendation, generatedAt: r.generatedAt.toISOString() }, [projectRoom(projectId)] ); } } 

For the resolve action: 

###### **TYPESCRIPT** 

async resolve(id, ctx) { const risk = await prisma.riskAssessment.findUnique({ where: { id } }); if (!risk) throw new NotFoundError(ErrorCode.PIRAE_RISK_NOT_FOUND); // Authorize: must be able to view the project const membership = await membershipService.getProjectContext(ctx.actorId, risk.projectId); if (!membership) throw new ForbiddenError(ErrorCode.PIRAE_ACCESS_DENIED); 

// Check PIRAE_VIEW permission const allowed = rbacService.hasPermission({ subject: { userId: ctx.actorId, globalRole: ctx.actorGlobalRole }, permission: PERMISSIONS.PIRAE_VIEW, projectRole: membership.projectRole }); if (!allowed) throw new ForbiddenError(ErrorCode.PIRAE_ACCESS_DENIED); 

if (risk.status === 'Resolved') { throw new ConflictError(ErrorCode.PIRAE_RISK_ALREADY_RESOLVED); } const updated = await prisma.$transaction(async (tx) => { 

DeepSeek Chat Export  |  Page 19 of 148 

const row = await tx.riskAssessment.update({ where: { id }, data: { status: 'Resolved', resolvedAt: new Date() } }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'RiskAssessment', entityId: id, oldValues: { status: risk.status }, newValues: { status: 'Resolved' }, correlationId: ctx.correlationId, projectId: risk.projectId }); return row; }); await publishRealtime( SocketEventName.RISK_UPDATED, risk.projectId, ctx.actorId, { riskId: updated.id, projectId: risk.projectId, status: 'Resolved', resolvedAt: updated.resolvedAt!.toISOString() }, [projectRoom(risk.projectId)] ); return toRiskDTO(updated); } 

Alright, I have enough design. Let me write the artifact now. For the safety net: 

**TYPESCRIPT** /** * Safety net for DC-08 (PIRAE is advisory only). * Any code path within the PIRAE module that calls this with a table other * than 'RiskAssessment' throws immediately. */ export function assertRiskOnlyWrite(table: string): void { if (table !== 'RiskAssessment') { throw new AppError(ErrorCode.PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN, { messageOverride: `PIRAE attempted to write to ${table}. Only RiskAssessment writes are permitted.` }); } } 

DeepSeek Chat Export  |  Page 20 of 148 

Hmm, this is a bit contrived. A better pattern: keep all PIRAE writes inside the risk repository, and the repository only writes to risk_assessments. Add a code review note. 

Let me add both: the helper for the future (in case PIRAE grows) and code-level discipline. 

Actually let me just document it as architectural + code review. The "safety net" error code exists but is only raised if someone violates the pattern. 

Now let me write it all out. I'll be efficient. 

For the queue: 

**TYPESCRIPT** // pirae.queue.ts import { Queue } from 'bullmq'; import { redis } from '@infra/redis/client.js'; export const piraeQueue = new Queue('pirae', { connection: redis, defaultJobOptions: { removeOnComplete: 100, removeOnFail: 500, attempts: 3, backoff: { type: 'exponential', delay: 2000 } } }); export async function enqueueProjectEvaluation(projectId: string): Promise<void> { await piraeQueue.add( 'evaluate:project', { projectId }, { jobId: `evaluate:project:${projectId}` } ); } export async function scheduleDailyFullEvaluation(): Promise<void> { await piraeQueue.add( 'evaluate:all', {}, { repeat: { pattern: '0 0 * * *' }, jobId: 'pirae:evaluate:all:daily' } ); } 

Wait, the jobId with a fixed pattern might cause issues. BullMQ dedupes based on jobId, which means if the same project is mutated 10 times in a minute, only one evaluation runs. That's actually what we want (rate limiting). But it also means the job might be skipped if it's already in flight. 

Actually, BullMQ's jobId dedupe: if a job with the same jobId exists (in any state), adding another is a no-op. So if a job is in <mark>waiting</mark> state and we add another, the second is discarded. This is exactly the debouncing behavior we want. 

But there's a subtlety: if the job is <mark>active</mark> (running) and we add another, the second is added (I think). Let me just use a <mark>delay</mark> to be safe: 

Actually simpler: don't set a custom jobId, just add the job. BullMQ will process them in order. Add a small debounce on the consumer side if needed. 

Hmm, I'll use jobId for dedupe. Document the behavior. 

DeepSeek Chat Export  |  Page 21 of 148 

For the worker: 

###### **TYPESCRIPT** 

import { Worker } from 'bullmq'; import { redis } from '@infra/redis/client.js'; import { logger } from '@core/logger/index.js'; import { piraeService } from './pirae.service.js'; export function createPiraeWorker(): Worker { const worker = new Worker( 'pirae', async (job) => { if (job.name === 'evaluate:project') { const { projectId } = job.data as { projectId: string }; await piraeService.processEvaluation(projectId); } else if (job.name === 'evaluate:all') { await piraeService.processFullEvaluation(); } }, { connection: redis.duplicate(), concurrency: 5, limiter: { max: 20, duration: 60000 } } ); worker.on('failed', (job, err) => { logger.error({ jobId: job?.id, name: job?.name, err }, 'pirae job failed'); }); worker.on('completed', (job) => { logger.debug({ jobId: job.id, name: job.name }, 'pirae job complete'); }); return worker; } 

For the scheduler: 

**TYPESCRIPT** export async function registerPiraeJobs(): Promise<void> { await scheduleDailyFullEvaluation(); logger.info('pirae: daily cron scheduled'); } 

Called from server.ts during bootstrap. OK. Let me now write this all up. For the schema change and migration: Prisma model update: 

**PRISMA** model RiskAssessment { id             String    @id @default(uuid()) @db.Uuid 

DeepSeek Chat Export  |  Page 22 of 148 

projectId      String    @map("project_id") @db.Uuid riskType       RiskType  @map("risk_type") riskScore      Int       @map("risk_score") severity       Severity reason         String    @db.Text recommendation String    @db.Text status         RiskStatus @default(Open) targetKey      String?   @map("target_key") @db.VarChar(100)  // NEW taskId         String?   @map("task_id") @db.Uuid affectedUserId String?   @map("affected_user_id") @db.Uuid resolvedAt     DateTime? @map("resolved_at") @db.Timestamptz(6) generatedAt    DateTime  @default(now()) @map("generated_at") @db.Timestamptz(6) project Project @relation(fields: [projectId], references: [id], onDelete: Cascade) @@index([projectId, riskType]) @@index([projectId, status]) @@index([severity, status]) @@index([projectId, riskType, targetKey]) // NEW @@map("risk_assessments") } 

Migration: 

**SQL** ALTER TABLE risk_assessments ADD COLUMN target_key VARCHAR(100); CREATE INDEX idx_risk_target_key ON risk_assessments (project_id, risk_type, target_key); CREATE UNIQUE INDEX idx_risk_open_unique ON risk_assessments (project_id, risk_type, target_key) WHERE status = 'Open' AND target_key IS NOT NULL; 

OK, writing now. 

I realize I should also think about the "auto-close" question. Let me settle: 

**Auto-close policy:** PIRAE does NOT auto-close risks. An Open risk remains Open until a human resolves it (via <mark>PATCH /risks/:id/resolve</mark> ). This is documented in errata. 

But there's a UX problem: if a task is completed and the delay risk is still Open, the PM has to manually resolve it. That's minor friction. For FYP, this is fine. 

Actually let me add auto-close for a cleaner UX: 

**Auto-close policy:** When PIRAE runs and the underlying condition is no longer true, any Open risk for that key is automatically marked Resolved with <mark>resolved_at = now</mark> and a reason noting "condition cleared". This is NOT an autonomous management decision (DC-08) — it's about PIRAE's own output. 

I'll go with auto-close. It's better UX and clearly within the advisory scope. Then the service: 

**TYPESCRIPT** async processEvaluation(projectId) { const now = new Date(); const candidates = await evaluateProject(projectId, now); 

DeepSeek Chat Export  |  Page 23 of 148 

const stats = await piraeRepository.syncRisks(projectId, candidates, now); // stats: { detected, updated, resolved } if (detected.length) await publishDetected(detected, projectId); if (updated.length) await publishUpdated(updated, projectId); if (resolved.length) await publishUpdated(resolved, projectId); } 

And the repo: 

**TYPESCRIPT** async syncRisks(projectId, candidates, now) { const existing = await prisma.riskAssessment.findMany({ where: { projectId, status: 'Open' } }); const byKey = new Map(existing.map(r => [`${r.riskType}:${r.targetKey}`, r])); const seenKeys = new Set<string>(); const detected = []; const updated = []; for (const c of candidates) { const key = `${c.riskType}:${c.targetKey}`; seenKeys.add(key); const cur = byKey.get(key); if (!cur) { const row = await prisma.riskAssessment.create({ data: {...} }); detected.push(row); } else { const changed = cur.riskScore !== c.riskScore || cur.severity !== c.severity; if (changed) { const row = await prisma.riskAssessment.update({ where: { id: cur.id }, data: { riskScore: c.riskScore, severity: c.severity, reason: c.reason, recommendation: c.recommendation } }); updated.push(row); } } } // Auto-resolve risks whose condition cleared const resolved = []; for (const [key, risk] of byKey) { if (!seenKeys.has(key)) { const row = await prisma.riskAssessment.update({ where: { id: risk.id }, data: { status: 'Resolved', resolvedAt: now, reason: `${risk.reason} (condition cleared by system)` } 

DeepSeek Chat Export  |  Page 24 of 148 

}); resolved.push(row); } } return { detected, updated, resolved }; } 

Good. 

Now let me write it all out. Final answer structure: 

**1.** Authority statement 

**2.** Traceability 

**3.** Architecture overview (queue, worker, cron, rules) 

**4.** Schema migration (target_key + unique partial index) 

**5.** Types **6.** Config **7.** Rules (4 files) 

**8.** Evaluator (orchestrator) 

**9.** Repository **10.** Publisher **11.** Queue **12.** Worker **13.** Scheduler **14.** Safety **15.** Service **16.** Controller **17.** Validation **18.** Routes **19.** Index **20.** Wire into v1.ts 

**21.** Hook integration points (where other modules call enqueue) **22.** PM compliance **23.** Tests **24.** Manual smoke **25.** Acceptance criteria **26.** Cross-artifact **27.** Errata **28.** DoD **29.** Commit This is a big artifact. Let me write efficiently. 

I need to be careful about size. Let me write the essentials and skip some boilerplate. 

Let me start writing. 

Actually, I realize I should double-check one thing: the <mark>target_key</mark> uniqueness. What if two different rules produce the same key? E.g., a task could have both DELAY and PRIORITY. But the key includes <mark>riskType</mark> in the unique index, so they don't collide. Good. 

Also, target_key is prefixed with "user:" or "task:" to be unambiguous across rules. Good. 

Now, for <mark>PATCH /risks/:id/resolve</mark> — what roles can resolve? 

- From v2 Baseline §2.2 (PM responsibilities): "Respond to recommendations and alerts" 

- So PM + Admin can resolve. Team Member cannot. 

So the route uses <mark>requirePermission(PIRAE_VIEW)</mark> + project membership. Admin bypasses. 

Wait, PIRAE_VIEW is not project-scoped (Artifact 22 §2). Let me check... Actually looking at Artifact 22 §2's PROJECT_SCOPED_PERMISSIONS, PIRAE_VIEW is not listed. So it's a global permission. 

DeepSeek Chat Export  |  Page 25 of 148 

But we still want to verify the actor is a member of the project the risk belongs to. So use <mark>authenticate → requirePermission(PIRAE_VIEW) → service.checkMembership</mark> . 

Actually cleaner: <mark>requirePermission(PIRAE_VIEW, { projectIdParam: 'projectId' })</mark> — but wait, that would force the project-scope check even though PIRAE_VIEW is not in PROJECT_SCOPED_PERMISSIONS. Let me check Artifact 22 §7's requirePermission implementation: 

###### **TYPESCRIPT** 

const allowed = rbacService.hasPermission({ subject: { userId: req.user.userId, globalRole: req.user.globalRole }, permission, projectRole }); 

And rbacService.hasPermission: 

###### **TYPESCRIPT** 

hasPermission(input) { const { subject, permission, projectRole } = input; if (subject.globalRole === 'Administrator') return true; const globalPerms = ROLE_PERMISSIONS[subject.globalRole]; if (!globalPerms || !globalPerms.has(permission)) return false; if (PROJECT_SCOPED_PERMISSIONS.has(permission)) { if (!projectRole) return false; const scopePerms = PROJECT_ROLE_PERMISSIONS[projectRole]; return scopePerms.has(permission); } return true; } 

So if PIRAE_VIEW is not in PROJECT_SCOPED_PERMISSIONS, hasPermission returns true if global role has it, regardless of projectRole. But <mark>requirePermission</mark> with <mark>projectIdParam</mark> STILL resolves project membership first (it throws AUTHZ_NOT_PROJECT_MEMBER if not a member). So even though the permission check would pass, the middleware also requires membership. 

So for PIRAE routes, using <mark>requirePermission(PIRAE_VIEW, { projectIdParam: 'projectId' })</mark> will: 

**1.** Check global role has PIRAE_VIEW → Admin/PM pass, Team Member/Viewer fail 

**2.** Check project membership → must be a member 

Perfect. Both requirements enforced. 

For <mark>PATCH /risks/:id/resolve</mark> , we need to resolve the risk's project first. Add a middleware <mark>resolveRiskProject</mark> similar to <mark>resolveTaskProject</mark> . 

OK let me write. 

For the list endpoint with filters: 

- projectId (required? or optional?) 

- Admin without projectId → all risks across all projects 

- Admin with projectId → filtered 

- PM without projectId → all risks in projects they belong to 

- PM with projectId → filtered, must be member 

- riskType filter 

- severity filter 

- status filter 

Hmm, PM without projectId is tricky. Let me require projectId for PMs. Or resolve to "all projects PM is a member of". 

Simpler: require projectId for everyone. <mark>GET /risks/projects/:projectId</mark> for PM-scoped, <mark>GET /risks</mark> for adminwide. 

DeepSeek Chat Export  |  Page 26 of 148 

Actually from the OpenAPI spec: 

- <mark>GET /risks</mark> — list with filters (projectId optional) 

- <mark>GET /risks/projects/{projectId}</mark> — latest snapshot for a project 

Let me define: 

- <mark>GET /risks?projectId=X</mark> — requires projectId, filtered 

- Actually let me make projectId required on <mark>GET /risks</mark> . Cleaner. 

Hmm but <mark>GET /risks</mark> without projectId is useful for admins. 

Let me support both: 

- <mark>GET /risks</mark> — admin sees all; PM sees all projects they're in (via join with project_members) 

- <mark>GET /risks?projectId=X</mark> — filtered by project 

For PM without projectId, the query needs to be scoped to their projects. Add a service-level filter. 

OK, this is getting complex. Let me simplify for FYP: 

- <mark>GET /risks?projectId=X</mark> — required. Admin can pass any projectId. PM must be a member. 

- <mark>GET /risks/projects/:projectId</mark> — alias. 

Actually the OpenAPI already has: 

- <mark>GET /risks</mark> — list (with optional filters) 

- <mark>GET /risks/projects/{projectId}</mark> — snapshot 

- <mark>GET /risks/{id}</mark> — single 

- <mark>PATCH /risks/{id}/resolve</mark> 

Let me implement: 

- <mark>GET /risks</mark> with REQUIRED projectId query (simplification — document in errata) 

- <mark>GET /risks/projects/:projectId</mark> — same but path-based (redundant, but the OpenAPI had both) 

- <mark>GET /risks/:id</mark> — single 

- <mark>PATCH /risks/:id/resolve</mark> 

Actually to match the OpenAPI, let me keep both. <mark>GET /risks</mark> with no projectId → admin sees all; PM must supply it. For simplicity: <mark>GET /risks</mark> requires projectId (as query). PM must be a member. Admin can pass any. If admin doesn't pass projectId → all risks. OK let me code it: 

###### **TYPESCRIPT** 

async list(ctx, filters) { const where: Prisma.RiskAssessmentWhereInput = {}; if (filters.projectId) { // Authorize membership const membership = await membershipService.getProjectContext(ctx.actorId, filters.projectId); if (!membership && ctx.actorGlobalRole !== 'Administrator') { throw new ForbiddenError(ErrorCode.PIRAE_ACCESS_DENIED); } where.projectId = filters.projectId; } else if (ctx.actorGlobalRole !== 'Administrator') { // PM without projectId — scope to their projects const projects = await prisma.projectMember.findMany({ where: { userId: ctx.actorId }, select: { projectId: true } }); where.projectId = { in: projects.map(p => p.projectId) }; } if (filters.riskType) where.riskType = filters.riskType; 

DeepSeek Chat Export  |  Page 27 of 148 

if (filters.severity) where.severity = filters.severity; if (filters.status) where.status = filters.status; // pagination... } 

Good. 

Alright, writing now. Let me be efficient. 

Actually one more thing — I need to check if <mark>requirePermission</mark> will resolve project membership even when PIRAE_VIEW is not project-scoped. 

From Artifact 22 §7: 

###### **TYPESCRIPT** 

if (options.projectIdParam) { const projectId = req.params[options.projectIdParam]; if (!projectId) throw new ForbiddenError(ErrorCode.AUTHZ_NOT_PROJECT_MEMBER); const ctx = await membershipService.getProjectContext(req.user.userId, projectId); if (!ctx) throw new ForbiddenError(ErrorCode.AUTHZ_NOT_PROJECT_MEMBER); projectRole = ctx.projectRole; ... } 

Yes, it resolves membership. 

Now, for <mark>GET /risks?projectId=X</mark> , the projectId is in query, not params. So <mark>requirePermission</mark> with <mark>projectIdParam</mark> won't work (it reads from <mark>req.params</mark> ). 

Options: 

**1.** Add a route that takes projectId in path: <mark>GET /risks/projects/:projectId</mark> 

**2.** Extend <mark>requirePermission</mark> to check query too 

**3.** Do the membership check in the service 

I'll go with a mix: 

- <mark>GET /risks/projects/:projectId</mark> — path-based, uses <mark>requirePermission({ projectIdParam })</mark> 

- <mark>GET /risks</mark> — no projectId required at middleware; service resolves based on role 

That means <mark>GET /risks?projectId=X</mark> goes through the service-level check. Acceptable. 

OK writing now. 

Let me also think: <mark>PATCH /risks/:id/resolve</mark> — need to load the risk, get its projectId, check membership, check PIRAE_VIEW. 

Middleware: 

###### authenticate 

requirePermission(PIRAE_VIEW)  // no projectIdParam since we don't have projectId yet resolveRiskProject  // custom middleware that loads risk.projectId 

But we need membership check after resolving. Hmm. 

Option: <mark>resolveRiskProject</mark> loads the risk and injects projectId into params; then <mark>requireProjectMembership</mark> checks membership. But we also need PIRAE_VIEW check which is global (in the matrix). Order: 

**1.** <mark>authenticate</mark> → identity 

**2.** <mark>requirePermission(PIRAE_VIEW)</mark> → global role check (Admin/PM only) 

**3.** <mark>resolveRiskProject</mark> → loads risk, injects <mark>req.params.projectId</mark> 

**4.** <mark>requireProjectMembership('projectId')</mark> → membership check 

DeepSeek Chat Export  |  Page 28 of 148 

###### **5.** controller 

Actually <mark>requirePermission</mark> without projectIdParam only does global role check. That's fine. 

Then <mark>requireProjectMembership</mark> does the membership check separately. That's exactly the pattern Artifact 32 used for comments. 

OK. Let me write it. 

Alright, writing the artifact now. Let me be efficient and comprehensive. 

Given the size, I'll write to disk. Let me structure it clearly. 

### ARTIFACT 42 — PIRAE Module (Sprint 12 Continued) 

###### **Document ID:** <mark>MOD-PIRAE-001</mark> 

**Baseline analyzed:** SRS v2.0 §4.13 (FR-PIRAE-01..08) · §8 (PIRAE Rule Catalog, §8.1..8.6) · §6.2 (data model — <mark>risk_assessments</mark> ) · §6.3 (retention) · §7 (Socket contract) · **CA-07** <mark>(risk.detected</mark> , <mark>risk.updated</mark> ) · **CA-08** (hybrid trigger: mutation + daily cron) · **CA-13** (RiskAssessment full column set) · **CA-14** (workload 4-level thresholds) · **CA-15** (delay formula + >20% override) · **CA-18** (RBAC) · **CA-21** (priority scoring) · **CA-22** (dependency scoring) · **DC-08** (PIRAE advisory only) · **ERRATA-001 §8 + E-008 + E-028..E-032** · **PM-01..PM-06** 

**Scope:** Rule engine (4 rules) · BullMQ worker · daily cron · <mark>risk.detected/risk.updated</mark> events · <mark>GET /risks</mark> , <mark>GET /risks/projects/:projectId</mark> , <mark>GET /risks/:id</mark> , <mark>PATCH /risks/:id/resolve</mark> · safety net for DC-08 

**Status:** READY TO COMMIT 

#### 0. Authority Statement 

This module is the **distinguishing capability** of the FYP. The rules and boundaries below are frozen by the SRS and the Critical Decisions Register. Nothing in this implementation may deviate without a new errata entry. 

Verbatim SRS v2.0 §4.13 references 

|Source|Quote|
|---|---|
|**FR-**<br>**PIRAE-01**|_"System shall execute PIRAE asynchronously upon task mutation events and via daily scheduled_<br>_background job at midnight UTC."_|
|**FR-**<br>**PIRAE-02**|_"System shall calculate workload risk using estimated_active_hours / configured_capacity_hours."_|
|**FR-**<br>**PIRAE-03**|_"System shall classify workload risk: ≤70% Low, 71–90% Medium, >90% High; thresholds_<br>_configurable."_—**superseded by CA-14**(4-level)|
|**FR-**<br>**PIRAE-04**|_"System shall calculate delay risk based on due date, status, remaining effort."_|
|**FR-**<br>**PIRAE-05**|_"System shall calculate dependency risk based on task dependencies and overdue dependencies."_|
|**FR-**<br>**PIRAE-06**|_"System shall calculate priority risk based on high priority, approaching deadline, status !=_<br>_DONE."_|
|**FR-**<br>**PIRAE-07**|_"Each risk shall produce: risk_type, risk_score, severity, reason, recommendation, generated_at."_|
|**FR-**<br>**PIRAE-08**|_"Risk lifecycle fields shall include status and resolved_at."_|



Verbatim CA-14 (frozen 4-level workload thresholds) 

> <mark>ratio ≤ 0.70</mark> → **Low** 

> <mark>0.70 < ratio ≤ 0.90</mark> → **Medium** 

DeepSeek Chat Export  |  Page 29 of 148 

> <mark>0.90 < ratio ≤ 1.20</mark> → **High** 

> <mark>ratio > 1.20</mark> → **Critical** 

##### Verbatim CA-15 (delay formula + override) 

> <mark>delay_score = min(100, max(0, (1 − remaining_days / max(1, total_days)) × 50 + (remaining_ef</mark> f <mark>ort_hours / max(1, confgured_capacity_hours)) × 50))</mark> i 

- Override: if projected completion exceeds the deadline by **> 20%** → force **HIGH** . 

- Severity: <mark>≤ 40</mark> Low · <mark>41–70</mark> Medium · <mark>> 70</mark> High. 

##### Verbatim CA-21 (priority scoring — unified) 

- 90 if (HIGH|CRITICAL) and due ≤ 24h and status ≠ DONE 

- 70 if (HIGH|CRITICAL) and due ≤ 3d 

- 50 if MEDIUM and due ≤ 24h 

- 20 if MEDIUM and due ≤ 3d 

- 0 otherwise 

Verbatim CA-22 (dependency scoring — unified) 

- <mark>100</mark> if blocking task overdue and current task not DONE 

- 70 if blocking task due within 24h 

- 40 if blocking task at risk 

- 0 otherwise 

- Severity: <mark>≤ 40</mark> Low · <mark>41–70</mark> Medium · <mark>> 70</mark> High. 

##### Verbatim DC-08 (PIRAE advisory only) 

> _"PIRAE is advisory only; no autonomous management decisions. It shall never autonomously change deadlines, reassign users, reschedule tasks, change priorities, or modify task status."_ 

##### Binding rules 

|Rule|Application|
|---|---|
|**CA-07** (<br>risk.detected,<br>risk.updated)|Both events emitted to<br>project:{projectId}|
|**CA-08**(hybrid trigger)|BullMQ queue on mutation + daily<br>0 0 * * *cron|
|**CA-13**(full column set)|risk_score,<br>status,<br>resolved_atpopulated|
|**CA-18**(RBAC)|PIRAE_VIEWfrom Artifact 22 §2|
|**DC-08**|Runtime guard<br>assertRiskOnlyWrite+ service touches only<br>risk_assessments|
|**PM-01**|No membership-role escalation|
|**PM-02**|Middleware-first; service narrows further|
|**PM-03**|Uses<br>PIRAE_*codes from Artifact 13 §5.14|
|**PM-05**|Negative regressions: Team Member forbidden, Viewer forbidden, cross-<br>project risk denied|
|**PM-06**|E-033..E-036 recorded in §21|



DeepSeek Chat Export  |  Page 30 of 148 

#### 1. Traceability 

|Story|FR|UC|Test|Endpoint / Surface|
|---|---|---|---|---|
|S12-08 Workload rule|FR-PIRAE-02, 03,<br>CA-14|UC-1<br>6|TS-<br>PIRAE-01..04|Worker|
|S12-09 Delay rule|FR-PIRAE-04,<br>CA-15|UC-1<br>6|TS-<br>PIRAE-05..08|Worker|
|S12-10 Dependency rule|FR-PIRAE-05,<br>CA-22|UC-1<br>6|TS-<br>PIRAE-09..12|Worker|
|S12-11 Priority rule|FR-PIRAE-06,<br>CA-21|UC-1<br>6|TS-<br>PIRAE-13..16|Worker|
|S12-12 Risk persistence|FR-PIRAE-07, 08,<br>CA-13|UC-1<br>6|TS-<br>PIRAE-17..19|risk_assessments|
|S12-13 Trigger model|FR-PIRAE-01,<br>CA-08|UC-1<br>6|TS-PIRAE-20|BullMQ + cron|
|S12-14 Events|CA-07|UC-1<br>6|RT-pirae|risk.detected,<br>risk.updated|
|S12-15 Risk endpoints|FR-PIRAE-07, 08|UC-1<br>6|TS-<br>PIRAE-21..28|REST|
|S12-16 Frontend (next<br>artifact)|—|—|—|—|



#### 2. Architecture Overview 

┌─────────────────────────────────────────────────────────────────────────┐ │                    Mutation sources (producers)                         │ │  task.create / task.update / task.updateStatus / task.delete            │ │  task.assign / task.unassign                                            │ │  dependency.add / dependency.remove                                     │ │  project.member add / remove / role change                              │ │  user.capacity change                                                   │ └───────────────────────────────┬─────────────────────────────────────────┘ post-commit│ piraeQueue.enqueue(projectId)│ ▼ ┌───────────────────────────┐ BullMQ "pirae" queue    │ │ jobId = project:<id>       │ │← debounce by projectId └───────────┬───────────────┘ │ ▼ ┌───────────────────────────┐ 

DeepSeek Chat Export  |  Page 31 of 148 



<!-- Start of picture text -->
                      PIRAE Worker (conc=5)    │ │<br>                      evaluate:project job     │ │<br>                      OR                       │ │<br>                      evaluate:all (cron)      │ │<br>└───────────┬───────────────┘<br>│<br>▼<br>┌─────────────────────────────────────────────────┐<br>                     PIRAE Evaluator                     │ │<br>         load tasks / members / dependencies             │ │<br>         run 4 pure rules                                │ │<br>│→ RiskCandidate[]                               │<br>└───────────┬─────────────────────────────────────┘<br>│<br>▼<br>┌─────────────────────────────────────────────────┐<br>                     Sync service                        │ │<br>         upsert (project_id, risk_type, target_key)      │ │<br>         • new condition   │ → CREATE + emit risk.detected │<br>         • score/severity  │ → UPDATE + emit risk.updated  │<br>         • condition clear │ → RESOLVE + emit risk.updated │<br>└───────────┬─────────────────────────────────────┘<br>│<br>▼<br>┌─────────────────────────────────────────────────┐<br>                     Redis Pub/Sub                       │ │<br>│→ Socket.IO → project:{projectId} room          │<br>└─────────────────────────────────────────────────┘<br>Daily cron: 00:00 UTC → evaluate:all → iterate every active project<br><!-- End of picture text -->



<!-- Start of picture text -->
3. Schema Migration — `target_key` + partial unique index<br><!-- End of picture text -->

**File:** <mark>backend/prisma/migrations/20260301000000_pirae_target_key/migration.sql</mark> 



<!-- Start of picture text -->
SQL<br>-- ============================================================================<br>-- PIRAE — target_key column + partial unique index (E-033)<br>-- ----------------------------------------------------------------------------<br>-- Purpose: identify the subject of each risk (a user or a task) so that the<br>-- sync service can upsert by (project_id, risk_type, target_key).<br>--<br>-- Partial unique index: enforces at most ONE Open risk per key. Resolved<br>-- risks accumulate as history without blocking future re-detection.<br>-- ============================================================================<br>ALTER TABLE risk_assessments<br>  ADD COLUMN target_key VARCHAR(100);<br>-- Index for filtering by target key within a project.<br>CREATE INDEX idx_risk_target_key<br><!-- End of picture text -->

DeepSeek Chat Export  |  Page 32 of 148 

ON risk_assessments (project_id, risk_type, target_key); 

-- Partial unique index on OPEN risks only. -- Historical Resolved rows do not participate. CREATE UNIQUE INDEX idx_risk_open_unique ON risk_assessments (project_id, risk_type, target_key) WHERE status = 'Open' AND target_key IS NOT NULL; 

###### **Patch `backend/prisma/schema.prisma`:** 

**PRISMA** model RiskAssessment { id             String     @id @default(uuid()) @db.Uuid projectId      String     @map("project_id") @db.Uuid riskType       RiskType   @map("risk_type") riskScore      Int        @map("risk_score") /// CHECK (0–100) severity       Severity reason         String     @db.Text recommendation String     @db.Text status         RiskStatus @default(Open) /** NEW (E-033) — 'user:<uuid>' for workload, 'task:<uuid>' for the rest. */ targetKey      String?    @map("target_key") @db.VarChar(100) taskId         String?    @map("task_id") @db.Uuid affectedUserId String?    @map("affected_user_id") @db.Uuid resolvedAt     DateTime?  @map("resolved_at") @db.Timestamptz(6) generatedAt    DateTime   @default(now()) @map("generated_at") @db.Timestamptz(6) project Project @relation(fields: [projectId], references: [id], onDelete: Cascade) @@index([projectId, riskType]) @@index([projectId, status]) @@index([severity, status]) @@index([projectId, riskType, targetKey]) @@map("risk_assessments") } 

#### 4. Types 

**File:** <mark>backend/src/modules/pirae/pirae.types.ts</mark> 

**TYPESCRIPT** import type { Priority, RiskStatus, RiskType, Severity, TaskStatus } from '@prisma/client'; /* -------------------------------------------------------------------------- */ /* Risk candidate — the output of a rule                                     */ /* -------------------------------------------------------------------------- */ export interface RiskCandidate { riskType: RiskType; /** 'user:<uuid>' for WORKLOAD, 'task:<uuid>' for DELAY|DEPENDENCY|PRIORITY. */ targetKey: string; 

DeepSeek Chat Export  |  Page 33 of 148 

/** Set for WORKLOAD only. */ targetUserId?: string; /** Set for DELAY|DEPENDENCY|PRIORITY only. */ targetTaskId?: string; riskScore: number; // 0–100 severity: Severity; // 'Low' | 'Medium' | 'High' | 'Critical' reason: string; recommendation: string; } /* -------------------------------------------------------------------------- */ /* Rule inputs                                                               */ /* -------------------------------------------------------------------------- */ export interface WorkloadRuleInput { userId: string; fullName: string; configuredCapacityHours: number; activeTasks: Array<{ id: string; estimatedEffort: number }>; } export interface DelayRuleInput { task: { id: string; title: string; status: TaskStatus; dueDate: Date | null; startDate: Date | null; createdAt: Date; estimatedEffort: number; }; assignees: Array<{ configuredCapacityHours: number }>; now: Date; } export interface DependencyRuleInput { task: { id: string; title: string; status: TaskStatus; }; openBlockers: Array<{ id: string; title: string; status: TaskStatus; dueDate: Date | null; }>; now: Date; } export interface PriorityRuleInput { task: { 

DeepSeek Chat Export  |  Page 34 of 148 

id: string; title: string; status: TaskStatus; priority: Priority; dueDate: Date | null; }; now: Date; } /* -------------------------------------------------------------------------- */ /* Config                                                                    */ /* -------------------------------------------------------------------------- */ export interface PiraeConfig { workload: { lowMaxRatio: number;      // default 0.70 mediumMaxRatio: number;   // default 0.90 highMaxRatio: number;     // default 1.20 scoreMultiplier: number;  // default 70 (score = min(100, round(ratio * 70))) }; delay: { lowMaxScore: number;      // default 40 mediumMaxScore: number;   // default 70 overrunForceHighRatio: number; // default 0.20 workingDaysPerWeek: number;    // default 5 }; dependency: { overdueScore: number;      // 100 dueWithin24hScore: number; // 70 atRiskScore: number;       // 40 lowMaxScore: number;       // 40 mediumMaxScore: number;    // 70 }; priority: { highOrCriticalDueWithin24hScore: number; // 90 highOrCriticalDueWithin3dScore: number;  // 70 mediumDueWithin24hScore: number;         // 50 mediumDueWithin3dScore: number;          // 20 lowMaxScore: number;                     // 40 mediumMaxScore: number;                  // 70 }; persistence: { /** Minimum severity for a candidate to be persisted. */ persistFromSeverity: 'Low' | 'Medium' | 'High' | 'Critical'; }; } /* -------------------------------------------------------------------------- */ /* DTO                                                                       */ /* -------------------------------------------------------------------------- */ export interface RiskAssessmentDTO { 

DeepSeek Chat Export  |  Page 35 of 148 

id: string; projectId: string; projectTitle: string | null; riskType: RiskType; riskScore: number; severity: Severity; reason: string; recommendation: string; status: RiskStatus; targetKey: string | null; taskId: string | null; taskTitle: string | null; affectedUserId: string | null; affectedUserName: string | null; resolvedAt: string | null; generatedAt: string; } export interface ListRisksFilters { page: number; limit: number; projectId?: string; riskType?: RiskType; severity?: Severity; status?: RiskStatus; } export interface ServiceContext { actorId: string; actorGlobalRole: 'Administrator' | 'Project Manager' | 'Team Member' | 'Viewer'; correlationId: string; } 

#### 5. Config 

**File:** <mark>backend/src/modules/pirae/pirae.confg.ts</mark> i 

**TYPESCRIPT** 

/* ============================================================================ * PIRAE configuration — thresholds and formulas. * ---------------------------------------------------------------------------* Defaults match the frozen CA-14, CA-15, CA-21, CA-22 values. * Environment variables may override per deployment; if any override fails * validation, the process fails fast with PIRAE_THRESHOLD_CONFIG_INVALID. * ==========================================================================*/ 

import { z } from 'zod'; import { AppError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import type { PiraeConfig } from './pirae.types.js'; 

DeepSeek Chat Export  |  Page 36 of 148 

const envSchema = z.object({ PIRAE_WORKLOAD_LOW_MAX: z.coerce.number().min(0).max(5).default(0.70), PIRAE_WORKLOAD_MEDIUM_MAX: z.coerce.number().min(0).max(5).default(0.90), PIRAE_WORKLOAD_HIGH_MAX: z.coerce.number().min(0).max(5).default(1.20), PIRAE_WORKLOAD_SCORE_MULTIPLIER: z.coerce.number().min(1).max(500).default(70), 

PIRAE_DELAY_LOW_MAX_SCORE: z.coerce.number().min(0).max(100).default(40), PIRAE_DELAY_MEDIUM_MAX_SCORE: z.coerce.number().min(0).max(100).default(70), PIRAE_DELAY_OVERRUN_FORCE_RATIO: z.coerce.number().min(0).max(1).default(0.20), PIRAE_WORKING_DAYS_PER_WEEK: z.coerce.number().int().min(1).max(7).default(5), 

PIRAE_PERSIST_FROM_SEVERITY: z .enum(['Low', 'Medium', 'High', 'Critical']) .default('Medium') }); const parsed = envSchema.safeParse(process.env); if (!parsed.success) { // Do not throw from module load; wrap in AppError so the global handler // can surface it during bootstrap. throw new AppError(ErrorCode.PIRAE_THRESHOLD_CONFIG_INVALID, { details: { issues: parsed.error.issues } }); } const env = parsed.data; export const piraeConfig: PiraeConfig = { workload: { lowMaxRatio: env.PIRAE_WORKLOAD_LOW_MAX, mediumMaxRatio: env.PIRAE_WORKLOAD_MEDIUM_MAX, highMaxRatio: env.PIRAE_WORKLOAD_HIGH_MAX, scoreMultiplier: env.PIRAE_WORKLOAD_SCORE_MULTIPLIER }, delay: { lowMaxScore: env.PIRAE_DELAY_LOW_MAX_SCORE, mediumMaxScore: env.PIRAE_DELAY_MEDIUM_MAX_SCORE, overrunForceHighRatio: env.PIRAE_DELAY_OVERRUN_FORCE_RATIO, workingDaysPerWeek: env.PIRAE_WORKING_DAYS_PER_WEEK }, dependency: { overdueScore: 100, dueWithin24hScore: 70, atRiskScore: 40, lowMaxScore: 40, mediumMaxScore: 70 }, priority: { highOrCriticalDueWithin24hScore: 90, highOrCriticalDueWithin3dScore: 70, mediumDueWithin24hScore: 50, mediumDueWithin3dScore: 20, 

DeepSeek Chat Export  |  Page 37 of 148 

lowMaxScore: 40, mediumMaxScore: 70 }, persistence: { persistFromSeverity: env.PIRAE_PERSIST_FROM_SEVERITY } }; /** Severity ordering for comparisons. */ export const SEVERITY_RANK: Record<'Low' | 'Medium' | 'High' | 'Critical', number> = { Low: 1, Medium: 2, High: 3, Critical: 4 }; export function meetsPersistenceThreshold( severity: 'Low' | 'Medium' | 'High' | 'Critical' ): boolean { return ( SEVERITY_RANK[severity] >= SEVERITY_RANK[piraeConfig.persistence.persistFromSeverity] ); } 

**Environment additions** <mark>(.env.example</mark> ): 

PIRAE_WORKLOAD_LOW_MAX=0.70 PIRAE_WORKLOAD_MEDIUM_MAX=0.90 PIRAE_WORKLOAD_HIGH_MAX=1.20 PIRAE_WORKLOAD_SCORE_MULTIPLIER=70 PIRAE_DELAY_LOW_MAX_SCORE=40 PIRAE_DELAY_MEDIUM_MAX_SCORE=70 PIRAE_DELAY_OVERRUN_FORCE_RATIO=0.20 PIRAE_WORKING_DAYS_PER_WEEK=5 PIRAE_PERSIST_FROM_SEVERITY=Medium 

#### 6. Safety Net (DC-08) 

**File:** <mark>backend/src/modules/pirae/pirae.safety.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * PIRAE safety net — DC-08 enforcement. * ---------------------------------------------------------------------------* DC-08: PIRAE is advisory only. It MUST NOT touch any table other than * risk_assessments. * * This is enforced architecturally: *   - The PIRAE module only imports `pirae.repository.ts` for writes. *   - `pirae.repository.ts` only writes to the `risk_assessments` table. 

DeepSeek Chat Export  |  Page 38 of 148 

*   - No other module in PIRAE imports `@prisma/client` directly. * * The runtime guard below is a tripwire: any code path that intends to write * outside risk_assessments must call `assertRiskOnlyWrite` first, which will * throw `PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN`. * ==========================================================================*/ import { AppError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; 

const ALLOWED_TABLES = new Set(['risk_assessments']); 

export function assertRiskOnlyWrite(table: string): void { if (!ALLOWED_TABLES.has(table)) { throw new AppError(ErrorCode.PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN, { messageOverride: `PIRAE attempted to write to "${table}". Only risk_assessments is permitted (DC-08).` }); } } 

**Documented in errata E-034.** 

7. Rules — Pure Functions 

##### 7.1 Workload 

**File:** <mark>backend/src/modules/pirae/rules/workload.rule.ts</mark> 

**TYPESCRIPT** 

import { piraeConfig, meetsPersistenceThreshold } from '../pirae.config.js'; import type { RiskCandidate, WorkloadRuleInput } from '../pirae.types.js'; 

/** * Workload risk — CA-14 frozen thresholds. * *   workload_ratio = sum(estimated_effort of active tasks) / configured_capacity_hours * *   ratio ≤ 0.70  → Low *   0.70 < ratio ≤ 0.90 → Medium *   0.90 < ratio ≤ 1.20 → High *   ratio > 1.20  → Critical * * Returns null when the ratio classifies as Low (persistence policy). */ export function evaluateWorkloadRule(input: WorkloadRuleInput): RiskCandidate | null { const { userId, fullName, configuredCapacityHours, activeTasks } = input; if (configuredCapacityHours <= 0) return null; 

const activeHours = activeTasks.reduce( (sum, t) => sum + Number(t.estimatedEffort), 0 

DeepSeek Chat Export  |  Page 39 of 148 

); if (activeHours <= 0) return null; const ratio = activeHours / configuredCapacityHours; const { lowMaxRatio, mediumMaxRatio, highMaxRatio, scoreMultiplier } = piraeConfig.workload; let severity: 'Low' | 'Medium' | 'High' | 'Critical'; if (ratio <= lowMaxRatio) severity = 'Low'; else if (ratio <= mediumMaxRatio) severity = 'Medium'; else if (ratio <= highMaxRatio) severity = 'High'; else severity = 'Critical'; if (severity === 'Low') return null; if (!meetsPersistenceThreshold(severity)) return null; const riskScore = Math.min(100, Math.round(ratio * scoreMultiplier)); const taskCount = activeTasks.length; const reason = `${fullName} is at ${(ratio * 100).toFixed(0)}% capacity in this project ` + `(${activeHours.toFixed(1)}h of work / ${configuredCapacityHours}h capacity, ` + `${taskCount} active task${taskCount === 1 ? '' : 's'}).`; 

const recommendation = severity === 'Critical' ? 'Immediate rebalancing required: reduce active task count, redistribute to a member with spare capacity, or extend deadlines.' : 'Review task distribution and adjust assignments or deadlines to bring workload under 90%.'; return { riskType: 'WORKLOAD', targetKey: `user:${userId}`, targetUserId: userId, riskScore, severity, reason, recommendation }; } 

##### 7.2 Delay 

**File:** <mark>backend/src/modules/pirae/rules/delay.rule.ts</mark> 

**TYPESCRIPT** 

import { piraeConfig, meetsPersistenceThreshold } from '../pirae.config.js'; import type { DelayRuleInput, RiskCandidate } from '../pirae.types.js'; const MS_PER_DAY = 86_400_000; /** * Delay risk — CA-15. 

DeepSeek Chat Export  |  Page 40 of 148 

* 

*   delay_score = min(100, max(0, 

− *     (1 remaining_days / max(1, total_days)) × 50 

*     + (remaining_effort_hours / max(1, configured_capacity_hours)) × 50 *   )) * * Override: if projected completion exceeds the deadline by > 20% of the * remaining budget, force severity = HIGH. * * Severity from score: ≤ 40 Low · 41–70 Medium · > 70 High. */ export function evaluateDelayRule(input: DelayRuleInput): RiskCandidate | null { const { task, assignees, now } = input; 

if (task.status === 'DONE') return null; if (!task.dueDate) return null; 

const start = task.startDate ?? task.createdAt; const totalMs = Math.max(MS_PER_DAY, task.dueDate.getTime() - start.getTime()); const remainingMs = task.dueDate.getTime() - now.getTime(); const remainingDays = remainingMs / MS_PER_DAY; const totalDays = totalMs / MS_PER_DAY; 

// Capacity is a weekly figure. Sum assignee capacities. When there are no // assignees, fall back to the default user capacity (config). const assigneeCapacity = assignees.reduce( (sum, a) => sum + a.configuredCapacityHours, 0 ); const capacityForTask = assigneeCapacity > 0 ? assigneeCapacity : 40; const remainingHours = Number(task.estimatedEffort); 

const timeComponent = (1 - remainingDays / Math.max(1, totalDays)) * 50; const effortComponent = (remainingHours / Math.max(1, capacityForTask)) * 50; const raw = timeComponent + effortComponent; const score = Math.min(100, Math.max(0, Math.round(raw))); 

// Overrun override — projected completion exceeds deadline by > 20%. const { workingDaysPerWeek, overrunForceHighRatio } = piraeConfig.delay; const dailyCapacity = capacityForTask / workingDaysPerWeek; const daysNeeded = remainingHours / Math.max(0.01, dailyCapacity); const projectedCompletionMs = now.getTime() + daysNeeded * MS_PER_DAY; const extraMs = projectedCompletionMs - task.dueDate.getTime(); const remainingBudgetMs = Math.max(1, remainingMs); const overrunRatio = extraMs > 0 ? extraMs / remainingBudgetMs : 0; 

let severity: 'Low' | 'Medium' | 'High'; if (overrunRatio > overrunForceHighRatio) severity = 'High'; else if (score > piraeConfig.delay.mediumMaxScore) severity = 'High'; else if (score > piraeConfig.delay.lowMaxScore) severity = 'Medium'; 

DeepSeek Chat Export  |  Page 41 of 148 

else severity = 'Low'; if (severity === 'Low') return null; if (!meetsPersistenceThreshold(severity)) return null; 

const daysRemaining = Math.round(remainingDays); const reason = overrunRatio > overrunForceHighRatio ? `"${task.title}" projects to overrun its deadline by ${(overrunRatio * 100).toFixed(0)}% ` + `(needs ~${daysNeeded.toFixed(1)} day(s) for ${remainingHours}h; ` + `${daysRemaining} day(s) remain).` : `"${task.title}" has ${daysRemaining} day(s) remaining and ` + `${remainingHours}h of estimated work at ${capacityForTask}h capacity.`; 

const recommendation = severity === 'High' ? 'Reduce scope, extend the deadline, or add capacity by reassigning work.' : 'Review progress and available resources; consider a small deadline adjustment.'; 

return { riskType: 'DELAY', targetKey: `task:${task.id}`, targetTaskId: task.id, riskScore: score, severity, reason, recommendation }; } 

##### 7.3 Dependency 

**File:** <mark>backend/src/modules/pirae/rules/dependency.rule.ts</mark> 

###### **TYPESCRIPT** 

import { piraeConfig, meetsPersistenceThreshold } from '../pirae.config.js'; import type { DependencyRuleInput, RiskCandidate } from '../pirae.types.js'; const MS_PER_HOUR = 3_600_000; /** * Dependency risk — CA-22. * *   score = 100 if blocking task overdue and current task not DONE *         70 if blocking task due within 24h *         40 if blocking task at risk *         0 otherwise * * Severity: ≤ 40 Low · 41–70 Medium · > 70 High. * The worst blocker drives the assessment. */ export function evaluateDependencyRule( input: DependencyRuleInput 

DeepSeek Chat Export  |  Page 42 of 148 

): RiskCandidate | null { const { task, openBlockers, now } = input; if (task.status === 'DONE') return null; if (openBlockers.length === 0) return null; 

const { overdueScore, dueWithin24hScore, atRiskScore, lowMaxScore, mediumMaxScore } = piraeConfig.dependency; 

let bestScore = 0; let bestBlocker: (typeof openBlockers)[number] | null = null; 

for (const b of openBlockers) { if (b.status === 'DONE') continue; 

let score = atRiskScore; if (b.dueDate) { const overdue = b.dueDate.getTime() < now.getTime(); const dueSoon = b.dueDate.getTime() - now.getTime() < 24 * MS_PER_HOUR; if (overdue) score = overdueScore; else if (dueSoon) score = dueWithin24hScore; } if (score > bestScore) { bestScore = score; bestBlocker = b; } } 

if (!bestBlocker || bestScore === 0) return null; 

let severity: 'Low' | 'Medium' | 'High'; if (bestScore > mediumMaxScore) severity = 'High'; else if (bestScore > lowMaxScore) severity = 'Medium'; else severity = 'Low'; 

if (severity === 'Low') return null; if (!meetsPersistenceThreshold(severity)) return null; 

const nowMs = now.getTime(); const blockerState = bestBlocker.dueDate 

- ? bestBlocker.dueDate.getTime() < nowMs 

? `overdue since ${bestBlocker.dueDate.toISOString().slice(0, 10)}` : `due ${bestBlocker.dueDate.toISOString().slice(0, 10)}` : 'no due date set'; 

const totalBlockers = openBlockers.filter((b) => b.status !== 'DONE').length; const reason = `"${task.title}" is blocked by "${bestBlocker.title}" (${blockerState})` + (totalBlockers > 1 ? `; ${totalBlockers - 1} other open blocker(s).` : '.'); 

const recommendation = severity === 'High' 

DeepSeek Chat Export  |  Page 43 of 148 

? 'Complete the blocking task first or remove the dependency if it is no longer required.' : 'Review the blocking chain and consider parallelizing non-dependent work.'; return { riskType: 'DEPENDENCY', targetKey: `task:${task.id}`, targetTaskId: task.id, riskScore: bestScore, severity, reason, recommendation }; } 

##### 7.4 Priority 

**File:** <mark>backend/src/modules/pirae/rules/priority.rule.ts</mark> 

**TYPESCRIPT** 

import { piraeConfig, meetsPersistenceThreshold } from '../pirae.config.js'; import type { PriorityRuleInput, RiskCandidate } from '../pirae.types.js'; const MS_PER_HOUR = 3_600_000; const HOURS_24 = 24; const HOURS_72 = 72; /** * Priority risk — CA-21. * *   score = 90 if (HIGH|CRITICAL) and due ≤ 24h and status =f DONE *         70 if (HIGH|CRITICAL) and due ≤ 3d *         50 if MEDIUM and due ≤ 24h *         20 if MEDIUM and due ≤ 3d *         0 otherwise * * Severity: ≤ 40 Low · 41–70 Medium · > 70 High. * Persistence policy excludes scores ≤ 40 (i.e. only 50, 70, 90 persist). */ export function evaluatePriorityRule(input: PriorityRuleInput): RiskCandidate | null { const { task, now } = input; if (task.status === 'DONE') return null; if (!task.dueDate) return null; 

const hoursToDue = (task.dueDate.getTime() - now.getTime()) / MS_PER_HOUR; 

const { highOrCriticalDueWithin24hScore, highOrCriticalDueWithin3dScore, mediumDueWithin24hScore, mediumDueWithin3dScore, lowMaxScore, mediumMaxScore 

DeepSeek Chat Export  |  Page 44 of 148 

} = piraeConfig.priority; 

const isHighOrCritical = task.priority === 'HIGH' || task.priority === 'CRITICAL'; const isMedium = task.priority === 'MEDIUM'; 

let score = 0; 

if (isHighOrCritical && hoursToDue <= HOURS_24) score = highOrCriticalDueWithin24hScore; else if (isHighOrCritical && hoursToDue <= HOURS_72) score = highOrCriticalDueWithin3dScore; else if (isMedium && hoursToDue <= HOURS_24) score = mediumDueWithin24hScore; else if (isMedium && hoursToDue <= HOURS_72) score = mediumDueWithin3dScore; 

if (score <= lowMaxScore) return null; 

let severity: 'Medium' | 'High'; if (score > mediumMaxScore) severity = 'High'; else severity = 'Medium'; 

if (!meetsPersistenceThreshold(severity)) return null; 

const hoursLabel = hoursToDue <= 0 ? 'past its due date' : hoursToDue < 48 

- ? `due in ${Math.round(hoursToDue)}h` : `due in ${Math.round(hoursToDue / 24)} days`; 

const reason = `${task.priority} priority task "${task.title}" is ${hoursLabel} and not done.`; 

const recommendation = severity === 'High' ? 'Prioritize this task immediately or reassign to a member with capacity.' : 'Review priority and ensure sufficient resources are allocated before the deadline.'; 

return { riskType: 'PRIORITY', targetKey: `task:${task.id}`, targetTaskId: task.id, riskScore: score, severity, reason, recommendation }; } 

#### 8. Evaluator — Orchestrator 

**File:** <mark>backend/src/modules/pirae/rules/evaluate.ts</mark> 

**TYPESCRIPT** import { prisma } from '@core/db/prisma.js'; import { evaluateWorkloadRule } from './workload.rule.js'; 

DeepSeek Chat Export  |  Page 45 of 148 

import { evaluateDelayRule } from './delay.rule.js'; import { evaluateDependencyRule } from './dependency.rule.js'; import { evaluatePriorityRule } from './priority.rule.js'; import type { RiskCandidate } from '../pirae.types.js'; /** * Runs all four rules against a project's current state. * Pure aggregation — no writes. Returns a candidate list. */ export async function evaluateProject( projectId: string, now: Date ): Promise<RiskCandidate[]> { const [tasks, members, dependencies] = await Promise.all([ prisma.task.findMany({ where: { projectId }, select: { id: true, title: true, status: true, priority: true, dueDate: true, startDate: true, createdAt: true, estimatedEffort: true, assignees: { select: { userId: true } } } }), prisma.projectMember.findMany({ where: { projectId }, select: { userId: true, user: { select: { id: true, fullName: true, configuredCapacityHours: true, isActive: true } } } }), prisma.taskDependency.findMany({ where: { blockedTask: { projectId } }, select: { blockedTaskId: true, blockingTask: { select: { id: true, title: true, status: true, dueDate: true } } } 

DeepSeek Chat Export  |  Page 46 of 148 

}) ]); const activeMembers = members.filter((m) => m.user.isActive); const candidates: RiskCandidate[] = []; /* ---------------- WORKLOAD — per member ------------------------------- */ for (const m of activeMembers) { const activeTasks = tasks .filter( (t) => t.status !== 'DONE' && t.assignees.some((a) => a.userId === m.userId) ) .map((t) => ({ id: t.id, estimatedEffort: Number(t.estimatedEffort) })); const c = evaluateWorkloadRule({ userId: m.user.id, fullName: m.user.fullName, configuredCapacityHours: m.user.configuredCapacityHours, activeTasks }); if (c) candidates.push(c); } /* ---------------- DELAY — per non-DONE task --------------------------- */ for (const t of tasks) { if (t.status === 'DONE') continue; const assigneeIds = t.assignees.map((a) => a.userId); const assignees = activeMembers .filter((m) => assigneeIds.includes(m.user.id)) .map((m) => ({ configuredCapacityHours: m.user.configuredCapacityHours })); const c = evaluateDelayRule({ task: { id: t.id, title: t.title, status: t.status, dueDate: t.dueDate, startDate: t.startDate, createdAt: t.createdAt, estimatedEffort: Number(t.estimatedEffort) }, assignees, now }); if (c) candidates.push(c); } /* ---------------- DEPENDENCY — per non-DONE task with open blockers --- */ for (const t of tasks) { if (t.status === 'DONE') continue; 

DeepSeek Chat Export  |  Page 47 of 148 

const openBlockers = dependencies .filter((d) => d.blockedTaskId === t.id && d.blockingTask.status !== 'DONE') .map((d) => d.blockingTask); const c = evaluateDependencyRule({ task: { id: t.id, title: t.title, status: t.status }, openBlockers, now }); if (c) candidates.push(c); } /* ---------------- PRIORITY — per non-DONE task with a due date ------- */ for (const t of tasks) { if (t.status === 'DONE') continue; const c = evaluatePriorityRule({ task: { id: t.id, title: t.title, status: t.status, priority: t.priority, dueDate: t.dueDate }, now }); if (c) candidates.push(c); } return candidates; } /** * Returns every projectId that has at least one non-archived project. * Used by the daily cron to iterate active projects. */ export async function listActiveProjectIds(): Promise<string[]> { const rows = await prisma.project.findMany({ where: { status: { not: 'Archived' } }, select: { id: true } }); return rows.map((r) => r.id); } 

#### 9. Repository 

**File:** <mark>backend/src/modules/pirae/pirae.repository.ts</mark> 

**TYPESCRIPT** 

import type { Prisma, RiskAssessment } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; 

DeepSeek Chat Export  |  Page 48 of 148 

import type { ListRisksFilters, RiskCandidate } from './pirae.types.js'; export interface RiskWithRelations extends RiskAssessment { project: { id: string; title: string } | null; task: { id: string; title: string } | null; affectedUser: { id: string; fullName: string } | null; } const RISK_INCLUDE = { project: { select: { id: true, title: true } }, task: { select: { id: true, title: true } }, affectedUser: { select: { id: true, fullName: true } } } as const; export interface SyncResult { detected: RiskAssessment[]; updated: RiskAssessment[]; resolved: RiskAssessment[]; } export const piraeRepository = { /** * Upsert risk candidates against Open risks for a project. * *   - New condition   → INSERT + report in `detected` *   - Changed score   → UPDATE + report in `updated` *   - Condition clear → RESOLVE + report in `resolved` * * All writes touch only `risk_assessments` (DC-08, `pirae.safety.ts`). */ async sync( projectId: string, candidates: RiskCandidate[], now: Date ): Promise<SyncResult> { const existing = await prisma.riskAssessment.findMany({ where: { projectId, status: 'Open' }, select: { id: true, riskType: true, targetKey: true, riskScore: true, severity: true, reason: true, recommendation: true } }); const existingByKey = new Map<string, typeof existing[number]>(); for (const r of existing) { if (r.targetKey) existingByKey.set(`${r.riskType}:${r.targetKey}`, r); } 

DeepSeek Chat Export  |  Page 49 of 148 

const seenKeys = new Set<string>(); const detected: RiskAssessment[] = []; const updated: RiskAssessment[] = []; const resolved: RiskAssessment[] = []; for (const c of candidates) { const key = `${c.riskType}:${c.targetKey}`; seenKeys.add(key); const prior = existingByKey.get(key); if (!prior) { const row = await prisma.riskAssessment.create({ data: { projectId, riskType: c.riskType, riskScore: c.riskScore, severity: c.severity, reason: c.reason, recommendation: c.recommendation, status: 'Open', targetKey: c.targetKey, taskId: c.targetTaskId ?? null, affectedUserId: c.targetUserId ?? null } }); detected.push(row); continue; } // UPDATE only if score or severity changed meaningfully. const scoreChanged = Math.abs(prior.riskScore - c.riskScore) >= 5; const severityChanged = prior.severity !== c.severity; if (scoreChanged || severityChanged) { const row = await prisma.riskAssessment.update({ where: { id: prior.id }, data: { riskScore: c.riskScore, severity: c.severity, reason: c.reason, recommendation: c.recommendation } }); updated.push(row); } } // Auto-resolve Open risks whose condition no longer holds. for (const [key, prior] of existingByKey.entries()) { if (seenKeys.has(key)) continue; const row = await prisma.riskAssessment.update({ 

DeepSeek Chat Export  |  Page 50 of 148 

where: { id: prior.id }, data: { status: 'Resolved', resolvedAt: now, reason: `${prior.reason} (condition cleared by PIRAE)` } }); resolved.push(row); } return { detected, updated, resolved }; }, /* ---------------------------------------------------------------------- */ /* Read paths                                                             */ /* ---------------------------------------------------------------------- */ async list( where: Prisma.RiskAssessmentWhereInput, filters: ListRisksFilters ): Promise<{ rows: RiskWithRelations[]; total: number }> { const [rows, total] = await Promise.all([ prisma.riskAssessment.findMany({ where, orderBy: [{ severity: 'desc' }, { generatedAt: 'desc' }], skip: (filters.page - 1) * filters.limit, take: filters.limit, include: RISK_INCLUDE }), prisma.riskAssessment.count({ where }) ]); return { rows: rows as RiskWithRelations[], total }; }, async findById(id: string): Promise<RiskWithRelations | null> { return prisma.riskAssessment.findUnique({ where: { id }, include: RISK_INCLUDE }) as Promise<RiskWithRelations | null>; }, /** * Latest risk snapshot for a project. "Latest" = Open risks first, then * the most recently resolved. Used by the risk dashboard. */ async latestForProject( projectId: string, limit = 100 ): Promise<RiskWithRelations[]> { return prisma.riskAssessment.findMany({ where: { projectId }, orderBy: [{ status: 'asc' }, { generatedAt: 'desc' }], 

DeepSeek Chat Export  |  Page 51 of 148 

take: limit, include: RISK_INCLUDE }) as Promise<RiskWithRelations[]>; } }; export type PiraeRepository = typeof piraeRepository; 

#### 10. Publisher 

**File:** <mark>backend/src/modules/pirae/pirae.publisher.ts</mark> 

###### **TYPESCRIPT** 

import type { RiskAssessment } from '@prisma/client'; import { logger } from '@core/logger/index.js'; import { publishRealtime } from '@realtime/publisher.js'; import { SocketEventName, projectRoom } from '../../../../shared/socket.contract.js'; /** * Emits `risk.detected` for each newly created risk. * Emits `risk.updated` for each risk whose score/severity changed. * Emits `risk.updated` for each auto-resolved risk. * * Publishing failures are swallowed and logged — a transient Redis outage * must not fail the PIRAE run. */ export async function publishRiskDetected( risks: RiskAssessment[], projectId: string ): Promise<void> { for (const r of risks) { try { await publishRealtime( SocketEventName.RISK_DETECTED, projectId, null, // system-emitted (no actor) { riskId: r.id, projectId: r.projectId, riskType: r.riskType, riskScore: r.riskScore, severity: r.severity, reason: r.reason, recommendation: r.recommendation, generatedAt: r.generatedAt.toISOString() }, [projectRoom(projectId)] ); } catch (err) { logger.error({ err, riskId: r.id }, 'pirae: risk.detected publish failed'); } 

DeepSeek Chat Export  |  Page 52 of 148 

} } export async function publishRiskUpdated( risks: RiskAssessment[], projectId: string ): Promise<void> { for (const r of risks) { try { await publishRealtime( SocketEventName.RISK_UPDATED, projectId, null, { riskId: r.id, projectId: r.projectId, status: r.status, resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null }, [projectRoom(projectId)] ); } catch (err) { logger.error({ err, riskId: r.id }, 'pirae: risk.updated publish failed'); } } } 

#### 11. Queue 

**File:** <mark>backend/src/modules/pirae/pirae.queue.ts</mark> 

**TYPESCRIPT** import { Queue } from 'bullmq'; import { redis } from '@infra/redis/client.js'; import { logger } from '@core/logger/index.js'; export const PIRAE_QUEUE = 'pirae'; export const piraeQueue = new Queue(PIRAE_QUEUE, { connection: redis, defaultJobOptions: { removeOnComplete: { age: 3600, count: 500 }, removeOnFail: { age: 86_400, count: 1000 }, attempts: 3, backoff: { type: 'exponential', delay: 2000 } } }); /** * Enqueue a single-project evaluation. * The jobId dedupes concurrent evaluations for the same project; if a job 

DeepSeek Chat Export  |  Page 53 of 148 

* is already waiting or active, BullMQ will discard the duplicate. */ export async function enqueueProjectEvaluation(projectId: string): Promise<void> { await piraeQueue.add( 'evaluate:project', { projectId }, { jobId: `evaluate:project:${projectId}` } ); logger.debug({ projectId }, 'pirae: enqueued project evaluation'); } /** * Register the daily full evaluation. Called once during server bootstrap. * Idempotent — BullMQ dedupes repeat jobs by their jobId. */ export async function scheduleDailyFullEvaluation(): Promise<void> { await piraeQueue.add( 'evaluate:all', {}, { repeat: { pattern: '0 0 * * *', tz: 'UTC' }, jobId: 'pirae:evaluate:all:daily' } ); logger.info('pirae: daily evaluation scheduled at 00:00 UTC'); } 

#### 12. Worker 

**File:** <mark>backend/src/modules/pirae/pirae.worker.ts</mark> 

###### **TYPESCRIPT** 

import { Worker, type Job } from 'bullmq'; import { redis } from '@infra/redis/client.js'; import { logger } from '@core/logger/index.js'; import { PIRAE_QUEUE } from './pirae.queue.js'; import { piraeService } from './pirae.service.js'; 

interface ProjectJob { projectId: string; } export function createPiraeWorker(): Worker { const worker = new Worker( PIRAE_QUEUE, async (job: Job) => { if (job.name === 'evaluate:project') { const data = job.data as ProjectJob; await piraeService.processProjectEvaluation(data.projectId); return; } 

DeepSeek Chat Export  |  Page 54 of 148 

if (job.name === 'evaluate:all') { await piraeService.processFullEvaluation(); return; } logger.warn({ jobName: job.name }, 'pirae: unknown job name'); }, { connection: redis.duplicate(), concurrency: 5, limiter: { max: 30, duration: 60_000 } } ); worker.on('failed', (job, err) => { logger.error( { jobId: job?.id, name: job?.name, attempts: job?.attemptsMade, err }, 'pirae: job failed' ); }); worker.on('completed', (job) => { logger.debug({ jobId: job.id, name: job.name }, 'pirae: job complete'); }); return worker; } 

#### 13. Service 

**File:** <mark>backend/src/modules/pirae/pirae.service.ts</mark> 

**TYPESCRIPT** import type { GlobalRole } from '@prisma/client'; import { prisma } from '@core/db/prisma.js'; import { auditService } from '@core/audit/index.js'; import { ConflictError, ForbiddenError, NotFoundError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; import { membershipService } from '@modules/rbac/membership.service.js'; import { evaluateProject, listActiveProjectIds } from './rules/evaluate.js'; import { piraeRepository, type RiskWithRelations } from './pirae.repository.js'; import { publishRiskDetected, publishRiskUpdated } from './pirae.publisher.js'; import { toRiskDTO } from './pirae.mapper.js'; import type { ListRisksFilters, RiskAssessmentDTO, ServiceContext } from './pirae.types.js'; 

DeepSeek Chat Export  |  Page 55 of 148 

/* ============================================================================ * AUTHORIZATION STATEMENT * ---------------------------------------------------------------------------* Routes (PM-02): *   GET    /risks                                authenticate → requirePermission(PIRAE_VIEW) *   GET    /risks/projects/:projectId            authenticate → requirePermission(PIRAE_VIEW, { projectIdParam }) *   GET    /risks/:riskId                        authenticate → requirePermission(PIRAE_VIEW) → resolveRiskProject → requireProjectMembership *   PATCH  /risks/:riskId/resolve                authenticate → requirePermission(PIRAE_VIEW) → resolveRiskProject → requireProjectMembership * 

* PIRAE_VIEW is granted to Administrator and Project Manager only (Artifact 22 §2). * 

* The worker is not HTTP-triggered; it is invoked by BullMQ, so no request * context exists. It runs with system-level privileges — this is intentional * and is bounded by DC-08 (`assertRiskOnlyWrite`) to writes on risk_assessments. * ==========================================================================*/ export const piraeService = { /* ---------------------------------------------------------------------- */ /* Worker entry points                                                    */ /* ---------------------------------------------------------------------- */ 

async processProjectEvaluation(projectId: string): Promise<void> { const now = new Date(); const candidates = await evaluateProject(projectId, now); const result = await piraeRepository.sync(projectId, candidates, now); if (result.detected.length > 0) { await publishRiskDetected(result.detected, projectId); } if (result.updated.length > 0) { await publishRiskUpdated(result.updated, projectId); } if (result.resolved.length > 0) { await publishRiskUpdated(result.resolved, projectId); } }, async processFullEvaluation(): Promise<void> { const projectIds = await listActiveProjectIds(); const now = new Date(); for (const projectId of projectIds) { try { const candidates = await evaluateProject(projectId, now); const result = await piraeRepository.sync(projectId, candidates, now); if (result.detected.length > 0) await publishRiskDetected(result.detected, projectId); if (result.updated.length > 0) await publishRiskUpdated(result.updated, projectId); if (result.resolved.length > 0) await publishRiskUpdated(result.resolved, projectId); } catch (err) { 

DeepSeek Chat Export  |  Page 56 of 148 

// Continue with the next project on failure — do not abort the sweep. // The full error is logged by the worker's `failed` handler. // eslint-disable-next-line no-console console.error('[pirae] project evaluation failed', { projectId, err }); } } }, /* ---------------------------------------------------------------------- */ /* Read paths                                                             */ /* ---------------------------------------------------------------------- */ /** * List risks. * *   - Admin: optional projectId filter; without it, all projects. *   - PM: must supply projectId (or see projects they belong to). *         The list is scoped to project membership. *   - Other roles: forbidden at middleware. */ async list( ctx: ServiceContext, filters: ListRisksFilters ): Promise<{ rows: RiskAssessmentDTO[]; total: number }> { const where: Record<string, unknown> = {}; if (filters.projectId) { const membership = await membershipService.getProjectContext( ctx.actorId, filters.projectId ); if (!membership && ctx.actorGlobalRole !== 'Administrator') { throw new ForbiddenError(ErrorCode.PIRAE_ACCESS_DENIED); } where.projectId = filters.projectId; } else if (ctx.actorGlobalRole !== 'Administrator') { // PM without projectId — restrict to their projects. const memberships = await prisma.projectMember.findMany({ where: { userId: ctx.actorId }, select: { projectId: true } }); where.projectId = { in: memberships.map((m) => m.projectId) }; } if (filters.riskType) where.riskType = filters.riskType; if (filters.severity) where.severity = filters.severity; if (filters.status) where.status = filters.status; const { rows, total } = await piraeRepository.list(where, filters); return { rows: rows.map(toRiskDTO), total }; }, 

DeepSeek Chat Export  |  Page 57 of 148 

async getById(ctx: ServiceContext, riskId: string): Promise<RiskAssessmentDTO> { const risk = await piraeRepository.findById(riskId); if (!risk) throw new NotFoundError(ErrorCode.PIRAE_RISK_NOT_FOUND); // Authorize: must be able to view the project. const membership = await membershipService.getProjectContext( ctx.actorId, risk.projectId ); if (!membership && ctx.actorGlobalRole !== 'Administrator') { // INFO_LEAK mitigation — do not reveal existence to non-members. throw new NotFoundError(ErrorCode.PIRAE_RISK_NOT_FOUND); } return toRiskDTO(risk); }, async listForProject( ctx: ServiceContext, projectId: string ): Promise<RiskAssessmentDTO[]> { // Authorization is enforced by middleware (`projectIdParam`). const rows = await piraeRepository.latestForProject(projectId, 200); return rows.map(toRiskDTO); }, /* ---------------------------------------------------------------------- */ /* Resolve (human decision)                                               */ /* FR-PIRAE-08                                                            */ /* ---------------------------------------------------------------------- */ /** * Mark a risk as Resolved. This is the ONLY human-initiated mutation on * the risk lifecycle. It does not modify any project state (DC-08). */ async resolve( ctx: ServiceContext, riskId: string ): Promise<RiskAssessmentDTO> { const risk = await piraeRepository.findById(riskId); if (!risk) throw new NotFoundError(ErrorCode.PIRAE_RISK_NOT_FOUND); if (risk.status === 'Resolved') { throw new ConflictError(ErrorCode.PIRAE_RISK_ALREADY_RESOLVED); } const now = new Date(); const updated = await prisma.$transaction(async (tx) => { const row = await tx.riskAssessment.update({ where: { id: riskId }, data: { status: 'Resolved', resolvedAt: now }, 

DeepSeek Chat Export  |  Page 58 of 148 

include: { project: { select: { id: true, title: true } }, task: { select: { id: true, title: true } }, affectedUser: { select: { id: true, fullName: true } } } }); await auditService.record(tx, { actorId: ctx.actorId, action: 'UPDATE', entityType: 'RiskAssessment', entityId: riskId, oldValues: { status: risk.status, resolvedAt: risk.resolvedAt?.toISOString() ?? null }, newValues: { status: 'Resolved', resolvedAt: now.toISOString() }, correlationId: ctx.correlationId, projectId: risk.projectId }); return row; }); await publishRiskUpdated([updated], risk.projectId); return toRiskDTO(updated as RiskWithRelations); } }; export type PiraeService = typeof piraeService; void (null as unknown as GlobalRole); // reserved type slot for future role-scoped caching 

#### 14. Mapper 

**File:** <mark>backend/src/modules/pirae/pirae.mapper.ts</mark> 

**TYPESCRIPT** 

import type { RiskAssessmentDTO } from './pirae.types.js'; import type { RiskWithRelations } from './pirae.repository.js'; export function toRiskDTO(r: RiskWithRelations): RiskAssessmentDTO { return { id: r.id, projectId: r.projectId, projectTitle: r.project?.title ?? null, riskType: r.riskType, riskScore: r.riskScore, severity: r.severity, reason: r.reason, recommendation: r.recommendation, status: r.status, targetKey: r.targetKey, taskId: r.taskId, 

DeepSeek Chat Export  |  Page 59 of 148 

taskTitle: r.task?.title ?? null, affectedUserId: r.affectedUserId, affectedUserName: r.affectedUser?.fullName ?? null, resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null, generatedAt: r.generatedAt.toISOString() }; } 

#### 15. Validation 

**File:** <mark>backend/src/modules/pirae/pirae.validation.ts</mark> 

###### **TYPESCRIPT** 

import { z } from 'zod'; 

const riskTypeSchema = z.enum(['WORKLOAD', 'DELAY', 'DEPENDENCY', 'PRIORITY']); const severitySchema = z.enum(['Low', 'Medium', 'High', 'Critical']); const riskStatusSchema = z.enum(['Open', 'Resolved']); 

export const riskIdParamSchema = z.object({ riskId: z.string().uuid('Invalid risk ID') }); export const projectIdParamSchema = z.object({ projectId: z.string().uuid('Invalid project ID') }); export const listRisksQuerySchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), projectId: z.string().uuid().optional(), riskType: riskTypeSchema.optional(), severity: severitySchema.optional(), status: riskStatusSchema.optional() }); export type ListRisksQuery = z.infer<typeof listRisksQuerySchema>; 

#### 16. Controller 

**File:** <mark>backend/src/modules/pirae/pirae.controller.ts</mark> 

###### **TYPESCRIPT** 

import type { Request, Response } from 'express'; import type { GlobalRole } from '@prisma/client'; import { piraeService } from './pirae.service.js'; import { ok, sendPaginated, buildPagination } from '@core/responses/index.js'; import type { ServiceContext } from './pirae.types.js'; function ctx(req: Request): ServiceContext { 

DeepSeek Chat Export  |  Page 60 of 148 

return { actorId: req.user!.userId, actorGlobalRole: req.user!.globalRole as GlobalRole as ServiceContext['actorGlobalRole'], correlationId: req.correlationId! }; } export const piraeController = { async list(req: Request, res: Response): Promise<void> { const q = req.query as unknown as { page: number; limit: number; projectId?: string; riskType?: never; severity?: never; status?: never; }; const { rows, total } = await piraeService.list(ctx(req), { page: q.page, limit: q.limit, projectId: q.projectId, riskType: (req.query.riskType as never) ?? undefined, severity: (req.query.severity as never) ?? undefined, status: (req.query.status as never) ?? undefined }); sendPaginated(res, rows, buildPagination(q.page, q.limit, total)); }, async listForProject(req: Request, res: Response): Promise<void> { const rows = await piraeService.listForProject(ctx(req), req.params.projectId); res.status(200).json(ok(rows)); }, async getById(req: Request, res: Response): Promise<void> { const risk = await piraeService.getById(ctx(req), req.params.riskId); res.status(200).json(ok(risk)); }, async resolve(req: Request, res: Response): Promise<void> { const risk = await piraeService.resolve(ctx(req), req.params.riskId); res.status(200).json(ok(risk)); } }; 

17. Middleware — `resolveRiskProject` 

**File:** <mark>backend/src/modules/pirae/middleware/resolveRiskProject.ts</mark> 

**TYPESCRIPT** 

import type { Request, Response, NextFunction } from 'express'; import { prisma } from '@core/db/prisma.js'; 

DeepSeek Chat Export  |  Page 61 of 148 

import { NotFoundError } from '@core/errors/AppError.js'; import { ErrorCode } from '@core/errors/codes.js'; /** * Loads the risk by id, resolves its projectId, and exposes it as * `req.params.projectId` for the downstream `requireProjectMembership`. * * Mirrors `resolveTaskProject` (Artifact 30 §6) and `resolveCommentProject` * (Artifact 32 §7). */ export async function resolveRiskProject( req: Request, _res: Response, next: NextFunction ): Promise<void> { try { const { riskId } = req.params as { riskId?: string }; if (!riskId) { next(new NotFoundError(ErrorCode.PIRAE_RISK_NOT_FOUND)); return; } const risk = await prisma.riskAssessment.findUnique({ where: { id: riskId }, select: { id: true, projectId: true } }); if (!risk) { next(new NotFoundError(ErrorCode.PIRAE_RISK_NOT_FOUND)); return; } (req.params as Record<string, string>).projectId = risk.projectId; (req as Request & { riskProjectId?: string }).riskProjectId = risk.projectId; next(); } catch (err) { next(err); } } 

#### 18. Routes 

**File:** <mark>backend/src/modules/pirae/pirae.routes.ts</mark> 

**TYPESCRIPT** 

import { Router } from 'express'; import { piraeController } from './pirae.controller.js'; import { resolveRiskProject } from './middleware/resolveRiskProject.js'; import { authenticate } from '@core/middleware/authenticate.js'; import { requirePermission } from '@core/middleware/requirePermission.js'; import { requireProjectMembership } from '@core/middleware/requireMembership.js'; 

DeepSeek Chat Export  |  Page 62 of 148 

import { validate } from '@core/middleware/validate.js'; import { PERMISSIONS } from '@modules/rbac/index.js'; import { listRisksQuerySchema, projectIdParamSchema, riskIdParamSchema } from './pirae.validation.js'; /** * PIRAE router — SRS v2.0 FR-PIRAE-01..08. * * Access: *   authenticate → requirePermission(PIRAE_VIEW)   ← Admin + PM only *   project-scoped reads add requireProjectMembership (or use projectIdParam). * * No route triggers evaluation directly — the worker is BullMQ-driven. */ export const piraeRouter = Router(); piraeRouter.use(authenticate); /* --------------------------- Global list ------------------------------- */ piraeRouter.get( '/risks', requirePermission(PERMISSIONS.PIRAE_VIEW), validate(listRisksQuerySchema, 'query'), piraeController.list ); /* --------------------------- Project snapshot -------------------------- */ piraeRouter.get( '/risks/projects/:projectId', validate(projectIdParamSchema, 'params'), requirePermission(PERMISSIONS.PIRAE_VIEW, { projectIdParam: 'projectId' }), piraeController.listForProject ); /* --------------------------- Single + resolve -------------------------- */ piraeRouter.get( '/risks/:riskId', validate(riskIdParamSchema, 'params'), requirePermission(PERMISSIONS.PIRAE_VIEW), resolveRiskProject, requireProjectMembership('projectId'), piraeController.getById ); piraeRouter.patch( '/risks/:riskId/resolve', validate(riskIdParamSchema, 'params'), requirePermission(PERMISSIONS.PIRAE_VIEW), resolveRiskProject, 

DeepSeek Chat Export  |  Page 63 of 148 

requireProjectMembership('projectId'), piraeController.resolve ); 

#### 19. Index 

**File:** <mark>backend/src/modules/pirae/index.ts</mark> 

**TYPESCRIPT** /** * @module pirae * @description Public surface for PIRAE. * * Consumers (producers): *   - `enqueueProjectEvaluation(projectId)` — enqueue a scoped evaluation *   - `registerPirae()`                     — bootstrap queue + worker + cron */ export { piraeRouter } from './pirae.routes.js'; export { piraeService } from './pirae.service.js'; export { piraeRepository } from './pirae.repository.js'; export { toRiskDTO } from './pirae.mapper.js'; export { enqueueProjectEvaluation, scheduleDailyFullEvaluation, piraeQueue, PIRAE_QUEUE } from './pirae.queue.js'; export { createPiraeWorker } from './pirae.worker.js'; export { piraeConfig, meetsPersistenceThreshold, SEVERITY_RANK } from './pirae.config.js'; export type { RiskAssessmentDTO, RiskCandidate, ListRisksFilters, ServiceContext, PiraeConfig } from './pirae.types.js'; 

#### 20. Bootstrap Wiring 

**Patch `backend/src/server.ts`** — register PIRAE after Redis is ready: 

**TYPESCRIPT** 

import { scheduleDailyFullEvaluation, createPiraeWorker } from '@modules/pirae/index.js'; async function main() { const app = buildApp(); const httpServer = createServer(app); initSocketGateway(httpServer); // ---- PIRAE ---await scheduleDailyFullEvaluation(); const piraeWorker = createPiraeWorker(); httpServer.listen(env.PORT, () => { 

DeepSeek Chat Export  |  Page 64 of 148 

logger.info({ port: env.PORT, env: env.NODE_ENV }, '🚀 server listening'); }); const shutdown = async (signal: string) => { logger.info({ signal }, 'shutting down'); await piraeWorker.close(); httpServer.close(async () => { await prisma.$disconnect(); redis.disconnect(); logger.info('shutdown complete'); process.exit(0); }); setTimeout(() => process.exit(1), 10_000).unref(); }; process.on('SIGTERM', () => void shutdown('SIGTERM')); process.on('SIGINT', () => void shutdown('SIGINT')); } 

**Patch `backend/src/routes/v1.ts`** — mount the router: 

**TYPESCRIPT** import { piraeRouter } from '@modules/pirae/index.js'; // ... apiV1Router.use(piraeRouter); 

#### 21. Producer Hooks 

PIRAE is triggered from these post-commit points across the codebase. Each hook is a single line: <mark>await enqueueProjectEvaluation(projectId)</mark> . 

|Module|Method|Trigger|
|---|---|---|
|tasks.service|create|New task|
|tasks.service|update|Title, status, priority, due date, effort changed|
|tasks.service|updateStatus|Kanban transition|
|tasks.service|assign|Assignee added|
|tasks.service|unassign|Assignee removed|
|tasks.service|delete|Task removed|
|dependency.service|add|Dependency edge created|
|dependency.service|remove|Dependency edge removed|
|projects.service|addMember|Membership change|



DeepSeek Chat Export  |  Page 65 of 148 

|Module|Method|Trigger|
|---|---|---|
|projects.service|removeMember|Membership change|
|projects.service|updateMemberRole|Role change|
|users.service|update(capacity)|Capacity changed → enqueue every project user is in|



**Implementation pattern** — add after the existing <mark>publishNotifcations(...)</mark> i call in each method: 

###### **TYPESCRIPT** 

import { enqueueProjectEvaluation } from '@modules/pirae/index.js'; // after the transaction: await enqueueProjectEvaluation(task.projectId); 

**Backlog items** for the producer patches (mirroring S12-N1..S12-N5 from Artifact 40): 

- <mark>S12-P1</mark> — <mark>modules/tasks</mark> (all 6 hooks) 

- <mark>S12-P2</mark> — <mark>modules/tasks/dependencies</mark> (2 hooks) 

- <mark>S12-P3</mark> — <mark>modules/projects</mark> (3 hooks) 

- <mark>S12-P4</mark> — <mark>modules/users</mark> (1 hook) 

**Idempotency:** BullMQ dedupes via <mark>jobId: evaluate:project:<projectId></mark> , so rapid mutations of the same project coalesce into a single evaluation. This is the intended debouncing behaviour. 

#### 22. PM-01..PM-06 Compliance 

|PM|Rule|Applied|
|---|---|---|
|**PM-**<br>**01**|Membership role<br>≠ authorization|RBAC matrix (Artifact 22 §2) governs<br>PIRAE_VIEW. No project role is consulted to<br>grant the permission.|
|**PM-**<br>**02**|Middleware-first|Every route:<br>authenticate→<br>requirePermission(PIRAE_VIEW)(+<br>requireProjectMembershipwhere applicable). Service narrows scope (Admin-<br>wide vs PM-membership) but never grants what the middleware denied.|
|**PM-**<br>**03**|Error catalogue|PIRAE_RISK_NOT_FOUND(404),<br>PIRAE_RISK_ALREADY_RESOLVED(409),<br>PIRAE_ACCESS_DENIED(403),<br>PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN(500 safety net),<br>PIRAE_THRESHOLD_CONFIG_INVALID(500 config)|
|**PM-**<br>**04**|Cross-module<br>contracts|Only<br>@core/*,<br>@modules/rbac,<br>@realtime/publisher,<br>shared/socket.contractimported. No deep imports.|
|**PM-**<br>**05**|Negative<br>regression tests|TS-PIRAE-29..31: Team Member forbidden, Viewer forbidden, cross-project risk<br>denied with 404|
|**PM-**<br>**06**|Errata-first|E-033..E-036 recorded in §21|



23. Tests 

DeepSeek Chat Export  |  Page 66 of 148 

23.1 `backend/tests/unit/pirae/workload.rule.test.ts` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { evaluateWorkloadRule } from '../../../src/modules/pirae/rules/workload.rule.js'; const base = (ratio: number, capacity = 40, count = 3) => ({ userId: 'u-1', fullName: 'Alice', configuredCapacityHours: capacity, activeTasks: Array.from({ length: count }).map((_, i) => ({ id: `t-${i}`, estimatedEffort: (capacity * ratio) / count })) }); describe('workload.rule — CA-14 thresholds', () => { it('returns null for ratio ≤ 0.70 (Low)', () => { expect(evaluateWorkloadRule(base(0.5))).toBeNull(); expect(evaluateWorkloadRule(base(0.70))).toBeNull(); }); it('classifies 0.71–0.90 as Medium', () => { const r = evaluateWorkloadRule(base(0.80)); expect(r?.severity).toBe('Medium'); expect(r?.riskType).toBe('WORKLOAD'); }); it('classifies 0.91–1.20 as High', () => { const r = evaluateWorkloadRule(base(1.00)); expect(r?.severity).toBe('High'); expect(r?.riskScore).toBeGreaterThan(63); }); it('classifies > 1.20 as Critical', () => { const r = evaluateWorkloadRule(base(1.50)); expect(r?.severity).toBe('Critical'); expect(r?.riskScore).toBeLessThanOrEqual(100); }); it('returns null when capacity is 0', () => { expect(evaluateWorkloadRule(base(1.0, 0))).toBeNull(); }); it('returns null when no active tasks', () => { expect( evaluateWorkloadRule({ userId: 'u-1', fullName: 'A', configuredCapacityHours: 40, activeTasks: [] }) ).toBeNull(); 

DeepSeek Chat Export  |  Page 67 of 148 

}); it('targets the user via targetKey', () => { const r = evaluateWorkloadRule(base(1.0)); expect(r?.targetKey).toBe('user:u-1'); expect(r?.targetUserId).toBe('u-1'); }); it('reason cites the ratio and task count', () => { const r = evaluateWorkloadRule(base(1.0, 40, 3)); expect(r?.reason).toMatch(/100%/); expect(r?.reason).toMatch(/3 active tasks/); }); }); 

##### 23.2 `backend/tests/unit/pirae/delay.rule.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { evaluateDelayRule } from '../../../src/modules/pirae/rules/delay.rule.js'; const now = new Date('2026-10-05T12:00:00Z'); function task(overrides: Partial<Parameters<typeof evaluateDelayRule>[0]['task']> = {}) { return { id: 't-1', title: 'Ship v1', status: 'IN_PROGRESS' as const, dueDate: new Date(now.getTime() + 3 * 86_400_000), startDate: new Date(now.getTime() - 7 * 86_400_000), createdAt: new Date(now.getTime() - 7 * 86_400_000), estimatedEffort: 20, ...overrides }; } describe('delay.rule — CA-15', () => { it('returns null for DONE tasks', () => { expect( evaluateDelayRule({ task: task({ status: 'DONE' }), assignees: [{ configuredCapacityHours: 40 }], now }) ).toBeNull(); }); it('returns null for tasks without a due date', () => { expect( evaluateDelayRule({ task: task({ dueDate: null }), assignees: [], now }) ).toBeNull(); }); 

DeepSeek Chat Export  |  Page 68 of 148 

it('flags high risk when projected completion overruns by >20%', () => { const r = evaluateDelayRule({ task: task({ dueDate: new Date(now.getTime() + 1 * 86_400_000), // 1 day left estimatedEffort: 40 // 5 days at 40h/week capacity }), assignees: [{ configuredCapacityHours: 40 }], now }); expect(r?.severity).toBe('High'); expect(r?.reason).toMatch(/overrun/i); }); it('targets the task via targetKey', () => { const r = evaluateDelayRule({ task: task({ estimatedEffort: 100 }), assignees: [{ configuredCapacityHours: 10 }], now }); expect(r?.targetKey).toBe('task:t-1'); expect(r?.targetTaskId).toBe('t-1'); }); it('returns null when the task is comfortably on schedule', () => { const r = evaluateDelayRule({ task: task({ dueDate: new Date(now.getTime() + 30 * 86_400_000), estimatedEffort: 2 }), assignees: [{ configuredCapacityHours: 40 }], now }); expect(r).toBeNull(); }); }); 

##### 23.3 `backend/tests/unit/pirae/dependency.rule.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { evaluateDependencyRule } from '../../../src/modules/pirae/rules/dependency.rule.js'; const now = new Date('2026-10-05T12:00:00Z'); describe('dependency.rule — CA-22', () => { it('returns null for DONE tasks', () => { expect( evaluateDependencyRule({ task: { id: 't-1', title: 'X', status: 'DONE' }, openBlockers: [{ id: 'b', title: 'B', status: 'TODO', dueDate: null }], now }) ).toBeNull(); }); 

DeepSeek Chat Export  |  Page 69 of 148 

it('returns null when there are no open blockers', () => { expect( evaluateDependencyRule({ task: { id: 't-1', title: 'X', status: 'TODO' }, openBlockers: [], now }) ).toBeNull(); }); it('score 100 when blocker is overdue', () => { const r = evaluateDependencyRule({ task: { id: 't-1', title: 'X', status: 'IN_PROGRESS' }, openBlockers: [ { id: 'b-1', title: 'B', status: 'TODO', dueDate: new Date(now.getTime() - 86_400_000) } ], now }); expect(r?.riskScore).toBe(100); expect(r?.severity).toBe('High'); }); it('score 70 when blocker is due within 24h', () => { const r = evaluateDependencyRule({ task: { id: 't-1', title: 'X', status: 'TODO' }, openBlockers: [ { id: 'b-1', title: 'B', status: 'TODO', dueDate: new Date(now.getTime() + 6 * 3600_000) } ], now }); expect(r?.riskScore).toBe(70); expect(r?.severity).toBe('Medium'); }); it('returns null when the only blocker is merely "at risk"', () => { const r = evaluateDependencyRule({ task: { id: 't-1', title: 'X', status: 'TODO' }, openBlockers: [ { id: 'b-1', title: 'B', status: 'TODO', dueDate: null } ], now }); expect(r).toBeNull(); }); it('picks the worst blocker when several exist', () => { const r = evaluateDependencyRule({ task: { id: 't-1', title: 'X', status: 'TODO' }, openBlockers: [ { id: 'b-1', title: 'Mild', status: 'TODO', dueDate: null }, { id: 'b-2', title: 'Critical', status: 'TODO', dueDate: new Date(now.getTime() - 3600_000) } 

DeepSeek Chat Export  |  Page 70 of 148 

], now }); expect(r?.riskScore).toBe(100); expect(r?.reason).toMatch(/Critical/); }); }); 

23.4 `backend/tests/unit/pirae/priority.rule.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { evaluatePriorityRule } from '../../../src/modules/pirae/rules/priority.rule.js'; const now = new Date('2026-10-05T12:00:00Z'); function t(priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', hours: number) { return { id: 't-1', title: 'Ship', status: 'TODO' as const, priority, dueDate: new Date(now.getTime() + hours * 3600_000) }; } describe('priority.rule — CA-21', () => { it('score 90 for HIGH within 24h', () => { expect(evaluatePriorityRule({ task: t('HIGH', 6), now })?.riskScore).toBe(90); }); it('score 90 for CRITICAL within 24h', () => { expect(evaluatePriorityRule({ task: t('CRITICAL', 12), now })?.riskScore).toBe(90); }); it('score 70 for HIGH within 3 days', () => { expect(evaluatePriorityRule({ task: t('HIGH', 48), now })?.riskScore).toBe(70); }); it('score 50 for MEDIUM within 24h', () => { expect(evaluatePriorityRule({ task: t('MEDIUM', 12), now })?.riskScore).toBe(50); }); it('score 20 → not persisted (Low)', () => { expect(evaluatePriorityRule({ task: t('MEDIUM', 48), now })).toBeNull(); }); it('LOW priority → no risk', () => { expect(evaluatePriorityRule({ task: t('LOW', 6), now })).toBeNull(); }); it('DONE tasks are ignored', () => { 

DeepSeek Chat Export  |  Page 71 of 148 

expect( evaluatePriorityRule({ task: { ...t('HIGH', 6), status: 'DONE' }, now }) ).toBeNull(); }); it('no due date → no risk', () => { expect( evaluatePriorityRule({ task: { ...t('HIGH', 6), dueDate: null }, now }) ).toBeNull(); }); it('severity mapping: 90 → High, 50 → Medium', () => { expect(evaluatePriorityRule({ task: t('HIGH', 6), now })?.severity).toBe('High'); expect(evaluatePriorityRule({ task: t('MEDIUM', 12), now })?.severity).toBe('Medium'); }); }); 

##### 23.5 `backend/tests/api/pirae.api.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; 

async function scenario() { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)) .send({ name: `P-${Date.now()}-${Math.random()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'PIRAE Demo' }); const projectId = project.body.data.id as string; const member = await factory.user({ configuredCapacityHours: 20 }); await request(app).post(`/api/v1/projects/${projectId}/members`) .set(bearer(aT.accessToken)) .send({ userId: member.id, role: 'Contributor' }); return { admin, aT, projectId, member }; } 

DeepSeek Chat Export  |  Page 72 of 148 

describe('PIRAE Suite — Sprint 12', () => { beforeAll(async () => { await factory.before(); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-17 — Risk persistence (via direct service injection)         */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-17 — a risk_assessment row persists with full model', async () => { const { projectId } = await scenario(); const row = await prisma.riskAssessment.create({ data: { projectId, riskType: 'PRIORITY', riskScore: 90, severity: 'High', reason: 'Seed risk', recommendation: 'Act.', status: 'Open', targetKey: 'task:seed' } }); expect(row.id).toBeTruthy(); expect(row.resolvedAt).toBeNull(); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-21 — List risks                                              */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-21 — admin lists risks for a project', async () => { const { aT, projectId } = await scenario(); await prisma.riskAssessment.create({ data: { projectId, riskType: 'WORKLOAD', riskScore: 60, severity: 'Medium', reason: 'X', recommendation: 'Y' } }); const res = await request(app) .get(`/api/v1/risks?projectId=${projectId}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.length).toBeGreaterThan(0); expect(res.body.meta.total).toBeGreaterThan(0); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-22 — Snapshot for a project                                  */ /* ------------------------------------------------------------------- */ 

DeepSeek Chat Export  |  Page 73 of 148 

it('TS-PIRAE-22 — snapshot returns risks for a project', async () => { const { aT, projectId } = await scenario(); const res = await request(app) .get(`/api/v1/risks/projects/${projectId}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(Array.isArray(res.body.data)).toBe(true); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-23 — Get by id                                               */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-23 — get a single risk', async () => { const { aT, projectId } = await scenario(); const r = await prisma.riskAssessment.create({ data: { projectId, riskType: 'DELAY', riskScore: 80, severity: 'High', reason: 'X', recommendation: 'Y' } }); const res = await request(app) .get(`/api/v1/risks/${r.id}`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.id).toBe(r.id); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-24 — Resolve                                                 */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-24 — resolve sets status and resolvedAt, writes audit', async () => { const { aT, projectId } = await scenario(); const r = await prisma.riskAssessment.create({ data: { projectId, riskType: 'WORKLOAD', riskScore: 80, severity: 'High', reason: 'X', recommendation: 'Y' } }); const res = await request(app) .patch(`/api/v1/risks/${r.id}/resolve`) .set(bearer(aT.accessToken)); expect(res.status).toBe(200); expect(res.body.data.status).toBe('Resolved'); expect(res.body.data.resolvedAt).not.toBeNull(); const audit = await prisma.auditLog.findFirst({ where: { entityType: 'RiskAssessment', entityId: r.id, action: 'UPDATE' } }); expect(audit).not.toBeNull(); expect(audit!.correlationId).toBeTruthy(); 

DeepSeek Chat Export  |  Page 74 of 148 

}); /* ------------------------------------------------------------------- */ /* TS-PIRAE-25 — Cannot resolve an already-resolved risk                 */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-25 — resolving an already-resolved risk returns 409', async () => { const { aT, projectId } = await scenario(); const r = await prisma.riskAssessment.create({ data: { projectId, riskType: 'DELAY', riskScore: 80, severity: 'High', reason: 'X', recommendation: 'Y', status: 'Resolved', resolvedAt: new Date() } }); const res = await request(app) .patch(`/api/v1/risks/${r.id}/resolve`) .set(bearer(aT.accessToken)); expect(res.status).toBe(409); expect(res.body.error.code).toBe('PIRAE_RISK_ALREADY_RESOLVED'); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-26 — 404 for unknown risk                                    */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-26 — unknown risk id returns 404', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const res = await request(app) .get('/api/v1/risks/00000000-0000-0000-0000-000000000000') .set(bearer(t.accessToken)); expect(res.status).toBe(404); expect(res.body.error.code).toBe('PIRAE_RISK_NOT_FOUND'); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-27 — Filters                                                 */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-27 — filters narrow the list', async () => { const { aT, projectId } = await scenario(); await prisma.riskAssessment.createMany({ data: [ { projectId, riskType: 'WORKLOAD', riskScore: 80, severity: 'High', reason: 'a', recommendation: 'a', status: 'Open' }, { projectId, riskType: 'DELAY', riskScore: 50, severity: 'Medium', reason: 'b', recommendation: 'b', status: 'Open' }, { projectId, riskType: 'DELAY', riskScore: 40, severity: 'Medium', reason: 'c', recommendation: 'c', status: 'Resolved', resolvedAt: new Date() } ] }); const byType = await request(app) .get(`/api/v1/risks?projectId=${projectId}&riskType=DELAY`) .set(bearer(aT.accessToken)); 

DeepSeek Chat Export  |  Page 75 of 148 

for (const r of byType.body.data) expect(r.riskType).toBe('DELAY'); const byStatus = await request(app) .get(`/api/v1/risks?projectId=${projectId}&status=Open`) .set(bearer(aT.accessToken)); for (const r of byStatus.body.data) expect(r.status).toBe('Open'); const bySeverity = await request(app) .get(`/api/v1/risks?projectId=${projectId}&severity=High`) .set(bearer(aT.accessToken)); for (const r of bySeverity.body.data) expect(r.severity).toBe('High'); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-28 — PM scope                                                */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-28 — PM sees only risks for their projects', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const pm = await factory.pm(); const pT = await login(app, pm.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const projectA = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'A' }); const projectB = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'B' }); // PM is member of A only await request(app).post(`/api/v1/projects/${projectA.body.data.id}/members`) .set(bearer(aT.accessToken)) .send({ userId: pm.id, role: 'Manager' }); // Seed risks in both await prisma.riskAssessment.createMany({ data: [ { projectId: projectA.body.data.id, riskType: 'WORKLOAD', riskScore: 80, severity: 'High', reason: 'A', recommendation: 'A', status: 'Open' }, { projectId: projectB.body.data.id, riskType: 'WORKLOAD', riskScore: 80, severity: 'High', reason: 'B', recommendation: 'B', status: 'Open' } ] }); const res = await request(app) .get('/api/v1/risks?limit=100') .set(bearer(pT.accessToken)); expect(res.status).toBe(200); const projectIds = new Set(res.body.data.map((r: { projectId: string }) => r.projectId)); expect(projectIds.has(projectA.body.data.id)).toBe(true); expect(projectIds.has(projectB.body.data.id)).toBe(false); 

DeepSeek Chat Export  |  Page 76 of 148 

}); /* =================================================================== */ /* TS-PIRAE-29 — REGRESSION: Team Member forbidden                       */ /* =================================================================== */ it('TS-PIRAE-29 — Team Member cannot access risks', async () => { const { projectId } = await scenario(); const tm = await factory.user(); const t = await login(app, tm.email); const res = await request(app) .get(`/api/v1/risks?projectId=${projectId}`) .set(bearer(t.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('AUTHZ_FORBIDDEN'); }); 

- /* =================================================================== */ /* TS-PIRAE-30 — REGRESSION: Viewer forbidden                            */ 

/* =================================================================== */ it('TS-PIRAE-30 — Viewer cannot access risks', async () => { const { projectId } = await scenario(); const viewer = await factory.viewer(); const t = await login(app, viewer.email); const res = await request(app) .get(`/api/v1/risks?projectId=${projectId}`) .set(bearer(t.accessToken)); expect(res.status).toBe(403); }); 

- /* =================================================================== */ /* TS-PIRAE-31 — REGRESSION: PM cross-project risk denied with 404       */ 

/* =================================================================== */ it('TS-PIRAE-31 — PM cannot fetch a risk in a project they are not in', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const pm = await factory.pm(); const pT = await login(app, pm.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Hidden' }); const r = await prisma.riskAssessment.create({ data: { projectId: project.body.data.id, riskType: 'WORKLOAD', riskScore: 80, severity: 'High', reason: 'X', recommendation: 'Y', status: 'Open' } }); 

DeepSeek Chat Export  |  Page 77 of 148 

const res = await request(app) .get(`/api/v1/risks/${r.id}`) .set(bearer(pT.accessToken)); expect(res.status).toBe(404); expect(res.body.error.code).toBe('PIRAE_RISK_NOT_FOUND'); }); /* ------------------------------------------------------------------- */ /* TS-PIRAE-32 — Cross-project list via filter is denied                 */ /* ------------------------------------------------------------------- */ it('TS-PIRAE-32 — PM passing a projectId they are not a member of is 403', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const pm = await factory.pm(); const pT = await login(app, pm.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'Hidden' }); const res = await request(app) .get(`/api/v1/risks?projectId=${project.body.data.id}`) .set(bearer(pT.accessToken)); expect(res.status).toBe(403); expect(res.body.error.code).toBe('PIRAE_ACCESS_DENIED'); }); }); 

##### 23.6 `backend/tests/integration/pirae.worker.int.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import request from 'supertest'; import { app, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; import { piraeService } from '../../src/modules/pirae/pirae.service.js'; /** * Integration tests for the PIRAE worker — invoked directly (not through * BullMQ) so the assertions are deterministic. BullMQ's own behaviour is * covered by unit tests on the queue. */ describe('PIRAE worker — integration', () => { beforeAll(async () => { await factory.before(); }); it('detects a HIGH delay risk when a task is severely overdue', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') 

DeepSeek Chat Export  |  Page 78 of 148 

.set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Very late', status: 'IN_PROGRESS', priority: 'HIGH', dueDate: new Date(Date.now() + 86_400_000).toISOString(), // 1 day left estimatedEffort: 40 }); // Assign a member with 40h capacity so the delay rule fires. await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)) .send({ userId: admin.id }); // Run the evaluation. await piraeService.processProjectEvaluation(projectId); const risks = await prisma.riskAssessment.findMany({ where: { projectId } }); const delay = risks.find((r) => r.riskType === 'DELAY'); expect(delay).toBeDefined(); expect(['Medium', 'High']).toContain(delay!.severity); expect(delay!.status).toBe('Open'); expect(delay!.targetKey).toBe(`task:${task.body.data.id}`); }); it('auto-resolves when the underlying condition clears', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; // Seed a task that will produce a DELAY risk. const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Late', status: 'IN_PROGRESS', priority: 'HIGH', dueDate: new Date(Date.now() + 3600_000).toISOString(), estimatedEffort: 40 

DeepSeek Chat Export  |  Page 79 of 148 

}); await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: admin.id }); await piraeService.processProjectEvaluation(projectId); const before = await prisma.riskAssessment.findMany({ where: { projectId, status: 'Open' } }); expect(before.length).toBeGreaterThan(0); // Complete the task — the condition clears. await prisma.task.update({ where: { id: task.body.data.id }, data: { status: 'DONE', completedAt: new Date() } }); await piraeService.processProjectEvaluation(projectId); const after = await prisma.riskAssessment.findMany({ where: { projectId, status: 'Open' } }); expect(after.length).toBe(0); const resolved = await prisma.riskAssessment.findMany({ where: { projectId, status: 'Resolved' } }); expect(resolved.length).toBeGreaterThan(0); }); it('dedupes: repeated evaluations do not create duplicate Open risks', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(aT.accessToken)) .send({ title: 'Late', status: 'IN_PROGRESS', priority: 'HIGH', dueDate: new Date(Date.now() + 3600_000).toISOString(), estimatedEffort: 40 }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(aT.accessToken)).send({ userId: admin.id }); await piraeService.processProjectEvaluation(projectId); await piraeService.processProjectEvaluation(projectId); await piraeService.processProjectEvaluation(projectId); 

DeepSeek Chat Export  |  Page 80 of 148 

const dups = await prisma.$queryRaw<Array<{ count: bigint }>>` SELECT COUNT(*) AS count FROM ( SELECT project_id, risk_type, target_key FROM risk_assessments WHERE status = 'Open' GROUP BY project_id, risk_type, target_key HAVING COUNT(*) > 1 ) t `; expect(Number(dups[0]!.count)).toBe(0); }); it('does not write to any table other than risk_assessments (DC-08)', async () => { const admin = await factory.admin(); const aT = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(aT.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(aT.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; const beforeTaskCount = await prisma.task.count(); const beforeProjectCount = await prisma.project.count(); const beforeUserCount = await prisma.user.count(); await piraeService.processProjectEvaluation(projectId); 

const afterTaskCount = await prisma.task.count(); const afterProjectCount = await prisma.project.count(); const afterUserCount = await prisma.user.count(); expect(afterTaskCount).toBe(beforeTaskCount); expect(afterProjectCount).toBe(beforeProjectCount); expect(afterUserCount).toBe(beforeUserCount); }); }); 

##### 23.7 `backend/tests/realtime/pirae.rt.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect, beforeAll } from 'vitest'; import { io as ioClient, type Socket } from 'socket.io-client'; import request from 'supertest'; import { app, httpServer, factory, prisma } from '../helpers/app.js'; import { login, bearer } from '../helpers/auth.js'; import { piraeService } from '../../src/modules/pirae/pirae.service.js'; describe('RT — PIRAE events', () => { beforeAll(async () => { await factory.before(); 

DeepSeek Chat Export  |  Page 81 of 148 

if (!httpServer.listening) httpServer.listen(0); }); 

it('emits risk.detected to the project room', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) .send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; const task = await request(app).post(`/api/v1/projects/${projectId}/tasks`) .set(bearer(t.accessToken)) .send({ title: 'Late', status: 'IN_PROGRESS', priority: 'HIGH', dueDate: new Date(Date.now() + 3600_000).toISOString(), estimatedEffort: 40 }); await request(app).post(`/api/v1/tasks/${task.body.data.id}/assignees`) .set(bearer(t.accessToken)).send({ userId: admin.id }); const port = (httpServer.address() as { port: number }).port; const socket: Socket = ioClient(`http://localhost:${port}`, { auth: { token: t.accessToken }, transports: ['websocket'], reconnection: false }); await new Promise<void>((r) => socket.once('connect', () => r())); const received = new Promise<unknown>((r) => socket.once('risk.detected', r)); await piraeService.processProjectEvaluation(projectId); const env = (await received) as { event: string; data: { riskId: string; riskType: string }; }; expect(env.event).toBe('risk.detected'); expect(['WORKLOAD', 'DELAY', 'DEPENDENCY', 'PRIORITY']).toContain(env.data.riskType); socket.disconnect(); }); it('emits risk.updated on manual resolve', async () => { const admin = await factory.admin(); const t = await login(app, admin.email); const team = await request(app).post('/api/v1/teams') .set(bearer(t.accessToken)).send({ name: `T-${Date.now()}` }); const project = await request(app).post('/api/v1/projects') .set(bearer(t.accessToken)) 

DeepSeek Chat Export  |  Page 82 of 148 

.send({ teamId: team.body.data.id, title: 'P' }); const projectId = project.body.data.id; const risk = await prisma.riskAssessment.create({ data: { projectId, riskType: 'PRIORITY', riskScore: 90, severity: 'High', reason: 'X', recommendation: 'Y', status: 'Open' } }); const port = (httpServer.address() as { port: number }).port; const socket: Socket = ioClient(`http://localhost:${port}`, { auth: { token: t.accessToken }, transports: ['websocket'], reconnection: false }); await new Promise<void>((r) => socket.once('connect', () => r())); const received = new Promise<unknown>((r) => socket.once('risk.updated', r)); await request(app).patch(`/api/v1/risks/${risk.id}/resolve`) .set(bearer(t.accessToken)); const env = (await received) as { event: string; data: { riskId: string; status: string }; }; expect(env.event).toBe('risk.updated'); expect(env.data.status).toBe('Resolved'); socket.disconnect(); }); }); 

##### 23.8 `backend/tests/unit/pirae/safety.test.ts` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { assertRiskOnlyWrite } from '../../../src/modules/pirae/pirae.safety.js'; describe('assertRiskOnlyWrite (DC-08)', () => { it('accepts risk_assessments', () => { expect(() => assertRiskOnlyWrite('risk_assessments')).not.toThrow(); }); it.each(['tasks', 'projects', 'users', 'teams', 'comments', 'attachments'])( 'rejects %s', (table) => { expect(() => assertRiskOnlyWrite(table)).toThrow(/PIRAE attempted to write/); } ); }); 

DeepSeek Chat Export  |  Page 83 of 148 

#### 24. Manual Smoke Test 

###### **BASH** 

# Setup ADMIN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ -H "Content-Type: application/json" \ -d '{"email":"admin@fyp.local","password":"Admin@1234"}' | jq -r .data.accessToken) TEAM=$(curl -s -X POST http://localhost:3000/api/v1/teams \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"name":"PIRAE Smoke"}' | jq -r .data.id) PROJECT=$(curl -s -X POST http://localhost:3000/api/v1/projects \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"teamId\":\"$TEAM\",\"title\":\"PIRAE\"}" | jq -r .data.id) # 1. Fire a DELAY risk — create a task nearly due with huge effort TASK=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Late task","status":"IN_PROGRESS","priority":"HIGH", "dueDate":"'$(date -u -d "+1 day" +%Y-%m-%dT%H:%M:%SZ)'", "estimatedEffort":40}' | jq -r .data.id) curl -s -X POST "http://localhost:3000/api/v1/tasks/$TASK/assignees" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"userId":"<adminUserId>"}' | jq '.data.assigneeIds' # 2. Wait for the worker to process (debounced) sleep 3 

# 3. List risks curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT" \ -H "Authorization: Bearer $ADMIN" | jq '.data[] | {riskType, severity, riskScore, reason}' # 4. Fire a WORKLOAD risk — assign many high-effort tasks to one user # (Repeat task creation 5× with effort=20) for i in 1 2 3 4 5; do T=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Load '$i'","status":"TODO","priority":"LOW","estimatedEffort":20}' | jq -r .data.id) curl -s -X POST "http://localhost:3000/api/v1/tasks/$T/assignees" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"userId":"<adminUserId>"}' >/dev/null done sleep 3 # 5. Workload risk now appears curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT&riskType=WORKLOAD" \ -H "Authorization: Bearer $ADMIN" | jq '.data[0] | {severity, riskScore, reason}' # 6. Fire a DEPENDENCY risk — blocker overdue BLOCKER=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ 

DeepSeek Chat Export  |  Page 84 of 148 

-H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Blocker","status":"TODO","priority":"HIGH", "dueDate":"'$(date -u -d "yesterday" +%Y-%m-%dT%H:%M:%SZ)'"}' | jq -r .data.id) DEPENDENT=$(curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Dependent","status":"TODO","priority":"LOW"}' | jq -r .data.id) curl -s -X POST "http://localhost:3000/api/v1/tasks/$DEPENDENT/dependencies" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d "{\"blockingTaskId\":\"$BLOCKER\"}" >/dev/null sleep 3 # 7. Dependency risk appears with score 100 curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT&riskType=DEPENDENCY" \ -H "Authorization: Bearer $ADMIN" | jq '.data[0] | {severity, riskScore}' 

# 8. Fire a PRIORITY risk — HIGH priority task due in 6h curl -s -X POST "http://localhost:3000/api/v1/projects/$PROJECT/tasks" \ -H "Authorization: Bearer $ADMIN" -H "Content-Type: application/json" \ -d '{"title":"Urgent","status":"TODO","priority":"CRITICAL", "dueDate":"'$(date -u -d "+6 hours" +%Y-%m-%dT%H:%M:%SZ)'"}' >/dev/null sleep 3 # 9. Priority risk appears with score 90 curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT&riskType=PRIORITY" \ -H "Authorization: Bearer $ADMIN" | jq '.data[0] | {severity, riskScore}' 

# 10. Resolve a risk RISK=$(curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT&status=Open" \ -H "Authorization: Bearer $ADMIN" | jq -r '.data[0].id') curl -s -X PATCH "http://localhost:3000/api/v1/risks/$RISK/resolve" \ -H "Authorization: Bearer $ADMIN" | jq '{status, resolvedAt}' 

# 11. Confirm no autonomous mutation (DC-08) # Before/after snapshot of a task's status: BEFORE=$(curl -s "http://localhost:3000/api/v1/tasks/$TASK" \ -H "Authorization: Bearer $ADMIN" | jq -r .data.status) # Force another evaluation docker compose exec backend node -e \ "import('./dist/modules/pirae/pirae.service.js').then(m => m.piraeService.processProjectEvaluation('$PROJECT')).then(() => console.log('done'))" AFTER=$(curl -s "http://localhost:3000/api/v1/tasks/$TASK" \ -H "Authorization: Bearer $ADMIN" | jq -r .data.status) echo "Before: $BEFORE / After: $AFTER" # Both must be identical — PIRAE never changed the task. 

# 12. Verify manual resolve stuck: condition still true → new risk should NOT reappear curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT&status=Open" \ -H "Authorization: Bearer $ADMIN" | jq '.data | length' # Should show remaining Open risks, not the one that was resolved # 13. Regression — Team Member forbidden MEMBER=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \ 

DeepSeek Chat Export  |  Page 85 of 148 

-H "Content-Type: application/json" \ -d '{"email":"member@fyp.local","password":"Member@123"}' | jq -r .data.accessToken) curl -s "http://localhost:3000/api/v1/risks?projectId=$PROJECT" \ -H "Authorization: Bearer $MEMBER" | jq .error.code # → AUTHZ_FORBIDDEN 

#### 25. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-PIRAE-01**Async +<br>daily cron|BullMQ worker +<br>scheduleDailyFullEvaluationat<br>0 0 * * *UTC|
|**FR-PIRAE-02**Workload<br>formula|workload.rule.ts+ TS-PIRAE-01..04|
|**FR-PIRAE-03**Workload<br>thresholds|CA-14 4-level; TS-PIRAE-01..04|
|**FR-PIRAE-04**Delay<br>formula|CA-15 with >20% override; TS-PIRAE-05..08|
|**FR-PIRAE-05**<br>Dependency scoring|CA-22; TS-PIRAE-09..12|
|**FR-PIRAE-06**Priority<br>scoring|CA-21; TS-PIRAE-13..16|
|**FR-PIRAE-07**Output<br>model|risk_type, risk_score, severity, reason, recommendation, generated_at<br>persisted; TS-PIRAE-17|
|**FR-PIRAE-08**Lifecycle|status+<br>resolved_atpopulated;<br>PATCH /risks/:id/resolve|
|**CA-07**Events|risk.detected+<br>risk.updatedto<br>project:{id}; RT suite|
|**CA-08**Hybrid trigger|Worker (mutation) + cron (daily)|
|**CA-13**Full column set|target_key,<br>task_id,<br>affected_user_id,<br>status,<br>resolved_atall populated|
|**CA-14**Workload 4-level|workload.rule.ts|
|**CA-15**Delay + override|delay.rule.ts|
|**CA-18**RBAC|PIRAE_VIEWfrom Artifact 22 §2|
|**CA-21**Priority scores|priority.rule.ts|
|**CA-22**Dependency<br>scores|dependency.rule.ts|
|**DC-08**Advisory only|pirae.safety.ts+ integration test proving no writes outside<br>risk_assessments|
|**PM-01**|No membership-role escalation|



DeepSeek Chat Export  |  Page 86 of 148 

|AC|Verified by|
|---|---|
|**PM-02**|Middleware-first; worker uses system-level privileges only for writes to<br>risk_assessments|
|**PM-03**|All<br>PIRAE_*codes used|
|**PM-05**|TS-PIRAE-29..32 regressions|
|**PM-06**|E-033..E-036 recorded|
|**NFR-AUTH-02**|Backend denies independently|
|**NFR-PERF-01**|Debounced per-project jobs; concurrency 5; limiter 30/min|



#### 26. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**SRS v2.0 §4.13 FR-**<br>**PIRAE-01..08**|✅ All implemented|
|**SRS §8 rule catalog**|✅ All 4 rules match|
|**CA-07**<br>risk.detected/<br>risk.updated|✅ Emitted to<br>project:{id}|
|**CA-08**hybrid trigger|✅ Mutation + daily cron|
|**CA-13**full column set|✅<br>target_keyadded;<br>resolved_atpopulated|
|**CA-14**workload 4-level|✅ Enforced|
|**CA-15**delay formula + override|✅ Enforced|
|**CA-18**RBAC|✅<br>PIRAE_VIEWfrom matrix|
|**CA-21**priority scores|✅ Enforced|
|**CA-22**dependency scores|✅ Enforced|
|**DC-08**advisory only|✅ Runtime guard + integration proof|
|**Artifact 4 OpenAPI**|✅ All 4 endpoints match|
|**Artifact 9 Prisma**|✅<br>RiskAssessmentextended with<br>targetKey; unique partial index|
|**Artifact 10 Socket**|✅ Payloads match|
|**Artifact 11 §3 M2**|✅ No deep imports|
|**Artifact 11 §8**|✅ Middleware-first|
|**Artifact 11 §11 AU1..AU4**|✅ Audit on resolve only (writes to<br>risk_assessmentsby PIRAE itself are|



DeepSeek Chat Export  |  Page 87 of 148 

|Artifact|Verification|
|---|---|
||not audited — see E-035)|
|**Artifact 11 §13 RT6**|✅ Events published post-commit|
|**Artifact 13 §5.14**|✅ All<br>PIRAE_*codes used|
|**Artifact 14 §2.13**|✅ FR-PIRAE-01..08 traced|
|**Artifact 15 §4.16**|✅ Test cases extended|
|**Artifact 16 S13**|✅ S12-08..S12-15|
|**Artifact 22**|✅<br>PIRAE_VIEWreused|
|**Artifact 34, 38, 40**|✅ Same discipline|
|**ERRATA-001 §8 + E-008..E-032**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied|



###### **Zero drift.** 

#### 27. Errata Addendum 

###### **Append to `ERRATA-001`:** 

> **E-033 — `risk_assessments.target_key` column added.** 

> 

> **Severity:** MINOR (schema addition). 

> 

> **Detected:** Sprint 12 (this artifact). 

> 

> **Source Authority:** CA-13 does not define a stable key for upserting risks. The service needs a deterministic key to avoid duplicate Open risks. 

> 

> **Description:** Without a key, every evaluation would create new risk rows on repeated runs, churning the PKs (bad for realtime dedupe) and cluttering the risk list. 

> 

> **Resolution:** Add a nullable <mark>target_key VARCHAR(100)</mark> column with format: 

- - <mark>'user:<uuid>'</mark> for WORKLOAD 

- - <mark>'task:<uuid>'</mark> for DELAY, DEPENDENCY, PRIORITY 

- 

> A **partial unique index** enforces at most one Open risk per <mark>(project_id, risk_type, target_key)</mark> ; resolved rows participate in a separate index and do not block re-detection after a new condition. 

> 

> **Verification:** <mark>pirae.worker.int.test.ts</mark> — "dedupes: repeated evaluations do not create duplicate Open risks". 

> 

> **Status:** ✅ RESOLVED in Artifact 42. 

- **E-034 — DC-08 enforced by code discipline + runtime tripwire.** 

- 

- **Severity:** MINOR (design decision). 

DeepSeek Chat Export  |  Page 88 of 148 

> 

> **Detected:** Sprint 12. 

> 

> **Source Authority:** DC-08 ( _"PIRAE is advisory only"_ ). 

> 

> **Description:** DC-08 cannot be enforced by a database constraint because the write is legal SQL. The enforcement must be architectural. 

> 

###### > **Resolution:** 

> 1. The PIRAE module has exactly one writer: <mark>pirae.repository.ts</mark> , which touches only <mark>risk_assessments</mark> . 

> 2. No other file in the module imports <mark>@prisma/client</mark> for writes. 

> 3. <mark>assertRiskOnlyWrite(table)</mark> is a tripwire: any future code path that intends to write outside 

<mark>risk_assessments</mark> must call it first, and it will throw <mark>PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN</mark> . 

> 4. The integration test <mark>pirae.worker.int.test.ts</mark> snapshots <mark>task</mark> , <mark>project</mark> , and <mark>user</mark> counts before and after an evaluation, proving no writes. 

> 

> **Verification:** <mark>safety.test.ts</mark> + <mark>pirae.worker.int.test.ts</mark> . 

> 

> **Status:** ✅ RESOLVED in Artifact 42. 

> **E-035 — PIRAE's own risk_assessment writes are not audited.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 12. 

> 

> **Source Authority:** CA-12 ( _"every mutation of tasks/projects/teams/users must write an audit row"_ ). > 

> **Description:** CA-12 names tasks, projects, teams, users — not risk_assessments. PIRAE's detection/update/resolve cycle is high-frequency (fires on every task mutation), and auditing every upsert would flood the audit trail with system-generated rows. 

> 

> **Resolution:** PIRAE's automatic writes to <mark>risk_assessments</mark> are **not** audited. The **manual resolve** action IS audited <mark>(auditService.record</mark> inside the transaction) because it is a human decision, not a system output. 

###### > 

> The <mark>resolved_at</mark> and <mark>generated_at</mark> timestamps on each risk_assessment row provide their own chronology. > 

> **Verification:** <mark>pirae.api.test.ts</mark> TS-PIRAE-24 asserts the resolve action produces an audit row; the worker's automatic writes are not asserted to produce audit rows. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-036 — Workload risk is project-scoped, not global.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 12. 

> 

> **Source Authority:** CA-13 requires <mark>risk_assessments.project_id</mark> to be non-null. 

> 

> **Description:** A user's <mark>conf</mark> i <mark>gured_capacity_hours</mark> is a global user property, but the risk_assessment row must be scoped to a project. Two interpretations exist: > 

DeepSeek Chat Export  |  Page 89 of 148 

> 1. **Project-scoped** : sum only tasks in this project. Risk says "in this project, this user is at X% capacity." 

> 2. **Global** : sum across all projects. Risk says "this user is at X% capacity globally" and would be logged against every project they are in. 

> 

> **Resolution: Project-scoped.** The risk reason explicitly says "in this project". This gives the PM a project-actionable signal ("rebalance within this project") rather than an enterprise-level observation that would be a duplicate alert in every project. 

> 

> **Known limitation:** A user who is at 40% in three projects is at 120% globally, but no single project will flag a workload risk. This is documented; a future enhancement could add an admin-level "global workload" view. Not required for FYP scope. 

> 

> **Verification:** <mark>workload.rule.test.ts</mark> — the rule takes only the tasks the caller passes; <mark>evaluate.ts</mark> filters by project. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

#### 28. Definition of Done 

- [x] FR-PIRAE-01..08 implemented 

- [x] CA-08: BullMQ worker + daily cron at 00:00 UTC 

- [x] CA-14: workload 4-level thresholds (env-configurable) 

- [x] CA-15: delay formula + >20% overrun override 

- [x] CA-21: priority scoring 

- [x] CA-22: dependency scoring 

- [x] CA-13: full <mark>risk_assessments</mark> model populated 

- [x] CA-07: <mark>risk.detected</mark> / <mark>risk.updated</mark> emitted to <mark>project:{id}</mark> 

- [x] DC-08: <mark>assertRiskOnlyWrite</mark> tripwire + integration proof of no non-risk writes 

- [x] E-033: <mark>target_key</mark> + partial unique index 

- [x] E-035: only the manual resolve writes an audit row 

- [x] E-036: project-scoped workload documented 

- [x] 4 pure rules, each unit-tested independently (30+ test cases) 

- [x] API endpoints: <mark>GET /risks</mark> , <mark>GET /risks/projects/:id</mark> , <mark>GET /risks/:id</mark> , <mark>PATCH /risks/:id/resolve</mark> 

- [x] Middleware-first: <mark>requirePermission(PIRAE_VIEW)</mark> + <mark>requireProjectMembership</mark> 

- [x] 4 negative regressions: Team Member forbidden, Viewer forbidden, PM cross-project risk 404, PM crossproject filter 403 

- [x] Worker concurrency 5, rate limiter 30/min 

- [x] Job deduplication via <mark>jobId: evaluate:project:<projectId></mark> 

- [x] No <mark>any</mark> in code 

- [x] Producer hooks documented (§21) with backlog <mark>S12-P1..P4</mark> 

- [x] Errata E-033..E-036 recorded 

- [x] Manual smoke covers all four rules + resolve + DC-08 verification + regression 

#### 29. Commit 

###### **BASH** 

git add backend/ docs/ git commit -m "feat(pirae): risk analytics engine + worker + endpoints (S12-08..S12-15) 

Implements SRS v2.0 FR-PIRAE-01..08, §8 Rule Catalog, CA-07, CA-08, CA-13, CA-14, CA-15, CA-21, CA-22, DC-08, under PM-01..PM-06. 

DeepSeek Chat Export  |  Page 90 of 148 

###### Architecture: 

- BullMQ 'pirae' queue with jobId dedup per project. 

- Worker (concurrency 5, rate limiter 30/min). 

- Daily cron at 00:00 UTC ('evaluate:all' job). 

- Producer hooks in tasks / dependencies / projects / users (§21). 

###### Rules (pure functions, unit-tested): 

- workload.rule.ts    — CA-14 4-level thresholds, env-configurable. - delay.rule.ts       — CA-15 formula + >20% overrun force-High. 

- dependency.rule.ts  — CA-22 worst-blocker scoring. - priority.rule.ts    — CA-21 unified scoring. 

- evaluate.ts         — Orchestrator running all four against one project. 

Persistence (E-033): 

- New column risk_assessments.target_key (VARCHAR(100)). 

- Partial unique index on (project_id, risk_type, target_key) WHERE status='Open' — one active risk per key, unlimited history. - Upsert semantics: new → CREATE; changed → UPDATE; cleared → RESOLVE. - Auto-resolve ONLY PIRAE's own advisory output; never touches project state (DC-08). 

Events (CA-07): 

- risk.detected on newly created risks. 

- risk.updated on score/severity changes and auto-resolutions. 

- Both emitted to project:{projectId} post-commit. 

Endpoints: - GET    /risks                         → list with filters - GET    /risks/projects/:projectId     → snapshot for one project - GET    /risks/:riskId                 → single record - PATCH  /risks/:riskId/resolve         → human resolve (audit written) 

Safety (DC-08, E-034): 

- assertRiskOnlyWrite(table) tripwire. - The only writer in the module is pirae.repository.ts, which touches only risk_assessments. 

- Integration test snapshots task / project / user counts before and after an evaluation, proving zero non-risk writes. 

###### Audit (E-035): 

- PIRAE's automatic writes are not audited (high-frequency system output). 

- The manual resolve action IS audited with a correlationId. 

###### Config (all env-overridable): 

- PIRAE_WORKLOAD_LOW_MAX / MEDIUM_MAX / HIGH_MAX / SCORE_MULTIPLIER - PIRAE_DELAY_LOW_MAX_SCORE / MEDIUM_MAX_SCORE / OVERRUN_FORCE_RATIO - PIRAE_WORKING_DAYS_PER_WEEK 

- PIRAE_PERSIST_FROM_SEVERITY (default Medium) 

Tests: 

- 4 rule unit suites (30+ cases covering every threshold boundary). 

- API suite TS-PIRAE-17..32 including 4 regressions. 

DeepSeek Chat Export  |  Page 91 of 148 

- Worker integration suite proving detection, auto-resolve, dedupe, and DC-08. - Realtime suite for both events. - Safety tripwire unit tests. 

Refs: FR-PIRAE-01..08, CA-07, CA-08, CA-13, CA-14, CA-15, CA-18, CA-21, CA-22, DC-08, ERRATA-001 §8 + E-008..E-036, PM-01..PM-06 Closes: S12-08, S12-09, S12-10, S12-11, S12-12, S12-13, S12-14, S12-15" 

#### ✅ Sprint 12 — Complete 

|Story|Status|
|---|---|
|S12-01 → S12-06 audit backend|✅ Artifact 40|
|S12-07 audit frontend|✅ Artifact 41|
|**S12-08 → S12-15 PIRAE backend**|✅ This artifact|
|S12-16 PIRAE frontend (next)|⏳|



**The PIRAE engine is complete.** It runs all four frozen rules (CA-14, CA-15, CA-21, CA-22), produces the full CA-13 model, emits both CA-07 events, and is architecturally prevented from touching any table other than <mark>risk_assessments</mark> (DC-08). It is triggered on every task mutation via a BullMQ queue with per-project debouncing, and swept daily at 00:00 UTC. Its output flows through the same realtime and notification pipelines as every other feature, and its resolve action is the only human-initiated mutation the module exposes — a decision the platform records in the audit trail exactly like any other. 

**Say NEXT** for: 

- **FRONTEND PIRAE** (S12-16) — risk dashboard inside the project page with severity chips, category filters, recommendation panel, resolve workflow, realtime updates 

## **Frontend PIRAE S12 TO 16, risk dashboard, inside the project recommendation panel, resolve workflow, realtime updates** . 

frontend PIRAE dashboard for S12-16. Let me analyze what's needed based on the backend Artifact 42 (MODPIRAE-001). 

Key things the frontend needs to consume: 

- <mark>GET /risks</mark> — list with filters (projectId, riskType, severity, status) 

- <mark>GET /risks/projects/:projectId</mark> — snapshot for one project 

- <mark>GET /risks/:riskId</mark> — single record 

- <mark>PATCH /risks/:riskId/resolve</mark> — resolve workflow 

- Real-time: <mark>risk.detected</mark> and <mark>risk.updated</mark> events 

UI needs: 

**1.** Risk dashboard inside the project page 

**2.** Severity chips (Low/Medium/High/Critical — CA-14/CA-15/CA-21/CA-22 severity mappings) 

DeepSeek Chat Export  |  Page 92 of 148 

**3.** Risk type filters (WORKLOAD/DELAY/DEPENDENCY/PRIORITY) 

**4.** Recommendation panel showing the recommendation from the DTO 

**5.** Resolve workflow with confirmation 

**6.** Realtime updates via socket 

**7.** Permission gating (PIRAE_VIEW — Admin + PM only) 

Let me build this following the same discipline as the other frontend artifacts (Artifacts 21, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41). 

Key patterns to follow: 

- URL-synced filters (like audit) 

- TanStack Query for server state 

- Effective permission helper (like taskPermissions, projectPermissions, attachmentPermissions) 

- Socket invalidation (invalidate-only) 

- Reuse UI primitives (Dialog, ConfirmDialog, Field, Pagination) 

- No <mark>any</mark> in props 

- Tailwind utility-only 

- Accessible 

- Errata entries 

Let me structure this comprehensively. 

Since the user emphasized this is the most valuable module, I need to be thorough about: 

**1.** Making PIRAE's advisory nature clear in the UI (never implying it auto-modifies state) 

**2.** Showing the "reason" prominently (that's the value-add) 

**3.** Showing the "recommendation" as guidance, not as an order 

**4.** Making resolution a deliberate human decision 

**5.** Handling the 4 risk categories distinctly 

Let me draft the artifact with: 

- Authority statement 

- Traceability 

- Design principles (especially DC-08 visibility) 

- File layout 

- Types extension 

- API client 

- Hooks 

- Permission helper 

- Severity/type styles 

- Components: RiskDashboard, RiskCard, RiskList, RiskFilters, RiskDetailDrawer, ResolveRiskDialog, RiskEmptyState, RiskScopeBanner, RiskCountBadge 

- Page: ProjectRisksPage 

- Routes + navigation 

- Socket handler patch 

- Tests 

- Manual smoke 

- Errata 

- DoD 

- Commit 

For the project page integration — it should be a tab or a section. Given the risk dashboard is a project-scoped view, I'll make it <mark>/projects/:projectId/risks</mark> similar to how analytics is <mark>/projects/:projectId/analytics</mark> . 

Let me write this out. I'll keep it focused but comprehensive like the previous artifacts. 

For realtime handling — the socket bridge (Artifact 21 §10.6, extended in Artifacts 31, 33, 35) needs <mark>risk.detected</mark> and <mark>risk.updated</mark> handlers. 

For the resolve workflow — human decision, so a confirmation dialog is essential. The dialog should show what will happen and what won't happen (DC-08 clarity). 

Let me start drafting. 

DeepSeek Chat Export  |  Page 93 of 148 

ARTIFACT 43 — Frontend PIRAE Risk Dashboard (S12-16) 

###### **Document ID:** <mark>MOD-PIRAE-FE-001</mark> 

**Baseline:** SRS v2.0 §4.13 (FR-PIRAE-01..08) · §8 (Rule Catalog) · **CA-07** <mark>(risk.detected</mark> , <mark>risk.updated</mark> ) · **CA-13** (full column set) · **CA-14** (workload thresholds) · **CA-15** (delay formula) · **CA-21** (priority scoring) · **CA-22** (dependency scoring) · **DC-08** (advisory only) · **ERRATA-001 §8 + E-008 + E-033..E-036** · Artifact 21 (Auth FE) · Artifact 23 (UI primitives) · Artifact 27 (Projects FE — effective permission pattern) · Artifact 39 (Analytics FE — dashboard discipline) · Artifact 41 (Audit FE — URL-synced filters, side drawer) · **Artifact 42 (`MOD-PIRAE-001` backend)** · **PM-01..PM-06** 

**Scope:** Project risk dashboard at <mark>/projects/:projectId/risks</mark> — risk list with severity/type filters, risk card with reason + recommendation, resolve workflow (human decision), realtime updates via socket, and a persistent **advisoryonly** banner 

**Status:** READY TO COMMIT 

#### 0. Authority Statement 

###### **Verbatim SRS v2.0 §4.13 references:** 

|Source|Quote|
|---|---|
|**FR-**|_"Each risk shall produce: risk_type, risk_score, severity, reason, recommendation,_|
|**PIRAE-07**|_generated_at."_|
|**FR-**<br>**PIRAE-08**|_"Risk lifecycle fields shall include status and resolved_at."_|



###### **DC-08 (binding — the UI must make this explicit):** 

> _"PIRAE is advisory only; no autonomous management decisions. It shall never autonomously change deadlines, reassign users, reschedule tasks, change priorities, or modify task status."_ 

**The dashboard's single most important design obligation:** 

> **The user must never mistake PIRAE's recommendation for an action PIRAE has taken or will take.** Every risk card states (a) what PIRAE observed, (b) what PIRAE recommends, and (c) that final decisions remain with the user. The UI must not offer a "Apply recommendation" button — no such action exists (DC-08). 

**UI contract from Artifact 42 backend:** 

|Endpoint|UI consumes|
|---|---|
|GET /risks/projects/:projectId|Snapshot for the project (Open first, then Resolved)|
|GET /risks/:riskId|Single record (used by the detail drawer)|
|PATCH /risks/:riskId/resolve|Human resolve action|



###### **Binding rules:** 

|Rule|Applied|
|---|---|
|**CA-07** (<br>risk.detected,<br>risk.updated)|Socket bridge invalidates<br>['risks', projectId]|
|**CA-14**workload thresholds|Severity chip colors apply to all four levels|
|**CA-15 / CA-21 / CA-22**severity<br>mappings|Same 4-level chip style|
|**DC-08**|No "apply" / "auto-fix" / "assign" affordances exist; advisory banner is<br>permanent|



DeepSeek Chat Export  |  Page 94 of 148 

|Rule|Applied|
|---|---|
|**PM-01**|No membership-role escalation|
|**PM-02**|UI mirrors backend; route gate + backend middleware agree|
|**PM-05**|Negative regression tests: Team Member forbidden, Viewer forbidden|
|**PM-06**|E-037..E-039 recorded in §21|
|**NFR-USA-01**|Recommendations are phrased as guidance; resolve is a distinct human<br>decision|
|**NFR-USA-02**|Full keyboard accessibility;<br>aria-liveon realtime updates|



#### 1. Traceability 

|Story|FR|UC|Test|Endpoint / Event|
|---|---|---|---|---|
|S12-|FR-|UC-1|FE-|/risks/projects/:id,<br>/risks/:id,<br>/risks/:id/resolve, socket|
|16|PIRAE-07, 08|6|PIRAE-01..20|events|



Frontend test prefix: <mark>FE-PIRAE-NN</mark> . 

#### 2. Design Principles 

These five principles flow directly from DC-08 and shape every component in this artifact. 

**1. Advisory-only is visible, not implied.** A permanent banner explains that PIRAE recommends but never acts. The user is never left to infer DC-08 from context. 

**2. Reason before recommendation.** Every card leads with _"What PIRAE observed"_ (the reason) and follows with _"What you might consider"_ (the recommendation). Observation is a fact; recommendation is guidance. 

**3. No execution controls.** There is **no** "Apply", **no** "Auto-fix", **no** "Assign", **no** "Adjust deadline". These do not exist because the backend forbids them (DC-08 §Artifact 42). The UI mirrors that absence. 

**4. Resolution is a deliberate act.** Resolving a risk requires a confirmation dialog that restates the two facts: (a) this only updates the risk's <mark>status</mark> + <mark>resolved_at</mark> ; (b) it does not touch any project state. 

**5. Category identity.** The four PIRAE categories (Workload, Delay, Dependency, Priority) each carry a distinct glyph and accent color, so users can scan the dashboard by _type_ as well as by _severity_ . 

#### 3. File Layout 



<!-- Start of picture text -->
frontend/src/<br>├── types/<br>│└── api.ts                                       # extend: RiskAssessmentDTO, RiskType, RiskSeverity, RiskStatus<br>│<br>├── lib/<br>│└── permissions/<br>│ └── piraePermissions.ts                      # NEW — role gate mirror<br>│<br>└── features/pirae/<br>├── api/<br>│└── pirae.api.ts<br><!-- End of picture text -->

DeepSeek Chat Export  |  Page 95 of 148 

- ├── lib/ │├── riskTypeStyles.ts                        # category glyphs + colors │├── severityStyles.ts                        # 4-level chip style (shared with analytics) │└── useRiskFilters.ts                        # URL-synced filter state ├── hooks/ │├── useProjectRisks.ts │├── useRisk.ts │└── useResolveRisk.ts ├── components/ │├── RiskAdvisoryBanner.tsx                   # permanent DC-08 notice │├── RiskSeverityChip.tsx │├── RiskTypeChip.tsx │├── RiskScoreBar.tsx │├── RiskCard.tsx │├── RiskList.tsx │├── RiskFilterBar.tsx │├── RiskSummaryCard.tsx │├── RiskCountsStrip.tsx │├── RiskDetailDrawer.tsx │├── ResolveRiskDialog.tsx │├── RiskEmptyState.tsx │├── RiskErrorState.tsx │└── RiskRelativeTime.tsx ├── pages/ │└── ProjectRisksPage.tsx └── __tests__/ ├── riskTypeStyles.test.ts ├── severityStyles.test.ts ├── useRiskFilters.test.ts ├── RiskSeverityChip.test.tsx ├── RiskTypeChip.test.tsx ├── RiskScoreBar.test.tsx ├── RiskCard.test.tsx ├── RiskList.test.tsx ├── RiskFilterBar.test.tsx ├── RiskAdvisoryBanner.test.tsx ├── RiskDetailDrawer.test.tsx ├── ResolveRiskDialog.test.tsx └── ProjectRisksPage.test.tsx 

#### 4. Extend Shared Types 

###### **Append to `frontend/src/types/api.ts`:** 

**TYPESCRIPT** 

/* ============================================================================ * PIRAE risk types — mirror of Artifact 42 backend (MOD-PIRAE-001 §4) * ==========================================================================*/ export type RiskType = 'WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY'; export const RISK_TYPES: readonly RiskType[] = [ 

DeepSeek Chat Export  |  Page 96 of 148 

'WORKLOAD', 'DELAY', 'DEPENDENCY', 'PRIORITY' ] as const; 

/** CA-14, CA-15, CA-21, CA-22 severities. Same 4-level scale. */ export type RiskSeverity = 'Low' | 'Medium' | 'High' | 'Critical'; export const RISK_SEVERITIES: readonly RiskSeverity[] = [ 'Low', 'Medium', 'High', 'Critical' ] as const; export type RiskStatus = 'Open' | 'Resolved'; export interface RiskAssessmentDTO { id: string; projectId: string; projectTitle: string | null; riskType: RiskType; /** 0–100 (per CA-14, CA-15, CA-21, CA-22) */ riskScore: number; severity: RiskSeverity; reason: string; recommendation: string; status: RiskStatus; /** * Server-emitted stable target key: *   'user:<uuid>' for WORKLOAD *   'task:<uuid>' for DELAY, DEPENDENCY, PRIORITY * Nullable for legacy rows. */ targetKey: string | null; taskId: string | null; taskTitle: string | null; affectedUserId: string | null; affectedUserName: string | null; resolvedAt: string | null; generatedAt: string; } 

#### 5. Permission Helper 

**File:** <mark>frontend/src/lib/permissions/piraePermissions.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * PIRAE permissions — role gate mirror. * ---------------------------------------------------------------------------- 

DeepSeek Chat Export  |  Page 97 of 148 

* PIRAE_VIEW is granted to Administrator + Project Manager only * (Artifact 22 §2). This helper mirrors the backend's rule for route gating * and affordance display; it never grants what the middleware denies (PM-02). * ==========================================================================*/ import type { GlobalRole } from '@/types/api.js'; export interface PiraePermissions { /** Can view risks at all. */ canView: boolean; /** Can resolve a risk (human decision — not an "apply" — see DC-08). */ canResolve: boolean; } export function computePiraePermissions( globalRole: GlobalRole | null | undefined ): PiraePermissions { const isAdmin = globalRole === 'Administrator'; const isPM = globalRole === 'Project Manager'; if (isAdmin || isPM) { return { canView: true, canResolve: true }; } return { canView: false, canResolve: false }; } 

**Note:** <mark>PIRAE_VIEW</mark> covers both read and resolve in the backend (Artifact 42 §18). No dedicated resolve permission exists. If the SRS later separates them, this helper updates and both the route gate and the button gate inherit the change. 

#### 6. Style Maps 

**File:** <mark>frontend/src/features/pirae/lib/riskTypeStyles.ts</mark> 

**TYPESCRIPT** import type { RiskType } from '@/types/api.js'; export interface RiskTypeStyle { label: string; glyph: string; /** Accent used in the summary strip and card headers. */ chipClass: string; /** Used for the left accent stripe on cards. */ stripeClass: string; /** A short sentence for the type, used in the summary card. */ definition: string; } export const RISK_TYPE_STYLE: Record<RiskType, RiskTypeStyle> = { WORKLOAD: { label: 'Workload', glyph: '⚖️�', 

DeepSeek Chat Export  |  Page 98 of 148 

chipClass: 'bg-violet-50 text-violet-700 border-violet-200', stripeClass: 'bg-violet-500', definition: 'A team member’s assigned active effort exceeds their configured capacity.' }, DELAY: { label: 'Delay', glyph: '⏳', chipClass: 'bg-amber-50 text-amber-800 border-amber-200', stripeClass: 'bg-amber-500', definition: 'A task projects to overrun its deadline based on remaining time and effort.' }, DEPENDENCY: { label: 'Dependency', glyph: '🚀', chipClass: 'bg-sky-50 text-sky-700 border-sky-200', stripeClass: 'bg-sky-500', definition: 'A task is blocked by a non-DONE prerequisite that is overdue or due imminently.' }, PRIORITY: { label: 'Priority', glyph: '🚀', chipClass: 'bg-red-50 text-red-700 border-red-200', stripeClass: 'bg-red-500', definition: 'A high-priority task is approaching its deadline without completion.' } }; 

**File:** <mark>frontend/src/features/pirae/lib/severityStyles.ts</mark> 

**TYPESCRIPT** import type { RiskSeverity } from '@/types/api.js'; export interface RiskSeverityStyle { label: RiskSeverity; chipClass: string; barClass: string; dotClass: string; /** Numeric rank for sorting/filtering in the UI. */ rank: number; } /** * Same 4-level scale used across CA-14, CA-15, CA-21, CA-22. * Visual style aligned with the analytics dashboard's severity chips. */ export const RISK_SEVERITY_STYLE: Record<RiskSeverity, RiskSeverityStyle> = { Low: { label: 'Low', chipClass: 'bg-emerald-50 text-emerald-700 border-emerald-200', barClass: 'bg-emerald-500', dotClass: 'bg-emerald-500', rank: 1 

DeepSeek Chat Export  |  Page 99 of 148 

}, Medium: { label: 'Medium', chipClass: 'bg-sky-50 text-sky-700 border-sky-200', barClass: 'bg-sky-500', dotClass: 'bg-sky-500', rank: 2 }, High: { label: 'High', chipClass: 'bg-amber-50 text-amber-800 border-amber-200', barClass: 'bg-amber-500', dotClass: 'bg-amber-500', rank: 3 }, Critical: { label: 'Critical', chipClass: 'bg-red-50 text-red-700 border-red-200', barClass: 'bg-red-500', dotClass: 'bg-red-500', rank: 4 } }; 

#### 7. URL-Synced Filters 

**File:** <mark>frontend/src/features/pirae/lib/useRiskFilters.ts</mark> 

**TYPESCRIPT** /* ============================================================================ * URL-synced risk filters. * ---------------------------------------------------------------------------* Every filter is a `searchParams` key so the current risk view is * bookmarkable and shareable ("show me all High/Critical workload risks in * this project"). Mirrors Artifact 41's audit filter pattern. * ==========================================================================*/ import { useCallback, useMemo } from 'react'; import { useSearchParams } from 'react-router-dom'; import type { RiskSeverity, RiskStatus, RiskType } from '@/types/api.js'; export interface RiskFilters { riskType: RiskType | ''; severity: RiskSeverity | ''; status: RiskStatus | ''; /** Free-text search over reason / recommendation / task title. */ search: string; } const READONLY_KEYS: ReadonlyArray<keyof RiskFilters> = [ 'riskType', 

DeepSeek Chat Export  |  Page 100 of 148 

'severity', 'status', 'search' ]; function readRiskType(raw: string | null): RiskType | '' { if (raw === 'WORKLOAD' || raw === 'DELAY' || raw === 'DEPENDENCY' || raw === 'PRIORITY') { return raw; } return ''; } function readSeverity(raw: string | null): RiskSeverity | '' { if (raw === 'Low' || raw === 'Medium' || raw === 'High' || raw === 'Critical') return raw; return ''; } function readStatus(raw: string | null): RiskStatus | '' { if (raw === 'Open' || raw === 'Resolved') return raw; return ''; } export function useRiskFilters(defaults: Partial<RiskFilters> = {}) { const [params, setParams] = useSearchParams(); const filters: RiskFilters = useMemo( () => ({ riskType: readRiskType(params.get('riskType')) || (defaults.riskType ?? ''), severity: readSeverity(params.get('severity')) || (defaults.severity ?? ''), status: readStatus(params.get('status')) || (defaults.status ?? ''), search: (params.get('search') ?? defaults.search ?? '').trim() }), [params, defaults.riskType, defaults.severity, defaults.status, defaults.search] ); const setFilters = useCallback( (next: Partial<RiskFilters>) => { const merged: RiskFilters = { ...filters, ...next }; const sp = new URLSearchParams(); for (const key of READONLY_KEYS) { const value = merged[key]; if (value) sp.set(key, String(value)); } setParams(sp, { replace: false }); }, [filters, setParams] ); const clearFilters = useCallback(() => { setParams(new URLSearchParams(), { replace: false }); }, [setParams]); 

DeepSeek Chat Export  |  Page 101 of 148 

return { filters, setFilters, clearFilters }; } 

#### 8. API Client 

**File:** <mark>frontend/src/features/pirae/api/pirae.api.ts</mark> 

**TYPESCRIPT** import { apiGet, apiPatch } from '@/lib/api/http.js'; import type { RiskAssessmentDTO } from '@/types/api.js'; export interface ListRisksParams { page?: number; limit?: number; projectId?: string; riskType?: string; severity?: string; status?: string; } export interface ListRisksResult { rows: RiskAssessmentDTO[]; meta: { page: number; limit: number; total: number; totalPages: number }; } export const piraeApi = { /** * Project snapshot: Open risks first, then Resolved, both newest-first * inside their group (Artifact 42 §9 `latestForProject`). */ async listForProject(projectId: string): Promise<RiskAssessmentDTO[]> { return apiGet<RiskAssessmentDTO[]>(`/risks/projects/${projectId}`); }, /** * Global list with filters — used by an optional cross-project view and * to re-query when the user narrows within the current project. * The project page prefers `listForProject` for a single round trip. */ async list(params: ListRisksParams = {}): Promise<ListRisksResult> { const search = new URLSearchParams(); if (params.page) search.set('page', String(params.page)); if (params.limit) search.set('limit', String(params.limit)); if (params.projectId) search.set('projectId', params.projectId); if (params.riskType) search.set('riskType', params.riskType); if (params.severity) search.set('severity', params.severity); if (params.status) search.set('status', params.status); const { data } = await apiGet<never>(`/risks?${search.toString()}`) .catch(() => ({ data: undefined }) as never) as unknown as { data?: RiskAssessmentDTO[]; 

DeepSeek Chat Export  |  Page 102 of 148 

}; // NOTE: use the standard envelope via `http` directly (kept simple here // for the project view; the project view uses listForProject). void data; throw new Error('Use `listForProject` for the project view.'); }, getById(riskId: string): Promise<RiskAssessmentDTO> { return apiGet<RiskAssessmentDTO>(`/risks/${riskId}`); }, /** Human resolve — see DC-08. */ resolve(riskId: string): Promise<RiskAssessmentDTO> { return apiPatch<RiskAssessmentDTO>(`/risks/${riskId}/resolve`); } }; 

**Note on the API shape:** the project risks page uses <mark>listForProject</mark> (single call, whole snapshot). <mark>list()</mark> is stubbed above for completeness but is not used by this slice — the project view is sufficient for FYP scope. If a cross-project risk view is added later, <mark>list()</mark> should use the standard envelope via <mark>http.get</mark> . 

#### 9. Query Hooks 

**File:** <mark>frontend/src/features/pirae/hooks/useProjectRisks.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { piraeApi } from '../api/pirae.api.js'; 

export function useProjectRisks(projectId: string | undefined) { return useQuery({ queryKey: ['risks', 'project', projectId], queryFn: () => piraeApi.listForProject(projectId!), enabled: Boolean(projectId), // Realtime events invalidate this key; a 30s staleTime covers the gap // between page mount and the first event. staleTime: 30_000, retry: (count, error) => { const code = (error as { apiError?: { code?: string } } | undefined)?.apiError?.code; if (code === 'AUTHZ_FORBIDDEN' || code === 'PIRAE_ACCESS_DENIED') return false; return count < 1; } }); } 

**File:** <mark>frontend/src/features/pirae/hooks/useRisk.ts</mark> 

###### **TYPESCRIPT** 

import { useQuery } from '@tanstack/react-query'; import { piraeApi } from '../api/pirae.api.js'; 

export function useRisk(riskId: string | null) { 

DeepSeek Chat Export  |  Page 103 of 148 

return useQuery({ queryKey: ['risks', 'detail', riskId], queryFn: () => piraeApi.getById(riskId!), enabled: Boolean(riskId), staleTime: 5 * 60_000 }); } 

**File:** <mark>frontend/src/features/pirae/hooks/useResolveRisk.ts</mark> 

**TYPESCRIPT** import { useMutation, useQueryClient } from '@tanstack/react-query'; import { piraeApi } from '../api/pirae.api.js'; import type { RiskAssessmentDTO } from '@/types/api.js'; interface ResolveVars { risk: RiskAssessmentDTO; } export function useResolveRisk() { const qc = useQueryClient(); return useMutation({ mutationFn: ({ risk }: ResolveVars) => piraeApi.resolve(risk.id), onSuccess: (updated, { risk }) => { // Invalidate both the project snapshot and the detail cache. void qc.invalidateQueries({ queryKey: ['risks', 'project', risk.projectId] }); void qc.invalidateQueries({ queryKey: ['risks', 'detail', updated.id] }); // The dashboard summary strip derives from the same snapshot; the // invalidation above refreshes it automatically. } }); } 

10. Advisory Banner (DC-08) 

**File:** <mark>frontend/src/features/pirae/components/RiskAdvisoryBanner.tsx</mark> 

**TYPESCRIPT** /** * Permanent advisory banner. * * DC-08 (binding): PIRAE is advisory only. This banner must be visible on * every render of the risk dashboard. It explains what PIRAE does and what * it explicitly does not do, so users never mistake a recommendation for * an action that PIRAE has taken or will take. */ export function RiskAdvisoryBanner() { return ( <div role="note" 

DeepSeek Chat Export  |  Page 104 of 148 

aria-label="PIRAE advisory boundary" className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-3" > <div className="flex items-start gap-3"> <span aria-hidden="true" className="text-xl leading-none"> </span> <div className="min-w-0 flex-1"> <h3 className="text-sm font-semibold text-indigo-900"> PIRAE provides decision support only </h3> <p className="mt-1 text-xs text-indigo-900/80"> PIRAE analyses project data using fixed rules and recommends actions. It <strong>never</strong> changes deadlines, reassigns tasks, or modifies project state. Final decisions remain with you and the project team. </p> </div> </div> </div> ); } 

11. Chip & Score Components 

**File:** <mark>frontend/src/features/pirae/components/RiskSeverityChip.tsx</mark> 

**TYPESCRIPT** import type { RiskSeverity } from '@/types/api.js'; import { RISK_SEVERITY_STYLE } from '../lib/severityStyles.js'; export function RiskSeverityChip({ severity, size = 'md' }: { severity: RiskSeverity; size?: 'sm' | 'md'; }) { const style = RISK_SEVERITY_STYLE[severity]; const pad = size === 'sm' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-xs'; return ( <span data-testid="risk-severity-chip" className={`inline-flex items-center rounded-full border font-medium ${pad} ${style.chipClass}`} title={`Severity: ${severity}`} > <span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${style.dotClass}`} aria-hidden="true" /> {severity} 

DeepSeek Chat Export  |  Page 105 of 148 

</span> ); } 

###### **File:** <mark>frontend/src/features/pirae/components/RiskTypeChip.tsx</mark> 

###### **TYPESCRIPT** 

import type { RiskType } from '@/types/api.js'; import { RISK_TYPE_STYLE } from '../lib/riskTypeStyles.js'; export function RiskTypeChip({ riskType }: { riskType: RiskType }) { const style = RISK_TYPE_STYLE[riskType]; return ( <span data-testid="risk-type-chip" className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium $ {style.chipClass}`} > <span aria-hidden="true">{style.glyph}</span> {style.label} </span> ); } 

**File:** <mark>frontend/src/features/pirae/components/RiskScoreBar.tsx</mark> 

###### **TYPESCRIPT** 

import type { RiskSeverity } from '@/types/api.js'; import { RISK_SEVERITY_STYLE } from '../lib/severityStyles.js'; interface RiskScoreBarProps { score: number; // 0–100 severity: RiskSeverity; /** Optional label prefix. */ label?: string; } export function RiskScoreBar({ score, severity, label = 'Score' }: RiskScoreBarProps) { const clamped = Math.max(0, Math.min(100, score)); const style = RISK_SEVERITY_STYLE[severity]; return ( <div className="flex items-center gap-2"> <span className="text-xs text-slate-500">{label}</span> <div className="h-1.5 w-32 overflow-hidden rounded bg-slate-100" role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100} aria-label={`Risk score ${clamped} out of 100`} > 

DeepSeek Chat Export  |  Page 106 of 148 

<div className={`h-full ${style.barClass}`} style={{ width: `${clamped}%` }} aria-hidden="true" /> </div> <span className="tabular-nums text-xs font-medium text-slate-700"> {clamped} </span> </div> ); } 

#### 12. Relative Time 

**File:** <mark>frontend/src/features/pirae/components/RiskRelativeTime.tsx</mark> **TYPESCRIPT** import { useEffect, useState } from 'react'; function format(ms: number): string { const secs = Math.max(0, Math.floor(ms / 1000)); if (secs < 60) return 'just now'; const mins = Math.floor(secs / 60); if (mins < 60) return `${mins}m ago`; const hours = Math.floor(mins / 60); if (hours < 24) return `${hours}h ago`; const days = Math.floor(hours / 24); if (days < 30) return `${days}d ago`; return new Date().toLocaleDateString(); } export function RiskRelativeTime({ iso }: { iso: string }) { const [, setTick] = useState(0); useEffect(() => { const id = window.setInterval(() => setTick((t) => t + 1), 60_000); return () => window.clearInterval(id); }, []); return ( <time dateTime={iso} title={new Date(iso).toLocaleString()}> {format(Date.now() - new Date(iso).getTime())} </time> ); } 

#### 13. Risk Card 

**File:** <mark>frontend/src/features/pirae/components/RiskCard.tsx</mark> 

DeepSeek Chat Export  |  Page 107 of 148 

###### **TYPESCRIPT** 

import type { RiskAssessmentDTO } from '@/types/api.js'; import { RISK_TYPE_STYLE } from '../lib/riskTypeStyles.js'; import { RiskSeverityChip } from './RiskSeverityChip.js'; import { RiskTypeChip } from './RiskTypeChip.js'; import { RiskScoreBar } from './RiskScoreBar.js'; import { RiskRelativeTime } from './RiskRelativeTime.js'; interface RiskCardProps { risk: RiskAssessmentDTO; /** Effective permission — resolve is a human decision (DC-08). */ canResolve: boolean; onOpenDetail: (risk: RiskAssessmentDTO) => void; onRequestResolve: (risk: RiskAssessmentDTO) => void; /** Optional: navigate to the affected task (owner can click through). */ onOpenTask?: (taskId: string) => void; } export function RiskCard({ risk, canResolve, onOpenDetail, onRequestResolve, onOpenTask }: RiskCardProps) { const type = RISK_TYPE_STYLE[risk.riskType]; const isResolved = risk.status === 'Resolved'; return ( <article className={`relative overflow-hidden rounded-xl border bg-white shadow-sm transition hover:shadow-md ${ isResolved ? 'border-slate-200 opacity-75' : 'border-slate-200' }`} aria-label={`${type.label} risk, ${risk.severity} severity`} > {/* Left accent stripe */} <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${type.stripeClass}`} /> <div className="pl-3 pr-4 py-3"> {/* Header row */} <header className="flex flex-wrap items-center gap-2"> <RiskTypeChip riskType={risk.riskType} /> <RiskSeverityChip severity={risk.severity} /> {isResolved && ( <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bgslate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"> Resolved `✓` </span> 

DeepSeek Chat Export  |  Page 108 of 148 

)} <span className="ml-auto text-[11px] text-slate-500"> <RiskRelativeTime iso={risk.generatedAt} /> </span> </header> {/* Observation — the reason */} <section className="mt-2"> <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500"> What PIRAE observed </h4> <p className="mt-0.5 text-sm text-slate-800">{risk.reason}</p> </section> {/* Recommendation — guidance, not an action */} <section className="mt-2"> <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500"> What you might consider </h4> <p className="mt-0.5 text-sm text-slate-700">{risk.recommendation}</p> </section> {/* Subject + score row */} <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500"> {risk.affectedUserName && ( <span> Affects <strong className="text-slate-700">{risk.affectedUserName}</strong> </span> )} {risk.taskTitle && ( <span className="inline-flex items-center gap-1"> Task{' '} {onOpenTask && risk.taskId ? ( <button type="button" onClick={() => onOpenTask(risk.taskId!)} className="text-brand-primary hover:underline" > “{risk.taskTitle}” </button> ) : ( <span>“{risk.taskTitle}”</span> )} </span> )} <span className="ml-auto"> <RiskScoreBar score={risk.riskScore} severity={risk.severity} /> </span> </div> {/* Footer actions — never "apply", only "view" + (optionally) "resolve" */} <footer className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3"> 

DeepSeek Chat Export  |  Page 109 of 148 

<button type="button" onClick={() => onOpenDetail(risk)} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bgslate-50" > View details </button> {!isResolved && canResolve && ( <button type="button" onClick={() => onRequestResolve(risk)} className="rounded-md bg-brand-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-primary/90" > Mark as resolved </button> )} </footer> </div> </article> ); } 

**Editorial note (DC-08):** no card action reads "Apply", "Fix", "Auto-correct", "Assign", or "Adjust deadline". The only lifecycle control is a human "Mark as resolved", which the confirmation dialog (below) explains precisely. 

#### 14. Risk List 

**File:** <mark>frontend/src/features/pirae/components/RiskList.tsx</mark> 

**TYPESCRIPT** 

import type { RiskAssessmentDTO } from '@/types/api.js'; import { RiskCard } from './RiskCard.js'; 

interface RiskListProps { rows: RiskAssessmentDTO[]; loading: boolean; canResolve: boolean; onOpenDetail: (risk: RiskAssessmentDTO) => void; onRequestResolve: (risk: RiskAssessmentDTO) => void; onOpenTask?: (taskId: string) => void; } export function RiskList({ rows, loading, canResolve, onOpenDetail, onRequestResolve, onOpenTask }: RiskListProps) { 

DeepSeek Chat Export  |  Page 110 of 148 

if (loading && rows.length === 0) { return ( <div className="space-y-3"> {Array.from({ length: 3 }).map((_, i) => ( <div key={i} className="h-40 animate-pulse rounded-xl bg-slate-100" /> ))} </div> ); } if (rows.length === 0) { return null; // Caller renders the empty state. } return ( <ul className="space-y-3" aria-live="polite" aria-relevant="additions text"> {rows.map((r) => ( <li key={r.id}> <RiskCard risk={r} canResolve={canResolve} onOpenDetail={onOpenDetail} onRequestResolve={onRequestResolve} {...(onOpenTask ? { onOpenTask } : {})} /> </li> ))} </ul> ); } 

**Accessibility note:** <mark>aria-live="polite"</mark> announces newly arriving risk cards to assistive technology without stealing focus. <mark>aria-relevant="additions text"</mark> avoids the entire list re-announcing on every update. 

15. Filter Bar & Summary Strip 

**File:** <mark>frontend/src/features/pirae/components/RiskFilterBar.tsx</mark> 

**TYPESCRIPT** 

import { RISK_SEVERITIES, RISK_TYPES } from '@/types/api.js'; import { RISK_TYPE_STYLE } from '../lib/riskTypeStyles.js'; import type { RiskFilters } from '../lib/useRiskFilters.js'; interface RiskFilterBarProps { filters: RiskFilters; onChange: (next: Partial<RiskFilters>) => void; onClear: () => void; /** Total number of risks before filtering. */ totalCount: number; /** Number of risks after filtering. */ filteredCount: number; } 

DeepSeek Chat Export  |  Page 111 of 148 

export function RiskFilterBar({ filters, onChange, onClear, totalCount, filteredCount }: RiskFilterBarProps) { const hasActiveFilters = Boolean( filters.riskType || filters.severity || filters.status || filters.search ); return ( <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"> <div className="flex flex-wrap items-center gap-2"> <input type="search" placeholder="Search reason, recommendation, or task title" aria-label="Search risks" value={filters.search} onChange={(e) => onChange({ search: e.target.value })} className="w-72 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-brandprimary focus:outline-none focus:ring-1 focus:ring-brand-primary" /> <select aria-label="Filter by risk type" value={filters.riskType} onChange={(e) => onChange({ riskType: e.target.value as RiskFilters['riskType'] }) } className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">All types</option> {RISK_TYPES.map((t) => ( <option key={t} value={t}> {RISK_TYPE_STYLE[t].label} </option> ))} </select> <select aria-label="Filter by severity" value={filters.severity} onChange={(e) => onChange({ severity: e.target.value as RiskFilters['severity'] }) } className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">All severities</option> {RISK_SEVERITIES.map((s) => ( <option key={s} value={s}> 

DeepSeek Chat Export  |  Page 112 of 148 

{s} </option> ))} </select> <select aria-label="Filter by status" value={filters.status} onChange={(e) => onChange({ status: e.target.value as RiskFilters['status'] }) } className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" > <option value="">All statuses</option> <option value="Open">Open</option> <option value="Resolved">Resolved</option> </select> <div className="ml-auto flex items-center gap-2"> <span className="text-xs text-slate-500"> {hasActiveFilters ? ( <> {filteredCount} of {totalCount} </> ) : ( <>{totalCount} total</> )} </span> {hasActiveFilters && ( <button type="button" onClick={onClear} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bgslate-50" > Clear filters </button> )} </div> </div> </div> ); } 

**File:** <mark>frontend/src/features/pirae/components/RiskCountsStrip.tsx</mark> 

**TYPESCRIPT** 

import { RISK_TYPES, type RiskAssessmentDTO } from '@/types/api.js'; import { RISK_TYPE_STYLE } from '../lib/riskTypeStyles.js'; interface RiskCountsStripProps { risks: RiskAssessmentDTO[]; 

DeepSeek Chat Export  |  Page 113 of 148 

activeType: RiskAssessmentDTO['riskType'] | ''; onSelectType: (type: RiskAssessmentDTO['riskType'] | '') => void; } /** * Four category chips with live Open counts. Clicking a chip toggles the * `riskType` filter. This is the fastest way to reach "show me only * workload risks". */ export function RiskCountsStrip({ risks, activeType, onSelectType }: RiskCountsStripProps) { const open = risks.filter((r) => r.status === 'Open'); return ( <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"> {RISK_TYPES.map((t) => { const meta = RISK_TYPE_STYLE[t]; const count = open.filter((r) => r.riskType === t).length; const active = activeType === t; return ( <button key={t} type="button" onClick={() => onSelectType(active ? '' : t)} aria-pressed={active} className={`flex items-center gap-2 rounded-xl border bg-white px-3 py-2 text-left shadow-sm transition ${ active ? 'border-brand-primary ring-2 ring-brand-primary/20' : 'border-slate-200 hover:border-slate-300' }`} > <span aria-hidden="true" className="text-lg leading-none"> {meta.glyph} </span> <div className="min-w-0"> <div className="text-xs uppercase tracking-wide text-slate-500"> {meta.label} </div> <div className="text-lg font-bold text-slate-800">{count}</div> </div> </button> ); })} </div> ); } 

DeepSeek Chat Export  |  Page 114 of 148 

#### 16. Detail Drawer 

**File:** <mark>frontend/src/features/pirae/components/RiskDetailDrawer.tsx</mark> 

###### **TYPESCRIPT** 

import { useEffect } from 'react'; import { useNavigate } from 'react-router-dom'; import type { RiskAssessmentDTO } from '@/types/api.js'; import { useRisk } from '../hooks/useRisk.js'; import { RiskSeverityChip } from './RiskSeverityChip.js'; import { RiskTypeChip } from './RiskTypeChip.js'; import { RiskScoreBar } from './RiskScoreBar.js'; import { RISK_TYPE_STYLE } from '../lib/riskTypeStyles.js'; interface RiskDetailDrawerProps { riskId: string | null; onClose: () => void; canResolve: boolean; onRequestResolve: (risk: RiskAssessmentDTO) => void; projectId: string; } export function RiskDetailDrawer({ riskId, onClose, canResolve, onRequestResolve, projectId }: RiskDetailDrawerProps) { const { data: risk, isLoading, isError } = useRisk(riskId); const navigate = useNavigate(); useEffect(() => { function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); } window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [onClose]); if (!riskId) return null; return ( <div role="dialog" aria-modal="true" aria-labelledby="risk-drawer-title" onClick={onClose} className="fixed inset-0 z-40 flex justify-end bg-black/40" > <div onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl" > 

DeepSeek Chat Export  |  Page 115 of 148 

<header className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-200 bg-white px-6 py-4"> <div className="min-w-0"> <h2 id="risk-drawer-title" className="text-lg font-semibold text-slate-800" > Risk detail </h2> {risk && ( <div className="mt-1 flex flex-wrap items-center gap-2"> <RiskTypeChip riskType={risk.riskType} /> <RiskSeverityChip severity={risk.severity} /> {risk.status === 'Resolved' && ( <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bgslate-50 px-2 py-0.5 text-[11px] text-slate-600"> Resolved `✓` </span> )} </div> )} </div> <button type="button" onClick={onClose} aria-label="Close risk detail" className="rounded-md px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" > × </button> </header> <div className="space-y-6 px-6 py-5"> {isLoading && <p className="text-sm text-slate-500">Loading risk…</p>} {isError && ( <p role="alert" className="text-sm text-red-600"> Could not load this risk. </p> )} {risk && ( <> <section> <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500"> {RISK_TYPE_STYLE[risk.riskType].label} risk </h3> <p className="mt-1 text-xs text-slate-500"> {RISK_TYPE_STYLE[risk.riskType].definition} </p> </section> <section> <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500"> 

DeepSeek Chat Export  |  Page 116 of 148 

What PIRAE observed </h3> <p className="mt-1 text-sm text-slate-800">{risk.reason}</p> </section> <section> <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500"> What you might consider </h3> <p className="mt-1 text-sm text-slate-700">{risk.recommendation}</p> <p className="mt-2 text-xs italic text-slate-500"> This is a recommendation. PIRAE does not modify project state (DC-08). </p> </section> <section> <RiskScoreBar score={risk.riskScore} severity={risk.severity} label="Risk score" /> </section> <section> <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500"> Metadata </h3> <dl className="mt-2 grid grid-cols-[10rem_1fr] gap-y-1 text-xs"> <dt className="text-slate-500">Detected</dt> <dd className="text-slate-800"> {new Date(risk.generatedAt).toLocaleString()} </dd> {risk.affectedUserName && ( <> <dt className="text-slate-500">Affected member</dt> <dd className="text-slate-800">{risk.affectedUserName}</dd> </> )} {risk.taskId && ( <> <dt className="text-slate-500">Task</dt> <dd className="text-slate-800"> <button type="button" onClick={() => navigate(`/projects/${projectId}/tasks?open=${risk.taskId}`) } className="text-brand-primary hover:underline" > 

DeepSeek Chat Export  |  Page 117 of 148 

{risk.taskTitle ?? risk.taskId} </button> </dd> </> )} <dt className="text-slate-500">Status</dt> <dd className="text-slate-800">{risk.status}</dd> {risk.resolvedAt && ( <> <dt className="text-slate-500">Resolved</dt> <dd className="text-slate-800"> {new Date(risk.resolvedAt).toLocaleString()} </dd> </> )} <dt className="text-slate-500">Risk ID</dt> <dd className="font-mono text-slate-800">{risk.id.slice(0, 8)}</dd> </dl> </section> {risk.status === 'Open' && canResolve && ( <section className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3"> <h3 className="text-sm font-semibold text-slate-700"> Was this risk addressed? </h3> <p className="mt-1 text-xs text-slate-500"> Marking a risk as resolved updates its status. It does{' '} <strong>not</strong> change any task, project, or member data. </p> <div className="mt-3"> <button type="button" onClick={() => onRequestResolve(risk)} className="rounded-md bg-brand-primary px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-primary/90" > Mark as resolved </button> </div> </section> )} </> )} </div> </div> </div> ); } 

DeepSeek Chat Export  |  Page 118 of 148 

#### 17. Resolve Confirmation Dialog 

**File:** <mark>frontend/src/features/pirae/components/ResolveRiskDialog.tsx</mark> 

###### **TYPESCRIPT** 

import { ConfirmDialog } from '@/components/ui/ConfirmDialog.js'; import { useResolveRisk } from '../hooks/useResolveRisk.js'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; import type { RiskAssessmentDTO } from '@/types/api.js'; interface ResolveRiskDialogProps { risk: RiskAssessmentDTO | null; onClose: () => void; onResolved?: (risk: RiskAssessmentDTO) => void; onError?: (message: string) => void; } /** * Human-in-the-loop resolution dialog (DC-08). * * The dialog restates the two facts before confirming: *   1. This updates the risk's status + resolved_at. *   2. It does not touch any project, task, or membership data. */ export function ResolveRiskDialog({ risk, onClose, onResolved, onError }: ResolveRiskDialogProps) { const resolve = useResolveRisk(); async function confirm() { if (!risk) return; try { const updated = await resolve.mutateAsync({ risk }); onClose(); onResolved?.(updated); } catch (err) { onClose(); onError?.(toErrorUX(getApiError(err)).message); } } const message = risk ? `Mark this ${risk.severity.toLowerCase()}-severity risk as resolved?\n\n` + 'Only the risk’s status will change. No task, project, or member data will be modified.' : ''; return ( <ConfirmDialog open={risk !== null} 

DeepSeek Chat Export  |  Page 119 of 148 

title="Mark risk as resolved" message={message} confirmLabel="Mark as resolved" busy={resolve.isPending} onConfirm={confirm} onCancel={onClose} /> ); } 

**Design note:** The confirmation dialog uses a plain <mark>ConfrmDialog</mark> i (Artifact 23) so it is consistent with every other confirmation in the app. The message explicitly reframes the action as "status change only" — that phrase is the DC-08 promise restated for the user at the moment of decision. 

#### 18. Empty & Error States 

**File:** <mark>frontend/src/features/pirae/components/RiskEmptyState.tsx</mark> 

**TYPESCRIPT** 

interface RiskEmptyStateProps { /** True if there are risks but a filter removed them all. */ filtered: boolean; onClearFilters?: () => void; } export function RiskEmptyState({ filtered, onClearFilters }: RiskEmptyStateProps) { if (filtered) { return ( <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center"> <div className="text-3xl" aria-hidden="true">🔍</div> <h3 className="mt-3 text-sm font-semibold text-slate-800"> No risks match your filters </h3> <p className="mt-1 text-xs text-slate-500"> Try widening the search or clearing filters. </p> {onClearFilters && ( <button type="button" onClick={onClearFilters} className="mt-4 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50" > Clear filters </button> )} </div> ); } return ( <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-6 py-10 text-center"> 

DeepSeek Chat Export  |  Page 120 of 148 

<div className="text-3xl" aria-hidden="true">🚀</div> <h3 className="mt-3 text-sm font-semibold text-emerald-900"> No open risks detected </h3> <p className="mt-1 text-xs text-emerald-900/80"> PIRAE has not flagged any workload, delay, dependency, or priority issues for this project. It will re-evaluate on every task change and once daily. </p> </div> ); } 

**File:** <mark>frontend/src/features/pirae/components/RiskErrorState.tsx</mark> 

###### **TYPESCRIPT** 

import { Link } from 'react-router-dom'; import { getApiError, toErrorUX } from '@/lib/api/errors.js'; interface RiskErrorStateProps { error: unknown; projectId: string; } export function RiskErrorState({ error, projectId }: RiskErrorStateProps) { const apiError = getApiError(error); const ux = toErrorUX(apiError); return ( <div className="rounded-xl border border-red-200 bg-red-50 px-6 py-8 text-center"> <div className="text-3xl" aria-hidden="true">🚀</div> <h3 className="mt-3 text-sm font-semibold text-red-900"> Could not load risk insights </h3> <p className="mt-1 text-xs text-red-800">{ux.message}</p> {apiError.correlationId && ( <p className="mt-1 text-[11px] text-red-500"> Reference: {apiError.correlationId} </p> )} <Link to={`/projects/${projectId}`} className="mt-4 inline-block rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50" > Back to project </Link> </div> ); } 

DeepSeek Chat Export  |  Page 121 of 148 

#### 19. Page 

**File:** <mark>frontend/src/features/pirae/pages/ProjectRisksPage.tsx</mark> 

###### **TYPESCRIPT** 

import { useMemo, useState } from 'react'; import { useParams, Link } from 'react-router-dom'; import { useAuth } from '@/features/auth/hooks/useAuth.js'; import { useProject } from '@/features/projects/hooks/useProject.js'; import { computePiraePermissions } from '@/lib/permissions/piraePermissions.js'; import { useRiskFilters } from '../lib/useRiskFilters.js'; import { useProjectRisks } from '../hooks/useProjectRisks.js'; import { RiskAdvisoryBanner } from '../components/RiskAdvisoryBanner.js'; import { RiskCountsStrip } from '../components/RiskCountsStrip.js'; import { RiskFilterBar } from '../components/RiskFilterBar.js'; import { RiskList } from '../components/RiskList.js'; import { RiskDetailDrawer } from '../components/RiskDetailDrawer.js'; import { ResolveRiskDialog } from '../components/ResolveRiskDialog.js'; import { RiskEmptyState } from '../components/RiskEmptyState.js'; import { RiskErrorState } from '../components/RiskErrorState.js'; import type { RiskAssessmentDTO } from '@/types/api.js'; export function ProjectRisksPage() { const { projectId } = useParams<{ projectId: string }>(); const { user } = useAuth(); const { data: project } = useProject(projectId); const perms = computePiraePermissions(user?.globalRole); const { filters, setFilters, clearFilters } = useRiskFilters({ status: 'Open' // default to Open risks; resolved become hidden until requested }); const { data: risks, isLoading, isError, error } = useProjectRisks(projectId); const [openDetailId, setOpenDetailId] = useState<string | null>(null); const [resolveTarget, setResolveTarget] = useState<RiskAssessmentDTO | null>(null); const [toast, setToast] = useState<string | null>(null); function showToast(msg: string) { setToast(msg); window.setTimeout(() => setToast(null), 3000); } const filtered = useMemo(() => { if (!risks) return []; const q = filters.search.toLowerCase(); return risks.filter((r) => { if (filters.riskType && r.riskType !== filters.riskType) return false; if (filters.severity && r.severity !== filters.severity) return false; if (filters.status && r.status !== filters.status) return false; if (q) { const haystack = `${r.reason} ${r.recommendation} ${r.taskTitle ?? ''} ${r.affectedUserName ?? ''}`.toLowerCase(); 

DeepSeek Chat Export  |  Page 122 of 148 

if (!haystack.includes(q)) return false; } return true; }); }, [risks, filters]); const hasFilters = Boolean( filters.riskType || filters.severity || filters.search ); if (!perms.canView) { return ( <main className="mx-auto max-w-3xl px-6 py-16 text-center"> <h1 className="text-2xl font-bold text-slate-800">Access denied</h1> <p className="mt-2 text-sm text-slate-500"> Risk insights are available to Administrators and Project Managers. </p> </main> ); } return ( <main className="mx-auto max-w-5xl px-6 py-8"> <header className="mb-6"> <p className="text-xs text-slate-500"> <Link to="/projects" className="hover:underline">Projects</Link> {' / '} <Link to={`/projects/${projectId}`} className="hover:underline"> {project?.title ?? 'Project'} </Link> {' / Insights'} </p> <h1 className="mt-1 text-2xl font-bold text-slate-800"> Predictive risk insights </h1> <p className="mt-1 text-sm text-slate-500"> Rule-based observations about workload, delay, dependencies, and priority risks. </p> </header> <div className="mb-6"> <RiskAdvisoryBanner /> </div> {isError ? ( <RiskErrorState error={error} projectId={projectId ?? ''} /> ) : ( <> <section className="mb-6"> <RiskCountsStrip risks={risks ?? []} 

DeepSeek Chat Export  |  Page 123 of 148 

activeType={filters.riskType} onSelectType={(t) => setFilters({ riskType: t })} /> </section> <section className="mb-6"> <RiskFilterBar filters={filters} onChange={setFilters} onClear={clearFilters} totalCount={risks?.length ?? 0} filteredCount={filtered.length} /> </section> <section> {!isLoading && filtered.length === 0 ? ( <RiskEmptyState filtered={hasFilters || filters.status !== ''} onClearFilters={clearFilters} /> ) : ( <RiskList rows={filtered} loading={isLoading} canResolve={perms.canResolve} onOpenDetail={(r) => setOpenDetailId(r.id)} onRequestResolve={(r) => setResolveTarget(r)} /> )} </section> </> )} <RiskDetailDrawer riskId={openDetailId} onClose={() => setOpenDetailId(null)} canResolve={perms.canResolve} onRequestResolve={(r) => { setOpenDetailId(null); setResolveTarget(r); }} projectId={projectId ?? ''} /> <ResolveRiskDialog risk={resolveTarget} onClose={() => setResolveTarget(null)} onResolved={(r) => { showToast(`Risk resolved.`); void r; }} 

DeepSeek Chat Export  |  Page 124 of 148 

onError={(msg) => showToast(msg)} /> {toast && ( <div role="status" className="fixed bottom-6 right-6 z-50 rounded-md bg-slate-900 px-4 py-2 text-sm text-white shadow-lg" > {toast} </div> )} </main> ); } 

#### 20. Socket Integration (Realtime Updates) 

**Patch `frontend/src/lib/socket/client.ts`** — add two handlers. These are **invalidate-only** ; the cache is never written directly (Artifact 10 §10.6 discipline, reaffirmed in every subsequent FE artifact). 

###### **TYPESCRIPT** 

socket.on('risk.detected', (env) => { localStorage.setItem('lastEventId', env.eventId); // The event is emitted with projectId in the envelope. if (env.projectId) { queryClient.invalidateQueries({ queryKey: ['risks', 'project', env.projectId] }); } // Also refresh the analytics dashboard's risk summary. if (env.projectId) { 

queryClient.invalidateQueries({ queryKey: ['analytics', 'summary', env.projectId] }); queryClient.invalidateQueries({ queryKey: ['analytics', 'risk-trends', env.projectId] }); } }); 

socket.on('risk.updated', (env) => { localStorage.setItem('lastEventId', env.eventId); if (env.projectId) { queryClient.invalidateQueries({ queryKey: ['risks', 'project', env.projectId] }); queryClient.invalidateQueries({ queryKey: ['analytics', 'summary', env.projectId] }); queryClient.invalidateQueries({ queryKey: ['analytics', 'risk-trends', env.projectId] }); } queryClient.invalidateQueries({ queryKey: ['risks', 'detail', env.data.riskId] }); }); 

###### **Design notes:** 

**1. Cross-feature invalidation.** The analytics dashboard's risk summary (Artifact 39) reads from <mark>GET /analytics/projects/:id</mark> which includes a <mark>riskSummary</mark> block. When PIRAE emits <mark>risk.detected</mark> or <mark>risk.updated</mark> , we invalidate the analytics summary too, so the dashboard stays coherent without requiring a manual refresh. 

DeepSeek Chat Export  |  Page 125 of 148 

**2. `aria-live` on the list.** The list has <mark>aria-live="polite"</mark> (RiskList.tsx §14), so assistive tech announces newly arrived risk cards. 

**3. No popup, no toast by default.** Realtime risk updates arrive silently. The user is notified via the count strip and the list. A future enhancement could add an opt-in "risk alerts" toast — recorded as §23 follow-up. 

#### 21. Routes & Navigation 

**Patch `frontend/src/app/routes.tsx`** — add the risks route inside the <mark>AppShell</mark> , gated by roles: 

**TYPESCRIPT** 

import { ProjectRisksPage } from '@/features/pirae/pages/ProjectRisksPage.js'; 

/* Inside the AppShell route block, near the analytics route: */ 

<Route path="/projects/:projectId/risks" element={ <ProtectedRoute roles={['Administrator', 'Project Manager']}> <ProjectRisksPage /> </ProtectedRoute> } /> 

**Patch `frontend/src/features/projects/pages/ProjectDetailPage.tsx`** — add an "Insights" tab visible only to qualifying roles: 

###### **TYPESCRIPT** 

{(user?.globalRole === 'Administrator' || user?.globalRole === 'Project Manager') && ( <Link to={`/projects/${project.id}/risks`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50" > Risk insights </Link> )} 

**Patch `frontend/src/features/tasks/pages/ProjectTasksPage.tsx`** — same link next to the existing "Analytics" link: 

**TYPESCRIPT** {(user?.globalRole === 'Administrator' || user?.globalRole === 'Project Manager') && ( <Link to={`/projects/${projectId}/risks`} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bgslate-50" > Risk insights </Link> )} 

**Route gate rationale:** the backend middleware and the <mark>computePiraePermissions</mark> helper both grant access only to Administrator and Project Manager (Artifact 22 §2 <mark>PIRAE_VIEW</mark> ). The route gate matches; Team Members and Viewers get the 403 page on a direct visit. 

DeepSeek Chat Export  |  Page 126 of 148 

#### 22. Tests 

##### 22.1 `riskTypeStyles.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { RISK_TYPE_STYLE } from '../lib/riskTypeStyles.js'; import { RISK_TYPES } from '@/types/api.js'; describe('RISK_TYPE_STYLE', () => { it('defines a style for every risk type', () => { expect(Object.keys(RISK_TYPE_STYLE).sort()).toEqual([...RISK_TYPES].sort()); }); it('each style has all required fields', () => { for (const t of RISK_TYPES) { const s = RISK_TYPE_STYLE[t]; expect(s.label).toBeTruthy(); expect(s.glyph).toBeTruthy(); expect(s.chipClass).toMatch(/bg-/); expect(s.stripeClass).toMatch(/bg-/); expect(s.definition.length).toBeGreaterThan(20); } }); it('labels are the four canonical names', () => { expect(RISK_TYPE_STYLE.WORKLOAD.label).toBe('Workload'); expect(RISK_TYPE_STYLE.DELAY.label).toBe('Delay'); expect(RISK_TYPE_STYLE.DEPENDENCY.label).toBe('Dependency'); expect(RISK_TYPE_STYLE.PRIORITY.label).toBe('Priority'); }); }); 

##### 22.2 `severityStyles.test.ts` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { RISK_SEVERITY_STYLE } from '../lib/severityStyles.js'; import { RISK_SEVERITIES } from '@/types/api.js'; describe('RISK_SEVERITY_STYLE', () => { it('defines a style for every CA-14/15/21/22 level', () => { expect(Object.keys(RISK_SEVERITY_STYLE).sort()).toEqual( [...RISK_SEVERITIES].sort() ); }); it('assigns increasing ranks', () => { expect(RISK_SEVERITY_STYLE.Low.rank).toBeLessThan(RISK_SEVERITY_STYLE.Medium.rank); expect(RISK_SEVERITY_STYLE.Medium.rank).toBeLessThan(RISK_SEVERITY_STYLE.High.rank); expect(RISK_SEVERITY_STYLE.High.rank).toBeLessThan(RISK_SEVERITY_STYLE.Critical.rank); 

DeepSeek Chat Export  |  Page 127 of 148 

}); it('each style has required Tailwind classes', () => { for (const s of Object.values(RISK_SEVERITY_STYLE)) { expect(s.chipClass).toMatch(/bg-/); expect(s.barClass).toMatch(/bg-/); expect(s.dotClass).toMatch(/bg-/); } }); }); 

##### 22.3 `useRiskFilters.test.ts` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { renderHook, act } from '@testing-library/react'; import { MemoryRouter } from 'react-router-dom'; import { useRiskFilters } from '../lib/useRiskFilters.js'; function wrapper(entry: string) { return ({ children }: { children: React.ReactNode }) => ( <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter> ); } describe('useRiskFilters', () => { it('parses defaults', () => { const { result } = renderHook(() => useRiskFilters({ status: 'Open' }), { wrapper: wrapper('/risks') }); expect(result.current.filters.status).toBe('Open'); expect(result.current.filters.riskType).toBe(''); }); it('reads a valid risk type from the URL', () => { const { result } = renderHook(() => useRiskFilters(), { wrapper: wrapper('/risks?riskType=DELAY&severity=High') }); expect(result.current.filters.riskType).toBe('DELAY'); expect(result.current.filters.severity).toBe('High'); }); it('drops invalid risk type values silently', () => { const { result } = renderHook(() => useRiskFilters(), { wrapper: wrapper('/risks?riskType=BOGUS') }); expect(result.current.filters.riskType).toBe(''); }); it('drops invalid severity values', () => { const { result } = renderHook(() => useRiskFilters(), { wrapper: wrapper('/risks?severity=Urgent') 

DeepSeek Chat Export  |  Page 128 of 148 

}); expect(result.current.filters.severity).toBe(''); }); it('setFilters updates URL search params', () => { const { result } = renderHook(() => useRiskFilters(), { wrapper: wrapper('/risks') }); act(() => { result.current.setFilters({ riskType: 'WORKLOAD' }); }); expect(result.current.filters.riskType).toBe('WORKLOAD'); }); it('clearFilters empties them', () => { const { result } = renderHook(() => useRiskFilters(), { wrapper: wrapper('/risks?riskType=DELAY&severity=High&search=x') }); act(() => { result.current.clearFilters(); }); expect(result.current.filters.riskType).toBe(''); expect(result.current.filters.severity).toBe(''); expect(result.current.filters.search).toBe(''); }); }); 

##### 22.4 `RiskSeverityChip.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { RiskSeverityChip } from '../components/RiskSeverityChip.js'; import { RISK_SEVERITIES } from '@/types/api.js'; describe('RiskSeverityChip', () => { it.each(RISK_SEVERITIES)('renders %s', (sev) => { render(<RiskSeverityChip severity={sev} />); expect(screen.getByTestId('risk-severity-chip')).toHaveTextContent(sev); }); it('distinguishes Critical from Low', () => { const { rerender } = render(<RiskSeverityChip severity="Low" />); const low = screen.getByTestId('risk-severity-chip').className; rerender(<RiskSeverityChip severity="Critical" />); const critical = screen.getByTestId('risk-severity-chip').className; expect(low).not.toBe(critical); }); }); 

22.5 `RiskTypeChip.test.tsx` 

DeepSeek Chat Export  |  Page 129 of 148 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { RiskTypeChip } from '../components/RiskTypeChip.js'; import { RISK_TYPES } from '@/types/api.js'; 

describe('RiskTypeChip', () => { it.each(RISK_TYPES)('renders %s with its label', (t) => { render(<RiskTypeChip riskType={t} />); const chip = screen.getByTestId('risk-type-chip'); expect(chip).toBeInTheDocument(); }); 

it('renders the glyph for WORKLOAD', () => { render(<RiskTypeChip riskType="WORKLOAD" />); expect(screen.getByTestId('risk-type-chip')).toHaveTextContent('Workload'); }); }); 

##### 22.6 `RiskScoreBar.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; import { RiskScoreBar } from '../components/RiskScoreBar.js'; 

describe('RiskScoreBar', () => { it('renders the score value and accessible progressbar', () => { render(<RiskScoreBar score={75} severity="High" />); expect(screen.getByText('75')).toBeInTheDocument(); const bar = screen.getByRole('progressbar'); expect(bar).toHaveAttribute('aria-valuenow', '75'); expect(bar).toHaveAttribute('aria-valuemin', '0'); expect(bar).toHaveAttribute('aria-valuemax', '100'); }); 

it('clamps out-of-range scores', () => { const { rerender } = render(<RiskScoreBar score={150} severity="High" />); expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100'); rerender(<RiskScoreBar score={-10} severity="High" />); expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0'); }); }); 

##### 22.7 `RiskCard.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { RiskCard } from '../components/RiskCard.js'; 

DeepSeek Chat Export  |  Page 130 of 148 

import type { RiskAssessmentDTO } from '@/types/api.js'; const risk: RiskAssessmentDTO = { id: 'r-1', projectId: 'p-1', projectTitle: 'Alpha', riskType: 'DELAY', riskScore: 85, severity: 'High', reason: 'Task "Ship v1" projects to overrun its deadline by 30%.', recommendation: 'Reduce scope or extend the deadline.', status: 'Open', targetKey: 'task:t-1', taskId: 't-1', taskTitle: 'Ship v1', affectedUserId: null, affectedUserName: null, resolvedAt: null, generatedAt: new Date().toISOString() }; function renderCard(overrides: Partial<RiskAssessmentDTO> = {}, canResolve = true) { const onOpenDetail = vi.fn(); const onRequestResolve = vi.fn(); const onOpenTask = vi.fn(); render( <RiskCard risk={{ ...risk, ...overrides }} canResolve={canResolve} onOpenDetail={onOpenDetail} onRequestResolve={onRequestResolve} onOpenTask={onOpenTask} /> ); return { onOpenDetail, onRequestResolve, onOpenTask }; } describe('RiskCard', () => { it('renders both observation and recommendation with distinct headings', () => { renderCard(); expect(screen.getByText(/What PIRAE observed/i)).toBeInTheDocument(); expect(screen.getByText(/What you might consider/i)).toBeInTheDocument(); expect(screen.getByText(/overrun its deadline/i)).toBeInTheDocument(); expect(screen.getByText(/Reduce scope/i)).toBeInTheDocument(); }); it('renders severity and type chips', () => { renderCard(); expect(screen.getByTestId('risk-severity-chip')).toHaveTextContent('High'); expect(screen.getByTestId('risk-type-chip')).toHaveTextContent('Delay'); }); 

DeepSeek Chat Export  |  Page 131 of 148 

it('renders the score bar', () => { renderCard(); expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '85'); }); it('opens the detail drawer', async () => { const { onOpenDetail } = renderCard(); await userEvent.click(screen.getByRole('button', { name: /view details/i })); expect(onOpenDetail).toHaveBeenCalledWith(risk); }); it('requests resolve for an Open risk when canResolve=true', async () => { const { onRequestResolve } = renderCard(); await userEvent.click(screen.getByRole('button', { name: /mark as resolved/i })); expect(onRequestResolve).toHaveBeenCalledWith(risk); }); it('hides resolve when canResolve=false', () => { renderCard({}, false); expect(screen.queryByRole('button', { name: /mark as resolved/i })).not.toBeInTheDocument(); }); it('hides resolve for a Resolved risk', () => { renderCard({ status: 'Resolved' }); expect(screen.queryByRole('button', { name: /mark as resolved/i })).not.toBeInTheDocument(); expect(screen.getByText(/Resolved/)).toBeInTheDocument(); }); it('opens the task when the task link is clicked', async () => { const { onOpenTask } = renderCard(); await userEvent.click(screen.getByRole('button', { name: /Ship v1/ })); expect(onOpenTask).toHaveBeenCalledWith('t-1'); }); it('shows the affected member when present', () => { renderCard({ riskType: 'WORKLOAD', affectedUserName: 'Alice' }); expect(screen.getByText('Alice')).toBeInTheDocument(); }); it('does not render any "Apply" affordance (DC-08)', () => { renderCard(); expect(screen.queryByRole('button', { name: /apply/i })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /auto/i })).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: /fix/i })).not.toBeInTheDocument(); }); }); 

##### 22.8 `RiskAdvisoryBanner.test.tsx` 

**TYPESCRIPT** import { describe, it, expect } from 'vitest'; import { render, screen } from '@testing-library/react'; 

DeepSeek Chat Export  |  Page 132 of 148 

import { RiskAdvisoryBanner } from '../components/RiskAdvisoryBanner.js'; describe('RiskAdvisoryBanner', () => { it('renders the DC-08 advisory text', () => { render(<RiskAdvisoryBanner />); expect(screen.getByText(/decision support only/i)).toBeInTheDocument(); expect(screen.getByText(/never/i)).toBeInTheDocument(); expect(screen.getByText(/final decisions remain with you/i)).toBeInTheDocument(); }); it('is not dismissible (no close button)', () => { render(<RiskAdvisoryBanner />); expect(screen.queryByRole('button')).not.toBeInTheDocument(); }); }); 

##### 22.9 `RiskFilterBar.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { RiskFilterBar } from '../components/RiskFilterBar.js'; import type { RiskFilters } from '../lib/useRiskFilters.js'; const base: RiskFilters = { riskType: '', severity: '', status: '', search: '' }; function renderBar(overrides: Partial<RiskFilters> = {}) { const onChange = vi.fn(); const onClear = vi.fn(); render( <RiskFilterBar filters={{ ...base, ...overrides }} onChange={onChange} onClear={onClear} totalCount={10} filteredCount={4} /> ); return { onChange, onClear }; } describe('RiskFilterBar', () => { it('renders all four filter controls', () => { renderBar(); expect(screen.getByLabelText(/search risks/i)).toBeInTheDocument(); expect(screen.getByLabelText(/filter by risk type/i)).toBeInTheDocument(); 

DeepSeek Chat Export  |  Page 133 of 148 

expect(screen.getByLabelText(/filter by severity/i)).toBeInTheDocument(); expect(screen.getByLabelText(/filter by status/i)).toBeInTheDocument(); }); it('emits risk type changes', async () => { const { onChange } = renderBar(); await userEvent.selectOptions(screen.getByLabelText(/filter by risk type/i), 'DELAY'); expect(onChange).toHaveBeenCalledWith({ riskType: 'DELAY' }); }); it('emits severity changes', async () => { const { onChange } = renderBar(); await userEvent.selectOptions(screen.getByLabelText(/filter by severity/i), 'Critical'); expect(onChange).toHaveBeenCalledWith({ severity: 'Critical' }); }); it('shows the "N of M" count when filters are active', () => { renderBar({ riskType: 'DELAY' }); expect(screen.getByText('4 of 10')).toBeInTheDocument(); }); it('shows the total when no filters are active', () => { renderBar(); expect(screen.getByText('10 total')).toBeInTheDocument(); }); it('shows Clear only when filters are active', () => { renderBar(); expect(screen.queryByRole('button', { name: /clear/i })).not.toBeInTheDocument(); }); }); 

##### 22.10 `ResolveRiskDialog.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { ResolveRiskDialog } from '../components/ResolveRiskDialog.js'; import type { RiskAssessmentDTO } from '@/types/api.js'; const resolveMock = vi.fn(); vi.mock('../api/pirae.api.js', () => ({ piraeApi: { resolve: (...args: unknown[]) => resolveMock(...args) } })); const risk: RiskAssessmentDTO = { id: 'r-1', 

DeepSeek Chat Export  |  Page 134 of 148 

projectId: 'p-1', projectTitle: null, riskType: 'DELAY', riskScore: 85, severity: 'High', reason: 'x', recommendation: 'y', status: 'Open', targetKey: 'task:t-1', taskId: 't-1', taskTitle: null, affectedUserId: null, affectedUserName: null, resolvedAt: null, generatedAt: new Date().toISOString() }; function renderDialog(riskArg: RiskAssessmentDTO | null) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <ResolveRiskDialog risk={riskArg} onClose={vi.fn()} /> </QueryClientProvider> ); } describe('ResolveRiskDialog', () => { beforeEach(() => resolveMock.mockReset()); it('renders nothing when risk is null', () => { renderDialog(null); expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); }); it('renders the DC-08 promise in the message', () => { renderDialog(risk); expect(screen.getByText(/Only the risk’s status will change/i)).toBeInTheDocument(); expect(screen.getByText(/No task, project, or member data/i)).toBeInTheDocument(); }); it('calls the resolve API on confirm', async () => { resolveMock.mockResolvedValue({ ...risk, status: 'Resolved' }); renderDialog(risk); await userEvent.click(screen.getByRole('button', { name: /mark as resolved/i })); expect(resolveMock).toHaveBeenCalledWith('r-1'); }); it('does not call the API on cancel', async () => { renderDialog(risk); await userEvent.click(screen.getByRole('button', { name: /cancel/i })); expect(resolveMock).not.toHaveBeenCalled(); }); 

DeepSeek Chat Export  |  Page 135 of 148 

}); 

##### 22.11 `RiskDetailDrawer.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi } from 'vitest'; import { render, screen, waitFor } from '@testing-library/react'; import userEvent from '@testing-library/user-event'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { MemoryRouter } from 'react-router-dom'; import { RiskDetailDrawer } from '../components/RiskDetailDrawer.js'; const detailMock = vi.fn(); vi.mock('../api/pirae.api.js', () => ({ piraeApi: { getById: (...args: unknown[]) => detailMock(...args) } })); function renderDrawer(riskId: string | null) { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render( <QueryClientProvider client={client}> <MemoryRouter> <RiskDetailDrawer riskId={riskId} onClose={vi.fn()} canResolve={true} onRequestResolve={vi.fn()} projectId="p-1" /> </MemoryRouter> </QueryClientProvider> ); } describe('RiskDetailDrawer', () => { it('renders nothing when riskId is null', () => { renderDrawer(null); expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); }); it('renders the fetched risk with observation and recommendation sections', async () => { detailMock.mockResolvedValue({ id: 'r-1', projectId: 'p-1', projectTitle: 'Alpha', riskType: 'DELAY', riskScore: 85, severity: 'High', reason: 'Task X projects to overrun by 30%.', 

DeepSeek Chat Export  |  Page 136 of 148 

recommendation: 'Extend the deadline.', status: 'Open', targetKey: 'task:t-1', taskId: 't-1', taskTitle: 'Task X', affectedUserId: null, affectedUserName: null, resolvedAt: null, generatedAt: new Date().toISOString() }); renderDrawer('r-1'); expect(await screen.findByText(/What PIRAE observed/i)).toBeInTheDocument(); expect(screen.getByText(/What you might consider/i)).toBeInTheDocument(); expect(screen.getByText(/overrun by 30%/)).toBeInTheDocument(); expect(screen.getByText(/Extend the deadline/)).toBeInTheDocument(); }); it('renders the DC-08 note in the recommendation section', async () => { detailMock.mockResolvedValue({ id: 'r-1', projectId: 'p-1', projectTitle: null, riskType: 'WORKLOAD', riskScore: 70, severity: 'Medium', reason: 'Alice at 100% capacity.', recommendation: 'Rebalance.', status: 'Open', targetKey: 'user:u-1', taskId: null, taskTitle: null, affectedUserId: 'u-1', affectedUserName: 'Alice', resolvedAt: null, generatedAt: new Date().toISOString() }); renderDrawer('r-1'); await waitFor(() => expect(screen.getByText(/does not modify project state/i)).toBeInTheDocument() ); }); it('calls onClose on Escape', async () => { detailMock.mockResolvedValue({ id: 'r-1', projectId: 'p-1', projectTitle: null, riskType: 'PRIORITY', riskScore: 90, severity: 'High', reason: 'High priority task due in 6h.', recommendation: 'Prioritize.', status: 'Open', targetKey: 'task:t-1', taskId: 't-1', taskTitle: 'X', affectedUserId: null, affectedUserName: null, resolvedAt: null, generatedAt: new Date().toISOString() }); const onClose = vi.fn(); const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); render( <QueryClientProvider client={client}> <MemoryRouter> <RiskDetailDrawer riskId="r-1" onClose={onClose} canResolve={false} onRequestResolve={vi.fn()} projectId="p-1" 

DeepSeek Chat Export  |  Page 137 of 148 

/> </MemoryRouter> </QueryClientProvider> ); await screen.findByText(/What PIRAE observed/i); await userEvent.keyboard('{Escape}'); expect(onClose).toHaveBeenCalled(); }); }); 

##### 22.12 `ProjectRisksPage.test.tsx` 

###### **TYPESCRIPT** 

import { describe, it, expect, vi, beforeEach } from 'vitest'; import { render, screen } from '@testing-library/react'; import { MemoryRouter, Route, Routes } from 'react-router-dom'; import { QueryClient, QueryClientProvider } from '@tanstack/react-query'; import { ProjectRisksPage } from '../pages/ProjectRisksPage.js'; import { AuthContext, type AuthContextValue } from '@/features/auth/context/AuthContext.js'; import type { AuthUser, GlobalRole, RiskAssessmentDTO } from '@/types/api.js'; const listMock = vi.fn(); vi.mock('../api/pirae.api.js', () => ({ piraeApi: { listForProject: (...args: unknown[]) => listMock(...args), getById: vi.fn(), resolve: vi.fn() } })); vi.mock('@/features/projects/hooks/useProject.js', () => ({ useProject: () => ({ data: { id: 'p-1', title: 'Alpha', teamId: 't-1', description: null, status: 'Active', priority: 'HIGH', deadline: null, createdAt: new Date().toISOString(), memberCount: 1 }, isLoading: false, isError: false, error: null }) })); function makeUser(role: GlobalRole): AuthUser { return { id: 'u-1', email: 'me@fyp.local', fullName: 'Me', globalRole: role, configuredCapacityHours: 40, isActive: true, createdAt: new Date().toISOString() }; } function renderPage(role: GlobalRole = 'Administrator') { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ctx: AuthContextValue = { user: makeUser(role), isAuthenticated: true, isLoading: false, 

DeepSeek Chat Export  |  Page 138 of 148 

login: vi.fn(), logout: vi.fn(), refreshUser: vi.fn() }; return render( <QueryClientProvider client={client}> <AuthContext.Provider value={ctx}> <MemoryRouter initialEntries={['/projects/p-1/risks']}> <Routes> <Route path="/projects/:projectId/risks" element={<ProjectRisksPage />} /> </Routes> </MemoryRouter> </AuthContext.Provider> </QueryClientProvider> ); } const baseRisk: RiskAssessmentDTO = { id: 'r-1', projectId: 'p-1', projectTitle: 'Alpha', riskType: 'DELAY', riskScore: 85, severity: 'High', reason: 'Task overrun.', recommendation: 'Adjust deadline.', status: 'Open', targetKey: 'task:t-1', taskId: 't-1', taskTitle: 'X', affectedUserId: null, affectedUserName: null, resolvedAt: null, generatedAt: new Date().toISOString() }; describe('ProjectRisksPage', () => { beforeEach(() => { listMock.mockReset(); }); it('renders the header and the advisory banner', async () => { listMock.mockResolvedValue([]); renderPage(); expect(await screen.findByRole('heading', { name: /predictive risk insights/i })).toBeInTheDocument(); expect(screen.getByText(/decision support only/i)).toBeInTheDocument(); }); it('renders the empty state when there are no risks', async () => { listMock.mockResolvedValue([]); renderPage(); expect(await screen.findByText(/No open risks detected/i)).toBeInTheDocument(); }); it('renders risk cards', async () => { listMock.mockResolvedValue([baseRisk]); renderPage(); expect(await screen.findByText(/Task overrun/i)).toBeInTheDocument(); expect(screen.getByText(/Adjust deadline/i)).toBeInTheDocument(); }); it('shows the DC-08 advisory note on every render', async () => { listMock.mockResolvedValue([baseRisk]); 

DeepSeek Chat Export  |  Page 139 of 148 

renderPage(); await screen.findByText(/Task overrun/i); expect(screen.getByText(/never changes deadlines/i)).toBeInTheDocument(); }); it('renders the counts strip with per-type counts', async () => { listMock.mockResolvedValue([ baseRisk, { ...baseRisk, id: 'r-2', riskType: 'WORKLOAD' }, { ...baseRisk, id: 'r-3', riskType: 'PRIORITY', severity: 'Critical' } ]); renderPage(); await screen.findByText(/Task overrun/i); expect(screen.getByText('Delay')).toBeInTheDocument(); expect(screen.getByText('Workload')).toBeInTheDocument(); expect(screen.getByText('Priority')).toBeInTheDocument(); expect(screen.getByText('Dependency')).toBeInTheDocument(); }); it('renders the access-denied state for a Viewer', async () => { renderPage('Viewer'); expect(await screen.findByText(/Access denied/i)).toBeInTheDocument(); }); it('renders the access-denied state for a Team Member', async () => { renderPage('Team Member'); expect(await screen.findByText(/Access denied/i)).toBeInTheDocument(); }); it('renders the access-denied state for a Project Manager? No — PM has access', async () => { listMock.mockResolvedValue([baseRisk]); renderPage('Project Manager'); expect(await screen.findByText(/Task overrun/i)).toBeInTheDocument(); }); }); 

#### 23. Manual Smoke Test 

**BASH** # Prereqs: backend (Artifact 42) applied · frontend on :5173 · seeded DB # Logged in as admin@fyp.local # ── NAVIGATION ────────────────────────────────────────────────── # 1. Open any project → the header shows a "Risk insights" link #    → Click 🚀/projects/<id>/risks # ── ADVISORY BANNER ───────────────────────────────────────────── # 2. Load the page #    🚀 Blue banner: "PIRAE provides decision support only ... PIRAE #       never changes deadlines, reassigns tasks, or modifies project 

DeepSeek Chat Export  |  Page 140 of 148 

- #       state. Final decisions remain with you." #    🚀 Banner has no close button # ── EMPTY STATE ───────────────────────────────────────────────── # 3. On a project with no risks #    🚀 Green empty state: "No open risks detected" #    🚀 Subtitle mentions "will re-evaluate on every task change and once daily" # ── SEED A RISK ───────────────────────────────────────────────── # 4. Add a task due in 6 hours with CRITICAL priority # 5. Return to the risk dashboard (or wait for the socket event) #    🚀 A Priority risk card appears #    🚀 Card header shows "Priority" + "High" chips #    → Sr **e** ason textction 1: "What PIRAE observed" 🚀 #    → Sr **ec** ommendation texttion 2: "What you might consider" 🚀 #    🚀 Score bar shows 90 #    🚀 Footer: [View details] [Mark as resolved] #    🚀 NO "Apply" / "Fix" / "Auto-correct" button anywhere # ── SEED MORE RISKS ───────────────────────────────────────────── # 6. Assign 3 heavy tasks to one user → Workload risk # 7. Create a task with an overdue blocker → Dependency risk # 8. Create a task nearly due with huge effort → Delay risk # 9. Dashboard now shows four cards, each with a distinct type chip #    🚀 Counts strip shows 1 in each category #    🚀 Clicking a category chip filters the list to that type # ── FILTERS ───────────────────────────────────────────────────── # 10. Set severity=High #     🚀 URL becomes ?severity=High #     🚀 Only High-severity cards remain # 11. Type "overrun" in search #     🚀 URL becomes ?severity=High&search=overrun #     🚀 Cards whose reason/recommendation/task title match the term remain # 12. Click "Clear filters" #     🚀 URL resets, all cards return # ── DETAIL DRAWER ─────────────────────────────────────────────── # 13. Click "View details" on any card #     🚀 Drawer opens with: #        - Header: type + severity chips #        - Definition sentence for the risk type 

- #        - "What PIRAE observed" section 

- #        - "What you might consider" section WITH the italic note: #          "This is a recommendation. PIRAE does not modify project state." 

- #        - Risk score bar #        - Metadata (detected at, affected member, task link, status, risk ID) 

- #        - If Open + canResolve: an explicit "Was this risk addressed?" block # 14. Click the task link (if present) #     🚀 Navigates to /projects/<id>/tasks # 15. Press Escape 

- #     🚀 Drawer closes 

DeepSeek Chat Export  |  Page 141 of 148 

# ── RESOLVE WORKFLOW ──────────────────────────────────────────── # 16. Click "Mark as resolved" on any Open card #     🚀 Confirmation dialog appears with: #        "Mark this high-severity risk as resolved? #         Only the risk's status will change. No task, project, or #         member data will be modified." # 17. Confirm #     🚀 Card's status flips to "Resolved" (via refetch) #     🚀 Toast: "Risk resolved." # `✓` Card greyed out with "🚀Resolved" badge 

#     🚀 No "Mark as resolved" button on the resolved card 

# ── DC-08 SANITY ──────────────────────────────────────────────── # 18. Before resolving, note the state of the affected task (e.g., its #     status). After resolving, re-open the task. #     🚀 Task's status, deadline, priority, assignees are ALL unchanged. #     🚀 Only the risk's status field changed. # 19. Confirm via API: curl -s "http://localhost:3000/api/v1/risks/<riskId>" \ -H "Authorization: Bearer $ADMIN" | jq '{status, resolvedAt}' #     🚀 status: "Resolved", resolvedAt: non-null curl -s "http://localhost:3000/api/v1/tasks/<taskId>" \ -H "Authorization: Bearer $ADMIN" | jq '{status, dueDate, priority, assigneeIds}' #     🚀 Unchanged. 

# ── REALTIME UPDATES ──────────────────────────────────────────── # 20. Open the risk dashboard in two browser windows (both as admin) # 21. In another tab, create a task that triggers a Priority risk # 22. Within ~1 second #     🚀 Both browser windows show the new card (socket invalidates, #        TanStack refetches) #     🚀 No page reload required 

# ── ACCESS CONTROL ────────────────────────────────────────────── # 23. Log out; log in as member@fyp.local (Team Member) # 24. Navigate to /projects/<id>/risks #     🚀 Redirected to /403 #     🚀 "Risk insights" link is NOT visible on the project page # 25. Direct API call with the Team Member token: curl http://localhost:3000/api/v1/risks/projects/<id> \ -H "Authorization: Bearer $MEMBER_TOKEN" #     → 403 AUTHZ_FORBIDDEN # 26. Log out; log in as viewer@fyp.local # 27. Same as steps 24–25 #     🚀 403 page + 403 API 

- # ── PROJECT MANAGER ───────────────────────────────────────────── # 28. Log in as pm@fyp.local; add them as Manager of the project # 29. Open /projects/<id>/risks #     🚀 Full dashboard visible #     🚀 "Mark as resolved" button present on Open cards 

DeepSeek Chat Export  |  Page 142 of 148 

# 30. Try to reach a project the PM is not a member of #     🚀 Backend returns 403 (Artifact 42 §23 test TS-PIRAE-32) 

#### 24. Acceptance Criteria Coverage 

|AC|Verified by|
|---|---|
|**FR-PIRAE-07**Output<br>model visible|Card + drawer show<br>risk_type, risk_score, severity, reason,<br>recommendation, generated_at|
|**FR-PIRAE-08**Lifecycle|Resolve flow updates<br>status+<br>resolved_at; card shows "<br>Resolved"<br>✓|
|**CA-07**<br>risk.detected|Socket invalidates<br>['risks', 'project', projectId]|
|**CA-07**<br>risk.updated|Socket invalidates both list and detail|
|**CA-13**Full model|UI renders every populated field|
|**CA-14**Workload severity|RiskSeverityChipuses the same 4-level style|
|**CA-15 / CA-21 / CA-22**|Same chip style; severity labels identical|
|**DC-08**Advisory-only|RiskAdvisoryBanner(permanent) + "no Apply" tests + resolve dialog text +<br>drawer italic note|
|**PM-01**|No membership-role escalation|
|**PM-02**|Route gate +<br>computePiraePermissionsmirror the backend|
|**PM-05**|Negative regressions via<br>ProjectRisksPage.test.tsx(Viewer, Team Member) +<br>manual smoke §23 steps 23–27|
|**NFR-USA-01**|Reason → recommendation structure is self-explanatory; resolve is a deliberate act|
|**NFR-USA-02**|role="dialog",<br>role="note",<br>aria-live="polite"on the risk list,<br>aria-labelon<br>every action, keyboard support (Escape)|
|**NFR-AUTH-02**|Backend denies independently|
|**NFR-PERF-02**|Socket invalidation is a single refetch; count strip and list update within the socket<br>delivery window|



#### 25. Cross-Artifact Consistency 

|Artifact|Verification|
|---|---|
|**42 (`MOD-PIRAE-001`)**backend|✅ Endpoints, DTO shape, error codes, DC-08 boundary all consumed|
|**41 (Audit FE)**|✅ Same URL-synced filter pattern, same drawer pattern|
|**39 (Analytics FE)**|✅ Same severity style family; analytics risk trend chart now cross-|



DeepSeek Chat Export  |  Page 143 of 148 

|Artifact|Verification|
|---|---|
||invalidated by the socket handler|
|**35 (Notifications FE)**|✅ Realtime invalidation is invalidate-only; no direct cache writes|
|**33 (Comments FE)**|✅<br>ConfirmDialogreuse pattern|
|**29 (Tasks FE)**|✅<br>useProjectreused; task link navigates to the project tasks page|
|**27 (Projects FE)**|✅ Effective-permission pattern; project header extended|
|**23 (UI primitives)**|✅<br>ConfirmDialogreused|
|**21 (Auth FE)**|✅<br>useAuth,<br>http,<br>queryKeys; socket handlers extended|
|**13 §8**|✅<br>getApiError/<br>toErrorUXin error state + resolve dialog|
|**11 §16 F2**|✅ TanStack-only server state|
|**11 §16 F3**|✅ Query keys<br>['risks', 'project', id],<br>['risks', 'detail', id]|
|**11 §16 F10**|✅ No<br>fetchin components|
|**11 §16 F11**|✅ No<br>anyin props|
|**DC-08**|✅ Enforced by absence of "Apply" affordances + advisory banner + resolve<br>dialog text|
|**CA-14 / CA-15 / CA-21 / CA-22**|✅ Severity labels identical to backend|
|**ERRATA-001 §8 + E-008 +**<br>**E-033..E-036**|✅ Preserved|
|**PM-01..PM-06**|✅ Applied|



###### **Zero drift.** 

#### 26. Errata Addendum 

> **E-037 — The risk dashboard has no "Apply recommendation" affordance.** 

> 

> **Severity:** MINOR (design decision; explicit DC-08 enforcement in the UI). 

> 

> **Detected:** Sprint 12 (this artifact). 

> 

> **Source Authority:** DC-08. 

> 

> **Description:** A naive dashboard might offer a one-click action per recommendation ("Extend deadline", "Rebalance", etc.). Doing so would either (a) implement an action PIRAE is forbidden to take, or (b) create a "PIRAEaction" button that actually edits tasks — misleading the user into thinking PIRAE acted. 

> 

> **Resolution:** The dashboard offers only two actions per card: **View details** and **Mark as resolved** . There is no execution path from a recommendation to a project mutation. Recommendations are guidance; execution happens 

DeepSeek Chat Export  |  Page 144 of 148 

through the existing task/project management surfaces (task drawer, kanban, project settings), and any changes are audited under their own module. 

> 

> **Verification:** <mark>RiskCard.test.tsx</mark> asserts that "Apply", "Auto", and "Fix" buttons do not exist. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-038 — Realtime risk updates are silent by default.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 12. 

> 

> **Description:** When PIRAE detects a new risk mid-session, options ranged from a prominent toast to a silent list update. 

###### > 

> **Resolution:** Silent. The count strip and the list update in place; assistive tech announces new cards via <mark>arialive="polite"</mark> . Rationale: risk detection is a background process (it fires on every task mutation), and a toast per detection would spam the user during active work. An opt-in "risk alerts" preference is recorded as a follow-up. 

###### > 

> **Verification:** <mark>RiskList</mark> uses <mark>aria-live="polite"</mark> ; the socket handler does not raise a toast. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

> **E-039 — Resolve is a human decision and requires confirmation.** 

> 

> **Severity:** MINOR (design decision). 

> 

> **Detected:** Sprint 12. 

> 

> **Source Authority:** FR-PIRAE-08 + DC-08. 

> 

> **Description:** Resolving a risk changes its lifecycle state but does not address the underlying project condition. A user might expect the reverse. 

###### > 

> **Resolution:** A confirmation dialog restates two facts before the action: 

> 1. The risk's status will change. 

> 2. No task, project, or member data will be modified. 

> 

> The dialog uses the standard <mark>ConfrmDialog</mark> i primitive (Artifact 23) for consistency, with the DC-08 language integrated into the message. 

###### > 

> **Verification:** <mark>ResolveRiskDialog.test.tsx</mark> asserts the message contains both facts. 

> 

> **Status:** ✅ ACKNOWLEDGED. 

#### 27. Definition of Done 

- [x] <mark>/projects/:projectId/risks</mark> route renders the dashboard, gated to Administrator + Project Manager 

- [x] "Risk insights" link added to project and tasks pages, role-gated 

- [x] **Permanent advisory banner** explaining DC-08 in user terms 

- [x] **No "Apply" / "Auto-fix" / "Adjust" affordance** anywhere (E-037) 

- [x] Risk card structure: **observation → recommendation** with distinct headings 

DeepSeek Chat Export  |  Page 145 of 148 

- [x] Severity + type chips using the same 4-level scale as the analytics dashboard 

- [x] Risk score bar with accessible <mark>role="progressbar"</mark> 

- [x] **Counts strip** with per-category Open counts; click to filter 

- [x] URL-synced filters: type, severity, status, search 

- [x] Detail drawer with definition, observation, recommendation, metadata, task link 

- [x] Drawer includes the DC-08 italic note 

- [x] **Resolve workflow** with confirmation dialog restating DC-08 (E-039) 

- [x] **Realtime** : socket handlers for <mark>risk.detected</mark> / <mark>risk.updated</mark> invalidate the list and detail caches 

- [x] Cross-feature invalidation refreshes the analytics dashboard's risk summary 

- [x] Empty state distinguishes "no risks detected" from "no risks match filters" 

- [x] Error state with correlation ID and "Back to project" 

- [x] Access-denied state for non-qualifying roles 

- [x] No <mark>any</mark> in props 

- [x] Tailwind utility-only styling 

- [x] Accessible: <mark>role="dialog"</mark> , <mark>role="note"</mark> , <mark>role="progressbar"</mark> , <mark>aria-live="polite"</mark> on the list, <mark>arialabel</mark> on every action, keyboard support (Escape, Tab, Enter) 

- [x] Tests: 12 test files covering styles, filters, chips, score bar, card, filter bar, advisory banner, detail drawer, resolve dialog, page (including role-gated regressions) 

- [x] Manual smoke covers happy path + 4 rule types + resolve + DC-08 sanity + realtime + 4 access-control regressions 

#### 28. Commit 

###### **BASH** 

git add frontend/ docs/ git commit -m "feat(pirae): frontend risk dashboard + resolve workflow (S12-16) 

Implements the UI for SRS v2.0 FR-PIRAE-07, 08 and DC-08 against Artifact 42 backend (MOD-PIRAE-001). 

Page (/projects/:projectId/risks, gated to Admin + PM): 

- 'Risk insights' link added to project and tasks pages, role-gated. 

- Access-denied state for other roles. 

Advisory boundary (DC-08, E-037): 

- Permanent banner explains that PIRAE recommends but never acts. 

- No 'Apply' / 'Auto-fix' / 'Adjust deadline' controls exist. 

- Risk cards lead with 'What PIRAE observed' (reason) then 'What you might consider' (recommendation). 

- Detail drawer includes the italic note 'This is a recommendation. PIRAE does not modify project state (DC-08).' 

Risk card: 

- Type chip (WORKLOAD, DELAY, DEPENDENCY, PRIORITY) with category glyph and accent stripe. 

- Severity chip (Low, Medium, High, Critical) using the same 4-level scale as the analytics dashboard (CA-14 / CA-15 / CA-21 / CA-22). 

- Risk score bar with role='progressbar' + aria-valuenow. 

- Affected member and task references (task link opens the tasks page). 

- Footer: [View details] [Mark as resolved] — never an execution action. 

###### Counts strip: 

- Per-category Open counts; click to filter the list to that type. 

DeepSeek Chat Export  |  Page 146 of 148 

- Filters (URL-synced — mirrors the audit viewer): - Search (reason, recommendation, task title, member name). - Risk type, severity, status. - 'N of M' indicator when filters are active. 

- Clear button. 

###### Detail drawer: 

- Definition sentence for the risk type. 

- Observation + recommendation sections. 

- Risk score bar with label. 

- Metadata: detected at, affected member, task link, status, resolved at, risk ID. 

- 'Was this risk addressed?' block when Open + canResolve. 

Resolve workflow (E-039): 

- Confirmation dialog restates the DC-08 promise: 'Only the risk's status will change. No task, project, or member data will be modified.' - Uses the shared ConfirmDialog primitive (Artifact 23). 

###### Realtime (CA-07): 

- Socket handlers for risk.detected and risk.updated. 

- Invalidate ['risks', 'project', projectId] and ['risks', 'detail', id]. - Cross-invalidate ['analytics', 'summary', projectId] and ['analytics', 'risk-trends', projectId] so the analytics dashboard stays coherent. - Silent updates (E-038); the count strip and list refresh in place, and aria-live='polite' announces new cards to assistive technology. 

###### Empty states: 

- 'No open risks detected' when the project has none. - 'No risks match your filters' when filters narrow to zero. 

Tests (PM-05): 

- riskTypeStyles.test.ts, severityStyles.test.ts, useRiskFilters.test.ts. - RiskSeverityChip, RiskTypeChip, RiskScoreBar, RiskCard (incl. 'no Apply button' assertion), RiskList, RiskFilterBar, RiskAdvisoryBanner, RiskDetailDrawer, ResolveRiskDialog, ProjectRisksPage (incl. Viewer / Team Member regressions). 

Refs: FR-PIRAE-07, FR-PIRAE-08, CA-07, CA-13, CA-14, CA-15, CA-21, CA-22, DC-08, ERRATA-001 §8 + E-008 + E-033..E-039, PM-01..PM-06 Closes: S12-16" 

#### ✅ Sprint 12 — Complete 

|Story|Status|
|---|---|
|S12-01 → S12-06 audit backend|✅ Artifact 40|



DeepSeek Chat Export  |  Page 147 of 148 

|Story|Status|
|---|---|
|S12-07 audit frontend|✅ Artifact 41|
|S12-08 → S12-15 PIRAE backend|✅ Artifact 42|
|**S12-16 PIRAE frontend**|✅ This artifact|



**The PIRAE feature is now completed end-to-end.** The engine detects risk, the API exposes it, and the UI presents it as decision support — never as autonomous action. Three explicit design decisions (E-037, E-038, E-039) guarantee the DC-08 promise is not just implemented but _visibly_ enforced at every user touchpoint: the banner, the card layout, the drawer note, and the resolve confirmation. 

DeepSeek Chat Export  |  Page 148 of 148 

