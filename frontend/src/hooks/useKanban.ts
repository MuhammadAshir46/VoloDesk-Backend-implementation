/**
 * Kanban board query & card-move hooks — Phase 5 Chunk 5.2.
 *
 * Phase 7 readiness (SRS §7.2 frozen catalog, `shared/socket.contract.ts`):
 * - Socket room: `project:{projectId}`
 * - Phase 7 socket handlers for `task.*` events will invalidate `projectKeys.kanban(projectId)`
 *   as the parent key of `[...projectKeys.kanban(projectId), { params }]`. Invalidation is
 *   prefix-matched by TanStack Query, so any params are covered.
 * - `task.created`        -> `projectKeys.kanban(projectId)`, `projectKeys.tasks(projectId)`
 * - `task.updated`        -> `projectKeys.kanban(projectId)`, `taskKeys.detail(taskId)`,
 *                            `projectKeys.tasks(projectId)`, `[...projectKeys.detail(projectId), 'progress']`
 * - `task.status_changed` -> same as `task.updated`
 * - `task.assigned`       -> `taskKeys.detail(taskId)`, `projectKeys.tasks(projectId)`, `projectKeys.kanban(projectId)`
 * - `task.deleted`        -> `projectKeys.kanban(projectId)`, `projectKeys.tasks(projectId)`,
 *                            remove `taskKeys.detail(taskId)`
 * - `membership.changed`  -> `projectKeys.kanban(projectId)`, `projectKeys.tasks(projectId)`,
 *                            `projectKeys.detail(projectId)`
 *
 * Kanban query key is `['projects', 'detail', id, 'kanban', { params }]`. TanStack Query's
 * prefix invalidation handles params automatically. DO NOT change the base key shape.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import { getKanbanBoard } from '@/api/kanban';
import { updateTaskStatus } from '@/api/tasks';
import { projectKeys } from '@/hooks/useProjects';
import { extractBlockedByItems, taskKeys } from '@/hooks/useTasks';
import { ApiClientError, type PaginationMeta } from '@/types/api';
import type {
  KanbanBoardDTO,
  KanbanBoardParams,
  KanbanCardDTO,
} from '@/types/kanban';
import type { ProjectTask, TaskStatus } from '@/types/task';

interface TaskListCacheEntry {
  data: ProjectTask[];
  meta: PaginationMeta;
}

interface OptimisticKanbanMoveContext {
  prevBoards: Array<[readonly unknown[], KanbanBoardDTO | undefined]>;
  prevTaskLists: Array<[readonly unknown[], TaskListCacheEntry | undefined]>;
  prevDetail?: ProjectTask;
}

export interface MoveKanbanCardVariables {
  taskId: string;
  targetStatus: TaskStatus;
}

/**
 * GET /api/v1/projects/:projectId/kanban — single-response Kanban board projection.
 * Read-only display; does not overwrite `taskKeys` detail cache.
 */
export function useKanbanBoard(
  projectId: string | undefined,
  params: KanbanBoardParams = {},
  options?: { enabled?: boolean },
): UseQueryResult<KanbanBoardDTO, unknown> {
  const normalizedParams: KanbanBoardParams = {
    perColumnLimit: params.perColumnLimit,
    includeDone: params.includeDone,
  };

  return useQuery({
    queryKey: [
      ...projectKeys.kanban(projectId ?? ''),
      normalizedParams,
    ] as const,
    queryFn: () => getKanbanBoard(projectId!, normalizedParams),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    staleTime: 30_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

/**
 * Transitions a Kanban card across columns via `PATCH /tasks/:id/status`,
 * updating Kanban board, task list, and task detail caches optimistically.
 */
export function useKanbanCardMove(
  projectId: string,
): UseMutationResult<
  ProjectTask,
  unknown,
  MoveKanbanCardVariables,
  OptimisticKanbanMoveContext
> {
  const queryClient = useQueryClient();

  return useMutation<
    ProjectTask,
    unknown,
    MoveKanbanCardVariables,
    OptimisticKanbanMoveContext
  >({
    mutationFn: ({ taskId, targetStatus }) =>
      updateTaskStatus(taskId, { status: targetStatus }),
    onMutate: async ({ taskId, targetStatus }) => {
      const kanbanPrefix = projectKeys.kanban(projectId);
      const tasksPrefix = projectKeys.tasks(projectId);
      const detailKey = taskKeys.detail(taskId);

      await Promise.all([
        queryClient.cancelQueries({ queryKey: kanbanPrefix }),
        queryClient.cancelQueries({ queryKey: tasksPrefix }),
        queryClient.cancelQueries({ queryKey: detailKey }),
      ]);

      const prevBoards = queryClient.getQueriesData<KanbanBoardDTO>({
        queryKey: kanbanPrefix,
      });
      const prevTaskLists = queryClient.getQueriesData<TaskListCacheEntry>({
        queryKey: tasksPrefix,
      });
      const prevDetail = queryClient.getQueryData<ProjectTask>(detailKey);

      const nowIso = new Date().toISOString();

      for (const [key, board] of prevBoards) {
        if (!board) continue;
        let movedCard: KanbanCardDTO | undefined;
        for (const col of board.columns) {
          const found = col.cards.find((c) => c.id === taskId);
          if (found) {
            movedCard = found;
            break;
          }
        }
        if (!movedCard || movedCard.status === targetStatus) continue;

        const sourceStatus = movedCard.status;
        const updatedCard: KanbanCardDTO = {
          ...movedCard,
          status: targetStatus,
          completedAt:
            targetStatus === 'DONE'
              ? movedCard.completedAt ?? nowIso
              : null,
        };

        queryClient.setQueryData<KanbanBoardDTO>(key, {
          ...board,
          columns: board.columns.map((col) => {
            if (col.status === sourceStatus) {
              return {
                ...col,
                taskCount: Math.max(0, col.taskCount - 1),
                cards: col.cards.filter((c) => c.id !== taskId),
              };
            }
            if (col.status === targetStatus) {
              return {
                ...col,
                taskCount: col.taskCount + 1,
                cards: [updatedCard, ...col.cards],
              };
            }
            return col;
          }),
        });
      }

      for (const [key, entry] of prevTaskLists) {
        if (!entry) continue;
        let changed = false;
        const nextData = entry.data.map((task) => {
          if (task.id !== taskId) return task;
          changed = true;
          return {
            ...task,
            status: targetStatus,
            completedAt:
              targetStatus === 'DONE' ? task.completedAt ?? nowIso : null,
          };
        });
        if (changed) {
          queryClient.setQueryData<TaskListCacheEntry>(key, {
            ...entry,
            data: nextData,
          });
        }
      }

      if (prevDetail) {
        queryClient.setQueryData<ProjectTask>(detailKey, {
          ...prevDetail,
          status: targetStatus,
          completedAt:
            targetStatus === 'DONE' ? prevDetail.completedAt ?? nowIso : null,
        });
      }

      return { prevBoards, prevTaskLists, prevDetail };
    },
    onError: (err, variables, context) => {
      if (context?.prevBoards) {
        for (const [key, board] of context.prevBoards) {
          queryClient.setQueryData(key, board);
        }
      }
      if (context?.prevTaskLists) {
        for (const [key, entry] of context.prevTaskLists) {
          queryClient.setQueryData(key, entry);
        }
      }
      if (context?.prevDetail !== undefined) {
        queryClient.setQueryData(
          taskKeys.detail(variables.taskId),
          context.prevDetail,
        );
      }

      if (err instanceof ApiClientError) {
        if (err.handledByInterceptor) return;

        if (err.status === 409) {
          if (err.code === 'PROJECT_ARCHIVED') {
            toast.error('This project is archived. Cannot modify tasks.');
            return;
          }
          if (err.code === 'TASK_BLOCKED_BY_DEPENDENCIES') {
            const blockers = extractBlockedByItems(err);
            if (blockers.length > 0) {
              const titles = blockers.map((b) => b.title).join(', ');
              toast.error(`Cannot mark as DONE. Blocked by: ${titles}.`);
            } else {
              toast.error(
                'Cannot mark as DONE. Blocked by incomplete dependencies.',
              );
            }
            return;
          }
        }

        toast.error(err.message || 'Failed to update task status');
        return;
      }

      toast.error(
        err instanceof Error ? err.message : 'Failed to update task status',
      );
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      toast.success('Task status updated');
    },
    onSettled: async (_data, _err, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.kanban(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.tasks(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: taskKeys.detail(variables.taskId),
        }),
        queryClient.invalidateQueries({
          queryKey: [...projectKeys.detail(projectId), 'progress'],
        }),
      ]);
    },
  });
}
