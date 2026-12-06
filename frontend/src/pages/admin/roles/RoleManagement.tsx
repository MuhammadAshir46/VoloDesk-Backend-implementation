import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { useUsersList } from '@/hooks/useUsers';
import type { GlobalRole, User } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { SkeletonCircle, SkeletonLine } from '@/components/ui/Skeleton';

const GLOBAL_ROLES: GlobalRole[] = [
  'Administrator',
  'Project Manager',
  'Team Member',
  'Viewer',
];

const ROLE_DESCRIPTIONS: Record<GlobalRole, string> = {
  Administrator:
    'Full workspace governance, user management, and all project access.',
  'Project Manager':
    'Manage projects, teams, and tasks within assigned scope.',
  'Team Member':
    'Execute tasks, comment, and collaborate on assigned projects.',
  Viewer: 'Read-only access to authorized projects and information.',
};

const MAX_USERS_PER_COLUMN = 5;

function RoleColumnSkeleton() {
  return (
    <Card padding="md" className="flex flex-col p-5 space-y-4" aria-hidden="true">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <SkeletonLine width="w-28" height="h-6" />
        <SkeletonLine width="w-14" height="h-4" />
      </div>
      <div className="space-y-1.5">
        <SkeletonLine width="w-full" height="h-3.5" />
        <SkeletonLine width="w-4/5" height="h-3.5" />
      </div>
      <div className="divide-y divide-border pt-1">
        {Array.from({ length: 3 }, (_, idx) => (
          <div key={idx} className="flex items-center gap-2.5 py-2.5">
            <SkeletonCircle size="sm" />
            <div className="flex-1 space-y-1.5">
              <SkeletonLine width="w-24" height="h-3.5" />
              <SkeletonLine width="w-32" height="h-3" />
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function RoleManagement() {
  const navigate = useNavigate();
  const { data, isLoading } = useUsersList({ page: 1, limit: 100 });

  const groupedUsers = React.useMemo(() => {
    const groups: Record<GlobalRole, User[]> = {
      Administrator: [],
      'Project Manager': [],
      'Team Member': [],
      Viewer: [],
    };

    for (const user of data?.data ?? []) {
      groups[user.globalRole].push(user);
    }

    return groups;
  }, [data]);

  const showOverLimitWarning = Boolean(data?.meta && data.meta.total > 100);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles"
        description="Workspace-wide role distribution."
        breadcrumbs={[
          { label: 'Workspace', to: '/overview' },
          { label: 'Roles' },
        ]}
      />

      <Card padding="sm" className="bg-surface px-4 py-3">
        <div className="flex items-start gap-2.5 text-[13px] text-muted">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <span>
            This is a read-only overview. Role changes are performed on individual
            user pages. All changes are audited.
          </span>
        </div>
      </Card>

      {showOverLimitWarning && (
        <Card
          padding="sm"
          role="status"
          className="border-warning/30 bg-warning/10 px-4 py-3"
        >
          <div className="flex items-start gap-2.5 text-[13px] text-text">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <span>
              Showing first 100 users. Full role breakdown requires pagination
              (planned for a future phase).
            </span>
          </div>
        </Card>
      )}

      {isLoading ? (
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
          aria-busy="true"
          aria-label="Loading role distribution"
        >
          {GLOBAL_ROLES.map((role) => (
            <RoleColumnSkeleton key={role} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {GLOBAL_ROLES.map((role) => {
            const roleUsers = groupedUsers[role];
            const visibleUsers = roleUsers.slice(0, MAX_USERS_PER_COLUMN);

            return (
              <Card key={role} padding="md" className="flex flex-col p-5">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                  <Badge variant="role" value={role} size="md" />
                  <span className="text-[13px] font-medium text-muted tabular-nums whitespace-nowrap">
                    {roleUsers.length}{' '}
                    {roleUsers.length === 1 ? 'user' : 'users'}
                  </span>
                </div>

                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  {ROLE_DESCRIPTIONS[role]}
                </p>

                <div className="mt-4 flex-1">
                  {roleUsers.length === 0 ? (
                    <p className="py-6 text-center text-[13px] text-muted">
                      No users with this role
                    </p>
                  ) : (
                    <>
                      <div className="divide-y divide-border">
                        {visibleUsers.map((member) => (
                          <button
                            key={member.id}
                            type="button"
                            onClick={() => navigate(`/admin/users/${member.id}`)}
                            className="flex w-full items-center gap-2.5 rounded-input px-2 py-2.5 text-left transition-colors duration-150 ease-out hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                          >
                            <Avatar fullName={member.fullName} size="sm" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13px] font-medium text-text">
                                {member.fullName}
                              </div>
                              <div className="truncate text-xs text-muted">
                                {member.email}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>

                      {roleUsers.length > MAX_USERS_PER_COLUMN && (
                        <p className="mt-2 border-t border-border pt-2.5 text-xs text-muted tabular-nums">
                          Showing {MAX_USERS_PER_COLUMN} of {roleUsers.length}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
