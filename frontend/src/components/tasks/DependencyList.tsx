import * as React from 'react';
import { AlertCircle, AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { TaskStatusBadge } from '@/components/common/TaskStatusBadge';
import { AddDependencyDialog } from '@/components/tasks/AddDependencyDialog';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { useDependencies, useRemoveDependency } from '@/hooks/useDependencies';
import { taskKeys } from '@/hooks/useTasks';
import type { DependencyDTO } from '@/types/dependency';

export interface DependencyListProps {
  taskId: string;
  taskTitle: string;
  projectId: string;
  canManageDependencies: boolean;
  isArchived: boolean;
  onSelectTask: (targetTaskId: string, targetTaskTitle: string) => void;
}

interface PendingRemoval {
  dep: DependencyDTO;
  direction: 'blockedBy' | 'blocks';
}

function SubListSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      <SkeletonLine width="w-full" height="h-10" className="rounded-md" />
      <SkeletonLine width="w-full" height="h-10" className="rounded-md" />
    </div>
  );
}

export function DependencyList({
  taskId,
  taskTitle,
  projectId,
  canManageDependencies,
  isArchived,
  onSelectTask,
}: DependencyListProps) {
  const queryClient = useQueryClient();
  const dependenciesQuery = useDependencies(taskId);
  const removeDependencyMutation = useRemoveDependency(projectId, taskId);

  const [addDialogOpen, setAddDialogOpen] = React.useState(false);
  const [pendingRemoval, setPendingRemoval] =
    React.useState<PendingRemoval | null>(null);

  const canMutate = canManageDependencies && !isArchived;

  if (dependenciesQuery.isLoading && !dependenciesQuery.data) {
    return (
      <div
        className="space-y-4"
        aria-busy="true"
        aria-label="Loading dependencies"
      >
        <div className="space-y-2">
          <SkeletonLine width="w-28" height="h-4" />
          <SubListSkeleton />
        </div>
        <div className="border-t border-border pt-3 space-y-2">
          <SkeletonLine width="w-24" height="h-4" />
          <SubListSkeleton />
        </div>
      </div>
    );
  }

  if (dependenciesQuery.isError || !dependenciesQuery.data) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-input border border-danger/30 bg-danger/5 p-3 text-sm text-danger sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Couldn&apos;t load dependencies.</span>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            void queryClient.invalidateQueries({
              queryKey: taskKeys.dependencies(taskId),
            });
          }}
        >
          Retry
        </Button>
      </div>
    );
  }

  const { blockedBy, blocks } = dependenciesQuery.data;
  const blockedByTaskIds = new Set(blockedBy.map((d) => d.blockingTaskId));
  const hasStoredCycle = blocks.some((d) => blockedByTaskIds.has(d.blockedTaskId));

  const handleConfirmRemove = async () => {
    if (!pendingRemoval) return;
    await removeDependencyMutation.mutateAsync({
      dependencyId: pendingRemoval.dep.id,
      blockedTaskId: pendingRemoval.dep.blockedTaskId,
    });
    setPendingRemoval(null);
  };

  return (
    <div className="space-y-3">
      {hasStoredCycle && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-input border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs font-medium text-warning"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Data integrity warning: circular chain detected in stored
            dependencies. Contact Administrator.
          </span>
        </div>
      )}

      {/* Sub-list A: Blocked by */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-text">Blocked by</h3>
          <span className="inline-flex min-w-[22px] items-center justify-center rounded-full border border-border bg-surface px-1.5 py-0.5 text-xs font-medium text-muted tabular-nums">
            ({blockedBy.length})
          </span>
        </div>

        {blockedBy.length === 0 ? (
          <p className="text-xs text-muted">
            This task is not blocked by any task.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-input border border-border bg-white">
            {blockedBy.map((dep) => (
              <li
                key={dep.id}
                className="flex items-center gap-3 px-3 py-2"
              >
                <TaskStatusBadge status={dep.blockingTask.status} size="sm" />

                <button
                  type="button"
                  onClick={() =>
                    onSelectTask(dep.blockingTaskId, dep.blockingTask.title)
                  }
                  className="min-w-0 flex-1 truncate text-left text-sm font-medium text-text transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                >
                  {dep.blockingTask.title}
                </button>

                {canMutate && (
                  <button
                    type="button"
                    aria-label={`Remove blocker ${dep.blockingTask.title}`}
                    disabled={removeDependencyMutation.isPending}
                    onClick={() =>
                      setPendingRemoval({ dep, direction: 'blockedBy' })
                    }
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="my-3 border-t border-border" />

      {/* Sub-list B: Blocks */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-text">Blocks</h3>
          <span className="inline-flex min-w-[22px] items-center justify-center rounded-full border border-border bg-surface px-1.5 py-0.5 text-xs font-medium text-muted tabular-nums">
            ({blocks.length})
          </span>
        </div>

        {blocks.length === 0 ? (
          <p className="text-xs text-muted">
            This task does not block any other task.
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-input border border-border bg-white">
            {blocks.map((dep) => (
              <li
                key={dep.id}
                className="flex items-center gap-3 px-3 py-2"
              >
                <TaskStatusBadge status={dep.blockedTask.status} size="sm" />

                <button
                  type="button"
                  onClick={() =>
                    onSelectTask(dep.blockedTaskId, dep.blockedTask.title)
                  }
                  className="min-w-0 flex-1 truncate text-left text-sm font-medium text-text transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                >
                  {dep.blockedTask.title}
                </button>

                {canMutate && (
                  <button
                    type="button"
                    aria-label={`Remove dependency blocking ${dep.blockedTask.title}`}
                    disabled={removeDependencyMutation.isPending}
                    onClick={() =>
                      setPendingRemoval({ dep, direction: 'blocks' })
                    }
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Add blocker action / role hint */}
      <div className="pt-1">
        {canMutate ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => setAddDialogOpen(true)}
          >
            Add blocker
          </Button>
        ) : !isArchived ? (
          <p className="text-xs text-muted">
            Only project Managers can manage dependencies.
          </p>
        ) : null}
      </div>

      {canMutate && (
        <AddDependencyDialog
          open={addDialogOpen}
          onOpenChange={setAddDialogOpen}
          projectId={projectId}
          taskId={taskId}
          taskTitle={taskTitle}
          existingBlockedByIds={blockedBy.map((d) => d.blockingTaskId)}
          existingBlocksIds={blocks.map((d) => d.blockedTaskId)}
          isArchived={isArchived}
        />
      )}

      {canMutate && pendingRemoval && (
        <ConfirmDialog
          open={pendingRemoval !== null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setPendingRemoval(null);
          }}
          title="Remove dependency?"
          description={
            pendingRemoval.direction === 'blockedBy' ? (
              <span>
                Remove dependency where{' '}
                <strong>{pendingRemoval.dep.blockingTask.title}</strong> blocks{' '}
                <strong>{taskTitle}</strong>?
              </span>
            ) : (
              <span>
                Remove dependency where <strong>{taskTitle}</strong> blocks{' '}
                <strong>{pendingRemoval.dep.blockedTask.title}</strong>?
              </span>
            )
          }
          confirmLabel="Remove"
          cancelLabel="Cancel"
          variant="destructive"
          loading={removeDependencyMutation.isPending}
          onConfirm={handleConfirmRemove}
        />
      )}
    </div>
  );
}
