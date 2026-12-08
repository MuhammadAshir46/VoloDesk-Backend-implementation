import * as React from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';

import { toast } from 'sonner';
import { KanbanCard } from '@/components/kanban/KanbanCard';
import { KanbanColumn } from '@/components/kanban/KanbanColumn';
import { useKanbanCardMove } from '@/hooks/useKanban';
import type { ProjectMember } from '@/types/api';
import type { KanbanBoardDTO, KanbanCardDTO } from '@/types/kanban';
import type { TaskStatus } from '@/types/task';

export interface KanbanBoardProps {
  board: KanbanBoardDTO;
  projectId: string;
  members?: ProjectMember[];
  canMove: boolean;
  onCardClick: (taskId: string) => void;
  onBlockedClick?: (taskId: string) => void;
}

const VALID_STATUSES: ReadonlySet<string> = new Set<TaskStatus>([
  'TODO',
  'IN_PROGRESS',
  'DONE',
]);

const COLUMN_ORDER: readonly TaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE'];

const kanbanKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { currentCoordinates, context },
) => {
  if (
    event.code !== 'ArrowLeft' &&
    event.code !== 'ArrowRight' &&
    event.code !== 'ArrowUp' &&
    event.code !== 'ArrowDown'
  ) {
    return undefined;
  }

  event.preventDefault();

  const { droppableContainers, droppableRects, collisionRect } = context;
  if (!collisionRect) return undefined;

  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    const direction = event.code === 'ArrowRight' ? 1 : -1;
    const columnContainers = COLUMN_ORDER.map((status) =>
      droppableContainers.get(status),
    ).filter(
      (container): container is NonNullable<typeof container> =>
        container !== undefined && !container.disabled,
    );

    if (columnContainers.length === 0) return undefined;

    const currentCenterX = collisionRect.left + collisionRect.width / 2;
    const currentCenterY = collisionRect.top + collisionRect.height / 2;

    let currentIdx = columnContainers.findIndex((c) => {
      const rect = droppableRects.get(c.id);
      return (
        rect !== undefined &&
        currentCenterX >= rect.left &&
        currentCenterX <= rect.right
      );
    });
    if (currentIdx === -1) {
      currentIdx = 0;
    }

    const nextIdx = Math.max(
      0,
      Math.min(columnContainers.length - 1, currentIdx + direction),
    );
    if (nextIdx === currentIdx) return currentCoordinates;

    const targetRect = droppableRects.get(columnContainers[nextIdx].id);
    if (!targetRect) return undefined;

    return {
      x: targetRect.left + targetRect.width / 2 - collisionRect.width / 2,
      y: Math.max(targetRect.top + 48, currentCenterY - collisionRect.height / 2),
    };
  }

  const deltaY = event.code === 'ArrowDown' ? 40 : -40;
  return {
    x: currentCoordinates.x,
    y: currentCoordinates.y + deltaY,
  };
};

export function KanbanBoard({
  board,
  projectId,
  members,
  canMove,
  onCardClick,
  onBlockedClick,
}: KanbanBoardProps) {
  const moveCard = useKanbanCardMove(projectId);
  const [activeId, setActiveId] = React.useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: kanbanKeyboardCoordinates,
    }),
  );

  const orderedColumns = React.useMemo(
    () => [...board.columns].sort((a, b) => a.displayOrder - b.displayOrder),
    [board.columns],
  );

  const cardLookup = React.useMemo(() => {
    const map = new Map<string, KanbanCardDTO>();
    for (const col of board.columns) {
      for (const card of col.cards) {
        map.set(card.id, card);
      }
    }
    return map;
  }, [board.columns]);

  const activeCard = activeId ? cardLookup.get(activeId) ?? null : null;

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragCancel = () => {
    setActiveId(null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);

    const { active, over } = event;
    if (!over) return;

    const overId = String(over.id);
    if (!VALID_STATUSES.has(overId)) return;

    const targetStatus = overId as TaskStatus;
    const card = cardLookup.get(String(active.id));
    if (!card) return;

    if (targetStatus === card.status) return;

    if (!canMove) {
      toast.error("You don't have permission to change task status.");
      return;
    }

    if (targetStatus === 'DONE' && card.isBlocked) {
      toast.error(
        `Cannot mark as DONE. Blocked by ${card.blockedByCount} task(s). Open the card to see blockers.`,
      );
      return;
    }

    moveCard.mutate({ taskId: card.id, targetStatus });
  };

  const isBlockedDragActive = Boolean(activeCard?.isBlocked);
  const activeBlockedByCount = activeCard?.blockedByCount ?? 0;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {orderedColumns.map((column) => (
          <KanbanColumn
            key={column.status}
            column={column}
            members={members}
            canMove={canMove}
            isBlockedDragActive={isBlockedDragActive}
            activeBlockedByCount={activeBlockedByCount}
            onCardClick={onCardClick}
            onBlockedClick={onBlockedClick}
          />
        ))}
      </div>

      <DragOverlay>
        {activeCard ? (
          <KanbanCard
            card={activeCard}
            members={members}
            canMove={canMove}
            onClick={() => {}}
            isOverlay
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
