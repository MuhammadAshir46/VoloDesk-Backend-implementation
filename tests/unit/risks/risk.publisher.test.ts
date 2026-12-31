/**
 * @file tests/unit/risks/risk.publisher.test.ts
 * @description Unit tests for PIRAE real-time publisher (Phase 12 Chunk 12-B).
 *
 * Verifies strict D5 payloads, sentinel actorId, room targeting, null resolvedAt
 * for Open updates, and best-effort non-throwing error handling.
 */

import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import { randomUUID } from 'node:crypto';
import { logger } from '../../../src/core/logger/index.js';
import * as publisherModule from '../../../src/infra/redis/publisher.js';
import {
  PIRAE_SYSTEM_ACTOR_ID,
  publishRiskDetected,
  publishRiskUpdated,
  type RiskDetectedPayload,
  type RiskUpdatedPayload,
} from '../../../src/modules/risks/risk.publisher.js';

describe('risk.publisher', () => {
  const projectId = randomUUID();
  const riskId = randomUUID();
  let publishSpy: MockInstance<typeof publisherModule.publishRealtime>;
  let warnSpy: MockInstance<typeof logger.warn>;

  beforeEach(() => {
    publishSpy = vi
      .spyOn(publisherModule, 'publishRealtime')
      .mockResolvedValue(true);
    warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exports the canonical zero-UUID PIRAE_SYSTEM_ACTOR_ID sentinel', () => {
    expect(PIRAE_SYSTEM_ACTOR_ID).toBe('00000000-0000-0000-0000-000000000000');
  });

  it('publishRiskDetected emits strict 4-key payload with sentinel actorId to project room', async () => {
    const payloadWithExtra = {
      riskId,
      riskType: 'WORKLOAD',
      severity: 'Critical',
      reason: 'User overloaded at 130%',
      extraField: 'MUST_NOT_LEAK',
    } as RiskDetectedPayload;

    const ok = await publishRiskDetected(projectId, payloadWithExtra);

    expect(ok).toBe(true);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const [event, targetProjectId, actorId, emittedData, targetRooms] =
      publishSpy.mock.calls[0]!;
    expect(event).toBe('risk.detected');
    expect(targetProjectId).toBe(projectId);
    expect(actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
    expect(Object.keys(emittedData as Record<string, unknown>).sort()).toEqual([
      'reason',
      'riskId',
      'riskType',
      'severity',
    ]);
    expect(emittedData).toEqual({
      riskId,
      riskType: 'WORKLOAD',
      severity: 'Critical',
      reason: 'User overloaded at 130%',
    });
    expect(targetRooms).toEqual([`project:${projectId}`]);
  });

  it('publishRiskUpdated emits strict 3-key payload for Resolved status', async () => {
    const resolvedAt = '2026-12-29T12:00:00.000Z';
    const payloadWithExtra = {
      riskId,
      status: 'Resolved',
      resolvedAt,
      severity: 'High',
    } as RiskUpdatedPayload;

    const ok = await publishRiskUpdated(projectId, payloadWithExtra);

    expect(ok).toBe(true);
    expect(publishSpy).toHaveBeenCalledTimes(1);
    const [event, targetProjectId, actorId, emittedData, targetRooms] =
      publishSpy.mock.calls[0]!;
    expect(event).toBe('risk.updated');
    expect(targetProjectId).toBe(projectId);
    expect(actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
    expect(Object.keys(emittedData as Record<string, unknown>).sort()).toEqual([
      'resolvedAt',
      'riskId',
      'status',
    ]);
    expect(emittedData).toEqual({
      riskId,
      status: 'Resolved',
      resolvedAt,
    });
    expect(targetRooms).toEqual([`project:${projectId}`]);
  });

  it('publishRiskUpdated emits resolvedAt: null for Open status updates (Q4)', async () => {
    const ok = await publishRiskUpdated(projectId, {
      riskId,
      status: 'Open',
      resolvedAt: null,
    });

    expect(ok).toBe(true);
    expect(publishSpy).toHaveBeenCalledWith(
      'risk.updated',
      projectId,
      PIRAE_SYSTEM_ACTOR_ID,
      {
        riskId,
        status: 'Open',
        resolvedAt: null,
      },
      [`project:${projectId}`],
    );
  });

  it('publishRiskDetected is best-effort: returns false and logs warning on rejection', async () => {
    publishSpy.mockRejectedValueOnce(new Error('Redis bus down'));

    const ok = await publishRiskDetected(projectId, {
      riskId,
      riskType: 'DELAY',
      severity: 'High',
      reason: 'Task delayed',
    });

    expect(ok).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('publishRiskUpdated is best-effort: returns false and logs warning when publish returns false', async () => {
    publishSpy.mockResolvedValueOnce(false);

    const ok = await publishRiskUpdated(projectId, {
      riskId,
      status: 'Open',
      resolvedAt: null,
    });

    expect(ok).toBe(false);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
