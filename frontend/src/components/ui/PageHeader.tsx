import * as React from 'react';
import { useSetBreadcrumbs, type BreadcrumbItem } from '@/components/layout/Breadcrumbs';
import { cn } from '@/lib/cn';

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  className,
}: PageHeaderProps) {
  useSetBreadcrumbs(breadcrumbs ?? []);

  return (
    <div
      className={cn(
        'flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text">
          {title}
        </h1>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
      )}
    </div>
  );
}
