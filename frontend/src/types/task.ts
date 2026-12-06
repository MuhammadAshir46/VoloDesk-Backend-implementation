import type { Priority } from '@/types/api';

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';

export interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
  createdAt: string;
}

export interface ProjectTask {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: Priority;
  dueDate: string | null;
  startDate: string | null;
  estimatedEffort: number;
  subtasks: TaskSubtask[];
  assigneeIds: string[];
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListProjectTasksParams {
  page?: number;
  limit?: number;
  status?: TaskStatus;
  priority?: Priority;
  assigneeId?: string;
}

export interface CreateTaskRequest {
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: Priority;
  dueDate?: string | null;
  startDate?: string | null;
  estimatedEffort?: number;
  assigneeIds?: string[];
}

export interface UpdateTaskRequest {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: Priority;
  dueDate?: string | null;
  startDate?: string | null;
  estimatedEffort?: number;
}

export interface UpdateTaskStatusRequest {
  status: TaskStatus;
}

export interface AssignTaskRequest {
  userId: string;
}

export interface AddSubtaskRequest {
  title: string;
  done?: boolean;
}

export interface UpdateSubtaskRequest {
  subtaskId: string;
  title?: string;
  done?: boolean;
}

export interface TaskBlockedByItem {
  id: string;
  title: string;
  status: TaskStatus;
}

