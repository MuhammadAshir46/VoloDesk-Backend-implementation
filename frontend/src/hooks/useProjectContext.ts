/** Project context & permissions hooks — Phase 4 Chunk 1. Backend endpoints frozen (OpenAPI v3.0.0). */

import { useMemo } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useProjectDetails, useProjectMembers } from '@/hooks/useProjects';
import { can, type AuthzContext, type ProjectRole } from '@/lib/permissions';
import type { Project } from '@/types/api';

export interface ProjectContext {
  project: Project | undefined;
  myRole: ProjectRole | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
}

/** GET /projects/:projectId (+ /members) — resolves current user's effective ProjectRole. */
export function useProjectContext(
  projectId: string | undefined,
): ProjectContext {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser?.globalRole === 'Administrator';

  const projectQ = useProjectDetails(projectId);
  const membersQ = useProjectMembers(projectId);

  const myRole = useMemo<ProjectRole | null>(() => {
    if (isAdmin) return 'Manager';
    if (!membersQ.data || !currentUser) return null;
    return (
      membersQ.data.find((m) => m.userId === currentUser.id)?.role ?? null
    );
  }, [isAdmin, membersQ.data, currentUser]);

  return {
    project: projectQ.data,
    myRole,
    isLoading: projectQ.isLoading || (!isAdmin && membersQ.isLoading),
    isError: projectQ.isError || (!isAdmin && membersQ.isError),
    error: projectQ.error ?? (!isAdmin ? membersQ.error : null),
  };
}

/** Resolves Errata E-001 intersected project permissions for UI action gating. */
export function useProjectPermissions(projectId: string | undefined) {
  const { project, myRole, ...rest } = useProjectContext(projectId);
  const { user } = useAuth();
  const ctx: AuthzContext | null = user
    ? {
        globalRole: user.globalRole,
        projectRole: myRole,
      }
    : null;

  return {
    ...rest,
    project,
    myRole,
    canEditProject: can(ctx, 'edit:project'),
    canArchiveProject: can(ctx, 'archive:project'),
    canManageMembers: can(ctx, 'manage:project-members'),
    canViewProject: can(ctx, 'view:project'),
  };
}
