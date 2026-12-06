import type { TaskStatus } from '@/types/task';

export type DependencyType = 'BLOCKS';

/**
 * Minimal task projection embedded inside backend `DependencyDTO` responses
 * (`src/modules/tasks/dependencies/dependency.types.ts`).
 */
export interface DependencyTaskRef {
  id: string;
  title: string;
  status: TaskStatus;
}

export interface DependencyDTO {
  id: string;
  blockingTaskId: string;
  blockedTaskId: string;
  type: DependencyType;
  createdAt: string;
  blockingTask: DependencyTaskRef;
  blockedTask: DependencyTaskRef;
}

export interface DependencyListDTO {
  blockedBy: DependencyDTO[];
  blocks: DependencyDTO[];
}

export interface AddDependencyRequest {
  blockingTaskId: string;
}
