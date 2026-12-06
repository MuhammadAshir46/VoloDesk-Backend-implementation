import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Plus,
} from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useProjectsList } from '@/hooks/useProjects';
import { useTeamsList } from '@/hooks/useTeams';
import { can } from '@/lib/permissions';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonLine } from '@/components/ui/Skeleton';
import { ProjectCard } from '@/components/projects/ProjectCard';
import {
  ProjectFilterBar,
  type ProjectFilterValues,
} from '@/components/projects/ProjectFilterBar';
import { CreateProjectDialog } from '@/components/projects/CreateProjectDialog';
import type { Priority, ProjectStatus } from '@/types/api';

const PAGE_SIZE = 12;

const VALID_STATUSES: ReadonlySet<string> = new Set([
  'Active',
  'OnHold',
  'Completed',
  'Archived',
]);

const VALID_PRIORITIES: ReadonlySet<string> = new Set([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);

function parseStatus(value: string | null): ProjectStatus | undefined {
  if (value && VALID_STATUSES.has(value)) {
    return value as ProjectStatus;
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

function ProjectCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex w-full flex-col rounded-xl border border-[#E2E8F0] bg-white p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <SkeletonLine width="w-40" height="h-6" />
        <SkeletonLine width="w-20" height="h-6" />
      </div>
      <div className="mt-2 space-y-1.5 min-h-[2.5rem]">
        <SkeletonLine width="w-full" height="h-4" />
        <SkeletonLine width="w-3/4" height="h-4" />
      </div>
      <div className="mt-4 flex items-center justify-between gap-2">
        <SkeletonLine width="w-16" height="h-6" />
        <SkeletonLine width="w-20" height="h-4" />
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
        <SkeletonLine width="w-28" height="h-4" />
      </div>
    </div>
  );
}

export function ProjectDirectory() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = React.useState(false);

  const filters: ProjectFilterValues = React.useMemo(
    () => ({
      teamId: searchParams.get('teamId') || undefined,
      status: parseStatus(searchParams.get('status')),
      priority: parsePriority(searchParams.get('priority')),
    }),
    [searchParams],
  );

  const page = React.useMemo(
    () => parsePage(searchParams.get('page')),
    [searchParams],
  );

  const activeFilterCount =
    (filters.teamId ? 1 : 0) +
    (filters.status ? 1 : 0) +
    (filters.priority ? 1 : 0);

  const updateUrlState = React.useCallback(
    (nextFilters: ProjectFilterValues, nextPage: number) => {
      const nextParams = new URLSearchParams();
      if (nextFilters.teamId) nextParams.set('teamId', nextFilters.teamId);
      if (nextFilters.status) nextParams.set('status', nextFilters.status);
      if (nextFilters.priority) nextParams.set('priority', nextFilters.priority);
      if (nextPage > 1) nextParams.set('page', String(nextPage));
      setSearchParams(nextParams);
    },
    [setSearchParams],
  );

  const handleFiltersChange = (nextFilters: ProjectFilterValues) => {
    updateUrlState(nextFilters, 1);
  };

  const handleClearFilters = () => {
    updateUrlState({}, 1);
  };

  const handlePageChange = (nextPage: number) => {
    updateUrlState(filters, nextPage);
  };

  const canCreate = Boolean(
    user && can({ globalRole: user.globalRole }, 'create:projects'),
  );

  const { data: teamsData, isLoading: isLoadingTeams } = useTeamsList({
    page: 1,
    limit: 100,
  });

  const { data, isLoading, isError, error, refetch } = useProjectsList({
    ...filters,
    page,
    limit: PAGE_SIZE,
  });

  const teams = teamsData?.data ?? [];
  const projects = data?.data ?? [];
  const meta = data?.meta;

  const showInitialSkeleton = isLoading && !data;

  const startItem =
    meta && meta.total > 0 ? (meta.page - 1) * meta.limit + 1 : 0;
  const endItem = meta ? Math.min(meta.page * meta.limit, meta.total) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Manage and track projects across your teams."
        breadcrumbs={[
          { label: 'Workspace', to: '/overview' },
          { label: 'Projects' },
        ]}
        actions={
          canCreate ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setCreateOpen(true)}
            >
              New Project
            </Button>
          ) : undefined
        }
      />

      <ProjectFilterBar
        teams={teams}
        isLoadingTeams={isLoadingTeams}
        filters={filters}
        onChange={handleFiltersChange}
        onClearAll={handleClearFilters}
        activeFilterCount={activeFilterCount}
      />

      {showInitialSkeleton ? (
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
          aria-busy="true"
          aria-label="Loading projects"
        >
          {Array.from({ length: 6 }, (_, idx) => (
            <ProjectCardSkeleton key={idx} />
          ))}
        </div>
      ) : isError ? (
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
                  : 'Failed to load projects'}
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void refetch()}
            >
              Retry
            </Button>
          </div>
        </Card>
      ) : projects.length === 0 ? (
        <Card padding="none">
          {activeFilterCount === 0 ? (
            <EmptyState
              icon={FolderOpen}
              title="No projects yet"
              description="Create your first project to get started."
              action={
                canCreate ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => setCreateOpen(true)}
                  >
                    New Project
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              icon={FolderOpen}
              title="No projects match your filters"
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
          )}
        </Card>
      ) : (
        <div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onClick={() => navigate(`/projects/${project.id}`)}
              />
            ))}
          </div>

          {meta && (
            <div className="mt-6 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[13px] text-muted tabular-nums">
                Showing{' '}
                <span className="font-medium text-text">{startItem}</span>–
                <span className="font-medium text-text">{endItem}</span> of{' '}
                <span className="font-medium text-text">{meta.total}</span>
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[13px] text-muted tabular-nums">
                  Page{' '}
                  <span className="font-medium text-text">{meta.page}</span> of{' '}
                  <span className="font-medium text-text">
                    {meta.totalPages}
                  </span>
                </span>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={meta.page <= 1}
                    leftIcon={<ChevronLeft className="h-4 w-4" />}
                    onClick={() => handlePageChange(meta.page - 1)}
                    aria-label="Previous page"
                  >
                    Prev
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={meta.page >= meta.totalPages}
                    rightIcon={<ChevronRight className="h-4 w-4" />}
                    onClick={() => handlePageChange(meta.page + 1)}
                    aria-label="Next page"
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {canCreate && (
        <CreateProjectDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          initialTeamId={filters.teamId}
          teams={teams}
          isLoadingTeams={isLoadingTeams}
        />
      )}
    </div>
  );
}
