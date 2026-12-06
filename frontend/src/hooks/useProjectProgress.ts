// Phase 7 readiness comment:
// `task.status_changed` and `task.created` events will invalidate
// [...projectKeys.detail(projectId), 'progress'] for the affected
// project. DO NOT change the key shape without updating the
// Phase 7 handler.

import { useQuery } from '@tanstack/react-query';
import { getProjectProgress } from '@/api/projectProgress';
import { projectKeys } from '@/hooks/useProjects';

export function useProjectProgress(projectId: string | null | undefined) {
  return useQuery({
    queryKey: projectId
      ? [...projectKeys.detail(projectId), 'progress']
      : ['projects', 'detail', 'none', 'progress'],
    queryFn: () => getProjectProgress(projectId as string),
    enabled: Boolean(projectId),
    staleTime: 30_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
