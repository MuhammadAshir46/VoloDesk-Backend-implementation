import * as React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

interface PageHeaderContextValue {
  breadcrumbs: BreadcrumbItem[];
  setBreadcrumbs: (items: BreadcrumbItem[]) => void;
}

const PageHeaderContext = React.createContext<PageHeaderContextValue | null>(null);

export function PageHeaderProvider({ children }: { children: React.ReactNode }) {
  const [breadcrumbs, setBreadcrumbsState] = React.useState<BreadcrumbItem[]>([]);

  const setBreadcrumbs = React.useCallback((items: BreadcrumbItem[]) => {
    setBreadcrumbsState((prev) => {
      if (
        prev.length === items.length &&
        prev.every((p, idx) => p.label === items[idx]?.label && p.to === items[idx]?.to)
      ) {
        return prev;
      }
      return items;
    });
  }, []);

  const value = React.useMemo<PageHeaderContextValue>(
    () => ({ breadcrumbs, setBreadcrumbs }),
    [breadcrumbs, setBreadcrumbs],
  );

  return (
    <PageHeaderContext.Provider value={value}>{children}</PageHeaderContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSetBreadcrumbs(items: BreadcrumbItem[]): void {
  const ctx = React.useContext(PageHeaderContext);
  const serialized = JSON.stringify(items);

  React.useEffect(() => {
    if (!ctx) return;
    ctx.setBreadcrumbs(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, serialized]);
}

export function Breadcrumbs({ className }: { className?: string }) {
  const ctx = React.useContext(PageHeaderContext);
  const items = ctx?.breadcrumbs ?? [];

  if (items.length === 0) {
    return null;
  }

  return (
    <nav aria-label="Breadcrumb" className={cn('mb-2 flex items-center gap-1.5 text-xs', className)}>
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="inline-flex items-center gap-1.5">
              {index > 0 && (
                <ChevronRight className="h-3.5 w-3.5 text-muted/70 shrink-0" aria-hidden="true" />
              )}
              {item.to && !isLast ? (
                <Link
                  to={item.to}
                  className="text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={isLast ? 'page' : undefined}
                  className={cn(isLast ? 'font-medium text-text' : 'text-muted')}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
