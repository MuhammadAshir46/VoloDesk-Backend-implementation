import * as React from 'react';
import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';

export type SortDirection = 'asc' | 'desc' | null;

export interface DataTableColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  width?: string;
  align?: 'left' | 'right' | 'center';
  render: (row: T) => React.ReactNode;
  onClick?: (row: T) => void;
}

export interface DataTableProps<T extends object> {
  columns: DataTableColumn<T>[];
  data: T[];
  keyField: keyof T;
  loading?: boolean;
  emptyState?: React.ReactNode;
  onRowClick?: (row: T) => void;
  onSortChange?: (key: string, dir: SortDirection) => void;
  className?: string;
}

const ALIGN_CLASSES: Record<'left' | 'right' | 'center', string> = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
};

export function DataTable<T extends object>({
  columns,
  data,
  keyField,
  loading = false,
  emptyState,
  onRowClick,
  onSortChange,
  className,
}: DataTableProps<T>) {
  const [sortState, setSortState] = React.useState<{
    key: string;
    dir: SortDirection;
  }>({ key: '', dir: null });

  const handleSortClick = (columnKey: string) => {
    let nextDir: SortDirection = 'asc';
    if (sortState.key === columnKey) {
      if (sortState.dir === 'asc') nextDir = 'desc';
      else if (sortState.dir === 'desc') nextDir = null;
    }

    const nextState = { key: nextDir ? columnKey : '', dir: nextDir };
    setSortState(nextState);
    onSortChange?.(columnKey, nextDir);
  };

  const resolveRowClickHandler = (row: T): (() => void) | undefined => {
    const firstColClick = columns[0]?.onClick;
    if (onRowClick) {
      return () => onRowClick(row);
    }
    if (firstColClick) {
      return () => firstColClick(row);
    }
    return undefined;
  };

  if (!loading && data.length === 0) {
    return (
      <div className={cn('rounded-card border border-border bg-white', className)}>
        {emptyState ?? (
          <div className="px-6 py-12 text-center text-sm text-muted">
            No results found.
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-card border border-border bg-white',
        className,
      )}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-surface/80">
              {columns.map((col) => {
                const align = col.align ?? 'left';
                const isActiveSort = sortState.key === col.key && sortState.dir !== null;

                return (
                  <th
                    key={col.key}
                    scope="col"
                    style={col.width ? { width: col.width } : undefined}
                    className={cn(
                      'px-4 py-3 text-xs font-semibold text-muted whitespace-nowrap',
                      ALIGN_CLASSES[align],
                    )}
                  >
                    {col.sortable ? (
                      <button
                        type="button"
                        onClick={() => handleSortClick(col.key)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded px-1 py-0.5 -ml-1',
                          'transition-colors duration-150 hover:text-text',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
                          isActiveSort && 'text-text',
                        )}
                      >
                        <span>{col.header}</span>
                        {isActiveSort && sortState.dir === 'asc' && (
                          <ChevronUp className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        )}
                        {isActiveSort && sortState.dir === 'desc' && (
                          <ChevronDown className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        )}
                        {!isActiveSort && (
                          <ChevronsUpDown className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-border">
            {loading
              ? Array.from({ length: 5 }, (_, rowIdx) => (
                  <tr key={`skeleton-row-${rowIdx}`} aria-hidden="true">
                    {columns.map((col) => (
                      <td
                        key={`${col.key}-skel-${rowIdx}`}
                        style={col.width ? { width: col.width } : undefined}
                        className="px-4 py-3.5"
                      >
                        <SkeletonLine width="w-3/4" height="h-4" />
                      </td>
                    ))}
                  </tr>
                ))
              : data.map((row) => {
                  const rowKey = String(row[keyField]);
                  const handleActivate = resolveRowClickHandler(row);
                  const isClickable = Boolean(handleActivate);

                  return (
                    <tr
                      key={rowKey}
                      role={isClickable ? 'button' : undefined}
                      tabIndex={isClickable ? 0 : undefined}
                      onClick={handleActivate}
                      onKeyDown={
                        isClickable
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleActivate?.();
                              }
                            }
                          : undefined
                      }
                      className={cn(
                        'transition-colors duration-150 ease-out',
                        isClickable &&
                          'cursor-pointer hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                      )}
                    >
                      {columns.map((col) => {
                        const align = col.align ?? 'left';
                        return (
                          <td
                            key={col.key}
                            className={cn(
                              'px-4 py-3 text-sm text-text align-middle',
                              ALIGN_CLASSES[align],
                            )}
                          >
                            {col.render(row)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
