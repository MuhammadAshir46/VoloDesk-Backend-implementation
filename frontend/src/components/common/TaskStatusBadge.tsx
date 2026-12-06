import { CheckCircle2, Circle, Clock, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { TaskStatus } from '@/types/task';

export interface TaskStatusBadgeProps {
  status: TaskStatus;
  size?: 'sm' | 'md';
  className?: string;
}

const STATUS_CONFIG: Record<
  TaskStatus,
  { label: string; icon: LucideIcon; container: string }
> = {
  TODO: {
    label: 'To Do',
    icon: Circle,
    container: 'bg-surface text-muted border-border',
  },
  IN_PROGRESS: {
    label: 'In Progress',
    icon: Clock,
    container: 'bg-info/10 text-info border-info/25',
  },
  DONE: {
    label: 'Done',
    icon: CheckCircle2,
    container: 'bg-success/10 text-success border-success/25',
  },
};

export function TaskStatusBadge({
  status,
  size = 'sm',
  className,
}: TaskStatusBadgeProps) {
  const config = STATUS_CONFIG[status];
  const Icon = config.icon;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap shrink-0',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-[13px]',
        config.container,
        className,
      )}
    >
      <Icon
        className={cn('shrink-0', size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5')}
        aria-hidden="true"
      />
      <span>{config.label}</span>
    </span>
  );
}
