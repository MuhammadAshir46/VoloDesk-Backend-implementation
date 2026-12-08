import * as React from 'react';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { useUpdateComment } from '@/hooks/useComments';
import { ApiClientError } from '@/types/api';
import type { CommentDTO } from '@/types/comment';

export interface CommentEditFormProps {
  comment: CommentDTO;
  taskId: string;
  onCancel: () => void;
  onSuccess: () => void;
}

const MAX_COMMENT_LENGTH = 5000;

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

export function CommentEditForm({
  comment,
  taskId,
  onCancel,
  onSuccess,
}: CommentEditFormProps) {
  const [body, setBody] = React.useState(comment.body);
  const [serverBodyError, setServerBodyError] = React.useState<string | null>(
    null,
  );
  const textareaId = React.useId();

  const updateCommentMutation = useUpdateComment(taskId);
  const isPending = updateCommentMutation.isPending;

  const isOverLimit = body.length > MAX_COMMENT_LENGTH;
  const lengthError = isOverLimit
    ? `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters (${body.length}/${MAX_COMMENT_LENGTH}).`
    : null;
  const bodyError = lengthError ?? serverBodyError ?? undefined;

  const isUnchanged = body === comment.body;
  const isEmpty = body.trim().length === 0;

  const handleSave = async () => {
    if (isPending || isEmpty || isUnchanged || isOverLimit) {
      return;
    }

    setServerBodyError(null);

    try {
      await updateCommentMutation.mutateAsync({
        commentId: comment.id,
        body: { body: body.trim() },
      });
      onSuccess();
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (
          err.status === 403 &&
          (err.code === 'COMMENT_EDIT_WINDOW_EXPIRED' ||
            err.code === 'COMMENT_NOT_AUTHOR')
        ) {
          onCancel();
          return;
        }
        if (err.status === 404 && err.code === 'COMMENT_NOT_FOUND') {
          onCancel();
          return;
        }
        if (err.status === 422) {
          const fieldErr = extractBodyFieldError(err.details);
          if (fieldErr) {
            setServerBodyError(fieldErr);
          }
        }
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !isPending) {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="space-y-2" onKeyDown={handleKeyDown}>
      <label htmlFor={textareaId} className="sr-only">
        Edit comment
      </label>
      <Textarea
        id={textareaId}
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
          if (serverBodyError) setServerBodyError(null);
        }}
        rows={3}
        error={bodyError}
        disabled={isPending}
        autoFocus
      />
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          disabled={isPending}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => {
            void handleSave();
          }}
          loading={isPending}
          disabled={isPending || isEmpty || isUnchanged || isOverLimit}
        >
          Save
        </Button>
      </div>
    </div>
  );
}
