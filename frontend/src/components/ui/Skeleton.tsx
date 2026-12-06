import { cn } from '@/lib/cn';

export interface SkeletonLineProps {
  width?: string;
  height?: string;
  className?: string;
}

export function SkeletonLine({
  width = 'w-full',
  height = 'h-4',
  className,
}: SkeletonLineProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded bg-border/80', width, height, className)}
    />
  );
}

export interface SkeletonCircleProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const CIRCLE_SIZES: Record<NonNullable<SkeletonCircleProps['size']>, string> = {
  sm: 'h-6 w-6',
  md: 'h-8 w-8',
  lg: 'h-12 w-12',
};

export function SkeletonCircle({ size = 'md', className }: SkeletonCircleProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-full bg-border/80 shrink-0', CIRCLE_SIZES[size], className)}
    />
  );
}

export interface SkeletonCardProps {
  rows?: number;
  className?: string;
}

export function SkeletonCard({ rows = 3, className }: SkeletonCardProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('rounded-card border border-border bg-white p-6 space-y-4', className)}
    >
      <SkeletonLine width="w-40" height="h-5" />
      <div className="space-y-2.5">
        {Array.from({ length: rows }, (_, idx) => (
          <SkeletonLine
            key={idx}
            width={idx === rows - 1 ? 'w-2/3' : 'w-full'}
            height="h-4"
          />
        ))}
      </div>
    </div>
  );
}
