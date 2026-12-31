/**
 * @file src/modules/risks/dc08-tripwire.ts
 * @description DC-08 architectural safety tripwire for PIRAE.
 *
 * Enforces the advisory-only boundary: PIRAE engine writes may ONLY target
 * `risk_assessments` (`riskAssessment` Prisma delegate). Any attempt to mutate
 * tasks, projects, users, assignments, or other operational tables throws
 * `PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN`.
 */

import { AppError } from '../../core/errors/AppError.js';
import { ERROR_CODES } from '../../core/errors/codes.js';

const ALLOWED_PIRAE_WRITE_TARGETS: ReadonlySet<string> = new Set([
  'risk_assessments',
  'riskAssessment',
]);

/**
 * Guards every write operation performed by PIRAE workers/evaluators.
 * Throws `AppError` (500, `PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN`) if `targetTable`
 * is not strictly `risk_assessments` or `riskAssessment`.
 */
export function assertRiskOnlyWrite(targetTable: string, operation: string = 'WRITE'): void {
  if (!ALLOWED_PIRAE_WRITE_TARGETS.has(targetTable)) {
    throw new AppError(
      `DC-08 violation: PIRAE autonomous "${operation}" mutation forbidden on table "${targetTable}"`,
      500,
      ERROR_CODES.PIRAE_AUTONOMOUS_MUTATION_FORBIDDEN,
      { targetTable, operation },
    );
  }
}
