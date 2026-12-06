import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';

export interface PaginationMetaData {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginationProps {
  meta: PaginationMetaData;
  onPageChange: (page: number) => void;
  className?: string;
}

function getVisiblePages(currentPage: number, totalPages: number): number[] {
  const maxVisible = 5;
  if (totalPages <= maxVisible) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }

  let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
  const end = Math.min(totalPages, start + maxVisible - 1);
  if (end - start + 1 < maxVisible) {
    start = Math.max(1, end - maxVisible + 1);
  }

  const pages: number[] = [];
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  return pages;
}

export function Pagination({ meta, onPageChange, className }: PaginationProps) {
  const { page, limit, total, totalPages } = meta;
  const start = total === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);
  const visiblePages = React.useMemo(
    () => getVisiblePages(page, totalPages),
    [page, totalPages],
  );

  const isFirstPage = page <= 1;
  const isLastPage = page >= totalPages;

  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <p className="text-[13px] text-muted tabular-nums">
        Showing <span className="font-medium text-text">{start}</span>-
        <span className="font-medium text-text">{end}</span> of{' '}
        <span className="font-medium text-text">{total}</span>
      </p>

      <nav aria-label="Pagination" className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          disabled={isFirstPage}
          onClick={() => onPageChange(page - 1)}
          leftIcon={<ChevronLeft className="h-4 w-4" />}
          aria-label="Previous page"
        >
          Previous
        </Button>

        <div className="flex items-center gap-1">
          {visiblePages.map((pageNum) => {
            const isCurrent = pageNum === page;
            return (
              <button
                key={pageNum}
                type="button"
                onClick={() => onPageChange(pageNum)}
                aria-label={`Page ${pageNum}`}
                aria-current={isCurrent ? 'page' : undefined}
                className={cn(
                  'inline-flex h-8 min-w-[32px] items-center justify-center rounded-button px-2 text-[13px] font-medium tabular-nums',
                  'transition-colors duration-150 ease-out',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                  isCurrent
                    ? 'bg-primary text-white'
                    : 'border border-border bg-white text-text hover:bg-surface',
                )}
              >
                {pageNum}
              </button>
            );
          })}
        </div>

        <Button
          variant="secondary"
          size="sm"
          disabled={isLastPage}
          onClick={() => onPageChange(page + 1)}
          rightIcon={<ChevronRight className="h-4 w-4" />}
          aria-label="Next page"
        >
          Next
        </Button>
      </nav>
    </div>
  );
}
