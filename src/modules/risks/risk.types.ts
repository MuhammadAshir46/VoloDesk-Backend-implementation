/**
 * @file src/modules/risks/risk.types.ts
 * @description Public and rule-engine types for Phase 12 PIRAE Risks module.
 *
 * Frozen decisions:
 *  - RiskType is ALL-CAPS matching DB CHECK constraint ('WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY')
 *  - RiskSeverity and RiskStatus are Title Case matching DB CHECK constraints
 *  - 12A-D1: RiskCandidate uses `taskId?: string` and `affectedUserId?: string`
 *  - Option B enhancement DTOs are scaffolded here only (mappers/routes deferred to 12-C)
 */

/**
 * Frozen PIRAE risk type enum matching `risk_assessments.risk_type` CHECK constraint.
 */
export type RiskType = 'WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY';

/**
 * Frozen severity enum matching `risk_assessments.severity` CHECK constraint.
 */
export type RiskSeverity = 'Low' | 'Medium' | 'High' | 'Critical';

/**
 * Frozen status enum matching `risk_assessments.status` CHECK constraint.
 */
export type RiskStatus = 'Open' | 'Resolved';

/**
 * Pure rule-engine output candidate prior to persistence in `risk_assessments`.
 * `targetKey` formats:
 *  - WORKLOAD: `user:<uuid>`
 *  - DELAY / DEPENDENCY / PRIORITY: `task:<uuid>`
 */
export interface RiskCandidate {
  riskType: RiskType;
  riskScore: number; // Integer 0..100
  severity: RiskSeverity;
  reason: string;
  recommendation: string;
  targetKey: string;
  taskId?: string;
  affectedUserId?: string;
}

/**
 * Repository-internal mapper input shape mirroring Prisma `RiskAssessment`
 * plus optional joined relations.
 */
export interface RiskAssessmentWithRelations {
  id: string;
  projectId: string;
  riskType: string;
  riskScore: number;
  severity: string;
  reason: string;
  recommendation: string;
  status: string;
  targetKey: string | null;
  taskId: string | null;
  affectedUserId: string | null;
  resolvedAt: Date | null;
  generatedAt: Date;
  project?: { id: string; title: string } | null;
  task?: { id: string; title: string; status: string; priority: string } | null;
  affectedUser?: { id: string; fullName: string; email: string } | null;
}

/**
 * Public response DTO for GET /risks, GET /risks/projects/:projectId,
 * GET /risks/:riskId, and PATCH /risks/:riskId/resolve.
 */
export interface RiskAssessmentDTO {
  id: string;
  projectId: string;
  projectTitle: string | null;
  riskType: RiskType;
  riskScore: number;
  severity: RiskSeverity;
  reason: string;
  recommendation: string;
  status: RiskStatus;
  targetKey: string | null;
  taskId: string | null;
  taskTitle: string | null;
  affectedUserId: string | null;
  affectedUserName: string | null;
  resolvedAt: string | null;
  generatedAt: string;
}

/**
 * E-028 style RBAC scope resolution output for Chunk 12-C service layer.
 */
export type RiskScope =
  | { kind: 'global' }
  | { kind: 'project'; projectId: string }
  | { kind: 'projects'; projectIds: string[] };

/**
 * Standard caller context passed from controller to service layer (Chunk 12-C).
 */
export interface ServiceContext {
  userId: string;
  globalRole: string;
  correlationId: string;
}

/**
 * Option B Enhancement #1 — Daily trend bucket DTO scaffold (mapper deferred to 12-C).
 */
export interface RiskTrendBucket {
  date: string; // ISO-8601 UTC date YYYY-MM-DD
  openCount: number;
  resolvedCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  avgScore: number;
}

/**
 * Option B Enhancement #1 — Project risk trend response DTO scaffold.
 */
export interface RiskTrendDTO {
  projectId: string;
  days: number;
  buckets: RiskTrendBucket[];
}

/**
 * Option B Enhancement #4 — Per-project workload breakdown row (E-036 mitigation).
 */
export interface CrossProjectWorkloadRow {
  projectId: string;
  projectTitle: string;
  activeTaskCount: number;
  assignedHours: number;
  ratio: number;
}

/**
 * Option B Enhancement #4 — Cross-project user workload response DTO scaffold.
 */
export interface CrossProjectWorkloadDTO {
  userId: string;
  fullName: string;
  weeklyCapacityHours: number;
  totalAssignedHours: number;
  globalRatio: number;
  severity: RiskSeverity | null;
  projects: CrossProjectWorkloadRow[];
}

/**
 * Minimal task shape for pure workload rule evaluation.
 */
export interface WorkloadRuleTaskInput {
  id: string;
  status: string; // 'DONE' filtered internally
  estimatedEffort: number;
}

/**
 * Input payload for `evaluateWorkloadRule` (SRS 3.0 §8.1 / CA-14).
 */
export interface WorkloadRuleInput {
  user: {
    id: string;
    fullName: string;
    configuredCapacityHours: number;
  };
  activeTasks: ReadonlyArray<WorkloadRuleTaskInput>;
}

/**
 * Minimal assignee shape for pure delay rule evaluation.
 */
export interface DelayRuleAssigneeInput {
  configuredCapacityHours: number;
}

/**
 * Minimal task shape for pure delay rule evaluation (SRS 3.0 §8.2 / CA-15).
 */
export interface DelayRuleTaskInput {
  id: string;
  title: string;
  status: string;
  dueDate: Date | null;
  startDate: Date | null;
  createdAt: Date;
  estimatedEffort: number;
}

/**
 * Input payload for `evaluateDelayRule`.
 */
export interface DelayRuleInput {
  task: DelayRuleTaskInput;
  assignees: ReadonlyArray<DelayRuleAssigneeInput>;
  now: Date;
}

/**
 * Minimal blocking predecessor shape for pure dependency rule evaluation.
 */
export interface DependencyRuleBlockerInput {
  id: string;
  title: string;
  status: string;
  dueDate: Date | null;
}

/**
 * Minimal dependent task shape for pure dependency rule evaluation (SRS 3.0 §8.3 / CA-22).
 */
export interface DependencyRuleTaskInput {
  id: string;
  title: string;
  status: string;
}

/**
 * Input payload for `evaluateDependencyRule`.
 */
export interface DependencyRuleInput {
  task: DependencyRuleTaskInput;
  openBlockers: ReadonlyArray<DependencyRuleBlockerInput>;
  now: Date;
}

/**
 * Minimal task shape for pure priority rule evaluation (SRS 3.0 §8.4 / CA-21).
 */
export interface PriorityRuleTaskInput {
  id: string;
  title: string;
  status: string;
  priority: string; // 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'
  dueDate: Date | null;
}

/**
 * Input payload for `evaluatePriorityRule`.
 */
export interface PriorityRuleInput {
  task: PriorityRuleTaskInput;
  now: Date;
}
