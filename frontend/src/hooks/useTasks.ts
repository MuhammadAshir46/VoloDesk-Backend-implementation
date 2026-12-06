/**
 * Task detail query & mutation hooks — Phase 5 Chunk 5.1.
 *
 * Phase 7 readiness (SRS §7.2 frozen catalog, `shared/socket.contract.ts`):
 * - Socket room: `project:{projectId}` (plus `user:{assigneeId}` for `task.assigned`).
 * - `task.created`        -> invalidate `projectKeys.tasks(projectId)` + `projectKeys.kanban(projectId)` + `[...projectKeys.detail(projectId), 'progress']`
 * - `task.updated`        -> invalidate `projectKeys.tasks(projectId)` + `projectKeys.kanban(projectId)` + `taskKeys.detail(taskId)` + `[...projectKeys.detail(projectId), 'progress']`
 * - `task.status_changed` -> invalidate `projectKeys.tasks(projectId)` + `projectKeys.kanban(projectId)` + `taskKeys.detail(taskId)` + `[...projectKeys.detail(projectId), 'progress']`
 * - `task.assigned`       -> invalidate `projectKeys.tasks(projectId)` + `projectKeys.kanban(projectId)` + `taskKeys.detail(taskId)`
 * - `task.deleted`        -> invalidate `projectKeys.tasks(projectId)` + `projectKeys.kanban(projectId)` + remove `taskKeys.detail(taskId)` + `[...projectKeys.detail(projectId), 'progress']`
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
  addSubtask,
  assignUser,
  createTask,
  deleteTask,
  getTask,
  unassignUser,
  updateSubtask,
  updateTask,
  updateTaskStatus,
} from '@/api/tasks';
import { projectKeys } from '@/hooks/useProjects';
import { ApiClientError, type PaginationMeta } from '@/types/api';
import type {
  CreateTaskRequest,
  ProjectTask,
  TaskBlockedByItem,
  TaskStatus,
  UpdateTaskRequest,
} from '@/types/task';

export const taskKeys = {
  all: ['tasks'] as const,
  detail: (taskId: string) => [...taskKeys.all, 'detail', taskId] as const,
  dependencies: (taskId: string) =>
    [...taskKeys.detail(taskId), 'dependencies'] as const,
};

const VALID_TASK_STATUSES = new Set<TaskStatus>(['TODO', 'IN_PROGRESS', 'DONE']);

function isTaskBlockedByItem(value: unknown): value is TaskBlockedByItem {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.title === 'string' &&
    typeof record.status === 'string' &&
    VALID_TASK_STATUSES.has(record.status as TaskStatus)
  );
}

/**
 * Safely extracts `details.blockedBy` from a `409 TASK_BLOCKED_BY_DEPENDENCIES`
 * `ApiClientError` without using `any`.
 */
export function extractBlockedByItems(err: unknown): TaskBlockedByItem[] {
  if (!(err instanceof ApiClientError)) return [];
  const rawDetails: unknown = err.details;
  if (typeof rawDetails !== 'object' || rawDetails === null) return [];
  const maybeBlockedBy = (rawDetails as { blockedBy?: unknown }).blockedBy;
  if (!Array.isArray(maybeBlockedBy)) return [];
  return maybeBlockedBy.filter(isTaskBlockedByItem);
}

export function formatBlockedByToastMessage(blockers: TaskBlockedByItem[]): string {
  if (blockers.length === 0) {
    return 'Cannot mark as Done — blocked by incomplete dependencies.';
  }
  const titles = blockers.map((b) => b.title).join(', ');
  return `Cannot mark as Done — blocked by: ${titles}`;
}

function handleTaskMutationError(
  err: unknown,
  fallbackMessage: string,
  options: { skip422Toast?: boolean } = {},
): void {
  if (err instanceof ApiClientError) {
    if (err.handledByInterceptor) return;

    if (err.status === 409) {
      if (err.code === 'PROJECT_ARCHIVED') {
        toast.error('This project is archived. Cannot modify tasks.');
        return;
      }
      if (err.code === 'TASK_BLOCKED_BY_DEPENDENCIES') {
        const blockers = extractBlockedByItems(err);
        toast.error(formatBlockedByToastMessage(blockers));
        return;
      }
      if (err.code === 'TASK_ALREADY_ASSIGNED') {
        toast.info('User is already assigned to this task');
        return;
      }
    }

    if (err.status === 422 && options.skip422Toast) {
      return;
    }

    toast.error(err.message || fallbackMessage);
    return;
  }

  toast.error(err instanceof Error ? err.message : fallbackMessage);
}

/** GET /api/v1/tasks/:taskId — single task detail. */
export function useTask(
  taskId: string | undefined,
  options?: { enabled?: boolean },
): UseQueryResult<ProjectTask, unknown> {
  return useQuery({
    queryKey: taskKeys.detail(taskId ?? ''),
    queryFn: () => getTask(taskId!),
    enabled: Boolean(taskId) && (options?.enabled ?? true),
    staleTime: 30_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

interface TaskListCacheEntry {
  data: ProjectTask[];
  meta: PaginationMeta;
}

interface OptimisticTaskContext {
  prevDetail?: ProjectTask;
  prevLists: Array<[readonly unknown[], TaskListCacheEntry | undefined]>;
}

export interface TaskMutations {
  createTask: UseMutationResult<ProjectTask, unknown, CreateTaskRequest>;
  updateTask: UseMutationResult<
    ProjectTask,
    unknown,
    { taskId: string; body: UpdateTaskRequest }
  >;
  updateTaskStatus: UseMutationResult<
    ProjectTask,
    unknown,
    { taskId: string; status: TaskStatus },
    OptimisticTaskContext
  >;
  deleteTask: UseMutationResult<
    void,
    unknown,
    { taskId: string },
    OptimisticTaskContext
  >;
  assignUser: UseMutationResult<
    ProjectTask,
    unknown,
    { taskId: string; userId: string }
  >;
  unassignUser: UseMutationResult<
    ProjectTask,
    unknown,
    { taskId: string; userId: string }
  >;
  addSubtask: UseMutationResult<
    ProjectTask,
    unknown,
    { taskId: string; title: string; done?: boolean }
  >;
  updateSubtask: UseMutationResult<
    ProjectTask,
    unknown,
    { taskId: string; subtaskId: string; title?: string; done?: boolean },
    { prevDetail?: ProjectTask }
  >;
}

/** Task CRUD + status + assignee + subtask mutations for a project. */
export function useTaskMutations(projectId: string): TaskMutations {
  const queryClient = useQueryClient();

  const resolveProjectId = (taskId?: string): string => {
    if (projectId) return projectId;
    if (taskId) {
      const cachedTask = queryClient.getQueryData<ProjectTask>(
        taskKeys.detail(taskId),
      );
      if (cachedTask?.projectId) return cachedTask.projectId;
      const listEntries = queryClient.getQueriesData<TaskListCacheEntry>({
        queryKey: projectKeys.details(),
      });
      for (const [, entry] of listEntries) {
        const match = entry?.data?.find((t) => t.id === taskId);
        if (match?.projectId) return match.projectId;
      }
    }
    return projectId;
  };

  const invalidateProjectTaskViews = async (taskId?: string) => {
    const targetProjectId = resolveProjectId(taskId);
    const invalidations: Array<Promise<void>> = [];

    if (targetProjectId) {
      invalidations.push(
        queryClient.invalidateQueries({
          queryKey: projectKeys.tasks(targetProjectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.kanban(targetProjectId),
        }),
        queryClient.invalidateQueries({
          queryKey: [...projectKeys.detail(targetProjectId), 'progress'],
        }),
      );
    }

    if (taskId) {
      invalidations.push(
        queryClient.invalidateQueries({ queryKey: taskKeys.detail(taskId) }),
        queryClient.invalidateQueries({
          queryKey: taskKeys.dependencies(taskId),
        }),
      );
    }
    await Promise.all(invalidations);
  };

  const createTaskMutation = useMutation<
    ProjectTask,
    unknown,
    CreateTaskRequest
  >({
    mutationFn: (body) => createTask(projectId, body),
    onSuccess: async (created) => {
      queryClient.setQueryData(taskKeys.detail(created.id), created);
      await invalidateProjectTaskViews();
      toast.success('Task created');
    },
    onError: (err) => {
      handleTaskMutationError(err, 'Failed to create task', {
        skip422Toast: true,
      });
    },
  });

  const updateTaskMutation = useMutation<
    ProjectTask,
    unknown,
    { taskId: string; body: UpdateTaskRequest }
  >({
    mutationFn: ({ taskId, body }) => updateTask(taskId, body),
    onSuccess: async (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      await invalidateProjectTaskViews(updated.id);
      toast.success('Task updated');
    },
    onError: (err) => {
      handleTaskMutationError(err, 'Failed to update task', {
        skip422Toast: true,
      });
    },
  });

  const updateTaskStatusMutation = useMutation<
    ProjectTask,
    unknown,
    { taskId: string; status: TaskStatus },
    OptimisticTaskContext
  >({
    mutationFn: ({ taskId, status }) => updateTaskStatus(taskId, { status }),
    onMutate: async ({ taskId, status }) => {
      const detailKey = taskKeys.detail(taskId);
      const tasksPrefix = projectKeys.tasks(projectId);

      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey }),
        queryClient.cancelQueries({ queryKey: tasksPrefix }),
      ]);

      const prevDetail = queryClient.getQueryData<ProjectTask>(detailKey);
      const prevLists = queryClient.getQueriesData<TaskListCacheEntry>({
        queryKey: tasksPrefix,
      });

      const applyStatus = (task: ProjectTask): ProjectTask => ({
        ...task,
        status,
        completedAt:
          status === 'DONE'
            ? task.completedAt ?? new Date().toISOString()
            : null,
      });

      if (prevDetail) {
        queryClient.setQueryData<ProjectTask>(detailKey, applyStatus(prevDetail));
      }

      for (const [key, entry] of prevLists) {
        if (!entry) continue;
        queryClient.setQueryData<TaskListCacheEntry>(key, {
          ...entry,
          data: entry.data.map((t) => (t.id === taskId ? applyStatus(t) : t)),
        });
      }

      return { prevDetail, prevLists };
    },
    onError: (err, variables, context) => {
      if (context?.prevDetail !== undefined) {
        queryClient.setQueryData(
          taskKeys.detail(variables.taskId),
          context.prevDetail,
        );
      }
      if (context?.prevLists) {
        for (const [key, entry] of context.prevLists) {
          queryClient.setQueryData(key, entry);
        }
      }
      handleTaskMutationError(err, 'Failed to update task status');
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      toast.success('Task status updated');
    },
    onSettled: async (_data, _err, variables) => {
      await invalidateProjectTaskViews(variables.taskId);
    },
  });

  const deleteTaskMutation = useMutation<
    void,
    unknown,
    { taskId: string },
    OptimisticTaskContext
  >({
    mutationFn: ({ taskId }) => deleteTask(taskId),
    onMutate: async ({ taskId }) => {
      const detailKey = taskKeys.detail(taskId);
      const tasksPrefix = projectKeys.tasks(projectId);

      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey }),
        queryClient.cancelQueries({ queryKey: tasksPrefix }),
      ]);

      const prevDetail = queryClient.getQueryData<ProjectTask>(detailKey);
      const prevLists = queryClient.getQueriesData<TaskListCacheEntry>({
        queryKey: tasksPrefix,
      });

      for (const [key, entry] of prevLists) {
        if (!entry) continue;
        const nextRows = entry.data.filter((t) => t.id !== taskId);
        const removedCount = entry.data.length - nextRows.length;
        if (removedCount > 0) {
          queryClient.setQueryData<TaskListCacheEntry>(key, {
            data: nextRows,
            meta: {
              ...entry.meta,
              total: Math.max(0, entry.meta.total - removedCount),
            },
          });
        }
      }

      return { prevDetail, prevLists };
    },
    onError: (err, variables, context) => {
      if (context?.prevDetail !== undefined) {
        queryClient.setQueryData(
          taskKeys.detail(variables.taskId),
          context.prevDetail,
        );
      }
      if (context?.prevLists) {
        for (const [key, entry] of context.prevLists) {
          queryClient.setQueryData(key, entry);
        }
      }
      handleTaskMutationError(err, 'Failed to delete task');
    },
    onSuccess: (_data, variables) => {
      queryClient.removeQueries({ queryKey: taskKeys.detail(variables.taskId) });
      toast.success('Task deleted');
    },
    onSettled: async () => {
      await Promise.all([
        invalidateProjectTaskViews(),
        queryClient.invalidateQueries({
          predicate: (query) =>
            query.queryKey[0] === 'tasks' &&
            query.queryKey[1] === 'detail' &&
            query.queryKey[3] === 'dependencies',
        }),
      ]);
    },
  });

  const assignUserMutation = useMutation<
    ProjectTask,
    unknown,
    { taskId: string; userId: string }
  >({
    mutationFn: ({ taskId, userId }) => assignUser(taskId, { userId }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      await invalidateProjectTaskViews(updated.id);
      toast.success('Assignee added');
    },
    onError: (err, variables) => {
      if (
        err instanceof ApiClientError &&
        err.status === 409 &&
        err.code === 'TASK_ALREADY_ASSIGNED'
      ) {
        void queryClient.invalidateQueries({
          queryKey: taskKeys.detail(variables.taskId),
        });
      }
      handleTaskMutationError(err, 'Failed to assign user');
    },
  });

  const unassignUserMutation = useMutation<
    ProjectTask,
    unknown,
    { taskId: string; userId: string }
  >({
    mutationFn: ({ taskId, userId }) => unassignUser(taskId, userId),
    onSuccess: async (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      await invalidateProjectTaskViews(updated.id);
      toast.success('Assignee removed');
    },
    onError: (err) => {
      handleTaskMutationError(err, 'Failed to unassign user');
    },
  });

  const addSubtaskMutation = useMutation<
    ProjectTask,
    unknown,
    { taskId: string; title: string; done?: boolean }
  >({
    mutationFn: ({ taskId, title, done }) =>
      addSubtask(taskId, { title, done }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
      await invalidateProjectTaskViews(updated.id);
      toast.success('Subtask added');
    },
    onError: (err) => {
      handleTaskMutationError(err, 'Failed to add subtask');
    },
  });

  const updateSubtaskMutation = useMutation<
    ProjectTask,
    unknown,
    { taskId: string; subtaskId: string; title?: string; done?: boolean },
    { prevDetail?: ProjectTask }
  >({
    mutationFn: ({ taskId, subtaskId, title, done }) =>
      updateSubtask(taskId, { subtaskId, title, done }),
    onMutate: async ({ taskId, subtaskId, title, done }) => {
      const detailKey = taskKeys.detail(taskId);
      await queryClient.cancelQueries({ queryKey: detailKey });
      const prevDetail = queryClient.getQueryData<ProjectTask>(detailKey);

      if (prevDetail) {
        queryClient.setQueryData<ProjectTask>(detailKey, {
          ...prevDetail,
          subtasks: prevDetail.subtasks.map((st) =>
            st.id === subtaskId
              ? {
                  ...st,
                  ...(title !== undefined ? { title } : {}),
                  ...(done !== undefined ? { done } : {}),
                }
              : st,
          ),
        });
      }

      return { prevDetail };
    },
    onError: (err, variables, context) => {
      if (context?.prevDetail !== undefined) {
        queryClient.setQueryData(
          taskKeys.detail(variables.taskId),
          context.prevDetail,
        );
      }
      handleTaskMutationError(err, 'Failed to update subtask');
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(taskKeys.detail(updated.id), updated);
    },
    onSettled: async (_data, _err, variables) => {
      await invalidateProjectTaskViews(variables.taskId);
    },
  });

  return {
    createTask: createTaskMutation,
    updateTask: updateTaskMutation,
    updateTaskStatus: updateTaskStatusMutation,
    deleteTask: deleteTaskMutation,
    assignUser: assignUserMutation,
    unassignUser: unassignUserMutation,
    addSubtask: addSubtaskMutation,
    updateSubtask: updateSubtaskMutation,
  };
}
