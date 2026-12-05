/**
 * @file src/config/constants.ts
 * @description Backward-compatible re-exports from `src/config/policy.ts`.
 * Package A — F01: single source of truth separation.
 * DEFAULT_PORT, ACCESS_TOKEN_EXPIRY_SEC, REFRESH_TOKEN_EXPIRY_SEC, BCRYPT_SALT_ROUNDS
 * live in `env.ts` as deployment config, NOT here.
 */
export {
  APP_CONSTANTS,
  COMMENT_EDIT_WINDOW_MS,
  FROZEN_REALTIME_EVENTS,
  PIRAE_THRESHOLDS,
  RATE_LIMIT_POLICY,
  RBAC_MATRIX,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type PolicyTaskPriority,
  type PolicyTaskStatus,
} from './policy.js';
