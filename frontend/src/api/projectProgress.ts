import { api } from '@/lib/axios';
import type { ProjectProgress } from '@/types/projectProgress';

export function getProjectProgress(projectId: string): Promise<ProjectProgress> {
  return api.get<ProjectProgress>(`/projects/${projectId}/progress`);
}
