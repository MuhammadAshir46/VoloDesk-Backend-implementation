import * as React from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useProjectsList } from '@/hooks/useProjects';
import type { Project } from '@/types/api';

// Phase 7: project.updated and membership.changed events
// invalidate projectKeys.lists() — the project tree
// auto-refreshes. No additional socket listener needed.

const MAX_TREE_ITEMS = 5;

function getProjectTimestamp(project: Project): number {
  const raw = project.updatedAt || project.createdAt;
  const ms = new Date(raw).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export interface SidebarProjectTreeProps {
  submenuId?: string;
  onNavigate?: () => void;
}

export function SidebarProjectTree({
  submenuId = 'projects-submenu',
  onNavigate,
}: SidebarProjectTreeProps) {
  const projectsQuery = useProjectsList({ page: 1, limit: 10 });

  const sortedProjects = React.useMemo(() => {
    const rows = projectsQuery.data?.data ?? [];
    return [...rows].sort(
      (a, b) => getProjectTimestamp(b) - getProjectTimestamp(a),
    );
  }, [projectsQuery.data?.data]);

  if (projectsQuery.isError) {
    return null;
  }

  if (projectsQuery.isLoading && !projectsQuery.data) {
    return (
      <ul
        id={submenuId}
        role="group"
        aria-label="Loading recent projects"
        className="mt-1 ml-4 space-y-1 border-l border-border pl-2.5"
      >
        {Array.from({ length: 3 }, (_, idx) => (
          <li key={idx} aria-hidden="true">
            <div className="h-6 w-full animate-pulse rounded-md bg-border/60" />
          </li>
        ))}
      </ul>
    );
  }

  if (sortedProjects.length === 0) {
    return null;
  }

  const visibleProjects = sortedProjects.slice(0, MAX_TREE_ITEMS);
  const totalProjects = projectsQuery.data?.meta?.total ?? sortedProjects.length;
  const remainingCount = Math.max(0, totalProjects - visibleProjects.length);

  return (
    <ul
      id={submenuId}
      role="group"
      aria-label="Recent projects"
      className="mt-1 ml-4 space-y-0.5 border-l border-border pl-2.5"
    >
      {visibleProjects.map((project) => (
        <li key={project.id}>
          <NavLink
            to={`/projects/${project.id}`}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'flex h-8 items-center rounded-button px-2.5 text-[13px] transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                isActive
                  ? 'bg-primary-soft font-semibold text-primary'
                  : 'font-medium text-muted hover:bg-surface hover:text-text',
              )
            }
          >
            <span className="truncate">{project.title}</span>
          </NavLink>
        </li>
      ))}

      <li className="pt-1">
        <Link
          to="/projects"
          onClick={onNavigate}
          className={cn(
            'flex items-center justify-between gap-1.5 rounded-button px-2.5 py-1.5 text-xs font-medium text-primary',
            'transition-colors duration-150 hover:bg-primary-soft/60',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
          )}
        >
          <span>View all projects</span>
          <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
        </Link>
        {remainingCount > 0 && (
          <p className="px-2.5 pt-0.5 text-[11px] text-muted tabular-nums">
            View {remainingCount} more
          </p>
        )}
      </li>
    </ul>
  );
}
