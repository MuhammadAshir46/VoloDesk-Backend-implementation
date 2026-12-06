import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  FolderOpen,
  History,
  Pencil,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useProjectPermissions } from '@/hooks/useProjectContext';
import { projectKeys } from '@/hooks/useProjects';
import { useProjectProgress } from '@/hooks/useProjectProgress';
import { useArchiveProject } from '@/hooks/useProjectMutations';
import { useTeamsList } from '@/hooks/useTeams';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import { ProjectTabs } from '@/components/projects/ProjectTabs';
import { EditProjectDialog } from '@/components/projects/EditProjectDialog';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { SkeletonCard, SkeletonLine } from '@/components/ui/Skeleton';
import { ApiClientError } from '@/types/api';

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function ProjectDetailsSkeleton() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Loading project details"
    >
      <div className="space-y-3">
        <SkeletonLine width="w-28" height="h-4" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2.5">
            <SkeletonLine width="w-64" height="h-8" />
            <div className="flex items-center gap-2">
              <SkeletonLine width="w-20" height="h-6" />
              <SkeletonLine width="w-20" height="h-6" />
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <SkeletonLine width="w-20" height="h-10" />
            <SkeletonLine width="w-24" height="h-10" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <SkeletonCard rows={3} />
          <SkeletonCard rows={4} />
        </div>
        <div className="space-y-6">
          <SkeletonCard rows={2} />
          <SkeletonCard rows={2} />
          <SkeletonCard rows={2} />
        </div>
      </div>
    </div>
  );
}

export function ProjectDetails() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const {
    project,
    isLoading,
    isError,
    error,
    canEditProject,
    canArchiveProject,
  } = useProjectPermissions(projectId);

  const archiveProjectMutation = useArchiveProject();
  const { data: teamsData } = useTeamsList({ page: 1, limit: 100 });
  const progressQuery = useProjectProgress(projectId);

  const [editOpen, setEditOpen] = React.useState(false);
  const [archiveOpen, setArchiveOpen] = React.useState(false);

  const breadcrumbItems = React.useMemo(
    () =>
      project
        ? [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: project.title },
          ]
        : [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
          ],
    [project],
  );
  useSetBreadcrumbs(breadcrumbItems);

  if (isLoading && !project) {
    return <ProjectDetailsSkeleton />;
  }

  if (isError || !project) {
    const apiError = error instanceof ApiClientError ? error : null;
    const isNotFound =
      !project &&
      (!apiError ||
        apiError.code === 'PROJECT_NOT_FOUND' ||
        apiError.status === 404);
    const isForbidden = apiError?.status === 403;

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
              description="You must be a member of this project to view its details."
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
              <span>
                {error instanceof Error
                  ? error.message
                  : 'Failed to load project'}
              </span>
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

  const teamName =
    teamsData?.data.find((t) => t.id === project.teamId)?.name ?? '—';
  const showArchiveAction = canArchiveProject && project.status !== 'Archived';

  const handleConfirmArchive = () => {
    archiveProjectMutation.mutate(
      { projectId: project.id },
      {
        onSuccess: () => {
          setArchiveOpen(false);
          navigate('/projects');
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      {project.status === 'Archived' && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-card border border-warning/30 bg-warning/10 px-4 py-3 text-sm font-medium text-warning"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>This project is archived.</span>
        </div>
      )}

      <div>
        <Link
          to="/projects"
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Projects</span>
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2.5">
            <h1 className="break-words text-3xl font-bold leading-tight tracking-tight text-text">
              {project.title}
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              <ProjectStatusBadge status={project.status} size="md" />
              <PriorityBadge priority={project.priority} size="md" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canEditProject && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                leftIcon={<Pencil className="h-4 w-4" />}
                onClick={() => setEditOpen(true)}
              >
                Edit
              </Button>
            )}
            {showArchiveAction && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                leftIcon={<Archive className="h-4 w-4" />}
                onClick={() => setArchiveOpen(true)}
                className="border-danger/30 text-danger hover:bg-danger/10 hover:text-danger"
              >
                Archive
              </Button>
            )}
          </div>
        </div>
      </div>

      <ProjectTabs />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padding="md" className="p-6 space-y-3">
            <h2 className="text-base font-semibold text-text">Description</h2>
            {project.description ? (
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-text">
                {project.description}
              </p>
            ) : (
              <p className="text-sm italic text-muted">
                No description provided
              </p>
            )}
          </Card>

          <Card padding="md" className="p-6 space-y-4">
            <h2 className="text-base font-semibold text-text">Details</h2>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                  Created
                </dt>
                <dd className="text-sm font-medium text-text tabular-nums">
                  {formatDate(project.createdAt)}
                </dd>
              </div>
              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                  Last updated
                </dt>
                <dd className="text-sm font-medium text-text tabular-nums">
                  {formatDate(project.updatedAt)}
                </dd>
              </div>
              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                  Start date
                </dt>
                <dd className="text-sm font-medium text-text tabular-nums">
                  {formatDate(project.startDate)}
                </dd>
              </div>
              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                  End date
                </dt>
                <dd className="text-sm font-medium text-text tabular-nums">
                  {formatDate(project.endDate)}
                </dd>
              </div>
              <div className="space-y-1">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                  Deadline
                </dt>
                <dd className="text-sm font-medium text-text tabular-nums">
                  {formatDate(project.deadline)}
                </dd>
              </div>
            </dl>
          </Card>
        </div>

        <div className="space-y-6">
          <Card padding="md" className="p-6 space-y-4">
            <h2 className="text-base font-semibold text-text">Summary</h2>
            <dl className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-sm">
                <dt className="text-muted">Members</dt>
                <dd className="inline-flex items-center gap-1.5 font-medium text-text tabular-nums">
                  <Users className="h-4 w-4 text-muted" aria-hidden="true" />
                  <span>{project.memberCount}</span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
                <dt className="text-muted">Team</dt>
                <dd className="truncate font-medium text-text">{teamName}</dd>
              </div>
            </dl>
          </Card>

          <Card padding="md" className="p-6 space-y-4">
            <h2 className="text-base font-semibold text-text">Progress</h2>
            {progressQuery.isLoading ? (
              <div
                className="space-y-4"
                aria-busy="true"
                aria-label="Loading project progress"
              >
                <SkeletonLine width="w-20" height="h-9" />
                <SkeletonLine width="w-full" height="h-2" />
                <div className="grid grid-cols-3 gap-4 pt-1">
                  <SkeletonLine width="w-16" height="h-8" />
                  <SkeletonLine width="w-16" height="h-8" />
                  <SkeletonLine width="w-16" height="h-8" />
                </div>
              </div>
            ) : progressQuery.isError || !progressQuery.data ? (
              <div
                role="alert"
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
                    void queryClient.invalidateQueries({
                      queryKey: [...projectKeys.detail(project.id), 'progress'],
                    });
                  }}
                >
                  Retry
                </Button>
              </div>
            ) : (
              (() => {
                const progress = progressQuery.data;
                const remainingTasks = Math.max(
                  0,
                  progress.totalTasks - progress.completedTasks,
                );
                return (
                  <div className="space-y-4">
                    <div className="text-[32px] font-bold leading-none tracking-tight text-text tabular-nums">
                      {progress.completionPercentage}%
                    </div>

                    <ProgressBar
                      value={progress.completionPercentage}
                      label={`${project.title} completion`}
                    />

                    <dl className="grid grid-cols-3 gap-4 pt-1">
                      <div className="space-y-1">
                        <dt className="text-xs font-medium text-muted">
                          Completed
                        </dt>
                        <dd className="text-base font-semibold text-text tabular-nums">
                          {progress.completedTasks}
                        </dd>
                      </div>
                      <div className="space-y-1">
                        <dt className="text-xs font-medium text-muted">
                          Remaining
                        </dt>
                        <dd className="text-base font-semibold text-text tabular-nums">
                          {remainingTasks}
                        </dd>
                      </div>
                      <div className="space-y-1">
                        <dt className="text-xs font-medium text-muted">
                          Overdue
                        </dt>
                        <dd
                          className={
                            progress.overdueTasks > 0
                              ? 'text-base font-semibold text-danger tabular-nums'
                              : 'text-base font-semibold text-muted tabular-nums'
                          }
                        >
                          {progress.overdueTasks}
                        </dd>
                      </div>
                    </dl>

                    <p className="text-xs text-muted tabular-nums">
                      Task counts from the project progress endpoint (
                      {progress.totalTasks} total).
                    </p>
                  </div>
                );
              })()
            )}
          </Card>

          <Card padding="md" className="p-6 space-y-3">
            <h2 className="text-base font-semibold text-text">
              Recent Activity
            </h2>
            <div className="flex items-start gap-2.5 rounded-input border border-border bg-surface p-4 text-sm text-muted">
              <History
                className="mt-0.5 h-4 w-4 shrink-0 text-muted"
                aria-hidden="true"
              />
              <span>
                Activity feed will appear once Audit module is enabled (Phase
                6).
              </span>
            </div>
          </Card>
        </div>
      </div>

      {canEditProject && (
        <EditProjectDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          project={project}
        />
      )}

      {showArchiveAction && (
        <ConfirmDialog
          open={archiveOpen}
          onOpenChange={setArchiveOpen}
          title="Archive project?"
          description={
            <span>
              This will move <strong>{project.title}</strong> to Archived. You
              can still view it, but it won&apos;t appear in active project
              lists.
            </span>
          }
          confirmLabel="Archive Project"
          cancelLabel="Cancel"
          variant="destructive"
          loading={archiveProjectMutation.isPending}
          onConfirm={handleConfirmArchive}
        />
      )}
    </div>
  );
}
