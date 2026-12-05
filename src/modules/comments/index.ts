/**
 * @file src/modules/comments/index.ts
 * @description Public barrel for the Comments module (Phase 7C).
 *
 * Exposes router, service, controller, types, constants, and validation schemas
 * for downstream chunks and cross-module consumers (e.g., Phase 8 notifications).
 * Internal repository and mapper helpers remain module-private.
 */

export { commentsRouter } from "./comments.routes.js";

export {
  createComment,
  deleteComment,
  getComment,
  listComments,
  updateComment,
  commentsService,
} from "./comments.service.js";

export { commentsController } from "./comments.controller.js";

export type {
  CommentAuthorDTO,
  CommentDTO,
  CommentListDTO,
  CommentAuthority,
  CommentNotificationHook,
  CommentNotificationHookInput,
  CreateCommentInput,
  UpdateCommentInput,
  ListCommentsQuery,
} from "./comments.types.js";

export { COMMENT_EDIT_WINDOW_MS } from "./comments.types.js";

export {
  createCommentSchema,
  updateCommentSchema,
  listCommentsQuerySchema,
  commentIdParamSchema,
  taskIdParamSchema,
} from "./comments.validation.js";
