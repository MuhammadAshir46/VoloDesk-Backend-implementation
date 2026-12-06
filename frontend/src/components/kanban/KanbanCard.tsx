import type * as React from 'react';
import { useDraggable } from '@dnd-kit/core';
import { AlertCircle, AlertTriangle, CheckSquare } from 'lucide-react';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { TaskAssigneeAvatarGroup } from '@/components/tasks/TaskAssigneeAvatarGroup';
import { Tooltip } from '@/components/ui/Tooltip';
import { cn } from '@/lib/cn';
import type { ProjectMember } from '@/types/api';
import type { KanbanCardDTO } from '@/types/kanban';

export interface KanbanCardProps {
  card: KanbanCardDTO;
  members?: ProjectMember[];
  canMove: boolean;
  onClick: (taskId: string) => void;
  onBlockedClick?: () => void;
  isOverlay?: boolean;
}

function formatDueDateShort(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function KanbanCard({
  card,
  members,
  canMove,
  onClick,
  onBlockedClick,
  isOverlay = false,
}: KanbanCardProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.id,
    disabled: !canMove || isOverlay,
    data: {
      status: card.status,
      card,
    },
  });

  const formattedDueDate =
    card.dueDate !== null ? formatDueDateShort(card.dueDate) : null;
  const isOverdue =
    card.dueDate !== null &&
    card.status !== 'DONE' &&
    new Date(card.dueDate).getTime() < Date.now();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (canMove || isOverlay) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onClick(card.id);
    }
  };

  return (
    <div
      ref={isOverlay ? undefined : setNodeRef}
      {...(canMove && !isOverlay
        ? { ...attributes, ...listeners }
        : isOverlay
          ? {}
          : { role: 'button', tabIndex: 0 })}
      onClick={() => {
        if (!isOverlay) onClick(card.id);
      }}
      onKeyDown={handleKeyDown}
      className={cn(
        'flex flex-col gap-2 rounded-input border border-border bg-white px-4 py-3 text-left select-none',
        'transition-shadow duration-150 ease-out',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
        isOverlay
          ? 'cursor-grabbing shadow-lg rotate-2 ring-1 ring-primary/20'
          : canMove
            ? 'cursor-grab shadow-sm hover:shadow-md active:cursor-grabbing'
            : 'cursor-default shadow-sm hover:shadow-md',
        isDragging && !isOverlay && 'opacity-0 pointer-events-none',
      )}
    >
      {/* Row 1: Title */}
      <p className="line-clamp-2 break-words text-sm font-medium leading-5 text-text">
        {card.title}
      </p>

      {/* Row 2: Blocked badge (conditional, clickable) */}
      {card.isBlocked && (
        <Tooltip
          content={`Blocked by ${card.blockedByCount} ${
            card.blockedByCount === 1 ? 'task' : 'tasks'
          } — click to view`}
        >
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (!isOverlay) {
                onBlockedClick?.();
              }
            }}
            className={cn(
              'inline-flex w-fit items-center gap-1 rounded-md border border-danger/25 bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger',
              'transition-colors duration-150 hover:bg-danger/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-1',
              onBlockedClick && !isOverlay ? 'cursor-pointer' : 'cursor-default',
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              Blocked ({card.blockedByCount})
            </span>
          </button>
        </Tooltip>
      )}

      {/* Row 3: Subtask progress (conditional) */}
      {card.subtaskTotal > 0 && (
        <div className="inline-flex items-center gap-1.5 text-xs text-muted tabular-nums">
          <CheckSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {card.subtaskDone}/{card.subtaskTotal}
          </span>
        </div>
      )}

      {/* Row 4: Footer */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <PriorityBadge priority={card.priority} size="sm" />

        <div className="flex shrink-0 items-center gap-2">
          <TaskAssigneeAvatarGroup
            assigneeIds={card.assigneeIds}
            projectId={card.projectId}
            members={members}
            maxVisible={2}
            size="sm"
            showUnassignedText={false}
          />

          {formattedDueDate !== null && (
            <span
              className={cn(
                'inline-flex items-center gap-1 text-xs tabular-nums whitespace-nowrap',
                isOverdue ? 'font-medium text-danger' : 'text-muted',
              )}
            >
              {isOverdue && (
                <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              <span>{formattedDueDate}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
