/**
 * @file src/modules/risks/risk.publisher.ts
 * @description Real-time event publisher for Phase 12 PIRAE risk assessments.
 *
 * Frozen decisions:
 *  - 12B-D2: Exports PIRAE_SYSTEM_ACTOR_ID sentinel (publishRealtime requires string actorId)
 *  - 12B-D7 (D5): Strictly emits exact SRS 3.0 / shared/socket.contract.ts payload shapes:
 *      - risk.detected: { riskId, riskType, severity, reason } (4 keys)
 *      - risk.updated:  { riskId, status, resolvedAt } (3 keys)
 *  - Best-effort: catches errors, logs warnings, returns boolean, never throws.
 */

import {
  REALTIME_EVENTS,
  projectRoom,
} from '../../../shared/socket.contract.js';
import { logger } from '../../core/logger/index.js';
import { publishRealtime } from '../../infra/redis/publisher.js';
import type { RiskSeverity, RiskStatus, RiskType } from './risk.types.js';

/**
 * Sentinel system actor UUID used when PIRAE emits real-time events without a human actor.
 */
export const PIRAE_SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Strict 4-key payload for `risk.detected` (D5 / SRS 3.0 §7.2).
 */
export interface RiskDetectedPayload {
  riskId: string;
  riskType: RiskType;
  severity: RiskSeverity;
  reason: string;
}

/**
 * Strict 3-key payload for `risk.updated` (D5 / SRS 3.0 §7.2).
 */
export interface RiskUpdatedPayload {
  riskId: string;
  status: RiskStatus;
  resolvedAt: string | null;
}

/**
 * Publishes a strict `risk.detected` event to `project:${projectId}`.
 * Best-effort: logs warnings and returns `false` on failure; never throws.
 */
export async function publishRiskDetected(
  projectId: string,
  payload: RiskDetectedPayload,
): Promise<boolean> {
  const strictPayload: RiskDetectedPayload = {
    riskId: payload.riskId,
    riskType: payload.riskType,
    severity: payload.severity,
    reason: payload.reason,
  };

  try {
    const ok = await publishRealtime<RiskDetectedPayload>(
      REALTIME_EVENTS.RISK_DETECTED,
      projectId,
      PIRAE_SYSTEM_ACTOR_ID,
      strictPayload,
      [projectRoom(projectId)],
    );
    if (!ok) {
      logger.warn(
        { projectId, riskId: strictPayload.riskId },
        'risk.detected publish returned false',
      );
    }
    return ok;
  } catch (err: unknown) {
    logger.warn(
      { err, projectId, riskId: strictPayload.riskId },
      'Failed to publish risk.detected event (non-fatal)',
    );
    return false;
  }
}

/**
 * Publishes a strict `risk.updated` event to `project:${projectId}`.
 * Best-effort: logs warnings and returns `false` on failure; never throws.
 */
export async function publishRiskUpdated(
  projectId: string,
  payload: RiskUpdatedPayload,
): Promise<boolean> {
  const strictPayload: RiskUpdatedPayload = {
    riskId: payload.riskId,
    status: payload.status,
    resolvedAt: payload.resolvedAt,
  };

  try {
    const ok = await publishRealtime<RiskUpdatedPayload>(
      REALTIME_EVENTS.RISK_UPDATED,
      projectId,
      PIRAE_SYSTEM_ACTOR_ID,
      strictPayload,
      [projectRoom(projectId)],
    );
    if (!ok) {
      logger.warn(
        { projectId, riskId: strictPayload.riskId },
        'risk.updated publish returned false',
      );
    }
    return ok;
  } catch (err: unknown) {
    logger.warn(
      { err, projectId, riskId: strictPayload.riskId },
      'Failed to publish risk.updated event (non-fatal)',
    );
    return false;
  }
}
