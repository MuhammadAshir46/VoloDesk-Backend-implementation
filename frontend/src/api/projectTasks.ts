import { api } from '@/lib/axios';
import type { PaginationMeta } from '@/types/api';
import type { ListProjectTasksParams, ProjectTask } from '@/types/task';

function buildTaskQueryParams(
  params: ListProjectTasksParams,
): Record<string, string | number> {
  const query: Record<string, string | number> = {};

  if (typeof params.page === 'number') query.page = params.page;
  if (typeof params.limit === 'number') query.limit = params.limit;
  if (params.status) query.status = params.status;
  if (params.priority) query.priority = params.priority;
  if (params.assigneeId) query.assigneeId = params.assigneeId;

  return query;
}

/** GET /api/v1/projects/:projectId/tasks — read-only list for Chunk 4 dashboard. */
export async function listProjectTasks(
  projectId: string,
  params: ListProjectTasksParams = {},
): Promise<{ data: ProjectTask[]; meta: PaginationMeta }> {
  const result = await api.getWithMeta<ProjectTask[]>(
    `/projects/${projectId}/tasks`,
    { params: buildTaskQueryParams(params) },
  );

  const limit = params.limit ?? 20;
  const fallbackMeta: PaginationMeta = {
    page: params.page ?? 1,
    limit,
    total: result.data.length,
    totalPages: Math.max(1, Math.ceil(result.data.length / limit)),
  };

  return {
    data: result.data,
    meta: result.meta ?? fallbackMeta,
  };
}
