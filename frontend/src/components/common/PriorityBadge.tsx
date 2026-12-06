import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Priority } from '@/types/api';

export interface PriorityBadgeProps {
  priority: Priority;
  size?: 'sm' | 'md';
  className?: string;
}

const PRIORITY_CONFIG: Record<
  Priority,
  { label: string; container: string; showAlertIcon?: boolean }
> = {
  LOW: {
    label: 'Low',
    container: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  MEDIUM: {
    label: 'Medium',
    container: 'bg-info/10 text-info border-info/25',
  },
  HIGH: {
    label: 'High',
    container: 'bg-warning/10 text-warning border-warning/25',
  },
  CRITICAL: {
    label: 'Critical',
    container: 'bg-danger/10 text-danger border-danger/25',
    showAlertIcon: true,
  },
};

export function PriorityBadge({
  priority,
  size = 'sm',
  className,
}: PriorityBadgeProps) {
  const config = PRIORITY_CONFIG[priority];

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border font-medium whitespace-nowrap shrink-0',
        size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-[13px]',
        config.container,
        className,
      )}
    >
      {config.showAlertIcon && (
        <AlertTriangle
          className={cn('shrink-0', size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4')}
          aria-hidden="true"
        />
      )}
      <span>{config.label}</span>
    </span>
  );
}
