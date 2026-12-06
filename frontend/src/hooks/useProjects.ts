/**
 * Projects query hooks — Phase 4 Chunk 1. Backend endpoints frozen (OpenAPI v3.0.0).
 *
 * Phase 7 readiness (query key contract):
 * - projectKeys.tasks(projectId)                   = ['projects', 'detail', projectId, 'tasks']
 * - projectKeys.kanban(projectId)                  = ['projects', 'detail', projectId, 'kanban']
 * - [...projectKeys.detail(projectId), 'progress'] = ['projects', 'detail', projectId, 'progress']
 * Phase 7 socket handlers will:
 * - `task.created` / `task.updated` / `task.status_changed` / `task.assigned` / `task.deleted`
 *   -> invalidate projectKeys.tasks(projectId) = ['projects', 'detail', id, 'tasks'],
 *      projectKeys.kanban(projectId) = ['projects', 'detail', id, 'kanban'],
 *      ['projects', 'detail', id, 'progress'], and (for single-task events)
 *      taskKeys.detail(taskId) = ['tasks', 'detail', taskId]
 * - `project.updated` -> invalidate projectKeys.detail(id)
 * DO NOT change the shape of these keys without updating Phase 7 handlers.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  getProject,
  listProjectMembers,
  listProjects,
} from '@/api/projects';
import type { ProjectListFilters } from '@/types/api';

/** Query key factory for project queries. */
export const projectKeys = {
  all: ['projects'] as const,
  lists: () => [...projectKeys.all, 'list'] as const,
  list: (filters?: ProjectListFilters) =>
    [...projectKeys.lists(), filters ?? {}] as const,
  details: () => [...projectKeys.all, 'detail'] as const,
  detail: (projectId: string) => [...projectKeys.details(), projectId] as const,
  members: (projectId: string) =>
    [...projectKeys.detail(projectId), 'members'] as const,
  tasks: (projectId: string) =>
    [...projectKeys.detail(projectId), 'tasks'] as const,
  kanban: (projectId: string) =>
    [...projectKeys.detail(projectId), 'kanban'] as const,
};

/** GET /projects — any authenticated user (scoped by role/membership). */
export function useProjectsList(filters?: ProjectListFilters) {
  return useQuery({
    queryKey: projectKeys.list(filters),
    queryFn: () => listProjects(filters),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}

/** GET /projects/:projectId — Administrator or project member. */
export function useProjectDetails(projectId: string | undefined) {
  return useQuery({
    queryKey: projectKeys.detail(projectId ?? ''),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
    staleTime: 30_000,
  });
}

/** GET /projects/:projectId/members — Administrator or project member (skippable via options.enabled). */
export function useProjectMembers(
  projectId: string | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: projectKeys.members(projectId ?? ''),
    queryFn: () => listProjectMembers(projectId!),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    staleTime: 15_000,
  });
}
