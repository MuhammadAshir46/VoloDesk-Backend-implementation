import * as React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Pencil, Settings, Users } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTeam, useTeamMembers } from '@/hooks/useTeams';
import { useUpdateTeam } from '@/hooks/useTeamMutations';
import { can } from '@/lib/permissions';
import { ApiClientError } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonCard, SkeletonCircle, SkeletonLine } from '@/components/ui/Skeleton';

const teamEditSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Team name is required')
    .max(100, 'Team name cannot exceed 100 characters'),
  description: z
    .string()
    .max(500, 'Description cannot exceed 500 characters')
    .optional()
    .or(z.literal('')),
});

type TeamEditValues = z.infer<typeof teamEditSchema>;

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function TeamDetailsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading team details">
      <div className="space-y-3">
        <SkeletonLine width="w-28" height="h-4" />
        <SkeletonLine width="w-56" height="h-7" />
        <SkeletonLine width="w-72" height="h-4" />
      </div>

      <div className="max-w-[800px] space-y-6">
        <SkeletonCard rows={3} />
        <SkeletonCard rows={4} />
      </div>
    </div>
  );
}

export function TeamDetails() {
  const { teamId } = useParams<{ teamId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: team, isLoading, isError } = useTeam(teamId);
  const { data: members = [], isLoading: membersLoading } = useTeamMembers(teamId);
  const updateTeamMutation = useUpdateTeam();

  const canEdit = Boolean(
    user && can({ globalRole: user.globalRole }, 'edit:teams'),
  );
  const canManageMembers = Boolean(
    user && can({ globalRole: user.globalRole }, 'manage:team-members'),
  );

  const [isEditing, setIsEditing] = React.useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<TeamEditValues>({
    resolver: zodResolver(teamEditSchema),
    defaultValues: { name: '', description: '' },
  });

  React.useEffect(() => {
    if (team) {
      reset({ name: team.name, description: team.description ?? '' });
    }
  }, [team, reset]);

  if (isLoading) {
    return <TeamDetailsSkeleton />;
  }

  if (isError || !team) {
    return (
      <div className="space-y-6">
        <Link
          to="/teams"
          className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Teams</span>
        </Link>

        <Card padding="none" className="max-w-[800px]">
          <EmptyState
            icon={Users}
            title="Team not found"
            description="The requested team could not be found or you may not have access."
            action={
              <Button variant="secondary" onClick={() => navigate('/teams')}>
                Back to Teams
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  const isBusy = isSubmitting || updateTeamMutation.isPending;

  const onSubmitEdit = async (values: TeamEditValues) => {
    try {
      await updateTeamMutation.mutateAsync({
        teamId: team.id,
        body: {
          name: values.name.trim(),
          description: values.description?.trim() || null,
        },
      });
      setIsEditing(false);
    } catch (err: unknown) {
      if (err instanceof ApiClientError) {
        if (err.status === 409 && err.code === 'TEAM_ALREADY_EXISTS') {
          setError('name', {
            type: 'server',
            message: 'A team with this name already exists',
          });
          return;
        }

        if (err.status === 422) {
          let mappedField = false;
          if (err.details && err.details.length > 0) {
            for (const detail of err.details) {
              if (detail.field === 'name' || detail.field === 'description') {
                setError(detail.field, {
                  type: 'server',
                  message: detail.message,
                });
                mappedField = true;
              }
            }
          }
          if (!mappedField) {
            setError('root', { type: 'server', message: err.message });
          }
        }
      }
    }
  };

  const handleCancelEdit = () => {
    reset({ name: team.name, description: team.description ?? '' });
    setIsEditing(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/teams"
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Teams</span>
        </Link>

        <PageHeader
          title={team.name}
          description={team.description ?? 'No description provided'}
          breadcrumbs={[
            { label: 'Workspace', to: '/overview' },
            { label: 'Teams', to: '/teams' },
            { label: team.name },
          ]}
          actions={
            canEdit && !isEditing ? (
              <Button
                variant="secondary"
                size="md"
                leftIcon={<Pencil className="h-4 w-4" />}
                onClick={() => setIsEditing(true)}
              >
                Edit Team
              </Button>
            ) : undefined
          }
        />
      </div>

      <div className="max-w-[800px] space-y-6">
        {/* CARD 1 — Overview / Inline Edit */}
        <Card padding="md" className="p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-border pb-4">
            <h2 className="text-[20px] font-semibold text-text">Overview</h2>
          </div>

          {isEditing ? (
            <form
              onSubmit={handleSubmit(onSubmitEdit)}
              noValidate
              className="space-y-4"
            >
              {errors.root?.message && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-input border border-danger/30 bg-danger/5 px-3 py-2.5 text-[13px] text-danger"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errors.root.message}</span>
                </div>
              )}

              <Input
                label="Team Name"
                type="text"
                maxLength={100}
                error={errors.name?.message}
                {...register('name')}
              />

              <Input
                label="Description"
                type="text"
                maxLength={500}
                error={errors.description?.message}
                {...register('description')}
              />

              <div className="flex justify-end gap-3 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={isBusy}
                  onClick={handleCancelEdit}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={isBusy}
                  disabled={isBusy}
                >
                  Save Changes
                </Button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-sm text-text">
                {team.description ? (
                  team.description
                ) : (
                  <span className="italic text-muted">
                    No description provided
                  </span>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-[13px] text-muted">
                <span>
                  Created{' '}
                  <span className="font-medium text-text tabular-nums">
                    {formatDate(team.createdAt)}
                  </span>
                </span>
                <span>
                  Members{' '}
                  <span className="font-medium text-text tabular-nums">
                    {members.length}
                  </span>
                </span>
              </div>
            </>
          )}
        </Card>

        {/* CARD 2 — Members Preview */}
        <Card padding="md" className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
            <h2 className="text-[20px] font-semibold text-text">
              Members{' '}
              <span className="font-normal text-muted tabular-nums">
                ({members.length})
              </span>
            </h2>

            {canManageMembers && (
              <Button
                variant="secondary"
                size="md"
                leftIcon={<Settings className="h-4 w-4" />}
                onClick={() => navigate(`/teams/${teamId}/members`)}
              >
                Manage Members
              </Button>
            )}
          </div>

          {membersLoading ? (
            <div className="space-y-3" aria-busy="true" aria-label="Loading team members">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="flex items-center gap-3 py-2">
                  <SkeletonCircle size="sm" />
                  <div className="flex-1 space-y-1.5">
                    <SkeletonLine width="w-40" height="h-3.5" />
                    <SkeletonLine width="w-56" height="h-3" />
                  </div>
                </div>
              ))}
            </div>
          ) : members.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No members yet"
              description={
                canManageMembers
                  ? 'Add members to start collaborating.'
                  : 'This team does not have any members yet.'
              }
              action={
                canManageMembers ? (
                  <Button
                    variant="primary"
                    onClick={() => navigate(`/teams/${teamId}/members`)}
                  >
                    Manage Members
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {members.map((member) => (
                <li
                  key={member.userId}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar fullName={member.user.fullName} size="md" />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-text">
                        {member.user.fullName}
                      </div>
                      <div className="truncate text-xs text-muted">
                        {member.user.email}
                      </div>
                    </div>
                  </div>
                  <Badge
                    variant="role"
                    value={member.role}
                    className={
                      member.role === 'Admin-Assigned'
                        ? 'border-primary/25 bg-primary-soft text-primary'
                        : undefined
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
