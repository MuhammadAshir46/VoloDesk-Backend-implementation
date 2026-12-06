import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
  FolderKanban,
  PanelRightOpen,
  Plus,
} from 'lucide-react';
import { getProjectProgress } from '@/api/projectProgress';
import { useAuth } from '@/hooks/useAuth';
import { useProjectPermissions } from '@/hooks/useProjectContext';
import { useProjectProgress } from '@/hooks/useProjectProgress';
import { projectKeys, useProjectsList } from '@/hooks/useProjects';
import { useProjectTasks } from '@/hooks/useProjectTasks';
import { can } from '@/lib/permissions';
import { cn } from '@/lib/cn';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { useRightDrawer } from '@/components/layout/RightDrawer';
import { TaskStatusBadge } from '@/components/common/TaskStatusBadge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { Tooltip } from '@/components/ui/Tooltip';
import type { Project } from '@/types/api';

const FAN_OUT_LIMIT = 50;

function formatTaskDueDate(iso: string | null): string {
  if (!iso) return 'No due date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'No due date';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function getProjectTimestamp(project: Project): number {
  const raw = project.updatedAt || project.createdAt;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

interface MetricCardProps {
  title: string;
  caption: string;
  value: string | number;
  isLoading?: boolean;
  tooltip?: string;
  danger?: boolean;
  showAlertIcon?: boolean;
}

function MetricCard({
  title,
  caption,
  value,
  isLoading = false,
  tooltip,
  danger = false,
  showAlertIcon = false,
}: MetricCardProps) {
  const valueNode = (
    <div
      className={cn(
        'inline-flex items-center gap-2 text-[32px] font-bold leading-none tracking-tight tabular-nums',
        danger ? 'text-danger' : 'text-text',
      )}
    >
      <span>{value}</span>
      {showAlertIcon && (
        <AlertCircle className="h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
      )}
    </div>
  );

  return (
    <Card padding="lg" className="space-y-3">
      <div className="space-y-1">
        <h2 className="text-[15px] font-semibold leading-5 text-text">
          {title}
        </h2>
        <p className="text-xs leading-4 text-muted">{caption}</p>
      </div>

      {isLoading ? (
        <SkeletonLine width="w-20" height="h-8" />
      ) : tooltip ? (
        <Tooltip content={tooltip}>
          <span className="inline-flex">{valueNode}</span>
        </Tooltip>
      ) : (
        valueNode
      )}
    </Card>
  );
}

export function Overview() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { open } = useRightDrawer();

  useSetBreadcrumbs([
    { label: 'Workspace', to: '/overview' },
    { label: 'Overview' },
  ]);

  const projectsQuery = useProjectsList({ page: 1, limit: 100 });

  const sortedProjects = React.useMemo(() => {
    const rows = projectsQuery.data?.data ?? [];
    return [...rows].sort(
      (a, b) => getProjectTimestamp(b) - getProjectTimestamp(a),
    );
  }, [projectsQuery.data?.data]);

  const totalProjects =
    projectsQuery.data?.meta?.total ?? sortedProjects.length;
  const fanOutProjects = React.useMemo(
    () => sortedProjects.slice(0, FAN_OUT_LIMIT),
    [sortedProjects],
  );
  const mostRecentProject = sortedProjects[0];

  // Workspace-wide aggregation via fan-out. Backend lacks a
  // /analytics endpoint (Phase 10 scope). Capped at 50 to avoid
  // N+1 blowup. When backend ships /analytics, replace this block
  // with a single query.
  const progressQueries = useQueries({
    queries: fanOutProjects.map((p) => ({
      queryKey: [...projectKeys.detail(p.id), 'progress'],
      queryFn: () => getProjectProgress(p.id),
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    })),
  });

  const aggregate = React.useMemo(() => {
    const acc = {
      activeTasks: 0,
      completedTasks: 0,
      overdueTasks: 0,
      succeededCount: 0,
    };
    for (const q of progressQueries) {
      if (!q.data) continue;
      acc.succeededCount += 1;
      acc.activeTasks += Math.max(
        0,
        q.data.totalTasks - q.data.completedTasks,
      );
      acc.completedTasks += q.data.completedTasks;
      acc.overdueTasks += q.data.overdueTasks;
    }
    return acc;
  }, [progressQueries]);

  const isLoadingProjects = projectsQuery.isLoading && !projectsQuery.data;
  const isLoadingAggregate =
    fanOutProjects.length > 0 && progressQueries.some((q) => q.isLoading);
  const allAggregateFailed =
    !isLoadingProjects &&
    !isLoadingAggregate &&
    fanOutProjects.length > 0 &&
    aggregate.succeededCount === 0;
  const hasPartialAggregate = totalProjects > FAN_OUT_LIMIT;
  const isAllZeroAggregate =
    !isLoadingProjects &&
    !isLoadingAggregate &&
    fanOutProjects.length > 0 &&
    aggregate.succeededCount > 0 &&
    aggregate.activeTasks === 0 &&
    aggregate.completedTasks === 0 &&
    aggregate.overdueTasks === 0;

  const recentProgressQuery = useProjectProgress(mostRecentProject?.id);
  const { canEditProject: canManageMostRecentProject } =
    useProjectPermissions(mostRecentProject?.id);

  // Confirmed against src/modules/tasks/tasks.validation.ts:
  // GET /projects/:projectId/tasks supports page, limit (<=100), status,
  // priority, assigneeId (no sort query param). Fetch TODO tasks and sort
  // client-side by dueDate ascending.
  const upcomingTasksQuery = useProjectTasks(mostRecentProject?.id, {
    status: 'TODO',
    limit: 50,
  });

  const upcomingTasks = React.useMemo(() => {
    const tasks = upcomingTasksQuery.data?.data ?? [];
    return [...tasks]
      .sort((a, b) => {
        if (a.dueDate && b.dueDate) {
          return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
        }
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return (
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      })
      .slice(0, 5);
  }, [upcomingTasksQuery.data?.data]);

  const canCreateProject = user
    ? can({ globalRole: user.globalRole }, 'create:projects')
    : false;

  const handleOpenWorkspacePanel = () => {
    open(
      'workspace-summary',
      <div className="space-y-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted">Signed in as</p>
          <p className="text-sm font-semibold text-text">{user?.fullName}</p>
          <p className="text-[13px] text-muted">{user?.email}</p>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-muted">Global role</span>
            <span className="font-medium text-text">{user?.globalRole}</span>
          </div>
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-muted">Weekly capacity</span>
            <span className="font-medium tabular-nums text-text">
              {user?.configuredCapacityHours ?? 40} hrs
            </span>
          </div>
        </div>
      </div>,
      'Workspace summary',
    );
  };

  const renderAggregateValue = (val: number): string | number => {
    if (isLoadingAggregate || allAggregateFailed) return '—';
    return val;
  };

  const aggregateTooltip = allAggregateFailed
    ? 'Metrics unavailable'
    : undefined;

  return (
    <div className="space-y-8">
      {/* Page heading row */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text">
            Overview
          </h1>
          <p className="mt-1 text-sm text-muted">
            Here&apos;s what&apos;s happening in your workspace.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          leftIcon={<PanelRightOpen className="h-4 w-4" />}
          onClick={handleOpenWorkspacePanel}
        >
          Workspace summary
        </Button>
      </div>

      {/* Projects list error state */}
      {projectsQuery.isError && !projectsQuery.data ? (
        <Card padding="lg" className="border-danger/30 bg-danger/5">
          <div
            role="alert"
            className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5 text-sm text-danger">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>
                Couldn&apos;t load workspace projects. Please try again.
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void queryClient.invalidateQueries({
                  queryKey: projectKeys.lists(),
                });
              }}
            >
              Retry
            </Button>
          </div>
        </Card>
      ) : !isLoadingProjects && sortedProjects.length === 0 ? (
        /* Zero authorized projects empty state */
        <Card
          padding="lg"
          className="flex flex-col items-center justify-center py-12 text-center"
        >
          <FolderKanban
            className="mb-4 h-16 w-16 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="text-lg font-semibold text-text">No projects yet</h2>
          <p className="mt-1.5 max-w-md text-sm text-muted">
            Once you&apos;re added to a project, your workspace metrics will
            appear here.
          </p>
          {canCreateProject ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => navigate('/projects')}
              className="mt-5"
            >
              Create project
            </Button>
          ) : (
            <p className="mt-4 text-xs text-muted">
              Ask your Administrator to add you to a project.
            </p>
          )}
        </Card>
      ) : (
        <>
          {/* ROW 1 — 4 metric cards */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard
                title="Total Projects"
                caption="Authorized projects"
                value={projectsQuery.data?.meta?.total ?? '—'}
                isLoading={isLoadingProjects}
                tooltip={
                  projectsQuery.isError ? "Couldn't load" : undefined
                }
              />

              <MetricCard
                title="Active Tasks"
                caption="Current workload"
                value={renderAggregateValue(aggregate.activeTasks)}
                isLoading={isLoadingProjects}
                tooltip={aggregateTooltip}
              />

              <MetricCard
                title="Completed Tasks"
                caption="Based on actual records"
                value={renderAggregateValue(aggregate.completedTasks)}
                isLoading={isLoadingProjects}
                tooltip={aggregateTooltip}
              />

              <MetricCard
                title="Overdue Tasks"
                caption="Require attention"
                value={renderAggregateValue(aggregate.overdueTasks)}
                isLoading={isLoadingProjects}
                tooltip={aggregateTooltip}
                danger={
                  !isLoadingAggregate &&
                  !allAggregateFailed &&
                  aggregate.overdueTasks > 0
                }
                showAlertIcon={
                  !isLoadingAggregate &&
                  !allAggregateFailed &&
                  aggregate.overdueTasks > 0
                }
              />
            </div>

            {hasPartialAggregate && (
              <p className="text-xs text-muted">
                Aggregated from the 50 most recently updated projects.
              </p>
            )}

            {!hasPartialAggregate && isAllZeroAggregate && (
              <p className="text-xs text-muted">
                New workspace — metrics will populate as work progresses.
              </p>
            )}
          </div>

          {/* ROW 2 — 2-column split */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* LEFT (col-span-2) — Project Progress */}
            <Card
              padding="lg"
              role={mostRecentProject ? 'link' : undefined}
              tabIndex={mostRecentProject ? 0 : undefined}
              onClick={() => {
                if (mostRecentProject) {
                  navigate(`/projects/${mostRecentProject.id}`);
                }
              }}
              onKeyDown={(e) => {
                if (
                  mostRecentProject &&
                  (e.key === 'Enter' || e.key === ' ')
                ) {
                  e.preventDefault();
                  navigate(`/projects/${mostRecentProject.id}`);
                }
              }}
              className={cn(
                'lg:col-span-2 space-y-5',
                mostRecentProject &&
                  'cursor-pointer transition-colors duration-150 hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
              )}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <h2 className="text-base font-semibold leading-6 text-text">
                    Project Progress
                  </h2>
                  {isLoadingProjects ? (
                    <SkeletonLine width="w-48" height="h-4" />
                  ) : mostRecentProject ? (
                    <Link
                      to={`/projects/${mostRecentProject.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-block max-w-full truncate text-sm font-medium text-primary hover:underline"
                    >
                      {mostRecentProject.title}
                    </Link>
                  ) : null}
                </div>

                {mostRecentProject && (
                  <ArrowRight
                    className="mt-0.5 h-4 w-4 shrink-0 text-muted"
                    aria-hidden="true"
                  />
                )}
              </div>

              {isLoadingProjects || recentProgressQuery.isLoading ? (
                <div
                  className="space-y-4"
                  aria-busy="true"
                  aria-label="Loading recent project progress"
                >
                  <SkeletonLine width="w-24" height="h-9" />
                  <SkeletonLine width="w-full" height="h-2" />
                  <SkeletonLine width="w-44" height="h-4" />
                </div>
              ) : recentProgressQuery.isError || !recentProgressQuery.data ? (
                <div
                  role="alert"
                  onClick={(e) => e.stopPropagation()}
                  className="flex flex-col gap-3 rounded-input border border-danger/30 bg-danger/5 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2 text-sm text-danger">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Couldn&apos;t load progress</span>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      if (mostRecentProject) {
                        void queryClient.invalidateQueries({
                          queryKey: [
                            ...projectKeys.detail(mostRecentProject.id),
                            'progress',
                          ],
                        });
                      }
                    }}
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="text-[32px] font-bold leading-none tracking-tight text-text tabular-nums">
                    {recentProgressQuery.data.completionPercentage}%
                  </div>

                  <ProgressBar
                    value={recentProgressQuery.data.completionPercentage}
                    label={`${mostRecentProject?.title ?? 'Project'} completion`}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <p className="text-muted tabular-nums">
                      {recentProgressQuery.data.totalTasks === 0
                        ? 'No tasks yet. Create tasks to see progress.'
                        : `${recentProgressQuery.data.completedTasks} of ${recentProgressQuery.data.totalTasks} tasks completed`}
                    </p>
                    {recentProgressQuery.data.overdueTasks > 0 && (
                      <p className="font-medium text-danger tabular-nums">
                        {recentProgressQuery.data.overdueTasks} overdue
                      </p>
                    )}
                  </div>
                </div>
              )}
            </Card>

            {/* RIGHT (col-span-1) — Upcoming Tasks */}
            <Card padding="lg" className="lg:col-span-1 space-y-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold leading-6 text-text">
                  Upcoming Tasks
                </h2>
                {mostRecentProject && (
                  <p className="truncate text-xs text-muted">
                    {mostRecentProject.title}
                  </p>
                )}
              </div>

              {isLoadingProjects || upcomingTasksQuery.isLoading ? (
                <div
                  className="space-y-3"
                  aria-busy="true"
                  aria-label="Loading upcoming tasks"
                >
                  {Array.from({ length: 3 }, (_, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <SkeletonLine width="w-4/5" height="h-4" />
                        <SkeletonLine width="w-20" height="h-3" />
                      </div>
                      <SkeletonLine width="w-14" height="h-5" />
                    </div>
                  ))}
                </div>
              ) : upcomingTasksQuery.isError ? (
                <div
                  role="alert"
                  className="flex flex-col gap-3 rounded-input border border-danger/30 bg-danger/5 p-4"
                >
                  <div className="flex items-start gap-2 text-sm text-danger">
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Couldn&apos;t load tasks</span>
                  </div>
                  <div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        if (mostRecentProject) {
                          void queryClient.invalidateQueries({
                            queryKey: projectKeys.tasks(mostRecentProject.id),
                          });
                        }
                      }}
                    >
                      Retry
                    </Button>
                  </div>
                </div>
              ) : upcomingTasks.length === 0 ? (
                <div className="space-y-3 py-2">
                  <p className="text-xs text-muted">
                    No upcoming tasks for this project.
                  </p>
                  {mostRecentProject && canManageMostRecentProject && (
                    <Tooltip content="Tasks module arrives in Phase 5.">
                      <Link
                        to={`/projects/${mostRecentProject.id}/tasks`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-button border border-border bg-white px-3 text-xs font-medium text-text transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add task</span>
                      </Link>
                    </Tooltip>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {upcomingTasks.map((task) => (
                    <li key={task.id}>
                      {/* Phase 5 will implement task detail routing; /projects/:projectId/tasks is ComingSoon in Phase 4 */}
                      <Tooltip content="Tasks module arrives in Phase 5">
                        <button
                          type="button"
                          onClick={() => {
                            if (mostRecentProject) {
                              navigate(
                                `/projects/${mostRecentProject.id}/tasks?focus=${task.id}`,
                              );
                            }
                          }}
                          className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors duration-150 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="truncate text-sm font-medium text-text">
                              {task.title}
                            </p>
                            <p className="text-xs text-muted tabular-nums">
                              {formatTaskDueDate(task.dueDate)}
                            </p>
                          </div>
                          <TaskStatusBadge status={task.status} size="sm" />
                        </button>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* ROW 3 — Footer caption */}
          <p className="text-xs text-muted">
            Metrics update as project data changes.
          </p>
        </>
      )}
    </div>
  );
}
