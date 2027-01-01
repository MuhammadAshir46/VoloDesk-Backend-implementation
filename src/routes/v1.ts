import { Router } from 'express';
import { healthRouter } from './health.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { usersRouter } from '@/modules/users/index.js';
import { teamsRouter } from '../modules/teams/index.js';
import { projectsRouter } from '../modules/projects/index.js';
import { tasksRouter } from '../modules/tasks/index.js';
import { kanbanRouter } from '../modules/kanban/index.js';
import { commentsRouter } from '../modules/comments/index.js';
import { notificationsRouter } from '../modules/notifications/notifications.routes.js';
import { attachmentsRouter } from '../modules/attachments/index.js';
import { analyticsRouter } from '../modules/analytics/index.js';
import { auditRouter } from '../modules/audit/index.js';
import { risksRouter } from '../modules/risks/index.js';
import { apiRateLimit } from '../core/middleware/rateLimit.js';

export const v1Router = Router();

// Mount health checks explicitly at /health (exempt from global rate limit)
v1Router.use('/health', healthRouter);

// Global API v1 rate limiter (DEC-813 / FR-API-10 / NFR-SEC-08)
v1Router.use(apiRateLimit);

// Authentication & session routes
v1Router.use('/auth', authRouter);

// User administration & directory routes
v1Router.use('/users', usersRouter);

// Teams routes
v1Router.use('/teams', teamsRouter);

// Projects routes
v1Router.use('/projects', projectsRouter);

// Phase 9: Attachments (must be BEFORE tasksRouter to intercept
// /tasks/:taskId/attachments before tasksRouter's /tasks/:taskId handlers)
v1Router.use(attachmentsRouter);

// Tasks routes (mounted at root — serves both /projects/:projectId/tasks
// and /tasks/:taskId)
v1Router.use(tasksRouter);

// Kanban board route (mounted at root — serves /projects/:projectId/kanban)
v1Router.use(kanbanRouter);

// Module routers will be mounted here in subsequent phases:
// Phase 2: /auth, /users
// Phase 3: /teams
// Phase 4: /projects
// Phase 5: /tasks
// Phase 6: /kanban, /dependencies
v1Router.use('/tasks/:taskId/comments', commentsRouter);
// Phase 7: /comments
// Phase 8: /notifications
v1Router.use('/notifications', notificationsRouter);
// Phase 9: /attachments
v1Router.use('/analytics', analyticsRouter);
// Phase 11: /audit
v1Router.use('/audit', auditRouter);
// Phase 12: /risks
v1Router.use('/risks', risksRouter);
