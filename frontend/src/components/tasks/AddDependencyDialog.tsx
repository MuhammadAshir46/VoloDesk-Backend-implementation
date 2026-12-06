import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AlertCircle, GitBranch, Loader2, X } from 'lucide-react';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { TaskStatusBadge } from '@/components/common/TaskStatusBadge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { SearchInput } from '@/components/ui/SearchInput';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { useAddDependency } from '@/hooks/useDependencies';
import { useProjectTasks } from '@/hooks/useProjectTasks';
import { cn } from '@/lib/cn';
import { ApiClientError } from '@/types/api';
import type { ProjectTask } from '@/types/task';

export interface AddDependencyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  taskId: string;
  taskTitle: string;
  existingBlockedByIds: string[];
  existingBlocksIds: string[];
  isArchived?: boolean;
}

function formatDueDateShort(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function AddDependencyDialog({
  open,
  onOpenChange,
  projectId,
  taskId,
  taskTitle,
  existingBlockedByIds,
  existingBlocksIds,
  isArchived = false,
}: AddDependencyDialogProps) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [pendingTaskId, setPendingTaskId] = React.useState<string | null>(null);
  const searchWrapperRef = React.useRef<HTMLDivElement | null>(null);

  const tasksQuery = useProjectTasks(
    projectId,
    { page: 1, limit: 100 },
    { enabled: open },
  );
  const addDependencyMutation = useAddDependency(projectId, taskId);

  React.useEffect(() => {
    if (open) {
      setSearchQuery('');
      setPendingTaskId(null);
    }
  }, [open]);

  const excludedIds = React.useMemo(() => {
    const ids = new Set<string>([taskId]);
    for (const id of existingBlockedByIds) ids.add(id);
    for (const id of existingBlocksIds) ids.add(id);
    return ids;
  }, [taskId, existingBlockedByIds, existingBlocksIds]);

  const eligibleTasks = React.useMemo(() => {
    const allTasks = tasksQuery.data?.data ?? [];
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return allTasks.filter((candidate) => {
      if (excludedIds.has(candidate.id)) return false;
      if (!normalizedSearch) return true;
      return candidate.title.toLowerCase().includes(normalizedSearch);
    });
  }, [tasksQuery.data?.data, excludedIds, searchQuery]);

  const totalTasksInProject = tasksQuery.data?.meta?.total ?? 0;
  const hasMoreThan100 = totalTasksInProject > 100;
  const isBusy = pendingTaskId !== null || addDependencyMutation.isPending;

  const handleSelectCandidate = async (candidate: ProjectTask) => {
    if (isArchived || isBusy) return;
    setPendingTaskId(candidate.id);
    try {
      await addDependencyMutation.mutateAsync({
        blockingTaskId: candidate.id,
        blockingTaskTitle: candidate.title,
      });
      onOpenChange(false);
    } catch (err: unknown) {
      // Keep dialog open on 409 DEPENDENCY_CYCLE_DETECTED so user can pick another task.
      // Close on duplicate/self-reference conflicts so stale state refreshes cleanly.
      if (
        err instanceof ApiClientError &&
        (err.code === 'DEPENDENCY_ALREADY_EXISTS' ||
          err.code === 'SELF_DEPENDENCY_FORBIDDEN')
      ) {
        onOpenChange(false);
      }
    } finally {
      setPendingTaskId(null);
    }
  };

  return (
    <Dialog.Root
      modal={true}
      open={open}
      onOpenChange={(nextOpen) => {
        if (isBusy && !nextOpen) return;
        onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-text/30 backdrop-blur-[1px] transition-opacity duration-200 ease-out" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const input = searchWrapperRef.current?.querySelector('input');
            input?.focus();
          }}
          onEscapeKeyDown={(e) => {
            if (isBusy) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (isBusy) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isBusy) e.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[calc(100%-2rem)] max-w-[480px] -translate-x-1/2 -translate-y-1/2 flex-col rounded-dialog border border-border bg-white p-6 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold leading-6 text-text">
                Add blocker
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                Select a task from this project that must be completed before
                this task.
              </Dialog.Description>
              <p className="mt-2 truncate rounded-md bg-surface px-2.5 py-1.5 text-xs text-muted">
                Adding blocker for:{' '}
                <span className="font-medium text-text">{taskTitle}</span>
              </p>
            </div>

            <button
              type="button"
              disabled={isBusy}
              aria-label="Close dialog"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-button text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 flex min-h-0 flex-1 flex-col space-y-3">
            <div ref={searchWrapperRef}>
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Search tasks…"
                aria-label="Search project tasks"
                disabled={isBusy}
              />
            </div>

            {hasMoreThan100 && (
              <p className="text-xs text-muted">
                Showing first 100 tasks. Use the search box to find others (refine
                search to see more).
              </p>
            )}

            {tasksQuery.isLoading && !tasksQuery.data ? (
              <div
                className="space-y-2 rounded-input border border-border p-3"
                aria-busy="true"
                aria-label="Loading eligible tasks"
              >
                <SkeletonLine width="w-full" height="h-10" className="rounded-md" />
                <SkeletonLine width="w-full" height="h-10" className="rounded-md" />
                <SkeletonLine width="w-full" height="h-10" className="rounded-md" />
              </div>
            ) : tasksQuery.isError ? (
              <div
                role="alert"
                className="flex flex-col gap-3 rounded-input border border-danger/30 bg-danger/5 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-2 text-sm text-danger">
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>Couldn&apos;t load project tasks.</span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void tasksQuery.refetch()}
                >
                  Retry
                </Button>
              </div>
            ) : eligibleTasks.length === 0 ? (
              <div className="rounded-input border border-border bg-surface/40">
                <EmptyState
                  icon={GitBranch}
                  title={
                    searchQuery.trim()
                      ? 'No matching tasks'
                      : 'No eligible tasks'
                  }
                  description={
                    searchQuery.trim()
                      ? 'Try a different search term or clear your filter.'
                      : 'No eligible tasks to add as a blocker. All tasks in this project already have a dependency with this one, or there are no other tasks.'
                  }
                  className="py-8"
                />
              </div>
            ) : (
              <div
                role="listbox"
                aria-label="Eligible blocking tasks"
                className="max-h-[400px] divide-y divide-border overflow-y-auto rounded-input border border-border bg-white"
              >
                {eligibleTasks.map((candidate) => {
                  const formattedDue = formatDueDateShort(candidate.dueDate);
                  const isOverdue =
                    candidate.dueDate !== null &&
                    candidate.status !== 'DONE' &&
                    new Date(candidate.dueDate).getTime() < Date.now();
                  const isRowPending = pendingTaskId === candidate.id;

                  return (
                    <button
                      key={candidate.id}
                      type="button"
                      role="option"
                      aria-selected={false}
                      disabled={isArchived || isBusy}
                      onClick={() => {
                        void handleSelectCandidate(candidate);
                      }}
                      className={cn(
                        'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150',
                        'hover:bg-surface cursor-pointer',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                        'disabled:cursor-not-allowed disabled:opacity-60',
                      )}
                    >
                      <TaskStatusBadge status={candidate.status} size="sm" />

                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-text">
                        {candidate.title}
                      </span>

                      <div className="flex shrink-0 items-center gap-2">
                        <PriorityBadge priority={candidate.priority} size="sm" />

                        {formattedDue !== null && (
                          <span
                            className={cn(
                              'text-xs tabular-nums whitespace-nowrap',
                              isOverdue
                                ? 'font-medium text-danger'
                                : 'text-muted',
                            )}
                          >
                            {formattedDue}
                          </span>
                        )}

                        {isRowPending && (
                          <Loader2
                            className="h-4 w-4 animate-spin text-primary"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-6 flex justify-end border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={isBusy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
