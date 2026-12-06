import * as React from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  FolderOpen,
  ListChecks,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { useRightDrawer } from '@/components/layout/RightDrawer';
import { ProjectTabs } from '@/components/projects/ProjectTabs';
import { CreateTaskDialog } from '@/components/tasks/CreateTaskDialog';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import {
  TaskFilterBar,
  type TaskFilterValues,
} from '@/components/tasks/TaskFilterBar';
import { TaskRow } from '@/components/tasks/TaskRow';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { Tooltip } from '@/components/ui/Tooltip';
import { useAuth } from '@/hooks/useAuth';
import { useProjectContext } from '@/hooks/useProjectContext';
import { projectKeys, useProjectMembers } from '@/hooks/useProjects';
import { useProjectTasks } from '@/hooks/useProjectTasks';
import { can, type AuthzContext } from '@/lib/permissions';
import { ApiClientError, type Priority } from '@/types/api';
import type { TaskStatus } from '@/types/task';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const VALID_STATUSES: ReadonlySet<string> = new Set([
  'TODO',
  'IN_PROGRESS',
  'DONE',
]);

const VALID_PRIORITIES: ReadonlySet<string> = new Set([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);

function parseStatus(value: string | null): TaskStatus | undefined {
  if (value && VALID_STATUSES.has(value)) {
    return value as TaskStatus;
  }
  return undefined;
}

function parsePriority(value: string | null): Priority | undefined {
  if (value && VALID_PRIORITIES.has(value)) {
    return value as Priority;
  }
  return undefined;
}

function parsePage(value: string | null): number {
  if (!value) return 1;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

function parseLimit(value: string | null): number {
  if (!value) return DEFAULT_LIMIT;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, parsed);
}

function TaskListSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading tasks">
      <div className="space-y-3">
        <SkeletonLine width="w-32" height="h-4" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <SkeletonLine width="w-36" height="h-8" />
            <SkeletonLine width="w-56" height="h-4" />
          </div>
          <SkeletonLine width="w-32" height="h-10" />
        </div>
      </div>

      <Card padding="md" className="space-y-3">
        {Array.from({ length: 5 }, (_, idx) => (
          <div
            key={idx}
            className="h-12 w-full animate-pulse rounded-lg bg-border/60"
            aria-hidden="true"
          />
        ))}
      </Card>
    </div>
  );
}

export function TaskList() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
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

  const [createOpen, setCreateOpen] = React.useState(false);

  const filters: TaskFilterValues = React.useMemo(
    () => ({
      status: parseStatus(searchParams.get('status')),
      priority: parsePriority(searchParams.get('priority')),
      assigneeId: searchParams.get('assigneeId') || undefined,
    }),
    [searchParams],
  );

  const page = React.useMemo(
    () => parsePage(searchParams.get('page')),
    [searchParams],
  );
  const limit = React.useMemo(
    () => parseLimit(searchParams.get('limit')),
    [searchParams],
  );
  const focusTaskId = searchParams.get('focus') || undefined;

  const activeFilterCount =
    (filters.status ? 1 : 0) +
    (filters.priority ? 1 : 0) +
    (filters.assigneeId ? 1 : 0);

  const tasksQuery = useProjectTasks(
    projectId,
    {
      page,
      limit,
      status: filters.status,
      priority: filters.priority,
      assigneeId: filters.assigneeId,
    },
    { enabled: Boolean(projectId) && Boolean(project) },
  );

  const openedFocusRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!focusTaskId || !project || !projectId) return;
    if (openedFocusRef.current === focusTaskId) return;
    openedFocusRef.current = focusTaskId;

    const matched = tasksQuery.data?.data.find((t) => t.id === focusTaskId);
    openDrawer(
      focusTaskId,
      <TaskDetailDrawer taskId={focusTaskId} projectId={projectId} />,
      matched?.title ?? 'Task Details',
    );
  }, [focusTaskId, project, projectId, tasksQuery.data?.data, openDrawer]);

  const breadcrumbItems = React.useMemo(
    () =>
      project && projectId
        ? [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: project.title, to: `/projects/${projectId}` },
            { label: 'Tasks' },
          ]
        : [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: 'Tasks' },
          ],
    [project, projectId],
  );
  useSetBreadcrumbs(breadcrumbItems);

  const updateUrlState = React.useCallback(
    (nextFilters: TaskFilterValues, nextPage: number) => {
      const nextParams = new URLSearchParams();
      if (nextFilters.status) nextParams.set('status', nextFilters.status);
      if (nextFilters.priority) nextParams.set('priority', nextFilters.priority);
      if (nextFilters.assigneeId) {
        nextParams.set('assigneeId', nextFilters.assigneeId);
      }
      if (nextPage > 1) nextParams.set('page', String(nextPage));
      if (limit !== DEFAULT_LIMIT) nextParams.set('limit', String(limit));
      setSearchParams(nextParams);
    },
    [limit, setSearchParams],
  );

  const handleFiltersChange = (nextFilters: TaskFilterValues) => {
    updateUrlState(nextFilters, 1);
  };

  const handleClearFilters = () => {
    updateUrlState({}, 1);
  };

  const handlePageChange = (nextPage: number) => {
    updateUrlState(filters, nextPage);
  };

  if (isLoadingContext && !project) {
    return <TaskListSkeleton />;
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
              description="You must be a member of this project to view its tasks."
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
              <span>Couldn&apos;t load project tasks.</span>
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
  const isArchived = project.status === 'Archived';

  const tasks = tasksQuery.data?.data ?? [];
  const meta = tasksQuery.data?.meta;
  const members = membersQuery.data;
  const showInitialSkeleton = tasksQuery.isLoading && !tasksQuery.data;

  const taskCountLabel =
    meta === undefined
      ? 'Loading...'
      : `${meta.total} ${meta.total === 1 ? 'task' : 'tasks'}`;

  return (
    <div className="space-y-6">
      {isArchived && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-card border border-warning/30 bg-warning/10 px-4 py-3 text-sm font-medium text-warning"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            This project is archived. Tasks cannot be created or modified.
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
              Tasks
            </h1>
            <p className="truncate text-sm text-muted tabular-nums">
              {project.title} &middot; {taskCountLabel}
            </p>
          </div>

          {canCreateTask && (
            <div className="shrink-0">
              <Tooltip
                content="This project is archived."
                disabled={!isArchived}
              >
                <span className="inline-flex">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    disabled={isArchived}
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => setCreateOpen(true)}
                  >
                    Create task
                  </Button>
                </span>
              </Tooltip>
            </div>
          )}
        </div>
      </div>

      <ProjectTabs />

      <TaskFilterBar
        projectId={projectId}
        filters={filters}
        onChange={handleFiltersChange}
        onClearAll={handleClearFilters}
        activeFilterCount={activeFilterCount}
      />

      {showInitialSkeleton ? (
        <Card padding="md" className="space-y-3" aria-busy="true">
          {Array.from({ length: 5 }, (_, idx) => (
            <div
              key={idx}
              className="h-12 w-full animate-pulse rounded-lg bg-border/60"
              aria-hidden="true"
            />
          ))}
        </Card>
      ) : tasksQuery.isError ? (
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
                {tasksQuery.error instanceof Error
                  ? tasksQuery.error.message
                  : 'Failed to load tasks'}
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void tasksQuery.refetch()}
            >
              Retry
            </Button>
          </div>
        </Card>
      ) : tasks.length === 0 ? (
        <Card padding="none">
          {activeFilterCount > 0 ? (
            <EmptyState
              icon={ListChecks}
              title="No tasks match your filters"
              description="Try adjusting or clearing your active filters."
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={handleClearFilters}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={ListChecks}
              title="No tasks yet"
              description={
                canCreateTask && !isArchived
                  ? 'Create the first task to start tracking work in this project.'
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
          )}
        </Card>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <ul className="divide-y divide-border">
            {tasks.map((task) => (
              <TaskRow key={task.id} task={task} members={members} />
            ))}
          </ul>

          {meta && meta.total > 0 && (
            <div className="px-4 pb-4">
              <Pagination meta={meta} onPageChange={handlePageChange} />
            </div>
          )}
        </Card>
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
