import * as React from 'react';
import { ChevronDown, Loader2, Trash2 } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Tooltip } from '@/components/ui/Tooltip';
import { cn } from '@/lib/cn';
import type { ProjectMember, ProjectRole } from '@/types/projectMember';

export interface LastManagerGuard {
  active: boolean;
  managerUserId: string | null;
}

export interface ProjectMemberRowProps {
  member: ProjectMember;
  lastManagerGuard: LastManagerGuard;
  isArchived: boolean;
  isUpdatingRole: boolean;
  isRemoving: boolean;
  onChangeRole: (userId: string, nextRole: ProjectRole) => void;
  onRemove: (userId: string) => Promise<void>;
}

const ROLE_OPTIONS: Array<{ value: ProjectRole; label: string }> = [
  { value: 'Manager', label: 'Manager' },
  { value: 'Contributor', label: 'Contributor' },
  { value: 'Viewer', label: 'Viewer' },
];

export function ProjectMemberRow({
  member,
  lastManagerGuard,
  isArchived,
  isUpdatingRole,
  isRemoving,
  onChangeRole,
  onRemove,
}: ProjectMemberRowProps) {
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  const isLastManager =
    lastManagerGuard.active &&
    lastManagerGuard.managerUserId === member.userId;

  const roleSelectDisabled = isArchived || isLastManager || isUpdatingRole;
  const removeDisabled = isArchived || isLastManager || isRemoving;

  const roleTooltip = isLastManager
    ? 'Promote another member to Manager before changing this role.'
    : isArchived
      ? 'Archived projects cannot be modified.'
      : undefined;

  const removeTooltip = isLastManager
    ? "You can't remove the last Manager."
    : isArchived
      ? 'Archived projects cannot be modified.'
      : 'Remove member';

  const handleRoleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextRole = e.target.value as ProjectRole;
    if (nextRole === member.role) return;
    onChangeRole(member.userId, nextRole);
  };

  const handleConfirmRemove = async () => {
    try {
      await onRemove(member.userId);
      setConfirmOpen(false);
    } catch {
      // Mutation hook displays error toast; close dialog so user is not stuck
      setConfirmOpen(false);
    }
  };

  const selectEl = (
    <div className="relative flex w-36 items-center">
      <select
        aria-label={`Project role for ${member.user.fullName}`}
        value={member.role}
        disabled={roleSelectDisabled}
        onChange={handleRoleChange}
        className={cn(
          'h-9 w-full appearance-none rounded-input border border-border bg-white pl-3 pr-8 text-[13px] font-medium text-text',
          'transition-colors duration-150 ease-out',
          'focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
          'disabled:cursor-not-allowed disabled:bg-surface disabled:text-muted disabled:opacity-75',
        )}
      >
        {ROLE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {isUpdatingRole ? (
        <Loader2
          className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 animate-spin text-primary"
          aria-hidden="true"
        />
      ) : (
        <ChevronDown
          className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-muted"
          aria-hidden="true"
        />
      )}
    </div>
  );

  return (
    <>
      <li
        className={cn(
          'flex flex-col gap-3 border-b border-border py-3 last:border-0 sm:flex-row sm:items-center sm:justify-between',
          isRemoving && 'opacity-60',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar fullName={member.user.fullName} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-text">
              {member.user.fullName}
            </div>
            <div className="truncate text-xs text-muted">
              {member.user.email}
            </div>
          </div>
          <Badge
            variant="role"
            value={member.user.globalRole}
            size="sm"
            className="hidden sm:inline-flex"
          />
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <Badge
            variant="role"
            value={member.user.globalRole}
            size="sm"
            className="sm:hidden"
          />

          <div className="flex items-center gap-2">
            {roleTooltip ? (
              <Tooltip content={roleTooltip}>
                <span className="inline-flex">{selectEl}</span>
              </Tooltip>
            ) : (
              selectEl
            )}

            <Tooltip content={removeTooltip}>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={removeDisabled}
                  aria-label={`Remove ${member.user.fullName}`}
                  onClick={() => setConfirmOpen(true)}
                  className="h-9 w-9 px-0 text-muted hover:bg-danger/10 hover:text-danger"
                >
                  {isRemoving ? (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="sr-only">Remove</span>
                </Button>
              </span>
            </Tooltip>
          </div>
        </div>
      </li>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(nextOpen) => {
          if (isRemoving && !nextOpen) return;
          setConfirmOpen(nextOpen);
        }}
        title="Remove member?"
        description={
          <span>
            <strong>{member.user.fullName}</strong> will lose access to this
            project. This cannot be undone.
          </span>
        }
        confirmLabel="Remove"
        cancelLabel="Cancel"
        variant="destructive"
        loading={isRemoving}
        onConfirm={handleConfirmRemove}
      />
    </>
  );
}
