import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Pencil, Plus, Users } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTeamsList } from '@/hooks/useTeams';
import { can } from '@/lib/permissions';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';
import { SkeletonCircle, SkeletonLine } from '@/components/ui/Skeleton';

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function TeamCardSkeleton() {
  return (
    <Card padding="md" className="flex flex-col p-5" aria-hidden="true">
      <div className="flex items-start justify-between gap-3">
        <SkeletonCircle size="md" className="h-10 w-10" />
      </div>
      <SkeletonLine width="w-40" height="h-5" className="mt-4" />
      <div className="mt-2 space-y-1.5 min-h-[2.5rem]">
        <SkeletonLine width="w-full" height="h-3.5" />
        <SkeletonLine width="w-3/4" height="h-3.5" />
      </div>
      <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
        <SkeletonLine width="w-28" height="h-3.5" />
        <SkeletonLine width="w-4" height="h-4" />
      </div>
    </Card>
  );
}

export function TeamDirectory() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [page, setPage] = React.useState(1);

  const { data, isLoading } = useTeamsList({ page, limit: 100 });

  const canCreate = Boolean(
    user && can({ globalRole: user.globalRole }, 'create:teams'),
  );
  const canEdit = Boolean(
    user && can({ globalRole: user.globalRole }, 'edit:teams'),
  );

  const teams = data?.data ?? [];
  const totalCount = data?.meta?.total;
  const countDescription =
    totalCount !== undefined
      ? `${totalCount} ${totalCount === 1 ? 'team' : 'teams'}`
      : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teams"
        description={countDescription}
        breadcrumbs={[
          { label: 'Workspace', to: '/overview' },
          { label: 'Teams' },
        ]}
        actions={
          canCreate ? (
            <Button
              variant="primary"
              size="md"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => navigate('/teams/new')}
            >
              Create Team
            </Button>
          ) : undefined
        }
      />

      {isLoading ? (
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
          aria-busy="true"
          aria-label="Loading teams"
        >
          {Array.from({ length: 6 }, (_, idx) => (
            <TeamCardSkeleton key={idx} />
          ))}
        </div>
      ) : teams.length === 0 ? (
        <Card padding="none">
          <EmptyState
            icon={Users}
            title="No teams yet"
            description={
              canCreate
                ? 'Create your first team to start collaborating.'
                : 'No teams have been created in your workspace yet.'
            }
            action={
              canCreate ? (
                <Button
                  variant="primary"
                  size="md"
                  leftIcon={<Plus className="h-4 w-4" />}
                  onClick={() => navigate('/teams/new')}
                >
                  Create Team
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {teams.map((team) => (
              <button
                key={team.id}
                type="button"
                onClick={() => navigate(`/teams/${team.id}`)}
                className="group relative flex flex-col rounded-card border border-border bg-white p-5 text-left transition-all duration-150 hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                    <Users className="h-5 w-5" aria-hidden="true" />
                  </div>
                  {canEdit && (
                    <span
                      aria-hidden="true"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-button text-muted opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </span>
                  )}
                </div>

                <h3 className="mt-4 truncate text-base font-semibold text-text">
                  {team.name}
                </h3>

                <p className="mt-1 min-h-[2.5rem] line-clamp-2 text-[13px] text-muted">
                  {team.description ?? 'No description provided'}
                </p>

                <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
                  <span className="tabular-nums">
                    Created {formatDate(team.createdAt)}
                  </span>
                  <ChevronRight
                    className="h-4 w-4 opacity-50 transition-opacity group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </div>
              </button>
            ))}
          </div>

          {data?.meta && data.meta.total > 20 && (
            <Pagination
              meta={data.meta}
              onPageChange={setPage}
              className="mt-4"
            />
          )}
        </div>
      )}
    </div>
  );
}
