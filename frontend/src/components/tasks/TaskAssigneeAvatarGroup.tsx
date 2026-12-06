import { Avatar } from '@/components/ui/Avatar';
import { Tooltip } from '@/components/ui/Tooltip';
import { useProjectMembers } from '@/hooks/useProjects';
import { cn } from '@/lib/cn';
import type { ProjectMember } from '@/types/api';

export interface TaskAssigneeAvatarGroupProps {
  assigneeIds: string[];
  projectId: string;
  members?: ProjectMember[];
  maxVisible?: number;
  size?: 'sm' | 'md';
  showUnassignedText?: boolean;
  className?: string;
}

export function TaskAssigneeAvatarGroup({
  assigneeIds,
  projectId,
  members: providedMembers,
  maxVisible = 3,
  size = 'sm',
  showUnassignedText = true,
  className,
}: TaskAssigneeAvatarGroupProps) {
  const membersQuery = useProjectMembers(projectId, {
    enabled: !providedMembers && assigneeIds.length > 0,
  });

  const members = providedMembers ?? membersQuery.data ?? [];

  if (assigneeIds.length === 0) {
    if (!showUnassignedText) return null;
    return <span className="text-xs text-muted">Unassigned</span>;
  }

  const memberMap = new Map(members.map((m) => [m.userId, m.user]));
  const visibleIds = assigneeIds.slice(0, maxVisible);
  const overflowCount = Math.max(0, assigneeIds.length - maxVisible);

  const fallbackSizeClass =
    size === 'sm' ? 'h-6 w-6 text-[10px]' : 'h-8 w-8 text-xs';

  return (
    <div
      className={cn('inline-flex items-center -space-x-1.5', className)}
      aria-label={`${assigneeIds.length} ${assigneeIds.length === 1 ? 'assignee' : 'assignees'}`}
    >
      {visibleIds.map((userId) => {
        const user = memberMap.get(userId);
        if (!user) {
          return (
            <Tooltip key={userId} content="Project member">
              <span
                className={cn(
                  'inline-flex shrink-0 items-center justify-center rounded-full border border-border bg-surface font-semibold text-muted ring-2 ring-white select-none',
                  fallbackSizeClass,
                )}
              >
                ?
              </span>
            </Tooltip>
          );
        }

        return (
          <Tooltip key={userId} content={user.fullName}>
            <span className="inline-flex rounded-full ring-2 ring-white">
              <Avatar fullName={user.fullName} size={size} />
            </span>
          </Tooltip>
        );
      })}

      {overflowCount > 0 && (
        <Tooltip content={`${overflowCount} more assignee${overflowCount === 1 ? '' : 's'}`}>
          <span
            className={cn(
              'inline-flex shrink-0 items-center justify-center rounded-full border border-border bg-surface font-semibold text-text ring-2 ring-white tabular-nums select-none',
              fallbackSizeClass,
            )}
          >
            +{overflowCount}
          </span>
        </Tooltip>
      )}
    </div>
  );
}
