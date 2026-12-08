import * as React from 'react';
import { AtSign, X } from 'lucide-react';
import { MentionPicker } from '@/components/tasks/MentionPicker';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { useCreateComment } from '@/hooks/useComments';
import { useProjectMembers } from '@/hooks/useProjects';
import { cn } from '@/lib/cn';
import { ApiClientError, type ProjectMember } from '@/types/api';

export interface CommentComposerProps {
  taskId: string;
  projectId: string;
  disabled?: boolean;
  onCommentCreated?: () => void;
}

const MAX_COMMENT_LENGTH = 5000;
const MAX_MENTIONS = 50;

interface MentionTriggerState {
  query: string;
  startIndex: number;
  endIndex: number;
}

function extractRejectedUserIds(details: unknown): string[] {
  if (typeof details !== 'object' || details === null) return [];
  const record = details as {
    invalidUserIds?: unknown;
    nonMemberUserIds?: unknown;
  };
  const candidate = Array.isArray(record.invalidUserIds)
    ? record.invalidUserIds
    : Array.isArray(record.nonMemberUserIds)
      ? record.nonMemberUserIds
      : [];
  return candidate.filter((item): item is string => typeof item === 'string');
}

function extractBodyFieldError(details: unknown): string | null {
  if (!details) return null;
  if (Array.isArray(details)) {
    const match = details.find(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        (item as { field?: unknown }).field === 'body' &&
        typeof (item as { message?: unknown }).message === 'string',
    );
    return match ? (match as { message: string }).message : null;
  }
  if (typeof details === 'object') {
    const fieldErrors = (details as { fieldErrors?: unknown }).fieldErrors;
    if (typeof fieldErrors === 'object' && fieldErrors !== null) {
      const bodyErrors = (fieldErrors as { body?: unknown }).body;
      if (Array.isArray(bodyErrors) && typeof bodyErrors[0] === 'string') {
        return bodyErrors[0];
      }
    }
  }
  return null;
}

export function CommentComposer({
  taskId,
  projectId,
  disabled = false,
  onCommentCreated,
}: CommentComposerProps) {
  const { user } = useAuth();
  const membersQuery = useProjectMembers(projectId);

  const [body, setBody] = React.useState('');
  const [mentions, setMentions] = React.useState<string[]>([]);
  const [mentionPickerOpen, setMentionPickerOpen] = React.useState(false);
  const [serverBodyError, setServerBodyError] = React.useState<string | null>(null);

  // 6.1-B: Full @-trigger inline picker state
  const [mentionTrigger, setMentionTrigger] = React.useState<MentionTriggerState | null>(null);
  const [mentionResultsOpen, setMentionResultsOpen] = React.useState(false);
  const [activeMentionIndex, setActiveMentionIndex] = React.useState(0);

  const textareaId = React.useId();
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const composerInputAreaRef = React.useRef<HTMLDivElement | null>(null);
  const pendingCursorRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    setBody('');
    setMentions([]);
    setServerBodyError(null);
    setMentionPickerOpen(false);
    setMentionTrigger(null);
    setMentionResultsOpen(false);
    setActiveMentionIndex(0);
  }, [taskId]);

  React.useEffect(() => {
    if (pendingCursorRef.current === null) return;
    const pos = pendingCursorRef.current;
    pendingCursorRef.current = null;
    const el = textareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  }, [body]);

  const createCommentMutation = useCreateComment(taskId, {
    onMentionValidationError: (_code, details) => {
      const rejectedIds = new Set(extractRejectedUserIds(details));
      if (rejectedIds.size > 0) {
        setMentions((prev) => prev.filter((id) => !rejectedIds.has(id)));
      }
    },
    onSuccess: () => {
      onCommentCreated?.();
    },
  });

  const membersById = React.useMemo(() => {
    const map = new Map<string, ProjectMember>();
    for (const member of membersQuery.data ?? []) {
      map.set(member.userId, member);
    }
    return map;
  }, [membersQuery.data]);

  const triggerFilteredMembers = React.useMemo(() => {
    if (!mentionTrigger) return [];
    const query = mentionTrigger.query.toLowerCase();
    const mentionedSet = new Set(mentions);

    return (membersQuery.data ?? []).filter((member) => {
      if (mentionedSet.has(member.userId)) return false;
      if (user && member.userId === user.id) return false;
      if (!query) return true;
      return (
        member.user.fullName.toLowerCase().includes(query) ||
        member.user.email.toLowerCase().includes(query)
      );
    });
  }, [mentionTrigger, membersQuery.data, mentions, user]);

  const isPending = createCommentMutation.isPending;
  const isOverLimit = body.length > MAX_COMMENT_LENGTH;
  const lengthError = isOverLimit
    ? `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters (${body.length}/${MAX_COMMENT_LENGTH}).`
    : null;
  const bodyError = lengthError ?? serverBodyError ?? undefined;

  if (disabled) {
    return (
      <div className="space-y-2 pt-2">
        <label htmlFor={textareaId} className="sr-only">
          Write a comment
        </label>
        <Textarea
          id={textareaId}
          value=""
          readOnly
          disabled
          rows={3}
          placeholder="This project is archived. Cannot post comments."
        />
        <p className="text-xs text-muted">This project is archived. Cannot post comments.</p>
      </div>
    );
  }

  const closeTriggerPicker = () => {
    setMentionTrigger(null);
    setMentionResultsOpen(false);
    setActiveMentionIndex(0);
  };

  const handleBodyChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    setBody(newValue);
    if (serverBodyError) setServerBodyError(null);

    const cursorPos = e.target.selectionStart ?? newValue.length;
    const beforeCursor = newValue.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|\s)@([\w.-]*)$/);
    if (match) {
      const query = match[1] ?? '';
      const startIndex = cursorPos - query.length - 1;
      setMentionTrigger({ query, startIndex, endIndex: cursorPos });
      setMentionResultsOpen(true);
      setActiveMentionIndex(0);
    } else {
      closeTriggerPicker();
    }
  };

  const handleSelectTriggerMention = (member: ProjectMember) => {
    if (!mentionTrigger) return;
    const { startIndex, endIndex } = mentionTrigger;
    const inserted = `@${member.user.fullName} `;
    const nextBody = body.slice(0, startIndex) + inserted + body.slice(endIndex);
    const nextCursorPos = startIndex + inserted.length;

    pendingCursorRef.current = nextCursorPos;
    setBody(nextBody);
    setMentions((prev) => {
      if (prev.includes(member.userId) || prev.length >= MAX_MENTIONS) {
        return prev;
      }
      return [...prev, member.userId];
    });
    closeTriggerPicker();
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!mentionResultsOpen) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      closeTriggerPicker();
      return;
    }

    if (e.key === 'Tab') {
      closeTriggerPicker();
      return;
    }

    if (triggerFilteredMembers.length === 0) {
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveMentionIndex((prev) => (prev + 1) % triggerFilteredMembers.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveMentionIndex(
        (prev) => (prev - 1 + triggerFilteredMembers.length) % triggerFilteredMembers.length,
      );
    } else if (e.key === 'Enter') {
      const selected = triggerFilteredMembers[activeMentionIndex];
      if (selected) {
        e.preventDefault();
        handleSelectTriggerMention(selected);
      }
    }
  };

  const handleContainerBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const nextFocused = e.relatedTarget as Node | null;
    if (nextFocused && composerInputAreaRef.current?.contains(nextFocused)) {
      return;
    }
    closeTriggerPicker();
  };

  // Preserved 6.1-A "+ Mention" dialog flow (appends at end)
  const handleAddMention = (userId: string, fullName: string) => {
    setBody((prev) => {
      if (prev.length === 0) return `@${fullName} `;
      return /\s$/.test(prev) ? `${prev}@${fullName} ` : `${prev} @${fullName} `;
    });
    setMentions((prev) => {
      if (prev.includes(userId) || prev.length >= MAX_MENTIONS) return prev;
      return [...prev, userId];
    });
  };

  const removeMention = (userId: string) => {
    setMentions((prev) => prev.filter((id) => id !== userId));
  };

  const handleCancel = () => {
    setBody('');
    setMentions([]);
    setServerBodyError(null);
    closeTriggerPicker();
  };

  const handlePost = async () => {
    if (disabled || isPending || body.trim().length === 0 || isOverLimit) {
      return;
    }

    setServerBodyError(null);
    closeTriggerPicker();

    try {
      await createCommentMutation.mutateAsync({
        body: body.trim(),
        ...(mentions.length > 0 ? { mentions } : {}),
      });
      setBody('');
      setMentions([]);
      textareaRef.current?.focus();
    } catch (err: unknown) {
      if (err instanceof ApiClientError && err.status === 422) {
        const fieldErr = extractBodyFieldError(err.details);
        if (fieldErr) {
          setServerBodyError(fieldErr);
        }
      }
    }
  };

  const currentUserName = user?.fullName ?? 'You';

  return (
    <div className="space-y-2 pt-2">
      <div className="flex gap-3">
        <Avatar fullName={currentUserName} size="md" className="mt-0.5" />

        <div className="min-w-0 flex-1 space-y-2">
          <div ref={composerInputAreaRef} onBlur={handleContainerBlur} className="space-y-1">
            <label htmlFor={textareaId} className="sr-only">
              Write a comment
            </label>
            <Textarea
              ref={textareaRef}
              id={textareaId}
              value={body}
              onChange={handleBodyChange}
              onKeyDown={handleTextareaKeyDown}
              placeholder="Write a comment… Use @ to mention a teammate."
              rows={3}
              error={bodyError}
              disabled={disabled || isPending}
            />

            {mentionResultsOpen && (
              <div className="mt-1 max-h-[200px] overflow-y-auto rounded-md border border-border bg-white shadow-md">
                {triggerFilteredMembers.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted">No matching members</p>
                ) : (
                  <ul role="listbox" aria-label="Mention suggestions">
                    {triggerFilteredMembers.map((m, idx) => (
                      <li key={m.userId}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={idx === activeMentionIndex}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectTriggerMention(m);
                          }}
                          className={cn(
                            'flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface focus:outline-none',
                            idx === activeMentionIndex && 'bg-primary-soft text-primary',
                          )}
                        >
                          <Avatar fullName={m.user.fullName} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-text">{m.user.fullName}</p>
                            <p className="truncate text-xs text-muted">{m.user.email}</p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<AtSign className="h-3.5 w-3.5" />}
              onClick={() => setMentionPickerOpen(true)}
              disabled={disabled || isPending || mentions.length >= MAX_MENTIONS}
            >
              Mention
            </Button>

            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCancel}
                disabled={isPending || (!body && mentions.length === 0)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  void handlePost();
                }}
                loading={isPending}
                disabled={disabled || isPending || body.trim().length === 0 || isOverLimit}
              >
                Post comment
              </Button>
            </div>
          </div>

          {mentions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className="self-center text-xs text-muted">Mentions:</span>
              {mentions.map((id) => {
                const member = membersById.get(id);
                if (!member) return null;
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-xs text-primary"
                  >
                    @{member.user.fullName}
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => removeMention(id)}
                      aria-label={`Remove mention ${member.user.fullName}`}
                      className="rounded-full hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-50"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <MentionPicker
        open={mentionPickerOpen}
        onOpenChange={setMentionPickerOpen}
        projectId={projectId}
        alreadyMentionedIds={mentions}
        onSelect={handleAddMention}
      />
    </div>
  );
}
