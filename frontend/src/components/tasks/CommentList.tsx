import * as React from 'react';
import { AlertCircle } from 'lucide-react';
import { CommentItem } from '@/components/tasks/CommentItem';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SkeletonCircle, SkeletonLine } from '@/components/ui/Skeleton';
import { useDeleteComment } from '@/hooks/useComments';
import type { ProjectRole } from '@/lib/permissions';
import { ApiClientError, type GlobalRole } from '@/types/api';
import type { CommentDTO } from '@/types/comment';

export interface CommentListProps {
  comments: CommentDTO[];
  isLoading: boolean;
  isFetchingMore?: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  taskId: string;
  isArchived?: boolean;
  currentUserId: string;
  currentUserRole: {
    globalRole: GlobalRole;
    projectRole: ProjectRole | null;
  };
  onCommentChanged: () => void;
}

function CommentListSkeleton() {
  return (
    <div className="divide-y divide-border" aria-busy="true" aria-label="Loading comments">
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="flex gap-3 py-3">
          <SkeletonCircle size="md" className="mt-0.5" />
          <div className="flex-1 space-y-2">
            <SkeletonLine width="w-32" height="h-3.5" />
            <SkeletonLine width="w-full" height="h-4" />
            <SkeletonLine width="w-3/4" height="h-4" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CommentList({
  comments,
  isLoading,
  isFetchingMore = false,
  isError,
  error,
  onRetry,
  taskId,
  isArchived = false,
  currentUserId,
  currentUserRole,
  onCommentChanged,
}: CommentListProps) {
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(() => Date.now());

  const deleteCommentMutation = useDeleteComment(taskId);

  React.useEffect(() => {
    setEditingCommentId(null);
    setDeleteTargetId(null);
  }, [taskId]);

  const hasActiveEditWindow = React.useMemo(
    () =>
      !isArchived &&
      comments.some(
        (c) => c.authorId === currentUserId && new Date(c.editableUntil).getTime() > now,
      ),
    [comments, currentUserId, isArchived, now],
  );

  React.useEffect(() => {
    if (!hasActiveEditWindow) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasActiveEditWindow]);

  if (isLoading) {
    return <CommentListSkeleton />;
  }

  if (isError) {
    const detail =
      error instanceof Error && error.message
        ? `Couldn't load comments. ${error.message}`
        : "Couldn't load comments.";

    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-input border border-danger/30 bg-danger/5 p-3 text-sm text-danger sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{detail}</span>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  }

  if (comments.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-muted">
        No comments yet. Start the conversation.
      </p>
    );
  }

  const isAdmin = currentUserRole.globalRole === 'Administrator';
  const isProjectManager = currentUserRole.projectRole === 'Manager';
  const isContributorOrAbove =
    isAdmin ||
    currentUserRole.projectRole === 'Manager' ||
    currentUserRole.projectRole === 'Contributor';

  const handleConfirmDelete = async () => {
    if (!deleteTargetId || deleteCommentMutation.isPending) return;
    const targetId = deleteTargetId;

    try {
      await deleteCommentMutation.mutateAsync({ commentId: targetId });
      if (editingCommentId === targetId) {
        setEditingCommentId(null);
      }
      setDeleteTargetId(null);
      onCommentChanged();
    } catch (err: unknown) {
      if (err instanceof ApiClientError && (err.status === 403 || err.status === 404)) {
        setDeleteTargetId(null);
      }
      // Keep ConfirmDialog open on 5xx / network errors so the user can retry
    }
  };

  return (
    <div>
      <div>
        {comments.map((comment) => {
          const currentUserIsAuthor = comment.authorId === currentUserId;
          const isWithinWindow = new Date(comment.editableUntil).getTime() > now;
          const canEdit =
            !isArchived && isContributorOrAbove && currentUserIsAuthor && isWithinWindow;
          const canDelete =
            !isArchived &&
            isContributorOrAbove &&
            (currentUserIsAuthor || isProjectManager || isAdmin);

          return (
            <CommentItem
              key={comment.id}
              comment={comment}
              taskId={taskId}
              currentUserIsAuthor={currentUserIsAuthor}
              canEdit={canEdit}
              canDelete={canDelete}
              isArchived={isArchived}
              isEditing={editingCommentId === comment.id}
              onEditStart={() => setEditingCommentId(comment.id)}
              onEditCancel={() => setEditingCommentId(null)}
              onEditSuccess={() => {
                setEditingCommentId(null);
                onCommentChanged();
              }}
              onDeleteClick={() => setDeleteTargetId(comment.id)}
            />
          );
        })}
      </div>

      {isFetchingMore && (
        <p className="py-2 text-center text-xs text-muted" role="status">
          Loading more…
        </p>
      )}

      <ConfirmDialog
        open={deleteTargetId !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleteCommentMutation.isPending) {
            setDeleteTargetId(null);
          }
        }}
        title="Delete comment?"
        description="This action cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="destructive"
        loading={deleteCommentMutation.isPending}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
