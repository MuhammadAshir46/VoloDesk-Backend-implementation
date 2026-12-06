import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Loader2, Search, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { useProjectMembers } from '@/hooks/useProjects';
import { useTaskMutations } from '@/hooks/useTasks';
import { cn } from '@/lib/cn';

export interface TaskAssigneePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  taskId: string;
  currentAssigneeIds: string[];
  isArchived?: boolean;
}

export function TaskAssigneePicker({
  open,
  onOpenChange,
  projectId,
  taskId,
  currentAssigneeIds,
  isArchived = false,
}: TaskAssigneePickerProps) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [pendingUserId, setPendingUserId] = React.useState<string | null>(null);

  const membersQuery = useProjectMembers(projectId, { enabled: open });
  const { assignUser, unassignUser } = useTaskMutations(projectId);

  React.useEffect(() => {
    if (open) {
      setSearchQuery('');
      setPendingUserId(null);
    }
  }, [open]);

  const assigneeSet = React.useMemo(
    () => new Set(currentAssigneeIds),
    [currentAssigneeIds],
  );

  const filteredMembers = React.useMemo(() => {
    const members = membersQuery.data ?? [];
    const normalized = searchQuery.trim().toLowerCase();
    if (!normalized) return members;
    return members.filter(
      (m) =>
        m.user.fullName.toLowerCase().includes(normalized) ||
        m.user.email.toLowerCase().includes(normalized),
    );
  }, [membersQuery.data, searchQuery]);

  const isBusy =
    pendingUserId !== null || assignUser.isPending || unassignUser.isPending;

  const handleToggleMember = async (userId: string) => {
    if (isArchived || isBusy) return;
    setPendingUserId(userId);
    try {
      if (assigneeSet.has(userId)) {
        await unassignUser.mutateAsync({ taskId, userId });
      } else {
        await assignUser.mutateAsync({ taskId, userId });
      }
    } catch {
      // Handled by useTaskMutations error handler
    } finally {
      setPendingUserId(null);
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
          onEscapeKeyDown={(e) => {
            if (isBusy) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (isBusy) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (isBusy) e.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[calc(100%-2rem)] max-w-[460px] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-dialog border border-border bg-white p-6 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
            <div>
              <Dialog.Title className="text-lg font-semibold leading-6 text-text">
                Manage Assignees
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted">
                Select project members to assign or unassign from this task.
              </Dialog.Description>
            </div>
            <button
              type="button"
              disabled={isBusy}
              aria-label="Close dialog"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-button text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 space-y-4">
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search project members..."
              aria-label="Search project members"
              leftIcon={<Search className="h-4 w-4" />}
              className="[&::-webkit-search-cancel-button]:hidden"
            />

            {membersQuery.isLoading && !membersQuery.data ? (
              <div
                className="space-y-2 rounded-input border border-border p-3"
                aria-busy="true"
                aria-label="Loading project members"
              >
                <SkeletonLine width="w-full" height="h-9" />
                <SkeletonLine width="w-full" height="h-9" />
                <SkeletonLine width="w-4/5" height="h-9" />
              </div>
            ) : (
              <div
                role="listbox"
                aria-label="Project members"
                aria-multiselectable="true"
                className="max-h-64 divide-y divide-border overflow-y-auto rounded-input border border-border bg-white"
              >
                {filteredMembers.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-muted">
                    {searchQuery.trim()
                      ? 'No matching project members found.'
                      : 'No project members available.'}
                  </p>
                ) : (
                  filteredMembers.map((member) => {
                    const isAssigned = assigneeSet.has(member.userId);
                    const isRowPending = pendingUserId === member.userId;

                    return (
                      <button
                        key={member.userId}
                        type="button"
                        role="option"
                        aria-selected={isAssigned}
                        disabled={isArchived || isBusy}
                        onClick={() => {
                          void handleToggleMember(member.userId);
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors duration-150',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                          'disabled:cursor-not-allowed disabled:opacity-60',
                          isAssigned ? 'bg-primary-soft/50' : 'hover:bg-surface',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar fullName={member.user.fullName} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-text">
                              {member.user.fullName}
                            </div>
                            <div className="truncate text-xs text-muted">
                              {member.user.email}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <Badge
                            variant="role"
                            value={member.role}
                            size="sm"
                          />
                          {isRowPending ? (
                            <Loader2
                              className="h-4 w-4 animate-spin text-primary"
                              aria-hidden="true"
                            />
                          ) : isAssigned ? (
                            <Check
                              className="h-4 w-4 text-primary"
                              aria-hidden="true"
                            />
                          ) : (
                            <span className="h-4 w-4" aria-hidden="true" />
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            <div className="flex justify-end border-t border-border pt-4">
              <Button
                type="button"
                variant="secondary"
                size="md"
                disabled={isBusy}
                onClick={() => onOpenChange(false)}
              >
                Done
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
