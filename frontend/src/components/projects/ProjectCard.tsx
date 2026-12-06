import { Calendar, Users } from 'lucide-react';
import { PriorityBadge } from '@/components/common/PriorityBadge';
import { ProjectStatusBadge } from '@/components/projects/ProjectStatusBadge';
import type { Project } from '@/types/api';

export interface ProjectCardProps {
  project: Project;
  onClick: () => void;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatCreatedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const diffMs = Date.now() - date.getTime();
  const diffDays = Math.floor(diffMs / 86_400_000);

  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays > 1 && diffDays < 30) return `${diffDays} days ago`;

  return date.toLocaleDateString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function ProjectCard({ project, onClick }: ProjectCardProps) {
  const hasRange = Boolean(project.startDate || project.endDate);
  const hasAnyDate = hasRange || Boolean(project.deadline);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer flex-col rounded-xl border border-[#E2E8F0] bg-white p-5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold leading-6 text-text">
          {project.title}
        </h3>
        <ProjectStatusBadge status={project.status} size="sm" />
      </div>

      <p className="mt-2 min-h-[2.5rem] line-clamp-2 text-sm leading-5 text-muted">
        {project.description ? (
          project.description
        ) : (
          <span className="italic">No description provided</span>
        )}
      </p>

      <div className="mt-4 flex items-center justify-between gap-2">
        <PriorityBadge priority={project.priority} size="sm" />
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted tabular-nums">
          <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {project.memberCount}{' '}
            {project.memberCount === 1 ? 'member' : 'members'}
          </span>
        </span>
      </div>

      {hasAnyDate && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
          {hasRange && (
            <span>
              {project.startDate ? formatDate(project.startDate) : 'TBD'} →{' '}
              {project.endDate ? formatDate(project.endDate) : 'TBD'}
            </span>
          )}
          {project.deadline && (
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Due {formatDate(project.deadline)}</span>
            </span>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs text-muted">
        <span className="tabular-nums">
          Created {formatCreatedDate(project.createdAt)}
        </span>
      </div>
    </button>
  );
}
