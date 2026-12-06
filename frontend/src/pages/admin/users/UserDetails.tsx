import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, UserX } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { useUser } from '@/hooks/useUsers';
import { useUpdateUserRole, useUpdateUserStatus } from '@/hooks/useUserMutations';
import { can } from '@/lib/permissions';
import type { GlobalRole } from '@/types/api';
import { useSetBreadcrumbs } from '@/components/layout/Breadcrumbs';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Select, type SelectOption } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonCard, SkeletonCircle, SkeletonLine } from '@/components/ui/Skeleton';

const ROLE_OPTIONS: SelectOption[] = [
  { value: 'Administrator', label: 'Administrator' },
  { value: 'Project Manager', label: 'Project Manager' },
  { value: 'Team Member', label: 'Team Member' },
  { value: 'Viewer', label: 'Viewer' },
];

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function UserDetailsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading user details">
      <div className="space-y-3">
        <SkeletonLine width="w-28" height="h-4" />
        <SkeletonLine width="w-56" height="h-7" />
        <SkeletonLine width="w-44" height="h-4" />
      </div>

      <div className="max-w-[720px] space-y-6">
        <Card padding="md" className="p-6">
          <div className="flex items-center gap-4">
            <SkeletonCircle size="lg" />
            <div className="flex-1 space-y-2">
              <SkeletonLine width="w-40" height="h-5" />
              <SkeletonLine width="w-52" height="h-4" />
            </div>
          </div>
        </Card>
        <SkeletonCard rows={3} />
        <SkeletonCard rows={3} />
      </div>
    </div>
  );
}

export function UserDetails() {
  const { userId } = useParams<{ userId: string }>();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const { data: user, isLoading, isError } = useUser(userId);
  const updateRoleMutation = useUpdateUserRole();
  const updateStatusMutation = useUpdateUserStatus();

  const [pendingRole, setPendingRole] = React.useState<GlobalRole>('Team Member');
  const [roleDialogOpen, setRoleDialogOpen] = React.useState(false);
  const [statusDialogOpen, setStatusDialogOpen] = React.useState(false);

  const currentGlobalRole = user?.globalRole;
  React.useEffect(() => {
    if (currentGlobalRole) {
      setPendingRole(currentGlobalRole);
    }
  }, [currentGlobalRole]);

  useSetBreadcrumbs(
    user
      ? [
          { label: 'Workspace', to: '/overview' },
          { label: 'Users', to: '/admin/users' },
          { label: user.fullName },
        ]
      : [
          { label: 'Workspace', to: '/overview' },
          { label: 'Users', to: '/admin/users' },
          { label: 'User Details' },
        ],
  );

  if (isLoading) {
    return <UserDetailsSkeleton />;
  }

  if (isError || !user) {
    return (
      <div className="space-y-6">
        <Link
          to="/admin/users"
          className="inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Users</span>
        </Link>

        <Card padding="md" className="max-w-[720px]">
          <EmptyState
            icon={UserX}
            title="User not found"
            description="The requested user account could not be found."
            action={
              <Button variant="secondary" onClick={() => navigate('/admin/users')}>
                Back to Users
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  const isSelf = currentUser?.id === user.id;
  const isRoleChanged = pendingRole !== user.globalRole;
  const isDemotingAdmin =
    can({ globalRole: user.globalRole }, 'view:admin') &&
    !can({ globalRole: pendingRole }, 'view:admin');

  const handleConfirmRoleChange = async () => {
    try {
      await updateRoleMutation.mutateAsync({
        userId: user.id,
        body: { globalRole: pendingRole },
      });
      setRoleDialogOpen(false);
    } catch {
      setPendingRole(user.globalRole);
      setRoleDialogOpen(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    try {
      await updateStatusMutation.mutateAsync({
        userId: user.id,
        body: { isActive: !user.isActive },
      });
      setStatusDialogOpen(false);
    } catch {
      setStatusDialogOpen(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/admin/users"
          className="mb-3 inline-flex items-center gap-1.5 rounded text-[13px] font-medium text-muted transition-colors duration-150 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Users</span>
        </Link>

        <PageHeader
          title={user.fullName}
          description={user.email}
          breadcrumbs={[
            { label: 'Workspace', to: '/overview' },
            { label: 'Users', to: '/admin/users' },
            { label: user.fullName },
          ]}
        />
      </div>

      <div className="max-w-[720px] space-y-6">
        {/* Top Summary Card */}
        <Card padding="md" className="mb-6 p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4 min-w-0">
              <Avatar fullName={user.fullName} size="lg" />
              <div className="min-w-0 space-y-1">
                <h2 className="truncate text-lg font-semibold text-text">
                  {user.fullName}
                </h2>
                <p className="truncate text-sm text-muted">{user.email}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="role" value={user.globalRole} size="md" />
              <Badge
                variant="status"
                value={user.isActive ? 'Active' : 'Inactive'}
                size="md"
              />
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-[13px] text-muted">
            <span>
              Member since{' '}
              <span className="font-medium text-text tabular-nums">
                {formatDate(user.createdAt)}
              </span>
            </span>
            <span>
              Last login:{' '}
              <span className="font-medium text-text tabular-nums">
                {user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Never'}
              </span>
            </span>
            <span>
              Capacity:{' '}
              <span className="font-medium text-text tabular-nums">
                {user.configuredCapacityHours} hours/week
              </span>
            </span>
          </div>
        </Card>

        {/* CARD B — Role Management */}
        <Card padding="md" className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
            <h2 className="text-[20px] font-semibold leading-snug text-text">Role</h2>
            <Badge variant="role" value={user.globalRole} />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Select
              label="Global Role"
              value={pendingRole}
              onChange={(e) => setPendingRole(e.target.value as GlobalRole)}
              options={ROLE_OPTIONS}
              disabled={updateRoleMutation.isPending}
              containerClassName="sm:max-w-xs"
            />

            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={!isRoleChanged || updateRoleMutation.isPending}
              onClick={() => setRoleDialogOpen(true)}
            >
              Update Role
            </Button>
          </div>
        </Card>

        {/* CARD C — Account Status */}
        <Card padding="md" className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
            <h2 className="text-[20px] font-semibold leading-snug text-text">
              Account Status
            </h2>
            <Badge
              variant="status"
              value={user.isActive ? 'Active' : 'Inactive'}
            />
          </div>

          <p className="text-sm text-muted">
            {user.isActive
              ? 'User can sign in and access the workspace.'
              : 'User cannot sign in. Existing sessions are invalidated.'}
          </p>

          {isSelf ? (
            <p className="text-[13px] text-muted">
              You cannot change your own account status from this page.
            </p>
          ) : (
            <div>
              <Button
                type="button"
                variant={user.isActive ? 'destructive' : 'primary'}
                size="md"
                disabled={updateStatusMutation.isPending}
                onClick={() => setStatusDialogOpen(true)}
              >
                {user.isActive ? 'Deactivate Account' : 'Activate Account'}
              </Button>
            </div>
          )}
        </Card>

        {/* CARD D — Activity Info */}
        <Card padding="md" className="bg-surface/70 p-6 space-y-3">
          <h2 className="text-base font-semibold text-text">Activity</h2>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-text">
            <span>
              Created{' '}
              <span className="font-medium tabular-nums">
                {formatDate(user.createdAt)}
              </span>
            </span>
            <span>
              Last login{' '}
              <span className="font-medium tabular-nums">
                {user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Never'}
              </span>
            </span>
          </div>
          <p className="text-[13px] text-muted">
            All changes to user accounts are recorded in the audit trail.
          </p>
        </Card>
      </div>

      <ConfirmDialog
        open={roleDialogOpen}
        onOpenChange={setRoleDialogOpen}
        title="Change user role?"
        description={`This will change ${user.fullName}'s global role to ${pendingRole}. This action is audited.`}
        confirmLabel="Update Role"
        variant={isDemotingAdmin ? 'destructive' : 'default'}
        loading={updateRoleMutation.isPending}
        onConfirm={handleConfirmRoleChange}
      />

      <ConfirmDialog
        open={statusDialogOpen}
        onOpenChange={setStatusDialogOpen}
        title={user.isActive ? 'Deactivate this account?' : 'Activate this account?'}
        description={
          user.isActive
            ? 'User will be signed out and unable to sign in until reactivated.'
            : 'User will be able to sign in again.'
        }
        confirmLabel={user.isActive ? 'Deactivate Account' : 'Activate Account'}
        variant={user.isActive ? 'destructive' : 'default'}
        loading={updateStatusMutation.isPending}
        onConfirm={handleConfirmStatusChange}
      />
    </div>
  );
}
