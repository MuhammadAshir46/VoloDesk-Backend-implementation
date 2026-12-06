import { useDroppable } from '@dnd-kit/core';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock,
  type LucideIcon,
} from 'lucide-react';
import { KanbanCard } from '@/components/kanban/KanbanCard';
import { cn } from '@/lib/cn';
import type { ProjectMember } from '@/types/api';
import type { KanbanColumnDTO } from '@/types/kanban';
import type { TaskStatus } from '@/types/task';

export interface KanbanColumnProps {
  column: KanbanColumnDTO;
  members?: ProjectMember[];
  canMove: boolean;
  isBlockedDragActive: boolean;
  activeBlockedByCount: number;
  onCardClick: (taskId: string) => void;
  onBlockedClick?: (taskId: string) => void;
}

const EMPTY_COLUMN_CONFIG: Record<
  TaskStatus,
  { icon: LucideIcon; text: string }
> = {
  TODO: {
    icon: CircleDashed,
    text: 'No tasks to do.',
  },
  IN_PROGRESS: {
    icon: Clock,
    text: 'Nothing in progress.',
  },
  DONE: {
    icon: CheckCircle2,
    text: 'No completed tasks yet.',
  },
};

export function KanbanColumn({
  column,
  members,
  canMove,
  isBlockedDragActive,
  activeBlockedByCount,
  onCardClick,
  onBlockedClick,
}: KanbanColumnProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: column.status,
  });

  const isDoneGateWarning = column.status === 'DONE' && isBlockedDragActive;
  const emptyMeta = EMPTY_COLUMN_CONFIG[column.status];
  const EmptyIcon = emptyMeta.icon;

  return (
    <section
      ref={setNodeRef}
      aria-label={`${column.label} column`}
      className={cn(
        'flex min-h-[440px] flex-col rounded-card border bg-surface/70 p-3 transition-colors duration-150 ease-out',
        isDoneGateWarning
          ? isOver
            ? 'border-danger/60 bg-danger/10 ring-2 ring-danger/50'
            : 'border-danger/35 bg-danger/5'
          : isOver
            ? 'border-primary/40 bg-primary-soft/45 ring-2 ring-primary'
            : 'border-border',
      )}
    >
      {/* Column header */}
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold leading-6 text-text">
            {column.label}
          </h2>
          <span className="inline-flex min-w-[24px] items-center justify-center rounded-full border border-border bg-white px-2 py-0.5 text-xs font-medium text-muted tabular-nums">
            {column.taskCount}
          </span>
        </div>

        {isDoneGateWarning && (
          <span className="inline-flex items-center gap-1 rounded-md border border-danger/25 bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger">
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              Drop will be rejected — {activeBlockedByCount} blocker(s)
            </span>
          </span>
        )}
      </header>

      {/* Column cards body */}
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto">
        {column.cards.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-input border border-dashed border-border bg-white/60 px-4 py-10 text-center">
            <EmptyIcon
              className="mb-2 h-8 w-8 text-muted/80"
              aria-hidden="true"
            />
            <p className="text-xs text-muted">{emptyMeta.text}</p>
          </div>
        ) : (
          column.cards.map((card) => (
            <KanbanCard
              key={card.id}
              card={card}
              members={members}
              canMove={canMove}
              onClick={onCardClick}
              onBlockedClick={
                onBlockedClick ? () => onBlockedClick(card.id) : undefined
              }
            />
          ))
        )}

        {column.hasMore && (
          <p className="pt-1 text-center text-xs text-muted tabular-nums">
            Showing first 100 of {column.taskCount} tasks.
          </p>
        )}
      </div>
    </section>
  );
}
