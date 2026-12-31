/**
 * @file src/modules/risks/risk.config.ts
 * @description Environment-aware threshold configuration loader for Phase 12 PIRAE.
 *
 * Frozen decisions:
 *  - 12A-D2: Defaults sourced from `PIRAE_THRESHOLDS` in `src/config/policy.ts`.
 *            Validates `0 <= low < med < high`; throws AppError (500, PIRAE_THRESHOLD_CONFIG_INVALID).
 *  - 12A-D3: Empty/whitespace env strings are treated as unset (never coerced to 0).
 *  - 12A-D4: Exports pure factory `loadRiskConfig(envSource?)` and default `riskConfig` singleton.
 */

import { PIRAE_THRESHOLDS } from '../../config/policy.js';
import { AppError } from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';
import type { RiskSeverity } from './risk.types.js';

export interface RiskConfig {
  readonly workloadLowThreshold: number;
  readonly workloadMedThreshold: number;
  readonly workloadHighThreshold: number;
  readonly persistFromSeverity: RiskSeverity;
}

/**
 * Numeric severity ordering used for persistence floor comparisons.
 */
export const SEVERITY_RANK: Readonly<Record<RiskSeverity, number>> = {
  Low: 1,
  Medium: 2,
  High: 3,
  Critical: 4,
} as const;

const VALID_SEVERITIES: readonly RiskSeverity[] = ['Low', 'Medium', 'High', 'Critical'];

function parseThreshold(
  raw: string | undefined,
  defaultValue: number,
  envName: string,
): number {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) {
    throw new AppError(
      `Invalid PIRAE threshold configuration for ${envName}: expected a finite number`,
      500,
      ERROR_CODES.PIRAE_THRESHOLD_CONFIG_INVALID,
      { envName, value: raw },
    );
  }
  return parsed;
}

function parsePersistSeverity(raw: string | undefined): RiskSeverity {
  if (raw === undefined || raw.trim() === '') {
    return 'Medium';
  }
  const trimmed = raw.trim();
  if (VALID_SEVERITIES.includes(trimmed as RiskSeverity)) {
    return trimmed as RiskSeverity;
  }
  throw new AppError(
    `Invalid PIRAE_PERSIST_FROM_SEVERITY value "${trimmed}": expected Low, Medium, High, or Critical`,
    500,
    ERROR_CODES.PIRAE_THRESHOLD_CONFIG_INVALID,
    { envName: 'PIRAE_PERSIST_FROM_SEVERITY', value: raw },
  );
}

/**
 * Loads and validates PIRAE rule configuration from the provided environment map.
 * Defaults to `process.env` when omitted.
 */
export function loadRiskConfig(envSource: NodeJS.ProcessEnv = process.env): RiskConfig {
  const workloadLowThreshold = parseThreshold(
    envSource.PIRAE_WORKLOAD_LOW_THRESHOLD,
    PIRAE_THRESHOLDS.WORKLOAD_LOW_THRESHOLD,
    'PIRAE_WORKLOAD_LOW_THRESHOLD',
  );
  const workloadMedThreshold = parseThreshold(
    envSource.PIRAE_WORKLOAD_MED_THRESHOLD,
    PIRAE_THRESHOLDS.WORKLOAD_MED_THRESHOLD,
    'PIRAE_WORKLOAD_MED_THRESHOLD',
  );
  const workloadHighThreshold = parseThreshold(
    envSource.PIRAE_WORKLOAD_HIGH_THRESHOLD,
    PIRAE_THRESHOLDS.WORKLOAD_HIGH_THRESHOLD,
    'PIRAE_WORKLOAD_HIGH_THRESHOLD',
  );

  if (
    workloadLowThreshold < 0 ||
    !(workloadLowThreshold < workloadMedThreshold) ||
    !(workloadMedThreshold < workloadHighThreshold)
  ) {
    throw new AppError(
      'Invalid PIRAE workload thresholds: must satisfy 0 <= low < med < high',
      500,
      ERROR_CODES.PIRAE_THRESHOLD_CONFIG_INVALID,
      {
        workloadLowThreshold,
        workloadMedThreshold,
        workloadHighThreshold,
      },
    );
  }

  const persistFromSeverity = parsePersistSeverity(envSource.PIRAE_PERSIST_FROM_SEVERITY);

  return {
    workloadLowThreshold,
    workloadMedThreshold,
    workloadHighThreshold,
    persistFromSeverity,
  };
}

/**
 * Returns true when `severity` meets or exceeds the configured persistence `floor`.
 */
export function meetsPersistenceThreshold(
  severity: RiskSeverity,
  floor: RiskSeverity,
): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[floor];
}

/**
 * Default singleton PIRAE configuration evaluated once at module load.
 */
export const riskConfig: RiskConfig = loadRiskConfig();
