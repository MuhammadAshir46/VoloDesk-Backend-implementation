import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  FolderOpen,
  ShieldAlert,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useProjectPermissions } from '@/hooks/useProjectContext';
import {
  projectKeys,
  useProjectMembers,
  useRemoveProjectMember,
  useUpdateProjectMemberRole,
} from '@/hooks/useProjectMembers';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { AddProjectMemberDialog } from '@/components/projects/AddProjectMemberDialog';
import { ProjectTabs } from '@/components/projects/ProjectTabs';
import {
  ProjectMemberRow,
  type LastManagerGuard,
} from '@/components/projects/ProjectMemberRow';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { ApiClientError } from '@/types/api';
import type { ProjectRole } from '@/types/projectMember';

const ROLE_PRIORITY: Record<ProjectRole, number> = {
  Manager: 0,
  Contributor: 1,
  Viewer: 2,
};

function ProjectMembersSkeleton() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Loading project members"
    >
      <div className="space-y-3">
        <SkeletonLine width="w-32" height="h-4" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-2">
            <SkeletonLine width="w-44" height="h-8" />
            <SkeletonLine width="w-60" height="h-4" />
          </div>
          <SkeletonLine width="w-32" height="h-10" />
        </div>
      </div>

      <Card padding="md" className="space-y-3">
        {Array.from({ length: 5 }, (_, idx) => (
          <div
            key={idx}
            className="h-14 w-full animate-pulse rounded-lg bg-border/60"
            aria-hidden="true"
          />
        ))}
      </Card>
    </div>
  );
}

export function ProjectMembers() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user: currentUser } = useAuth();

  const {
    project,
    isLoading: isLoadingContext,
    isError: isContextError,
    error: contextError,
    canManageMembers,
  } = useProjectPermissions(projectId);

  const isAdmin = currentUser?.globalRole === 'Administrator';

  const membersQuery = useProjectMembers(projectId, {
    enabled: Boolean(projectId) && Boolean(project) && canManageMembers,
  });

  const updateRoleMutation = useUpdateProjectMemberRole(projectId ?? '');
  const removeMemberMutation = useRemoveProjectMember(projectId ?? '');

  const [addOpen, setAddOpen] = React.useState(false);

  const breadcrumbItems = React.useMemo(
    () =>
      project && projectId
        ? [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: project.title, to: `/projects/${projectId}` },
            { label: 'Members' },
          ]
        : [
            { label: 'Workspace', to: '/overview' },
            { label: 'Projects', to: '/projects' },
            { label: 'Members' },
          ],
    [project, projectId],
  );
  useSetBreadcrumbs(breadcrumbItems);

  const members = React.useMemo(
    () => membersQuery.data ?? [],
    [membersQuery.data],
  );

  const sortedMembers = React.useMemo(() => {
    return [...members].sort((a, b) => {
      const roleDiff = ROLE_PRIORITY[a.role] - ROLE_PRIORITY[b.role];
      if (roleDiff !== 0) return roleDiff;
      return a.user.fullName.localeCompare(b.user.fullName);
    });
  }, [members]);

  const lastManagerGuard = React.useMemo<LastManagerGuard>(() => {
    const managers = members.filter((m) => m.role === 'Manager');
    return {
      active: managers.length === 1,
      managerUserId: managers[0]?.userId ?? null,
    };
  }, [members]);

  if (isLoadingContext && !project) {
    return <ProjectMembersSkeleton />;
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
              description="You must be a member of this project to view its members."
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
              <span>Couldn&apos;t load members.</span>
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

  if (!canManageMembers) {
    return (
      <div className="space-y-6">
        <Link
          to={`/projects/${projectId}`}
          className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to {project.title}</span>
        </Link>

        <Card padding="none">
          <EmptyState
            icon={ShieldAlert}
            title="You don't have permission to manage members"
            description="Only Administrators and Project Managers assigned as Manager on this project can manage members."
            action={
              <Link
                to={`/projects/${projectId}`}
                className="inline-flex h-10 items-center justify-center rounded-button border border-border bg-white px-4 text-sm font-semibold text-text transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Back to Project
              </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const isArchived = project.status === 'Archived';
  const canMountAddDialog = isAdmin && !isArchived;

  const handleChangeRole = (userId: string, nextRole: ProjectRole) => {
    updateRoleMutation.mutate({ userId, role: nextRole });
  };

  const handleRemoveMember = async (userId: string): Promise<void> => {
    await removeMemberMutation.mutateAsync({ userId });
    if (currentUser && userId === currentUser.id) {
      navigate('/projects', { replace: true });
    }
  };

  const membersApiError =
    membersQuery.error instanceof ApiClientError ? membersQuery.error : null;

  return (
    <div className="space-y-6">
      {isArchived && (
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
          to={`/projects/${projectId}`}
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to {project.title}</span>
        </Link>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <h1 className="text-3xl font-bold leading-tight tracking-tight text-text">
              Members
            </h1>
            <p className="truncate text-sm text-muted tabular-nums">
              {project.title} &middot;{' '}
              {membersQuery.isLoading && !membersQuery.data
                ? 'Loading...'
                : `${members.length} ${members.length === 1 ? 'member' : 'members'}`}
            </p>
          </div>

          {canMountAddDialog && (
            <div className="shrink-0">
              <Button
                type="button"
                variant="primary"
                size="md"
                leftIcon={<UserPlus className="h-4 w-4" />}
                onClick={() => setAddOpen(true)}
              >
                Add member
              </Button>
            </div>
          )}
        </div>
      </div>

      <ProjectTabs />

      {membersQuery.isLoading && !membersQuery.data ? (
        <Card padding="md" className="space-y-3" aria-busy="true">
          {Array.from({ length: 5 }, (_, idx) => (
            <div
              key={idx}
              className="h-14 w-full animate-pulse rounded-lg bg-border/60"
              aria-hidden="true"
            />
          ))}
        </Card>
      ) : membersQuery.isError ? (
        membersApiError?.status === 403 ? (
          <Card padding="none">
            <EmptyState
              icon={ShieldAlert}
              title="You don't have access to this project"
              description="You must be a member of this project to view its members."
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
        ) : membersApiError?.status === 404 ||
          membersApiError?.code === 'PROJECT_NOT_FOUND' ? (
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
        ) : (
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
                <span>Couldn&apos;t load members.</span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  void queryClient.invalidateQueries({
                    queryKey: projectKeys.members(projectId),
                  });
                }}
              >
                Retry
              </Button>
            </div>
          </Card>
        )
      ) : sortedMembers.length === 0 ? (
        <Card padding="none">
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <Users
              className="mb-4 h-16 w-16 text-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <h2 className="text-base font-semibold text-text">
              No members yet
            </h2>
            <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted">
              Add the first member to give them access to this project.
            </p>
            {canMountAddDialog ? (
              <div className="mt-4">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  leftIcon={<UserPlus className="h-4 w-4" />}
                  onClick={() => setAddOpen(true)}
                >
                  Add member
                </Button>
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted">
                Only Administrators can add members.
              </p>
            )}
          </div>
        </Card>
      ) : (
        <Card padding="md" className="p-6">
          <ul className="divide-y divide-border">
            {sortedMembers.map((member) => (
              <ProjectMemberRow
                key={member.userId}
                member={member}
                lastManagerGuard={lastManagerGuard}
                isArchived={isArchived}
                isUpdatingRole={
                  updateRoleMutation.isPending &&
                  updateRoleMutation.variables?.userId === member.userId
                }
                isRemoving={
                  removeMemberMutation.isPending &&
                  removeMemberMutation.variables?.userId === member.userId
                }
                onChangeRole={handleChangeRole}
                onRemove={handleRemoveMember}
              />
            ))}
          </ul>
        </Card>
      )}

      {canMountAddDialog && (
        <AddProjectMemberDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          projectId={projectId}
        />
      )}
    </div>
  );
}
