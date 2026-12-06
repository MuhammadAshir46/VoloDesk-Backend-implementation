import * as React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Info, Trash2, UserPlus, Users } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useTeam, useTeamMembers } from '@/hooks/useTeams';
import { useUsersList } from '@/hooks/useUsers';
import { useAddTeamMember, useRemoveTeamMember } from '@/hooks/useTeamMutations';
import { can } from '@/lib/permissions';
import type { TeamRole } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { Tooltip } from '@/components/ui/Tooltip';
import { SkeletonCircle, SkeletonLine } from '@/components/ui/Skeleton';

interface AddMemberSectionProps {
  teamId: string;
  existingUserIds: string[];
}

function AddMemberSection({ teamId, existingUserIds }: AddMemberSectionProps) {
  const { data: usersData, isLoading: usersLoading } = useUsersList({
    page: 1,
    limit: 100,
  });
  const addMemberMutation = useAddTeamMember();
  const [selectedUserId, setSelectedUserId] = React.useState('');
  const [selectedRole, setSelectedRole] = React.useState<TeamRole>('Member');

  const availableUsers = (usersData?.data ?? []).filter(
    (u) => !existingUserIds.includes(u.id),
  );

  const handleAdd = async () => {
    if (!selectedUserId) return;
    try {
      await addMemberMutation.mutateAsync({
        teamId,
        body: { userId: selectedUserId, role: selectedRole },
      });
      setSelectedUserId('');
      setSelectedRole('Member');
    } catch {
      // Mutation hook onError handles 409 toast
    }
  };

  return (
    <Card padding="md" className="p-6 space-y-5">
      <div className="border-b border-border pb-4">
        <h2 className="text-[20px] font-semibold text-text">Add Member</h2>
      </div>

      {usersLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading workspace users">
          <SkeletonLine width="w-full" height="h-10" />
          <SkeletonLine width="w-full" height="h-10" />
        </div>
      ) : (
        <div className="space-y-4">
          <Select
            label="User"
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            options={[
              { value: '', label: 'Select a user' },
              ...availableUsers.map((u) => ({
                value: u.id,
                label: `${u.fullName} (${u.email})`,
              })),
            ]}
          />

          <Select
            label="Team Role"
            value={selectedRole}
            onChange={(e) => setSelectedRole(e.target.value as TeamRole)}
            options={[
              { value: 'Member', label: 'Member' },
              { value: 'Admin-Assigned', label: 'Admin-Assigned' },
            ]}
          />

          {availableUsers.length === 0 && (
            <p className="text-[13px] text-muted">
              All users are already members of this team.
            </p>
          )}

          <div className="flex justify-end border-t border-border pt-4">
            <Button
              type="button"
              variant="primary"
              size="md"
              leftIcon={<UserPlus className="h-4 w-4" />}
              disabled={!selectedUserId || addMemberMutation.isPending}
              loading={addMemberMutation.isPending}
              onClick={handleAdd}
            >
              Add Member
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function ManageTeamMembers() {
  const { teamId } = useParams<{ teamId: string }>();
  const { user: currentUser } = useAuth();
  const { data: team } = useTeam(teamId);
  const { data: members = [], isLoading: membersLoading } = useTeamMembers(teamId);
  const removeMemberMutation = useRemoveTeamMember();

  const isAdmin = Boolean(
    currentUser && can({ globalRole: currentUser.globalRole }, 'create:teams'),
  );

  const [pendingRemoveUserId, setPendingRemoveUserId] = React.useState<string | null>(
    null,
  );
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  const pendingMember = pendingRemoveUserId
    ? members.find((m) => m.userId === pendingRemoveUserId)
    : undefined;

  const handleConfirmRemove = async () => {
    if (!pendingRemoveUserId || !teamId) return;
    try {
      await removeMemberMutation.mutateAsync({
        teamId,
        userId: pendingRemoveUserId,
      });
      setConfirmOpen(false);
      setPendingRemoveUserId(null);
    } catch {
      setConfirmOpen(false);
      setPendingRemoveUserId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to={`/teams/${teamId ?? ''}`}
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to {team?.name ?? 'Team'}</span>
        </Link>

        <PageHeader
          title="Manage Members"
          description={
            team ? `Add or remove members for ${team.name}.` : 'Manage team members.'
          }
          breadcrumbs={
            team
              ? [
                  { label: 'Workspace', to: '/overview' },
                  { label: 'Teams', to: '/teams' },
                  { label: team.name, to: `/teams/${teamId}` },
                  { label: 'Manage Members' },
                ]
              : [
                  { label: 'Workspace', to: '/overview' },
                  { label: 'Teams', to: '/teams' },
                  { label: 'Manage Members' },
                ]
          }
        />
      </div>

      <div className="max-w-[800px] space-y-6">
        {isAdmin && teamId ? (
          <AddMemberSection
            teamId={teamId}
            existingUserIds={members.map((m) => m.userId)}
          />
        ) : (
          <Card padding="sm" className="bg-surface px-4 py-3">
            <div className="flex items-start gap-2.5 text-[13px] text-muted">
              <Info
                className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span>
                Only Administrators can add new members to a team. You can still
                remove existing members below.
              </span>
            </div>
          </Card>
        )}

        <Card padding="md" className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-4">
            <h2 className="text-[20px] font-semibold text-text">
              Current Members{' '}
              <span className="font-normal text-muted tabular-nums">
                ({members.length})
              </span>
            </h2>
          </div>

          {membersLoading ? (
            <div className="space-y-3" aria-busy="true" aria-label="Loading current members">
              {[0, 1, 2, 3].map((idx) => (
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
                isAdmin
                  ? 'Add members using the form above.'
                  : 'No members in this team yet.'
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {members.map((member) => {
                const adminCount = members.filter(
                  (m) => m.role === 'Admin-Assigned',
                ).length;
                const isLastAdmin =
                  member.role === 'Admin-Assigned' && adminCount <= 1;

                return (
                  <li
                    key={member.userId}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar fullName={member.user.fullName} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-text">
                          {member.user.fullName}
                        </div>
                        <div className="truncate text-xs text-muted">
                          {member.user.email}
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
                    </div>

                    <Tooltip
                      content={
                        isLastAdmin
                          ? 'Cannot remove the last Admin-Assigned member'
                          : 'Remove member'
                      }
                    >
                      <span className="inline-flex">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isLastAdmin}
                          aria-label={`Remove ${member.user.fullName}`}
                          onClick={() => {
                            setPendingRemoveUserId(member.userId);
                            setConfirmOpen(true);
                          }}
                          className="text-danger hover:bg-danger/10 hover:text-danger"
                          leftIcon={<Trash2 className="h-4 w-4" />}
                        >
                          <span className="sr-only">Remove</span>
                        </Button>
                      </span>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          setConfirmOpen(open);
          if (!open) setPendingRemoveUserId(null);
        }}
        title="Remove member?"
        description={
          pendingRemoveUserId
            ? `Remove ${pendingMember?.user.fullName ?? 'this member'} from ${
                team?.name ?? 'this team'
              }? They will lose team-level access.`
            : ''
        }
        confirmLabel="Remove Member"
        variant="destructive"
        loading={removeMemberMutation.isPending}
        onConfirm={handleConfirmRemove}
      />
    </div>
  );
}
