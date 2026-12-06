import * as React from 'react';
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  FolderOpen,
  KanbanSquare,
  ListChecks,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { KanbanBoard } from '@/components/kanban/KanbanBoard';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { useRightDrawer } from '@/components/layout/RightDrawer';
import { ProjectTabs } from '@/components/projects/ProjectTabs';
import { CreateTaskDialog } from '@/components/tasks/CreateTaskDialog';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { useAuth } from '@/hooks/useAuth';
import { useKanbanBoard } from '@/hooks/useKanban';
import { useProjectContext } from '@/hooks/useProjectContext';
import { projectKeys, useProjectMembers } from '@/hooks/useProjects';
import { can, type AuthzContext } from '@/lib/permissions';
import { ApiClientError } from '@/types/api';

function KanbanPageSkeleton() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Loading Kanban board"
    >
      <div className="space-y-3">
        <SkeletonLine width="w-32" height="h-4" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <SkeletonLine width="w-32" height="h-8" />
            <SkeletonLine width="w-56" height="h-4" />
          </div>
          <div className="flex items-center gap-2.5">
            <SkeletonLine width="w-28" height="h-10" />
            <SkeletonLine width="w-32" height="h-10" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, colIdx) => (
          <div
            key={colIdx}
            className="space-y-3 rounded-card border border-border bg-surface/70 p-3"
          >
            <div className="flex items-center justify-between px-1">
              <SkeletonLine width="w-24" height="h-5" />
              <SkeletonLine width="w-8" height="h-5" />
            </div>
            <div className="space-y-2.5">
              {Array.from({ length: 5 }, (_, cardIdx) => (
                <div
                  key={cardIdx}
                  className="h-24 w-full animate-pulse rounded-lg bg-border/60"
                  aria-hidden="true"
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function KanbanPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { open: openDrawer } = useRightDrawer();
  const { user } = useAuth();

  const {
    project,
    myRole,
    isLoading: isLoadingContext,
    isError: isContextError,
    error: contextError,
  } = useProjectContext(projectId);

  const membersQuery = useProjectMembers(projectId, {
    enabled: Boolean(projectId) && Boolean(project),
  });

  const boardQuery = useKanbanBoard(
    projectId,
    { perColumnLimit: 100, includeDone: true },
    { enabled: Boolean(projectId) && Boolean(project) },
  );

  const [createOpen, setCreateOpen] = React.useState(false);

  const focusTaskId = searchParams.get('focus') || undefined;
  const focusSection = searchParams.get('section') || undefined;
  const openedFocusRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!focusTaskId || !project || !projectId) return;
    if (openedFocusRef.current === focusTaskId) return;
    openedFocusRef.current = focusTaskId;

    const matchedTitle = boardQuery.data?.columns
      .flatMap((c) => c.cards)
      .find((c) => c.id === focusTaskId)?.title;

    openDrawer(
      focusTaskId,
      <TaskDetailDrawer
        key={focusTaskId}
        taskId={focusTaskId}
        projectId={projectId}
        initialSection={focusSection}
      />,
      matchedTitle ?? 'Task Details',
    );
  }, [focusTaskId, focusSection, project, projectId, boardQuery.data, openDrawer]);

  const breadcrumbItems = React.useMemo(
    () =>
      project && projectId
        ? [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: project.title, to: `/projects/${projectId}` },
            { label: 'Board' },
          ]
        : [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: 'Board' },
          ],
    [project, projectId],
  );
  useSetBreadcrumbs(breadcrumbItems);

  if (isLoadingContext && !project) {
    return <KanbanPageSkeleton />;
  }

  if (isContextError || !project || !projectId) {
    const apiError =
      contextError instanceof ApiClientError ? contextError : null;
    const isForbidden = apiError?.status === 403;
    const isNotFound =
      !project &&
      (!apiError ||
        apiError.code === 'PROJECT_NOT_FOUND' ||
        apiError.status === 404);

    if (isForbidden) {
      return (
        <div className="space-y-6">
          <Link
            to="/projects"
            className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Projects</span>
          </Link>

          <Card padding="none">
            <EmptyState
              icon={ShieldAlert}
              title="You don't have access to this project"
              description="You must be a member of this project to view its board."
              action={
                <Link
                  to="/projects"
                  className="inline-flex h-10 items-center justify-center rounded-button border border-border bg-white px-4 text-sm font-semibold text-text transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  Back to Projects
                </Link>
              }
            />
          </Card>
        </div>
      );
    }

    if (isNotFound) {
      return (
        <div className="space-y-6">
          <Link
            to="/projects"
            className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Projects</span>
          </Link>

          <Card padding="none">
            <EmptyState
              icon={FolderOpen}
              title="Project not found"
              description="It may have been deleted or you don't have access."
              action={
                <Link
                  to="/projects"
                  className="inline-flex h-10 items-center justify-center rounded-button border border-border bg-white px-4 text-sm font-semibold text-text transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  Back to Projects
                </Link>
              }
            />
          </Card>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        <Link
          to="/projects"
          className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Projects</span>
        </Link>

        <Card padding="md" className="border-danger/30 bg-danger/5">
          <div
            role="alert"
            className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5 text-sm text-danger">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>Couldn&apos;t load project board.</span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (projectId) {
                  void queryClient.invalidateQueries({
                    queryKey: projectKeys.detail(projectId),
                  });
                }
              }}
            >
              Retry
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const authCtx: AuthzContext | null = user
    ? { globalRole: user.globalRole, projectRole: myRole }
    : null;
  const canCreateTask = can(authCtx, 'create:task');
  const canChangeStatus = can(authCtx, 'change:task-status');
  const isArchived = project.status === 'Archived';

  const board = boardQuery.data;
  const showInitialBoardSkeleton = boardQuery.isLoading && !board;
  const isBoardEmpty =
    board !== undefined &&
    board.totalTaskCount === 0 &&
    board.columns.every((c) => c.cards.length === 0);

  const taskCountLabel =
    board === undefined
      ? 'Loading...'
      : `${board.totalTaskCount} ${board.totalTaskCount === 1 ? 'task' : 'tasks'}`;

  const handleCardClick = (taskId: string) => {
    const matchedTitle = board?.columns
      .flatMap((c) => c.cards)
      .find((c) => c.id === taskId)?.title;

    openDrawer(
      taskId,
      <TaskDetailDrawer key={taskId} taskId={taskId} projectId={projectId} />,
      matchedTitle ?? 'Task Details',
    );
  };

  const handleBlockedClick = (taskId: string) => {
    const matchedTitle = board?.columns
      .flatMap((c) => c.cards)
      .find((c) => c.id === taskId)?.title;

    openDrawer(
      taskId,
      <TaskDetailDrawer
        key={`${taskId}:dependencies`}
        taskId={taskId}
        projectId={projectId}
        initialSection="dependencies"
      />,
      matchedTitle ?? 'Task Details',
    );
  };

  return (
    <div className="space-y-6">
      {isArchived && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-card border border-warning/30 bg-warning/10 px-4 py-3 text-sm font-medium text-warning"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            This project is archived. Tasks cannot be created or moved.
          </span>
        </div>
      )}

      <div>
        <Link
          to={`/projects/${projectId}`}
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to {project.title}</span>
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-text">
              Board
            </h1>
            <p className="truncate text-sm text-muted tabular-nums">
              {project.title} &middot; {taskCountLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="md"
              leftIcon={<ListChecks className="h-4 w-4" />}
              onClick={() => navigate(`/projects/${projectId}/tasks`)}
            >
              List view
            </Button>

            {canCreateTask && !isArchived && (
              <Button
                type="button"
                variant="primary"
                size="md"
                leftIcon={<Plus className="h-4 w-4" />}
                onClick={() => setCreateOpen(true)}
              >
                Create task
              </Button>
            )}
          </div>
        </div>
      </div>

      <ProjectTabs />

      {showInitialBoardSkeleton ? (
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
          aria-busy="true"
          aria-label="Loading Kanban columns"
        >
          {Array.from({ length: 3 }, (_, colIdx) => (
            <div
              key={colIdx}
              className="space-y-3 rounded-card border border-border bg-surface/70 p-3"
            >
              <div className="flex items-center justify-between px-1">
                <SkeletonLine width="w-24" height="h-5" />
                <SkeletonLine width="w-8" height="h-5" />
              </div>
              <div className="space-y-2.5">
                {Array.from({ length: 5 }, (_, cardIdx) => (
                  <div
                    key={cardIdx}
                    className="h-24 w-full animate-pulse rounded-lg bg-border/60"
                    aria-hidden="true"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : boardQuery.isError || !board ? (
        <Card padding="md" className="border-danger/30 bg-danger/5">
          <div
            role="alert"
            className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5 text-sm text-danger">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>
                {boardQuery.error instanceof Error
                  ? boardQuery.error.message
                  : 'Failed to load Kanban board'}
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void queryClient.invalidateQueries({
                  queryKey: projectKeys.kanban(projectId),
                });
              }}
            >
              Retry
            </Button>
          </div>
        </Card>
      ) : isBoardEmpty ? (
        <Card padding="none">
          <EmptyState
            icon={KanbanSquare}
            title="No tasks on this board yet."
            description={
              canCreateTask && !isArchived
                ? 'Create your first task to see it appear here.'
                : 'No tasks have been created for this project yet.'
            }
            action={
              canCreateTask && !isArchived ? (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  leftIcon={<Plus className="h-4 w-4" />}
                  onClick={() => setCreateOpen(true)}
                >
                  Create task
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <KanbanBoard
          board={board}
          projectId={projectId}
          members={membersQuery.data}
          canMove={canChangeStatus && !isArchived}
          onCardClick={handleCardClick}
          onBlockedClick={handleBlockedClick}
        />
      )}

      {canCreateTask && !isArchived && (
        <CreateTaskDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          projectId={projectId}
        />
      )}
    </div>
  );
}
