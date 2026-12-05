/**
 * @file src/modules/kanban/index.ts
 * @description Public surface of the Kanban module.
 *
 * Cross-module imports MUST go through this barrel to keep coupling
 * explicit and testable.
 */

export { kanbanRouter } from "./kanban.routes.js";
export { kanbanService } from "./kanban.service.js";
export { kanbanController } from "./kanban.controller.js";
export {
  KANBAN_STATUS_ORDER,
  KANBAN_STATUS_LABELS,
} from "./kanban.mapper.js";
export {
  kanbanProjectParamSchema,
  kanbanBoardQuerySchema,
} from "./kanban.validation.js";
export type {
  KanbanProjectParam,
  KanbanBoardQueryInput,
} from "./kanban.validation.js";
export type {
  KanbanCardDTO,
  KanbanColumnDTO,
  KanbanBoardDTO,
  KanbanBoardQuery,
  KanbanBoardQueryParsed,
  TaskStatus,
  Priority,
} from "./kanban.types.js";
