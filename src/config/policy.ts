/**
 * @file src/config/policy.ts
 * @description Domain, security, and behavioral policy constants (Package A — Step A2).
 *
 * Deployment variables (PORT, HOST, DATABASE_URL, REDIS_URL, LOG_LEVEL, JWT secrets)
 * live exclusively in `src/config/env.ts`.
 */

import type { GlobalRole } from '../core/middleware/authorize.js';

/**
 * CA-01 — Frozen three-state Kanban task status enum (SRS §6.2).
 */
export const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE'] as const;
export type PolicyTaskStatus = (typeof TASK_STATUSES)[number];

/**
 * CA-09 — Frozen ALL-CAPS task priority enum.
 */
export const TASK_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type PolicyTaskPriority = (typeof TASK_PRIORITIES)[number];

/**
 * SRS §7.2 / CA-07 — 13 Frozen real-time domain event names (exact strings preserved).
 */
export const FROZEN_REALTIME_EVENTS = {
  TASK_CREATED: 'task.created',
  TASK_UPDATED: 'task.updated',
  TASK_STATUS_CHANGED: 'task.status_changed',
  TASK_ASSIGNED: 'task.assigned',
  TASK_DELETED: 'task.deleted',
  COMMENT_CREATED: 'comment.created',
  COMMENT_UPDATED: 'comment.updated',
  COMMENT_DELETED: 'comment.deleted',
  PROJECT_UPDATED: 'project.updated',
  NOTIFICATION_CREATED: 'notification.created',
  RISK_DETECTED: 'risk.detected',
  RISK_UPDATED: 'risk.updated',
  MEMBERSHIP_CHANGED: 'membership.changed',
} as const;

/**
 * SRS §4.2 — Reference RBAC role matrix (enforcement lives in `src/core/middleware/authorize.ts`).
 */
export const RBAC_MATRIX: Record<
  GlobalRole,
  {
    readonly projectBypass: boolean;
    readonly canManageUsers: boolean;
    readonly canManageTeams: boolean;
    readonly canManageProjects: boolean;
    readonly canContributeTasks: boolean;
  }
> = {
  Administrator: {
    projectBypass: true,
    canManageUsers: true,
    canManageTeams: true,
    canManageProjects: true,
    canContributeTasks: true,
  },
  'Project Manager': {
    projectBypass: false,
    canManageUsers: false,
    canManageTeams: true,
    canManageProjects: true,
    canContributeTasks: true,
  },
  'Team Member': {
    projectBypass: false,
    canManageUsers: false,
    canManageTeams: false,
    canManageProjects: false,
    canContributeTasks: true,
  },
  Viewer: {
    projectBypass: false,
    canManageUsers: false,
    canManageTeams: false,
    canManageProjects: false,
    canContributeTasks: false,
  },
} as const;

/**
 * SRS FR-COMM-03 / BR-COL-02 — Comment edit window (15 minutes).
 */
export const COMMENT_EDIT_WINDOW_MS = 15 * 60 * 1000;

/**
 * SRS CA-14 — Frozen PIRAE workload risk rule thresholds.
 */
export const PIRAE_THRESHOLDS = {
  WORKLOAD_LOW_THRESHOLD: 0.7,
  WORKLOAD_MED_THRESHOLD: 0.9,
  WORKLOAD_HIGH_THRESHOLD: 1.2,
} as const;

/**
 * SRS NFR-SEC-08 — Rate limit policy constants (aligned with Nginx api_limit / auth_limit).
 */
export const RATE_LIMIT_POLICY = {
  WINDOW_MS: 60 * 1000, // 1 minute (aligned with Nginx api_limit)
  MAX_REQUESTS: 100,
  AUTH_WINDOW_MS: 60 * 1000, // 1 minute (aligned with Nginx auth_limit)
  AUTH_MAX_REQUESTS: 10,
} as const;

/**
 * Consolidated system constants (re-exported by `src/config/constants.ts`).
 * Token lifetimes, bcrypt salt rounds, and PORT are defined exclusively in `env.ts` (F01).
 */
export const APP_CONSTANTS = {
  API_PREFIX: '/api/v1',

  // Security thresholds (SRS FR-AUTH-08, NFR-SEC-06)
  MAX_FAILED_LOGIN_ATTEMPTS: 5,
  LOCKOUT_DURATION_MS: 15 * 60 * 1000,

  // Rate Limiting policy (NFR-SEC-08)
  RATE_LIMIT_MAX: RATE_LIMIT_POLICY.MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS: RATE_LIMIT_POLICY.WINDOW_MS,

  // Attachments (CA-10, FR-ATT-01..05)
  ATTACHMENT_MAX_BYTES: 10 * 1024 * 1024,
  ALLOWED_MIME_TYPES: [
    'application/pdf',
    'image/png',
    'image/jpeg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
  ] as const,

  // Comments (FR-COMM-03, BR-COL-02)
  COMMENT_EDIT_WINDOW_MS,

  // Pagination defaults (FR-API-04, FR-API-05)
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,

  // Room naming patterns (SRS §7.3)
  ROOMS: {
    project: (projectId: string) => `project:${projectId}`,
    user: (userId: string) => `user:${userId}`,
  },

  // 13 Frozen Realtime Events (SRS §7.2, CA-07)
  EVENTS: FROZEN_REALTIME_EVENTS,
} as const;
