import { api } from '@/lib/axios';
import type {
  AddDependencyRequest,
  DependencyDTO,
  DependencyListDTO,
} from '@/types/dependency';

/**
 * GET /api/v1/tasks/:taskId/dependencies
 * Lists both directions (`blockedBy` and `blocks`) for a task.
 * Auth: any project member or Administrator.
 */
export async function listDependencies(
  taskId: string,
): Promise<DependencyListDTO> {
  return api.get<DependencyListDTO>(`/tasks/${taskId}/dependencies`);
}

/**
 * POST /api/v1/tasks/:taskId/dependencies
 * Adds a prerequisite (`body.blockingTaskId`) that blocks `:taskId` (the dependent).
 * Auth: Administrator or Project Manager with Manager project role.
 */
export async function addDependency(
  taskId: string,
  body: AddDependencyRequest,
): Promise<DependencyDTO> {
  return api.post<DependencyDTO, AddDependencyRequest>(
    `/tasks/${taskId}/dependencies`,
    body,
  );
}

/**
 * DELETE /api/v1/tasks/:taskId/dependencies/:dependencyId
 * Removes a dependency where `:taskId` is the blocked (dependent) task.
 * Auth: Administrator or Project Manager with Manager project role.
 */
export async function removeDependency(
  taskId: string,
  dependencyId: string,
): Promise<void> {
  await api.delete<null>(`/tasks/${taskId}/dependencies/${dependencyId}`);
}
