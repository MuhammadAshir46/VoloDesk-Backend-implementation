/**
 * @file src/modules/risks/index.ts
 * @description Public barrel export for Phase 12 PIRAE Risks module (12C-D6).
 */

// NOTE: risk.worker.ts (enqueueProjectEvaluation, startPiraeWorker, etc.) is
// intentionally NOT re-exported here. Producer services import from
// '../risks/risk.worker.js' directly to avoid a circular barrel import
// (risk.service.ts imports ../projects/index.js → projects.service.ts → risks/index.js).
// See DEC-12.5-04.

export { risksRouter } from './risk.routes.js';
export { riskController } from './risk.controller.js';
export { riskService, type RiskService } from './risk.service.js';
export {
  riskRepository,
  type RiskRepository,
  type CrossProjectWorkloadSource,
  type SyncDetectedItem,
  type SyncUpdatedItem,
  type SyncResolvedItem,
  type SyncResult,
} from './risk.repository.js';
export {
  PIRAE_SYSTEM_ACTOR_ID,
  publishRiskDetected,
  publishRiskUpdated,
  type RiskDetectedPayload,
  type RiskUpdatedPayload,
} from './risk.publisher.js';
export {
  toRiskType,
  toRiskSeverity,
  toRiskStatus,
  toRiskAssessmentDTO,
  toRiskTrendDTO,
  toCrossProjectWorkloadDTO,
} from './risk.mapper.js';
export {
  riskTypeSchema,
  riskSeveritySchema,
  riskStatusSchema,
  riskIdParamSchema,
  projectIdParamSchema,
  listRisksQuerySchema,
  trendsQuerySchema,
  userIdParamSchema,
  type RiskIdParam,
  type ProjectIdParam,
  type ListRisksQuery,
  type TrendsQuery,
  type UserIdParam,
} from './risk.validation.js';
export type {
  RiskType,
  RiskSeverity,
  RiskStatus,
  RiskCandidate,
  RiskAssessmentWithRelations,
  RiskAssessmentDTO,
  RiskScope,
  ServiceContext,
  RiskTrendBucket,
  RiskTrendDTO,
  CrossProjectWorkloadRow,
  CrossProjectWorkloadDTO,
} from './risk.types.js';
