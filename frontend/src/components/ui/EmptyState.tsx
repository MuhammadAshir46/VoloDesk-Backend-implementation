import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center px-6 py-12 text-center',
        className,
      )}
    >
      <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-muted">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>

      <h3 className="text-base font-semibold text-text">{title}</h3>

      {description && (
        <p className="mt-1 max-w-sm text-sm text-muted leading-relaxed">
          {description}
        </p>
      )}

      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
