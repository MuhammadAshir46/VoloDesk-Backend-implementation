import { X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import type { Priority, ProjectStatus, Team } from '@/types/api';

export interface ProjectFilterValues {
  teamId?: string;
  status?: ProjectStatus;
  priority?: Priority;
}

export interface ProjectFilterBarProps {
  teams: Team[];
  isLoadingTeams: boolean;
  filters: ProjectFilterValues;
  onChange: (next: ProjectFilterValues) => void;
  onClearAll: () => void;
  activeFilterCount: number;
}

const STATUS_OPTIONS = [
  { value: 'Active', label: 'Active' },
  { value: 'OnHold', label: 'On Hold' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Archived', label: 'Archived' },
];

const PRIORITY_OPTIONS = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'CRITICAL', label: 'Critical' },
];

export function ProjectFilterBar({
  teams,
  isLoadingTeams,
  filters,
  onChange,
  onClearAll,
  activeFilterCount,
}: ProjectFilterBarProps) {
  const teamOptions = teams.map((team) => ({
    value: team.id,
    label: team.name,
  }));

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <Select
        aria-label="Filter by team"
        placeholder="All teams"
        disabled={isLoadingTeams}
        value={filters.teamId ?? ''}
        onChange={(e) =>
          onChange({
            ...filters,
            teamId: e.target.value || undefined,
          })
        }
        options={teamOptions}
        containerClassName="sm:w-52"
      />

      <Select
        aria-label="Filter by status"
        placeholder="All statuses"
        value={filters.status ?? ''}
        onChange={(e) =>
          onChange({
            ...filters,
            status: (e.target.value as ProjectStatus) || undefined,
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
