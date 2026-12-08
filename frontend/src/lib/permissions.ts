/** Teams permissions — Phase 3. Backend endpoints frozen (OpenAPI v3.0.0). */

import type { GlobalRole, TeamRole } from '@/types/api';

export type { GlobalRole, TeamRole };

export type ProjectRole = 'Manager' | 'Contributor' | 'Viewer';

export interface AuthzContext {
  globalRole: GlobalRole;
  teamRole?: string | null;
  projectRole?: string | null;
}

// ---- Phase 3: Teams ----

export type TeamPermission =
  | 'view:teams'
  | 'create:teams'
  | 'edit:teams'
  | 'delete:teams'
  | 'view:team-members'
  | 'manage:team-members';

// ---- Phase 4: Projects ----

export type ProjectPermission =
  | 'view:projects'
  | 'view:project'
  | 'create:projects'
  | 'edit:project'
  | 'archive:project'
  | 'view:project-members'
  | 'manage:project-members';

// ---- Phase 5: Tasks ----

export type TaskPermission =
  | 'view:tasks'
  | 'create:task'
  | 'edit:task'
  | 'delete:task'
  | 'change:task-status'
  | 'assign:task'
  | 'manage:subtasks'
  | 'manage:dependencies';

// ---- Phase 6: Comments ----

export type CommentPermission = 'create:comment';

export type PermissionAction =
  | 'view:admin'
  | 'view:workspace'
  | 'manage:users'
  | TeamPermission
  | ProjectPermission
  | TaskPermission
  | CommentPermission;

/**
 * Centralized authorization helper accepting all three VoloDesk RBAC tiers
 * (globalRole, teamRole, projectRole).
 *
 * Errata E-001: Team permissions are gated strictly by globalRole.
 */
export function can(
  ctx: AuthzContext | null | undefined,
  action: PermissionAction,
): boolean {
  if (!ctx) return false;

  switch (action) {
    case 'view:admin':
    case 'manage:users':
      return ctx.globalRole === 'Administrator';

    case 'view:workspace':
      return (
        ctx.globalRole === 'Administrator' ||
        ctx.globalRole === 'Project Manager' ||
        ctx.globalRole === 'Team Member' ||
        ctx.globalRole === 'Viewer'
      );

    // ---- Phase 3: Teams ----
    case 'view:teams':
    case 'view:team-members':
      return (
        ctx.globalRole === 'Administrator' ||
        ctx.globalRole === 'Project Manager' ||
        ctx.globalRole === 'Team Member' ||
        ctx.globalRole === 'Viewer'
      );

    case 'create:teams':
    case 'delete:teams':
      return ctx.globalRole === 'Administrator';

    case 'edit:teams':
    case 'manage:team-members':
      return (
        ctx.globalRole === 'Administrator' ||
        ctx.globalRole === 'Project Manager'
      );

    // ---- Phase 4: Projects ----
    /**
     * Errata E-001 Intersection Rule (binding):
     * Membership role can only RESTRICT authorization, never EXPAND it.
     * Project role is a data descriptor; globalRole grants baseline and
     * projectRole further restricts.
     * - Administrator bypasses project membership and has full project access.
     * - Project Manager requires the Manager project role to edit, archive, or manage members.
     * - Team Member and Viewer never gain edit, archive, or member-management access regardless of projectRole.
     * Do NOT relax this to grant access based on projectRole alone.
     */
    case 'view:projects':
      return ctx.globalRole != null;

    case 'create:projects':
      return (
        ctx.globalRole === 'Administrator' ||
        ctx.globalRole === 'Project Manager'
      );

    case 'view:project':
    case 'view:project-members':
      return ctx.globalRole === 'Administrator' || ctx.projectRole != null;

    case 'edit:project':
    case 'archive:project':
    case 'manage:project-members':
      if (ctx.globalRole === 'Administrator') return true;
      return (
        ctx.globalRole === 'Project Manager' && ctx.projectRole === 'Manager'
      );

    // ---- Phase 5: Tasks ----
    /**
     * Backend route enforcement (`src/modules/tasks/tasks.routes.ts` &
     * `src/modules/tasks/dependencies/dependency.routes.ts`):
     * - `view:tasks`: any authenticated user (project membership checked by backend/context).
     * - `create:task`, `edit:task`, `change:task-status`, `assign:task`, `manage:subtasks`:
     *   Admin bypass OR (Project Manager | Team Member) with (Manager | Contributor) projectRole
     *   (`tasks.routes.ts:78-192`).
     * - `delete:task`, `manage:dependencies`:
     *   Admin bypass OR Project Manager with Manager projectRole; Team Member excluded even if
     *   holding Manager projectRole (`tasks.routes.ts:116`, `dependency.routes.ts:55,68`).
     */
    case 'view:tasks':
      return ctx.globalRole != null;

    case 'create:task':
    case 'edit:task':
    case 'change:task-status':
    case 'assign:task':
    case 'manage:subtasks':
      if (ctx.globalRole === 'Administrator') return true;
      return (
        (ctx.globalRole === 'Project Manager' ||
          ctx.globalRole === 'Team Member') &&
        (ctx.projectRole === 'Manager' || ctx.projectRole === 'Contributor')
      );

    case 'delete:task':
    case 'manage:dependencies':
      if (ctx.globalRole === 'Administrator') return true;
      return (
        ctx.globalRole === 'Project Manager' && ctx.projectRole === 'Manager'
      );

    // ---- Phase 6: Comments ----
    case 'create:comment':
      if (ctx.globalRole === 'Administrator') return true;
      return (
        (ctx.globalRole === 'Project Manager' ||
          ctx.globalRole === 'Team Member') &&
        (ctx.projectRole === 'Manager' || ctx.projectRole === 'Contributor')
      );

    default:
      return false;
  }
}
