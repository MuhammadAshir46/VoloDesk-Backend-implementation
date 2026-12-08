import * as React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { CommentEditForm } from '@/components/tasks/CommentEditForm';
import { Avatar } from '@/components/ui/Avatar';
import { Tooltip } from '@/components/ui/Tooltip';
import type { CommentDTO } from '@/types/comment';

export interface CommentItemProps {
  comment: CommentDTO;
  taskId: string;
  currentUserIsAuthor: boolean;
  canEdit: boolean;
  canDelete: boolean;
  isArchived?: boolean;
  isEditing: boolean;
  onEditStart: () => void;
  onEditCancel: () => void;
  onEditSuccess: () => void;
  onDeleteClick: () => void;
}

const relativeTimeFormatter = new Intl.RelativeTimeFormat('en', {
  style: 'narrow',
});

const absoluteDateFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const now = Date.now();
  const diffMs = now - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);

  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return relativeTimeFormatter.format(-diffMin, 'minute');

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return relativeTimeFormatter.format(-diffHours, 'hour');

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return relativeTimeFormatter.format(-diffDays, 'day');

  return absoluteDateFormatter.format(date);
}

function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return 'less than a minute';
  const minutes = Math.floor(seconds / 60);
  const remainingSec = seconds % 60;
  if (remainingSec === 0) return `${minutes}m`;
  return `${minutes}m ${remainingSec}s`;
}

export function CommentItem({
  comment,
  taskId,
  currentUserIsAuthor,
  canEdit,
  canDelete,
  isArchived = false,
  isEditing,
  onEditStart,
  onEditCancel,
  onEditSuccess,
  onDeleteClick,
}: CommentItemProps) {
  const authorName = comment.author.fullName || 'Unknown user';
  const hasBody = comment.body.trim().length > 0;

  const editableUntilMs = React.useMemo(() => {
    const parsed = new Date(comment.editableUntil).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }, [comment.editableUntil]);

  const [editableRemaining, setEditableRemaining] = React.useState<number>(() =>
    currentUserIsAuthor ? Math.max(0, editableUntilMs - Date.now()) : 0,
  );

  React.useEffect(() => {
    if (!currentUserIsAuthor || isArchived) {
      setEditableRemaining(0);
      return;
    }

    const computeRemaining = () => Math.max(0, editableUntilMs - Date.now());
    const initial = computeRemaining();
    setEditableRemaining(initial);

    if (initial <= 0) {
      return;
    }

    const intervalId = window.setInterval(() => {
      const next = computeRemaining();
      setEditableRemaining(next);
      if (next <= 0) {
        window.clearInterval(intervalId);
      }
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [currentUserIsAuthor, editableUntilMs, isArchived]);

  if (isEditing) {
    return (
      <article className="flex gap-3 border-b border-border py-3 last:border-b-0">
        <Avatar fullName={authorName} size="md" className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <CommentEditForm
            comment={comment}
            taskId={taskId}
            onCancel={onEditCancel}
            onSuccess={onEditSuccess}
          />
        </div>
      </article>
    );
  }

  return (
    <article className="flex gap-3 border-b border-border py-3 last:border-b-0">
      <Avatar fullName={authorName} size="md" className="mt-0.5 shrink-0" />

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-sm font-medium text-text">{authorName}</span>
              <time
                dateTime={comment.createdAt}
                title={new Date(comment.createdAt).toLocaleString()}
                className="text-xs text-muted"
              >
                {formatTimestamp(comment.createdAt)}
              </time>
              {comment.updatedAt && (
                <Tooltip content={`Edited ${formatTimestamp(comment.updatedAt)}`}>
                  <span className="cursor-help text-xs text-muted">· edited</span>
                </Tooltip>
              )}
            </div>

            {currentUserIsAuthor && !isArchived && editableRemaining > 0 && (
              <p className="mt-0.5 text-xs text-muted">
                You can edit for {formatCountdown(editableRemaining)}
              </p>
            )}
          </div>

          {(canEdit || canDelete) && (
            <div className="flex shrink-0 items-center gap-1">
              {canEdit && (
                <button
                  type="button"
                  onClick={onEditStart}
                  aria-label="Edit comment"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-button text-muted transition-colors hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={onDeleteClick}
                  aria-label="Delete comment"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-button text-muted transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>

        {hasBody ? (
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-text">
            {comment.body}
          </p>
        ) : (
          <p className="mt-1 text-sm italic text-muted">(empty comment)</p>
        )}
      </div>
    </article>
  );
}
