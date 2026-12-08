import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CommentComposer } from '@/components/tasks/CommentComposer';
import { CommentList } from '@/components/tasks/CommentList';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/hooks/useAuth';
import { useComments } from '@/hooks/useComments';
import { useProjectContext } from '@/hooks/useProjectContext';
import { taskKeys } from '@/hooks/useTasks';
import { can } from '@/lib/permissions';
import type { CommentDTO, CommentListResponse } from '@/types/comment';

export interface CommentSectionProps {
  taskId: string;
  projectId: string;
  isArchived: boolean;
}

export function CommentSection({ taskId, projectId, isArchived }: CommentSectionProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { myRole } = useProjectContext(projectId);

  const [page, setPage] = React.useState(1);
  const [pagesByNumber, setPagesByNumber] = React.useState<Record<number, CommentDTO[]>>({});

  React.useEffect(() => {
    setPage(1);
    setPagesByNumber({});
  }, [taskId]);

  const commentsQuery = useComments(taskId, { page });

  React.useEffect(() => {
    const response = commentsQuery.data;
    if (!response) return;
    const responsePage = response.meta.page;
    setPagesByNumber((prev) => ({
      ...prev,
      [responsePage]: response.data,
    }));
  }, [commentsQuery.data]);

  // Keep loaded pages synchronized with optimistic updates/rollbacks/invalidations
  React.useEffect(() => {
    const prefix = taskKeys.comments(taskId);
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated') return;
      const key = event.query.queryKey;
      if (
        key.length >= 4 &&
        key[0] === prefix[0] &&
        key[1] === prefix[1] &&
        key[2] === prefix[2] &&
        key[3] === prefix[3]
      ) {
        const next: Record<number, CommentDTO[]> = {};
        for (let p = 1; p <= page; p += 1) {
          const cached = queryClient.getQueryData<CommentListResponse>([...prefix, { page: p }]);
          if (cached) {
            next[p] = cached.data;
          }
        }
        if (Object.keys(next).length > 0) {
          setPagesByNumber((prev) => ({ ...prev, ...next }));
        }
      }
    });

    return unsubscribe;
  }, [page, queryClient, taskId]);

  const comments = React.useMemo(() => {
    const merged: CommentDTO[] = [];
    const seenIds = new Set<string>();

    for (let p = 1; p <= page; p += 1) {
      const pageRows = pagesByNumber[p];
      if (!pageRows) continue;
      for (const item of pageRows) {
        if (item.taskId !== taskId || seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        merged.push(item);
      }
    }

    if (merged.length === 0 && commentsQuery.data) {
      return commentsQuery.data.data.filter((item) => item.taskId === taskId);
    }

    return merged;
  }, [pagesByNumber, page, taskId, commentsQuery.data]);

  const canCreateComment =
    can(
      user ? { globalRole: user.globalRole, projectRole: myRole ?? null } : null,
      'create:comment',
    ) && !isArchived;

  const handleRetry = React.useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: taskKeys.comments(taskId),
    });
  }, [queryClient, taskId]);

  const handleCommentCreated = () => {
    if (page !== 1) {
      setPage(1);
      setPagesByNumber({});
    }
  };

  const meta = commentsQuery.data?.meta;
  const hasMore = Boolean(meta && page < meta.totalPages);
  const isInitialLoading = commentsQuery.isLoading && !commentsQuery.data;
  const isFetchingMore = commentsQuery.isFetching && Boolean(commentsQuery.data) && page > 1;

  return (
    <div className="space-y-4">
      <CommentList
        comments={comments}
        isLoading={isInitialLoading}
        isFetchingMore={isFetchingMore}
        isError={commentsQuery.isError && !commentsQuery.data}
        error={commentsQuery.error}
        onRetry={handleRetry}
        taskId={taskId}
        isArchived={isArchived}
        currentUserId={user?.id ?? ''}
        currentUserRole={{
          globalRole: user?.globalRole ?? 'Viewer',
          projectRole: myRole ?? null,
        }}
        onCommentChanged={handleRetry}
      />

      {hasMore && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setPage((prev) => prev + 1)}
            disabled={commentsQuery.isFetching}
          >
            Load more
          </Button>
        </div>
      )}

      {canCreateComment ? (
        <CommentComposer
          taskId={taskId}
          projectId={projectId}
          disabled={isArchived}
          onCommentCreated={handleCommentCreated}
        />
      ) : (
        <p className="text-xs text-muted">
          {isArchived
            ? 'This project is archived. Cannot post comments.'
            : 'Only project contributors can comment.'}
        </p>
      )}
    </div>
  );
}
