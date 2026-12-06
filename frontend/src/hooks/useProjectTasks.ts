// Phase 7 readiness comment:
// `task.created`, `task.updated`, and `task.status_changed` events will
// invalidate projectKeys.tasks(projectId) = ['projects', 'detail', projectId, 'tasks']
// for the affected project. DO NOT change the key shape without updating
// the Phase 7 handler.

import { useQuery } from '@tanstack/react-query';
import { listProjectTasks } from '@/api/projectTasks';
import { projectKeys } from '@/hooks/useProjects';
import type { ListProjectTasksParams } from '@/types/task';

/** Minimal read-only query for project tasks (Chunk 4 Dashboard; Phase 5 expands). */
export function useProjectTasks(
  projectId: string | null | undefined,
  params: ListProjectTasksParams = {},
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: projectId
      ? ([...projectKeys.tasks(projectId), params] as const)
      : (['projects', 'detail', 'none', 'tasks', params] as const),
    queryFn: () => listProjectTasks(projectId as string, params),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    staleTime: 30_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
