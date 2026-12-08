import { api } from '@/lib/axios';
import type {
  CommentDTO,
  CommentListParams,
  CommentListResponse,
  CreateCommentRequest,
  UpdateCommentRequest,
} from '@/types/comment';

/**
 * GET /api/v1/tasks/:taskId/comments
 * Lists paginated comments for a task (any project member or Administrator).
 */
export async function listComments(
  taskId: string,
  params?: CommentListParams,
): Promise<CommentListResponse> {
  const result = await api.getWithMeta<CommentDTO[]>(`/tasks/${taskId}/comments`, { params });

  return {
    data: result.data,
    meta: result.meta ?? {
      page: params?.page ?? 1,
      limit: params?.limit ?? 20,
      total: result.data.length,
      totalPages: 1,
    },
  };
}

/**
 * POST /api/v1/tasks/:taskId/comments
 * Creates a new comment on a task (Manager or Contributor project role).
 */
export async function createComment(
  taskId: string,
  body: CreateCommentRequest,
): Promise<CommentDTO> {
  const payload: CreateCommentRequest = {
    body: body.body,
    ...(body.mentions && body.mentions.length > 0 ? { mentions: body.mentions } : {}),
  };

  return api.post<CommentDTO, CreateCommentRequest>(`/tasks/${taskId}/comments`, payload);
}

/**
 * PATCH /api/v1/tasks/:taskId/comments/:commentId
 * Edits own comment within the 15-minute window (author-only).
 */
export async function updateComment(
  taskId: string,
  commentId: string,
  body: UpdateCommentRequest,
): Promise<CommentDTO> {
  return api.patch<CommentDTO, UpdateCommentRequest>(
    `/tasks/${taskId}/comments/${commentId}`,
    body,
  );
}

/**
 * DELETE /api/v1/tasks/:taskId/comments/:commentId
 * Permanently deletes a comment (Author OR project Manager OR global Administrator).
 */
export async function deleteComment(taskId: string, commentId: string): Promise<void> {
  await api.delete<null>(`/tasks/${taskId}/comments/${commentId}`);
}
