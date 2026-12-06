import { api } from '@/lib/axios';
import type { KanbanBoardDTO, KanbanBoardParams } from '@/types/kanban';

/** GET /api/v1/projects/:projectId/kanban — single-response Kanban board projection. */
export async function getKanbanBoard(
  projectId: string,
  params?: KanbanBoardParams,
): Promise<KanbanBoardDTO> {
  return api.get<KanbanBoardDTO>(`/projects/${projectId}/kanban`, { params });
}
