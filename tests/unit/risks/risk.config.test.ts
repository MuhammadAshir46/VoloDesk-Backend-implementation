import { describe, expect, it } from 'vitest';
import { PIRAE_THRESHOLDS } from '../../../src/config/policy.js';
import { AppError } from '../../../src/core/errors/AppError.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import {
  loadRiskConfig,
  meetsPersistenceThreshold,
  SEVERITY_RANK,
} from '../../../src/modules/risks/risk.config.js';

describe('loadRiskConfig', () => {
  it('loads default thresholds from PIRAE_THRESHOLDS when env is empty', () => {
    const cfg = loadRiskConfig({});
    expect(cfg).toEqual({
      workloadLowThreshold: PIRAE_THRESHOLDS.WORKLOAD_LOW_THRESHOLD,
      workloadMedThreshold: PIRAE_THRESHOLDS.WORKLOAD_MED_THRESHOLD,
      workloadHighThreshold: PIRAE_THRESHOLDS.WORKLOAD_HIGH_THRESHOLD,
      persistFromSeverity: 'Medium',
    });
  });

  it('treats empty and whitespace-only env strings as unset (never coerced to 0)', () => {
    const cfg = loadRiskConfig({
      PIRAE_WORKLOAD_LOW_THRESHOLD: '',
      PIRAE_WORKLOAD_MED_THRESHOLD: '   ',
      PIRAE_WORKLOAD_HIGH_THRESHOLD: '\t',
      PIRAE_PERSIST_FROM_SEVERITY: '  ',
    });
    expect(cfg.workloadLowThreshold).toBe(PIRAE_THRESHOLDS.WORKLOAD_LOW_THRESHOLD);
    expect(cfg.workloadMedThreshold).toBe(PIRAE_THRESHOLDS.WORKLOAD_MED_THRESHOLD);
    expect(cfg.workloadHighThreshold).toBe(PIRAE_THRESHOLDS.WORKLOAD_HIGH_THRESHOLD);
    expect(cfg.persistFromSeverity).toBe('Medium');
  });

  it('parses valid custom threshold overrides and persistFromSeverity', () => {
    const cfg = loadRiskConfig({
      PIRAE_WORKLOAD_LOW_THRESHOLD: '0.5',
      PIRAE_WORKLOAD_MED_THRESHOLD: '0.8',
      PIRAE_WORKLOAD_HIGH_THRESHOLD: '1.1',
      PIRAE_PERSIST_FROM_SEVERITY: 'High',
    });
    expect(cfg).toEqual({
      workloadLowThreshold: 0.5,
      workloadMedThreshold: 0.8,
      workloadHighThreshold: 1.1,
      persistFromSeverity: 'High',
    });
  });

  it('allows low threshold equal to 0 when 0 < med < high', () => {
    const cfg = loadRiskConfig({
      PIRAE_WORKLOAD_LOW_THRESHOLD: '0',
      PIRAE_WORKLOAD_MED_THRESHOLD: '0.5',
      PIRAE_WORKLOAD_HIGH_THRESHOLD: '1.0',
    });
    expect(cfg.workloadLowThreshold).toBe(0);
  });

  it('throws PIRAE_THRESHOLD_CONFIG_INVALID for non-numeric threshold values', () => {
    expect(() => loadRiskConfig({ PIRAE_WORKLOAD_LOW_THRESHOLD: 'abc' })).toThrowError(AppError);
    try {
      loadRiskConfig({ PIRAE_WORKLOAD_LOW_THRESHOLD: 'abc' });
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(500);
      expect((err as AppError).code).toBe(ERROR_CODES.PIRAE_THRESHOLD_CONFIG_INVALID);
    }
  });

  it('throws PIRAE_THRESHOLD_CONFIG_INVALID for negative low threshold', () => {
    expect(() => loadRiskConfig({ PIRAE_WORKLOAD_LOW_THRESHOLD: '-0.1' })).toThrowError(AppError);
  });

  it('throws PIRAE_THRESHOLD_CONFIG_INVALID when low >= med or med >= high', () => {
    expect(() =>
      loadRiskConfig({
        PIRAE_WORKLOAD_LOW_THRESHOLD: '0.9',
        PIRAE_WORKLOAD_MED_THRESHOLD: '0.9',
        PIRAE_WORKLOAD_HIGH_THRESHOLD: '1.2',
      }),
    ).toThrowError(AppError);

    expect(() =>
      loadRiskConfig({
        PIRAE_WORKLOAD_LOW_THRESHOLD: '0.7',
        PIRAE_WORKLOAD_MED_THRESHOLD: '1.3',
        PIRAE_WORKLOAD_HIGH_THRESHOLD: '1.2',
      }),
    ).toThrowError(AppError);
  });

  it('throws PIRAE_THRESHOLD_CONFIG_INVALID for invalid PIRAE_PERSIST_FROM_SEVERITY', () => {
    expect(() => loadRiskConfig({ PIRAE_PERSIST_FROM_SEVERITY: 'MEDIUM' })).toThrowError(AppError);
  });

  it('defines strictly ascending SEVERITY_RANK', () => {
    expect(SEVERITY_RANK.Low).toBeLessThan(SEVERITY_RANK.Medium);
    expect(SEVERITY_RANK.Medium).toBeLessThan(SEVERITY_RANK.High);
    expect(SEVERITY_RANK.High).toBeLessThan(SEVERITY_RANK.Critical);
  });

  it('evaluates meetsPersistenceThreshold accurately across all pairs', () => {
    expect(meetsPersistenceThreshold('Low', 'Medium')).toBe(false);
    expect(meetsPersistenceThreshold('Medium', 'Medium')).toBe(true);
    expect(meetsPersistenceThreshold('High', 'Medium')).toBe(true);
    expect(meetsPersistenceThreshold('Critical', 'High')).toBe(true);
    expect(meetsPersistenceThreshold('High', 'Critical')).toBe(false);
  });
});
