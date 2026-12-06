import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, RotateCcw, Users } from 'lucide-react';
import { useUsersList } from '@/hooks/useUsers';
import type { GlobalRole, User } from '@/types/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { SearchInput } from '@/components/ui/SearchInput';
import { Select, type SelectOption } from '@/components/ui/Select';
import { DataTable, type DataTableColumn } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { EmptyState } from '@/components/ui/EmptyState';
import { Pagination } from '@/components/ui/Pagination';

type RoleFilter = 'all' | GlobalRole;
type StatusFilter = 'all' | 'active' | 'inactive';

const ROLE_FILTER_OPTIONS: SelectOption[] = [
  { value: 'all', label: 'All Roles' },
  { value: 'Administrator', label: 'Administrator' },
  { value: 'Project Manager', label: 'Project Manager' },
  { value: 'Team Member', label: 'Team Member' },
  { value: 'Viewer', label: 'Viewer' },
];

const STATUS_FILTER_OPTIONS: SelectOption[] = [
  { value: 'all', label: 'All Status' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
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

export function UserDirectory() {
  const navigate = useNavigate();

  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState('');
  const [role, setRole] = React.useState<RoleFilter>('all');
  const [status, setStatus] = React.useState<StatusFilter>('all');

  const hasFilters = search.length > 0 || role !== 'all' || status !== 'all';

  const { data, isLoading } = useUsersList({
    page,
    limit: 20,
    search: search || undefined,
    role: role === 'all' ? undefined : role,
    isActive: status === 'all' ? undefined : status === 'active',
  });

  const resetFilters = () => {
    setSearch('');
    setRole('all');
    setStatus('all');
    setPage(1);
  };

  const columns: DataTableColumn<User>[] = React.useMemo(
    () => [
      {
        key: 'user',
        header: 'User',
        render: (row) => (
          <div className="flex items-center gap-3 min-w-[200px]">
            <Avatar fullName={row.fullName} size="md" />
            <div className="min-w-0">
              <div className="truncate font-medium text-text">{row.fullName}</div>
              <div className="truncate text-xs text-muted">{row.email}</div>
            </div>
          </div>
        ),
      },
      {
        key: 'globalRole',
        header: 'Role',
        render: (row) => <Badge variant="role" value={row.globalRole} />,
      },
      {
        key: 'isActive',
        header: 'Status',
        render: (row) => (
          <Badge variant="status" value={row.isActive ? 'Active' : 'Inactive'} />
        ),
      },
      {
        key: 'lastLoginAt',
        header: 'Last Login',
        render: (row) => (
          <span className="text-[13px] text-muted tabular-nums whitespace-nowrap">
            {row.lastLoginAt ? formatDate(row.lastLoginAt) : 'Never'}
          </span>
        ),
      },
      {
        key: 'createdAt',
        header: 'Created',
        render: (row) => (
          <span className="text-[13px] text-muted tabular-nums whitespace-nowrap">
            {formatDate(row.createdAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const totalCount = data?.meta.total;
  const countDescription =
    totalCount !== undefined
      ? `${totalCount} ${totalCount === 1 ? 'user' : 'users'}${
          hasFilters ? ' matching filters' : ''
        }`
      : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        description={countDescription}
        breadcrumbs={[
          { label: 'Workspace', to: '/overview' },
          { label: 'Users' },
        ]}
        actions={
          <Button
            variant="primary"
            size="md"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => navigate('/admin/users/new')}
          >
            Create User
          </Button>
        }
      />

      <div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="w-full sm:w-72">
            <SearchInput
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Search by name or email"
              aria-label="Search users by name or email"
            />
          </div>

          <div className="w-full sm:w-48">
            <Select
              aria-label="Filter by role"
              value={role}
              onChange={(e) => {
                setRole(e.target.value as RoleFilter);
                setPage(1);
              }}
              options={ROLE_FILTER_OPTIONS}
            />
          </div>

          <div className="w-full sm:w-40">
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as StatusFilter);
                setPage(1);
              }}
              options={STATUS_FILTER_OPTIONS}
            />
          </div>

          {hasFilters && (
            <Button
              type="button"
              variant="ghost"
              size="md"
              leftIcon={<RotateCcw className="h-4 w-4" />}
              onClick={resetFilters}
            >
              Reset
            </Button>
          )}
        </div>

        <DataTable
          columns={columns}
          data={data?.data ?? []}
          keyField="id"
          loading={isLoading}
          onRowClick={(user) => navigate(`/admin/users/${user.id}`)}
          emptyState={
            <EmptyState
              icon={Users}
              title={hasFilters ? 'No users match your filters' : 'No users yet'}
              description={
                hasFilters
                  ? 'Try adjusting or resetting your filters.'
                  : 'Create your first user to get started.'
              }
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={resetFilters}>
                    Reset filters
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    onClick={() => navigate('/admin/users/new')}
                  >
                    Create User
                  </Button>
                )
              }
            />
          }
        />

        {data?.meta && data.meta.total > 0 && (
          <Pagination
            meta={data.meta}
            onPageChange={setPage}
            className="mt-4"
          />
        )}
      </div>
    </div>
  );
}
