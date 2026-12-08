// Phase 7 socket handlers will invalidate:
//   taskKeys.comments(taskId)  — for comment.created,
//                                comment.updated,
//                                comment.deleted
//   taskKeys.detail(taskId)    — if task exposes
//                                comment count
// Room: project:{projectId}
// Payloads (from shared/socket.contract.ts):
//   comment.created  { commentId, taskId, body }
//   comment.updated  { commentId, taskId, body,
//                      updatedAt }
//   comment.deleted  { commentId, taskId }
// DO NOT wire Socket.IO in 6.1-A / 6.1-B.
//
// 6.1-B adds mutations:
//   updateComment → invalidates taskKeys.comments(taskId)
//                    Phase 7: comment.updated event ALSO
//                    invalidates taskKeys.comments(taskId)
//                    (dedupe via TanStack Query)
//   deleteComment → invalidates taskKeys.comments(taskId)
//                    Phase 7: comment.deleted event ALSO
//                    invalidates taskKeys.comments(taskId)

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import { createComment, deleteComment, listComments, updateComment } from '@/api/comments';
import { taskKeys } from '@/hooks/useTasks';
import { ApiClientError } from '@/types/api';
import type {
  CommentDTO,
  CommentListParams,
  CommentListResponse,
  CreateCommentRequest,
  UpdateCommentRequest,
} from '@/types/comment';

function hasBodyFieldError(details: unknown): boolean {
  if (!details) return false;
  if (Array.isArray(details)) {
    return details.some(
      (item) =>
        typeof item === 'object' && item !== null && (item as { field?: unknown }).field === 'body',
    );
  }
  if (typeof details === 'object') {
    const fieldErrors = (details as { fieldErrors?: unknown }).fieldErrors;
    if (typeof fieldErrors === 'object' && fieldErrors !== null) {
      const bodyErrors = (fieldErrors as { body?: unknown }).body;
      return Array.isArray(bodyErrors) && bodyErrors.length > 0;
    }
  }
  return false;
}

/**
 * GET /api/v1/tasks/:taskId/comments — paginated comment list.
 */
export function useComments(
  taskId: string | undefined,
  params?: CommentListParams,
  options?: { enabled?: boolean },
): UseQueryResult<CommentListResponse, unknown> {
  return useQuery({
    queryKey: [...taskKeys.comments(taskId ?? ''), params ?? {}] as const,
    queryFn: () => listComments(taskId!, params),
    enabled: Boolean(taskId) && (options?.enabled ?? true),
    staleTime: 30_000,
    retry: 1,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  });
}

export interface UseCreateCommentOptions {
  onMentionValidationError?: (code: string, details: unknown) => void;
  onSuccess?: (comment: CommentDTO) => void;
}

/**
 * POST /api/v1/tasks/:taskId/comments — create a comment with optional mentions.
 */
export function useCreateComment(
  taskId: string,
  options?: UseCreateCommentOptions,
): UseMutationResult<CommentDTO, unknown, CreateCommentRequest> {
  const queryClient = useQueryClient();

  return useMutation<CommentDTO, unknown, CreateCommentRequest>({
    mutationFn: (body) => createComment(taskId, body),
    onSuccess: async (created) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: taskKeys.comments(taskId),
        }),
        queryClient.invalidateQueries({
          queryKey: taskKeys.detail(taskId),
        }),
      ]);
      toast.success('Comment posted');
      options?.onSuccess?.(created);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        if (err.status === 403) {
          if (err.code === 'COMMENT_EDIT_WINDOW_EXPIRED') {
            return;
          }
          if (err.code === 'COMMENT_NOT_AUTHOR') {
            return;
          }
        }

        if (err.handledByInterceptor) {
          return;
        }

        if (err.status === 409 && err.code === 'PROJECT_ARCHIVED') {
          toast.error('This project is archived. Cannot post comments.');
          return;
        }

        if (err.status === 422) {
          if (err.code === 'MENTION_INVALID_USER') {
            toast.error("Some mentioned users don't exist or are inactive.");
            options?.onMentionValidationError?.(err.code, err.details);
            return;
          }
          if (err.code === 'MENTION_NOT_PROJECT_MEMBER') {
            toast.error("Some mentioned users aren't members of this project.");
            options?.onMentionValidationError?.(err.code, err.details);
            return;
          }
          if (hasBodyFieldError(err.details)) {
            return;
          }
          toast.error(err.message || 'Validation failed.');
          return;
        }

        toast.error(err.message || 'Failed to post comment.');
        return;
      }

      toast.error(err instanceof Error ? err.message : 'Failed to post comment.');
    },
  });
}

export interface OptimisticCommentsContext {
  prevPages: Array<[readonly unknown[], CommentListResponse | undefined]>;
}

export interface UpdateCommentVariables {
  commentId: string;
  body: UpdateCommentRequest;
}

/**
 * PATCH /api/v1/tasks/:taskId/comments/:commentId — optimistic edit with rollback.
 */
export function useUpdateComment(
  taskId: string,
): UseMutationResult<CommentDTO, unknown, UpdateCommentVariables, OptimisticCommentsContext> {
  const queryClient = useQueryClient();

  return useMutation<CommentDTO, unknown, UpdateCommentVariables, OptimisticCommentsContext>({
    mutationFn: ({ commentId, body }) => updateComment(taskId, commentId, body),
    onMutate: async ({ commentId, body }) => {
      const commentsPrefix = taskKeys.comments(taskId);
      await queryClient.cancelQueries({ queryKey: commentsPrefix });

      const prevPages = queryClient.getQueriesData<CommentListResponse>({
        queryKey: commentsPrefix,
      });

      const nowIso = new Date().toISOString();
      for (const [key, entry] of prevPages) {
        if (!entry) continue;
        queryClient.setQueryData<CommentListResponse>(key, {
          ...entry,
          data: entry.data.map((item) =>
            item.id === commentId ? { ...item, body: body.body, updatedAt: nowIso } : item,
          ),
        });
      }

      return { prevPages };
    },
    onSuccess: () => {
      toast.success('Comment updated');
    },
    onError: (err, _variables, context) => {
      if (context?.prevPages) {
        for (const [key, entry] of context.prevPages) {
          queryClient.setQueryData(key, entry);
        }
      }

      if (err instanceof ApiClientError) {
        if (err.status === 403 && err.code === 'COMMENT_EDIT_WINDOW_EXPIRED') {
          toast.error('The 15-minute edit window has expired.');
          return;
        }
        if (err.status === 403 && err.code === 'COMMENT_NOT_AUTHOR') {
          toast.error('You can only edit your own comments.');
          return;
        }
        if (err.status === 404 && err.code === 'COMMENT_NOT_FOUND') {
          toast.error('This comment no longer exists.');
          return;
        }
        if (err.handledByInterceptor) {
          return;
        }
        if (err.status === 409 && err.code === 'PROJECT_ARCHIVED') {
          toast.error('This project is archived. Cannot edit comments.');
          return;
        }
        if (err.status === 422) {
          if (hasBodyFieldError(err.details)) {
            return;
          }
          toast.error(err.message || 'Validation failed.');
          return;
        }
        toast.error(err.message || 'Failed to update comment.');
        return;
      }

      toast.error(err instanceof Error ? err.message : 'Failed to update comment.');
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: taskKeys.comments(taskId),
      });
    },
  });
}

export interface DeleteCommentVariables {
  commentId: string;
}

/**
 * DELETE /api/v1/tasks/:taskId/comments/:commentId — optimistic delete with rollback.
 */
export function useDeleteComment(
  taskId: string,
): UseMutationResult<void, unknown, DeleteCommentVariables, OptimisticCommentsContext> {
  const queryClient = useQueryClient();

  return useMutation<void, unknown, DeleteCommentVariables, OptimisticCommentsContext>({
    mutationFn: ({ commentId }) => deleteComment(taskId, commentId),
    onMutate: async ({ commentId }) => {
      const commentsPrefix = taskKeys.comments(taskId);
      await queryClient.cancelQueries({ queryKey: commentsPrefix });

      const prevPages = queryClient.getQueriesData<CommentListResponse>({
        queryKey: commentsPrefix,
      });

      for (const [key, entry] of prevPages) {
        if (!entry) continue;
        const nextRows = entry.data.filter((item) => item.id !== commentId);
        const removedCount = entry.data.length - nextRows.length;
        if (removedCount > 0) {
          queryClient.setQueryData<CommentListResponse>(key, {
            data: nextRows,
            meta: {
              ...entry.meta,
              total: Math.max(0, entry.meta.total - removedCount),
            },
          });
        }
      }

      return { prevPages };
    },
    onSuccess: () => {
      toast.success('Comment deleted');
    },
    onError: (err, _variables, context) => {
      const isNotFound =
        err instanceof ApiClientError && err.status === 404 && err.code === 'COMMENT_NOT_FOUND';

      if (!isNotFound && context?.prevPages) {
        for (const [key, entry] of context.prevPages) {
          queryClient.setQueryData(key, entry);
        }
      }

      if (err instanceof ApiClientError) {
        if (err.status === 403 && err.code === 'COMMENT_NOT_AUTHOR') {
          toast.error("You don't have permission to delete this comment.");
          return;
        }
        if (isNotFound) {
          return;
        }
        if (err.handledByInterceptor) {
          return;
        }
        if (err.status === 409 && err.code === 'PROJECT_ARCHIVED') {
          toast.error('This project is archived. Cannot delete comments.');
          return;
        }
        toast.error(err.message || 'Failed to delete comment.');
        return;
      }

      toast.error(err instanceof Error ? err.message : 'Failed to delete comment.');
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: taskKeys.comments(taskId),
        }),
        queryClient.invalidateQueries({
          queryKey: taskKeys.detail(taskId),
        }),
      ]);
    },
  });
}
