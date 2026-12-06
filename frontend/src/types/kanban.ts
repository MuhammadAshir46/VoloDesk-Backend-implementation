export type KanbanCardDTO = {
  id: string;
  projectId: string;
  title: string;
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  dueDate: string | null;
  completedAt: string | null;
  assigneeIds: string[];
  subtaskTotal: number;
  subtaskDone: number;
  isBlocked: boolean;
  blockedByCount: number;
};

export type KanbanColumnDTO = {
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
  label: string;
  displayOrder: number;
  taskCount: number;
  cards: KanbanCardDTO[];
  hasMore: boolean;
};

export type KanbanBoardDTO = {
  projectId: string;
  columns: KanbanColumnDTO[];
  totalTaskCount: number;
  generatedAt: string;
};

export type KanbanBoardParams = {
  perColumnLimit?: number; // 1..100, default 50
  includeDone?: boolean; // default true
};
