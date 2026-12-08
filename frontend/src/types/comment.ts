export interface CommentAuthor {
  id: string;
  email: string;
  fullName: string;
  globalRole: string;
}

export interface CommentDTO {
  id: string;
  taskId: string;
  authorId: string;
  author: CommentAuthor;
  body: string;
  mentions: string[];
  editableUntil: string;
  createdAt: string;
  updatedAt: string | null;
}

export interface CreateCommentRequest {
  body: string;
  mentions?: string[];
}

export interface UpdateCommentRequest {
  body: string;
}

export interface CommentListParams {
  page?: number;
  limit?: number;
  sort?: 'createdAt' | 'updatedAt';
  order?: 'asc' | 'desc';
}

export interface CommentListResponse {
  data: CommentDTO[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
