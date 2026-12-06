import * as React from 'react';
import { NavLink, useLocation, useParams } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { useAuth } from '@/hooks/useAuth';
import { useProjectContext } from '@/hooks/useProjectContext';
import { cn } from '@/lib/cn';
import { can } from '@/lib/permissions';

// Phase 7: project.updated event (from socket) invalidates
// projectKeys.detail(projectId) which feeds useProjectContext
// -> useProjectPermissions -> tab visibility updates
// automatically. No tab-specific socket logic needed.

type TabDef = {
  id: string;
  label: string;
  pathSuffix: string;
  end: boolean;
  comingSoon?: boolean;
  comingSoonHint?: string;
};

const TABS: TabDef[] = [
  { id: 'overview', label: 'Overview', pathSuffix: '', end: true },
  { id: 'tasks', label: 'Tasks', pathSuffix: '/tasks', end: false },
  { id: 'board', label: 'Board', pathSuffix: '/boards', end: false },
  { id: 'members', label: 'Members', pathSuffix: '/members', end: false },
  {
    id: 'analytics',
    label: 'Analytics',
    pathSuffix: '/analytics',
    end: true,
    comingSoon: true,
    comingSoonHint: 'Backend Phase 10',
  },
  {
    id: 'insights',
    label: 'PIRAE',
    pathSuffix: '/insights',
    end: true,
    comingSoon: true,
    comingSoonHint: 'Backend Phase 11',
  },
  {
    id: 'activity',
    label: 'Activity',
    pathSuffix: '/activity',
    end: true,
    comingSoon: true,
    comingSoonHint: 'Backend Phase 11',
  },
];

export function ProjectTabs(): React.ReactElement | null {
  const { projectId } = useParams<{ projectId?: string }>();
  const location = useLocation();
  const { user } = useAuth();
  const { myRole } = useProjectContext(projectId);
  const containerRef = React.useRef<HTMLDivElement>(null);

  if (!projectId || !user) return null;

  const projectRole = myRole ?? null;
  const authCtx = {
    globalRole: user.globalRole,
    projectRole,
  };
  const canSeeMembersTab = can(authCtx, 'manage:project-members');

  const visibleTabs = TABS.filter((tab) => {
    if (tab.id === 'members' && !canSeeMembersTab) return false;
    return true;
  });

  const normalizedPath = location.pathname.replace(/\/+$/, '') || '/';

  const isActive = (tab: TabDef): boolean => {
    const fullPath = `/projects/${projectId}${tab.pathSuffix}`;
    return tab.end
      ? normalizedPath === fullPath
      : normalizedPath === fullPath ||
          normalizedPath.startsWith(`${fullPath}/`);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const activeIdx = visibleTabs.findIndex(isActive);
    if (activeIdx === -1) return;

    let nextIdx = -1;
    if (e.key === 'ArrowRight') {
      nextIdx = (activeIdx + 1) % visibleTabs.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (activeIdx - 1 + visibleTabs.length) % visibleTabs.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = visibleTabs.length - 1;
    } else {
      return;
    }

    e.preventDefault();
    const nextTab = visibleTabs[nextIdx];
    if (!nextTab) return;

    const el = containerRef.current?.querySelector<HTMLAnchorElement>(
      `[data-tab-id="${nextTab.id}"]`,
    );
    el?.focus();
    el?.click();
  };

  return (
    <nav
      role="tablist"
      aria-label="Project sections"
      onKeyDown={handleKeyDown}
      className="border-b border-border"
    >
      <div ref={containerRef} className="-mb-px flex gap-1 overflow-x-auto">
        {visibleTabs.map((tab) => {
          const active = isActive(tab);
          const fullPath = `/projects/${projectId}${tab.pathSuffix}`;
          return (
            <NavLink
              key={tab.id}
              to={fullPath}
              end={tab.end}
              data-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              aria-current={active ? 'page' : undefined}
              tabIndex={active ? 0 : -1}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap',
                'px-3 py-2.5 text-sm font-medium',
                'border-b-2 transition-colors duration-150',
                'focus-visible:outline-none focus-visible:ring-2',
                'focus-visible:ring-primary focus-visible:ring-offset-2',
                'rounded-t-sm',
                active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted hover:border-border hover:text-text',
              )}
            >
              <span>{tab.label}</span>
              {tab.comingSoon && tab.comingSoonHint && (
                <Tooltip content={tab.comingSoonHint}>
                  <span className="inline-flex items-center">
                    <Clock
                      className="h-3 w-3 text-muted"
                      aria-label="Coming soon"
                    />
                  </span>
                </Tooltip>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
