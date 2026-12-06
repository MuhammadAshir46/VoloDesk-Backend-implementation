import { X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useProjectMembers } from '@/hooks/useProjects';
import type { Priority } from '@/types/api';
import type { TaskStatus } from '@/types/task';

export interface TaskFilterValues {
  status?: TaskStatus;
  priority?: Priority;
  assigneeId?: string;
}

export interface TaskFilterBarProps {
  projectId: string;
  filters: TaskFilterValues;
  onChange: (next: TaskFilterValues) => void;
  onClearAll: () => void;
  activeFilterCount: number;
}

const STATUS_OPTIONS = [
  { value: 'TODO', label: 'To Do' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'DONE', label: 'Done' },
];

const PRIORITY_OPTIONS = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'CRITICAL', label: 'Critical' },
];

export function TaskFilterBar({
  projectId,
  filters,
  onChange,
  onClearAll,
  activeFilterCount,
}: TaskFilterBarProps) {
  const membersQuery = useProjectMembers(projectId);
  const members = membersQuery.data ?? [];

  const assigneeOptions = members.map((member) => ({
    value: member.userId,
    label: member.user.fullName,
  }));

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <Select
        aria-label="Filter by status"
        placeholder="All statuses"
        value={filters.status ?? ''}
        onChange={(e) =>
          onChange({
            ...filters,
            status: (e.target.value as TaskStatus) || undefined,
          })
        }
        options={STATUS_OPTIONS}
        containerClassName="sm:w-44"
      />

      <Select
        aria-label="Filter by priority"
        placeholder="All priorities"
        value={filters.priority ?? ''}
        onChange={(e) =>
          onChange({
            ...filters,
            priority: (e.target.value as Priority) || undefined,
          })
        }
        options={PRIORITY_OPTIONS}
        containerClassName="sm:w-44"
      />

      <Select
        aria-label="Filter by assignee"
        placeholder={
          membersQuery.isLoading && !membersQuery.data
            ? 'Loading members...'
            : 'All assignees'
        }
        disabled={membersQuery.isLoading && !membersQuery.data}
        value={filters.assigneeId ?? ''}
        onChange={(e) =>
          onChange({
            ...filters,
            assigneeId: e.target.value || undefined,
          })
        }
        options={assigneeOptions}
        containerClassName="sm:w-52"
      />

      {activeFilterCount > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="md"
          leftIcon={<X className="h-4 w-4" />}
          onClick={onClearAll}
        >
          Clear filters
        </Button>
      )}
    </div>
  );
}
