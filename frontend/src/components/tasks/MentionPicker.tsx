import * as React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Search, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Input } from '@/components/ui/Input';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { useProjectMembers } from '@/hooks/useProjects';
import { cn } from '@/lib/cn';

export interface MentionPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  alreadyMentionedIds: string[];
  onSelect: (userId: string, fullName: string) => void;
}

export function MentionPicker({
  open,
  onOpenChange,
  projectId,
  alreadyMentionedIds,
  onSelect,
}: MentionPickerProps) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const itemRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const membersQuery = useProjectMembers(projectId, { enabled: open });

  React.useEffect(() => {
    if (open) {
      setSearchQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const mentionedSet = React.useMemo(
    () => new Set(alreadyMentionedIds),
    [alreadyMentionedIds],
  );

  const availableMembers = React.useMemo(() => {
    const members = membersQuery.data ?? [];
    const normalized = searchQuery.trim().toLowerCase();

    return members.filter((member) => {
      if (mentionedSet.has(member.userId)) return false;
      if (!normalized) return true;
      return (
        member.user.fullName.toLowerCase().includes(normalized) ||
        member.user.email.toLowerCase().includes(normalized)
      );
    });
  }, [membersQuery.data, mentionedSet, searchQuery]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [searchQuery, availableMembers.length]);

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (availableMembers.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIndex = Math.min(activeIndex + 1, availableMembers.length - 1);
      setActiveIndex(nextIndex);
      itemRefs.current[nextIndex]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (activeIndex === 0 && document.activeElement !== searchInputRef.current) {
        searchInputRef.current?.focus();
        return;
      }
      const prevIndex = Math.max(activeIndex - 1, 0);
      setActiveIndex(prevIndex);
      itemRefs.current[prevIndex]?.focus();
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && availableMembers.length > 0) {
      e.preventDefault();
      setActiveIndex(0);
      itemRefs.current[0]?.focus();
    }
  };

  const handleSelectMember = (userId: string, fullName: string) => {
    onSelect(userId, fullName);
    onOpenChange(false);
  };

  return (
    <Dialog.Root modal={true} open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-text/30 backdrop-blur-[1px] transition-opacity duration-200 ease-out" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            searchInputRef.current?.focus();
          }}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-dialog border border-border bg-white p-4 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
            <div>
              <Dialog.Title className="text-sm font-semibold text-text">
                Mention teammate
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 text-xs text-muted">
                Select a project member to mention in this comment.
              </Dialog.Description>
            </div>
            <button
              type="button"
              aria-label="Close mention picker"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-button text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 space-y-3" onKeyDown={handleListKeyDown}>
            <Input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search project members..."
              aria-label="Search project members to mention"
              leftIcon={<Search className="h-4 w-4" />}
              className="h-9 text-[13px] [&::-webkit-search-cancel-button]:hidden"
            />

            {membersQuery.isLoading && !membersQuery.data ? (
              <div
                className="space-y-2 rounded-input border border-border p-3"
                aria-busy="true"
                aria-label="Loading project members"
              >
                <SkeletonLine width="w-full" height="h-8" />
                <SkeletonLine width="w-full" height="h-8" />
                <SkeletonLine width="w-4/5" height="h-8" />
              </div>
            ) : (
              <div
                role="listbox"
                aria-label="Project members"
                className="max-h-[280px] divide-y divide-border overflow-y-auto rounded-input border border-border bg-white"
              >
                {availableMembers.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-muted">
                    No matching members.
                  </p>
                ) : (
                  availableMembers.map((member, index) => (
                    <button
                      key={member.userId}
                      ref={(el) => {
                        itemRefs.current[index] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={index === activeIndex}
                      onClick={() =>
                        handleSelectMember(member.userId, member.user.fullName)
                      }
                      className={cn(
                        'flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left transition-colors duration-150',
                        'hover:bg-surface focus-visible:bg-primary-soft/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar fullName={member.user.fullName} size="md" />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-text">
                            {member.user.fullName}
                          </div>
                          <div className="truncate text-xs text-muted">
                            {member.user.email}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 text-xs font-medium text-primary">
                        Add
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
