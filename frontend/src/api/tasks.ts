import { api } from '@/lib/axios';
import type {
  AddSubtaskRequest,
  AssignTaskRequest,
  CreateTaskRequest,
  ProjectTask,
  UpdateSubtaskRequest,
  UpdateTaskRequest,
  UpdateTaskStatusRequest,
} from '@/types/task';

/** GET /api/v1/tasks/:taskId — any project member or Administrator. */
export async function getTask(taskId: string): Promise<ProjectTask> {
  return api.get<ProjectTask>(`/tasks/${taskId}`);
}

/** POST /api/v1/projects/:projectId/tasks — Manager or Contributor project role (non-Viewer). */
export async function createTask(
  projectId: string,
  body: CreateTaskRequest,
): Promise<ProjectTask> {
  return api.post<ProjectTask, CreateTaskRequest>(
    `/projects/${projectId}/tasks`,
    body,
  );
}

/** PATCH /api/v1/tasks/:taskId — Manager or Contributor project role (non-Viewer). */
export async function updateTask(
  taskId: string,
  body: UpdateTaskRequest,
): Promise<ProjectTask> {
  return api.patch<ProjectTask, UpdateTaskRequest>(`/tasks/${taskId}`, body);
}

/** PATCH /api/v1/tasks/:taskId/status — Manager or Contributor project role (enforces DONE gate). */
export async function updateTaskStatus(
  taskId: string,
  body: UpdateTaskStatusRequest,
): Promise<ProjectTask> {
  return api.patch<ProjectTask, UpdateTaskStatusRequest>(
    `/tasks/${taskId}/status`,
    body,
  );
}

/** DELETE /api/v1/tasks/:taskId — Administrator or Project Manager with Manager project role only. */
export async function deleteTask(taskId: string): Promise<void> {
  await api.delete<null>(`/tasks/${taskId}`);
}

/** POST /api/v1/tasks/:taskId/assignees — Manager or Contributor project role. */
export async function assignUser(
  taskId: string,
  body: AssignTaskRequest,
): Promise<ProjectTask> {
  return api.post<ProjectTask, AssignTaskRequest>(
    `/tasks/${taskId}/assignees`,
    body,
  );
}

/** DELETE /api/v1/tasks/:taskId/assignees/:userId — Manager or Contributor project role. */
export async function unassignUser(
  taskId: string,
  userId: string,
): Promise<ProjectTask> {
  return api.delete<ProjectTask>(`/tasks/${taskId}/assignees/${userId}`);
}

/** POST /api/v1/tasks/:taskId/subtasks — Manager or Contributor project role. */
export async function addSubtask(
  taskId: string,
  body: AddSubtaskRequest,
): Promise<ProjectTask> {
  return api.post<ProjectTask, AddSubtaskRequest>(
    `/tasks/${taskId}/subtasks`,
    body,
  );
}

/** PATCH /api/v1/tasks/:taskId/subtasks — Manager or Contributor project role (additive D2 endpoint). */
export async function updateSubtask(
  taskId: string,
  body: UpdateSubtaskRequest,
): Promise<ProjectTask> {
  return api.patch<ProjectTask, UpdateSubtaskRequest>(
    `/tasks/${taskId}/subtasks`,
    body,
  );
}
