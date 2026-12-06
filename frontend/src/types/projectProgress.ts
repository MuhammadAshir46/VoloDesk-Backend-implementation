export interface ProjectProgress {
  projectId: string;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  completionPercentage: number; // 0..100
}
