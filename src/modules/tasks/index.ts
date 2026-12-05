/**
 * @file src/modules/tasks/index.ts
 * @description Public barrel for the Tasks module.
 *
 * NON-NEGOTIABLE RULE: cross-module imports must go through this file.
 *
 * CYCLE SAFETY: exporting `tasksRouter` here is safe — `tasks.routes.ts`
 * imports `authenticate` from `core/middleware`, and `authenticate.ts`
 * imports from `modules/auth/index.js` (which, after Chunk 3E.1-R2, no
 * longer exports `authRouter`). No cycle back into the tasks module.
 */

// Router — for mounting in src/routes/v1.ts
export { tasksRouter } from './tasks.routes.js';

// Service — for future cross-module use (e.g., Phase 6 analytics)
export { tasksService } from './tasks.service.js';

// Controller — for tests / diagnostics (rarely used externally)
export { tasksController } from './tasks.controller.js';

// Repository — for future cross-module read paths (e.g., Phase 6 analytics
// may query task-level aggregates directly)
export { tasksRepository, tasksTx } from './tasks.repository.js';

// Middleware — for diagnostic / test reuse
export { resolveTaskProject } from './middleware/resolveTaskProject.js';

// Types — public DTO and enums
export type {
  TaskDTO,
  TaskStatus,
  Priority,
  Subtask,
  ListTasksFilters,
  ServiceContext,
} from './tasks.types.js';

// Validation — for cross-module schema reuse if needed
export {
  taskIdParamSchema,
  projectIdParamSchema,
  taskAssigneeParamSchema,
  createTaskRequestSchema,
  updateTaskRequestSchema,
  updateTaskStatusRequestSchema,
  listTasksQuerySchema,
  assignTaskRequestSchema,
  addSubtaskRequestSchema,
  updateSubtaskRequestSchema,
} from './tasks.validation.js';

// Dependencies
export { dependenciesRouter } from './dependencies/dependency.routes.js';
export { dependencyController } from './dependencies/dependency.controller.js';
export { dependencyService } from './dependencies/dependency.service.js';
export type {
  DependencyDTO,
  DependencyListDTO,
  DependencyTaskRef,
  AddDependencyInput,
} from './dependencies/dependency.types.js';
