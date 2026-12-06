/**
 * Task dependency query & mutation hooks — Phase 5 Chunk 5.3.
 *
 * Phase 7 readiness (SRS §7.2 frozen catalog, `shared/socket.contract.ts`):
 * - Socket room: `project:{projectId}`
 * - Phase 7 handlers will invalidate:
 *   - `task.updated` with `changes.dependencies`
 *       -> `taskKeys.dependencies(taskId)`
 *       -> `taskKeys.detail(taskId)`
 *       -> `projectKeys.tasks(projectId)`
 *       -> `projectKeys.kanban(projectId)`
 *   - `task.status_changed` (`isBlocked` may flip)
 *       -> `projectKeys.kanban(projectId)`
 *       -> `taskKeys.dependencies(taskId)`
 *   - `task.deleted` (dependencies cascade)
 *       -> `taskKeys.dependencies(taskId)`
 *       -> `taskKeys.detail(taskId)` removal
 *       -> `projectKeys.tasks(projectId)`
 *       -> `projectKeys.kanban(projectId)`
 *
 * Key shapes frozen:
 * - `taskKeys.dependencies(taskId)` = `['tasks', 'detail', taskId, 'dependencies']`
 * - `projectKeys.kanban(projectId)` = `['projects', 'detail', projectId, 'kanban']`
 * - `projectKeys.tasks(projectId)`  = `['projects', 'detail', projectId, 'tasks']`
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  addDependency,
  listDependencies,
  removeDependency,
} from '@/api/dependencies';
import { projectKeys } from '@/hooks/useProjects';
import { taskKeys } from '@/hooks/useTasks';
import { ApiClientError } from '@/types/api';
import type { DependencyDTO, DependencyListDTO } from '@/types/dependency';

export interface AddDependencyVariables {
  blockingTaskId: string;
  blockingTaskTitle?: string;
}

export interface RemoveDependencyVariables {
  dependencyId: string;
  /**
   * The dependent (blocked) task ID required by `DELETE /tasks/:taskId/dependencies/:dependencyId`.
   * Defaults to the current drawer `taskId` when removing from "Blocked by",
   * or `dep.blockedTaskId` when removing from "Blocks".
   */
  blockedTaskId?: string;
}

/**
 * GET /api/v1/tasks/:taskId/dependencies — upstream blockers & downstream dependents.
 */
export function useDependencies(
  taskId: string | undefined,
  options?: { enabled?: boolean },
): UseQueryResult<DependencyListDTO, unknown> {
  return useQuery({
    queryKey: taskKeys.dependencies(taskId ?? ''),
    queryFn: () => listDependencies(taskId!),
    enabled: Boolean(taskId) && (options?.enabled ?? true),
    staleTime: 30_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

function extractCycleDetails(err: ApiClientError): string | null {
  const details: unknown = err.details;
  if (typeof details !== 'object' || details === null) return null;
  const record = details as { cycle?: unknown; path?: unknown };
  const candidate = Array.isArray(record.cycle)
    ? record.cycle
    : Array.isArray(record.path)
      ? record.path
      : null;
  if (!candidate || candidate.length === 0) return null;
  const labels = candidate.filter((item): item is string => typeof item === 'string');
  return labels.length > 0 ? labels.join(' -> ') : null;
}

/**
 * POST /api/v1/tasks/:taskId/dependencies — add a blocking prerequisite for `taskId`.
 */
export function useAddDependency(
  projectId: string,
  taskId: string,
): UseMutationResult<DependencyDTO, unknown, AddDependencyVariables> {
  const queryClient = useQueryClient();

  const invalidateAffectedQueries = async (otherTaskId?: string) => {
    const invalidations: Array<Promise<void>> = [
      queryClient.invalidateQueries({
        queryKey: taskKeys.dependencies(taskId),
      }),
      queryClient.invalidateQueries({
        queryKey: taskKeys.detail(taskId),
      }),
    ];

    if (otherTaskId && otherTaskId !== taskId) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: taskKeys.dependencies(otherTaskId),
        }),
        queryClient.invalidateQueries({
          queryKey: taskKeys.detail(otherTaskId),
        }),
      );
    }

    if (projectId) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: projectKeys.tasks(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.kanban(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: [...projectKeys.detail(projectId), 'progress'],
        }),
      );
    }

    await Promise.all(invalidations);
  };

  return useMutation<DependencyDTO, unknown, AddDependencyVariables>({
    mutationFn: ({ blockingTaskId }) => addDependency(taskId, { blockingTaskId }),
    onSuccess: async (_created, variables) => {
      await invalidateAffectedQueries(variables.blockingTaskId);
      toast.success('Dependency added');
    },
    onError: (err, variables) => {
      if (err instanceof ApiClientError) {
        if (err.handledByInterceptor) return;

        if (err.status === 400 && err.code === 'SELF_DEPENDENCY_FORBIDDEN') {
          toast.error('A task cannot depend on itself.');
          return;
        }

        if (err.status === 400 && err.code === 'DEPENDENCY_CROSS_PROJECT') {
          toast.error(
            'Cannot add a task from another project as a dependency.',
          );
          return;
        }

        if (err.status === 409 && err.code === 'DEPENDENCY_ALREADY_EXISTS') {
          toast.warning('This dependency already exists.');
          void invalidateAffectedQueries(variables.blockingTaskId);
          return;
        }

        if (err.status === 409 && err.code === 'DEPENDENCY_CYCLE_DETECTED') {
          const cyclePath = extractCycleDetails(err);
          const blockerLabel = variables.blockingTaskTitle
            ? `"${variables.blockingTaskTitle}"`
            : 'That task';
          const baseMessage = `Cannot add this dependency — it would create a circular chain. ${blockerLabel} already depends on this task (directly or indirectly).`;
          toast.error(
            cyclePath ? `${baseMessage} (${cyclePath})` : baseMessage,
            { duration: 7000 },
          );
          return;
        }

        if (err.status === 409 && err.code === 'PROJECT_ARCHIVED') {
          toast.error('This project is archived. Cannot modify dependencies.');
          return;
        }

        if (
          err.status === 404 &&
          (err.code === 'TASK_NOT_FOUND' || err.code === 'DEPENDENCY_NOT_FOUND')
        ) {
          toast.error('This task or dependency no longer exists.');
          void invalidateAffectedQueries(variables.blockingTaskId);
          return;
        }

        toast.error(err.message || 'Failed to add dependency.');
        return;
      }

      toast.error(
        err instanceof Error ? err.message : 'Failed to add dependency.',
      );
    },
  });
}

/**
 * DELETE /api/v1/tasks/:blockedTaskId/dependencies/:dependencyId — remove a dependency.
 */
export function useRemoveDependency(
  projectId: string,
  taskId: string,
): UseMutationResult<void, unknown, RemoveDependencyVariables> {
  const queryClient = useQueryClient();

  const invalidateAffectedQueries = async (otherTaskId?: string) => {
    const invalidations: Array<Promise<void>> = [
      queryClient.invalidateQueries({
        queryKey: taskKeys.dependencies(taskId),
      }),
      queryClient.invalidateQueries({
        queryKey: taskKeys.detail(taskId),
      }),
    ];

    if (otherTaskId && otherTaskId !== taskId) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: taskKeys.dependencies(otherTaskId),
        }),
        queryClient.invalidateQueries({
          queryKey: taskKeys.detail(otherTaskId),
        }),
      );
    }

    if (projectId) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: projectKeys.tasks(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.kanban(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: [...projectKeys.detail(projectId), 'progress'],
        }),
      );
    }

    await Promise.all(invalidations);
  };

  return useMutation<void, unknown, RemoveDependencyVariables>({
    mutationFn: ({ dependencyId, blockedTaskId }) =>
      removeDependency(blockedTaskId ?? taskId, dependencyId),
    onSuccess: async (_data, variables) => {
      await invalidateAffectedQueries(variables.blockedTaskId);
      toast.success('Dependency removed');
    },
    onError: (err, variables) => {
      if (err instanceof ApiClientError) {
        if (err.handledByInterceptor) return;

        if (
          err.status === 404 &&
          (err.code === 'TASK_NOT_FOUND' || err.code === 'DEPENDENCY_NOT_FOUND')
        ) {
          toast.error('This task or dependency no longer exists.');
          void invalidateAffectedQueries(variables.blockedTaskId);
          return;
        }

        if (err.status === 409 && err.code === 'PROJECT_ARCHIVED') {
          toast.error('This project is archived. Cannot modify dependencies.');
          return;
        }

        toast.error(err.message || 'Failed to remove dependency.');
        return;
      }

      toast.error(
        err instanceof Error ? err.message : 'Failed to remove dependency.',
      );
    },
  });
}
