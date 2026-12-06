import { Calendar } from 'lucide-react';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { TaskStatusBadge } from '@/components/common/TaskStatusBadge';
import { useRightDrawer } from '@/components/layout/RightDrawer';
import { TaskAssigneeAvatarGroup } from '@/components/tasks/TaskAssigneeAvatarGroup';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { cn } from '@/lib/cn';
import type { ProjectMember } from '@/types/api';
import type { ProjectTask } from '@/types/task';

export interface TaskRowProps {
  task: ProjectTask;
  members?: ProjectMember[];
}

function formatDueDate(iso: string | null): string {
  if (!iso) return 'No due date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'No due date';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function TaskRow({ task, members }: TaskRowProps) {
  const { activeId, open } = useRightDrawer();
  const isSelected = activeId === task.id;

  const isOverdue =
    task.dueDate !== null &&
    task.status !== 'DONE' &&
    new Date(task.dueDate).getTime() < Date.now();

  const handleOpen = () => {
    open(
      task.id,
      <TaskDetailDrawer taskId={task.id} projectId={task.projectId} />,
      task.title,
    );
  };

  return (
    <li>
      <button
        type="button"
        onClick={handleOpen}
        className={cn(
          'flex w-full flex-col gap-3 px-4 py-3.5 text-left transition-colors duration-150',
          'sm:flex-row sm:items-center sm:justify-between sm:gap-4',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
          isSelected ? 'bg-primary-soft/40' : 'hover:bg-surface',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <TaskStatusBadge status={task.status} size="sm" />
          <span className="truncate text-sm font-medium text-text">
            {task.title}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:shrink-0">
          <PriorityBadge priority={task.priority} size="sm" />

          <div className="min-w-[84px] flex justify-start sm:justify-end">
            <TaskAssigneeAvatarGroup
              assigneeIds={task.assigneeIds}
              projectId={task.projectId}
              members={members}
              maxVisible={3}
              size="sm"
            />
          </div>

          <span
            className={cn(
              'inline-flex min-w-[104px] items-center justify-end gap-1.5 text-xs tabular-nums',
              isOverdue ? 'font-medium text-danger' : 'text-muted',
            )}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatDueDate(task.dueDate)}</span>
          </span>
        </div>
      </button>
    </li>
  );
}
