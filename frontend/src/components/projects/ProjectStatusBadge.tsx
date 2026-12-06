import {
  Archive,
  CheckCircle2,
  Circle,
  PauseCircle,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ProjectStatus } from '@/types/api';

export interface ProjectStatusBadgeProps {
  status: ProjectStatus;
  size?: 'sm' | 'md';
  className?: string;
}

const STATUS_CONFIG: Record<
  ProjectStatus,
  { label: string; container: string; icon: LucideIcon; filled?: boolean }
> = {
  Active: {
    label: 'Active',
    container: 'bg-success/10 text-success border-success/25',
    icon: Circle,
    filled: true,
  },
  OnHold: {
    label: 'On Hold',
    container: 'bg-warning/10 text-warning border-warning/25',
    icon: PauseCircle,
  },
  Completed: {
    label: 'Completed',
    container: 'bg-primary-soft text-primary border-primary/25',
    icon: CheckCircle2,
  },
  Archived: {
    label: 'Archived',
    container: 'bg-slate-100 text-slate-600 border-slate-200',
    icon: Archive,
  },
};

export function ProjectStatusBadge({
  status,
  size = 'sm',
  className,
}: ProjectStatusBadgeProps) {
  const config = STATUS_CONFIG[status];
  const Icon = config.icon;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border font-medium whitespace-nowrap shrink-0',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-[13px]',
        config.container,
        className,
      )}
    >
      <Icon
        className={cn(
          'shrink-0',
          config.filled
            ? size === 'sm'
              ? 'h-2.5 w-2.5 fill-current'
              : 'h-3 w-3 fill-current'
            : size === 'sm'
              ? 'h-3.5 w-3.5'
              : 'h-4 w-4',
        )}
        aria-hidden="true"
      />
      <span>{config.label}</span>
    </span>
  );
}
