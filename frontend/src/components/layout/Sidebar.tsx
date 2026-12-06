import * as React from 'react';
import { NavLink } from 'react-router-dom';
import {
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Inbox,
  LayoutDashboard,
  ScrollText,
  Settings,
  ShieldCheck,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useAuth } from '@/hooks/useAuth';
import { useProjectsList } from '@/hooks/useProjects';
import { can, type PermissionAction } from '@/lib/permissions';
import { safeGetFlag, safeSetFlag, STORAGE_KEYS } from '@/lib/storageKeys';
import { SidebarProjectTree } from '@/components/layout/SidebarProjectTree';
import { Tooltip } from '@/components/ui/Tooltip';

interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  hasTree?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  requiredAction: PermissionAction;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'workspace',
    label: 'WORKSPACE',
    requiredAction: 'view:workspace',
    items: [
      { label: 'Overview', to: '/overview', icon: LayoutDashboard },
      { label: 'My Tasks', to: '/my-tasks', icon: CheckSquare },
      { label: 'Inbox', to: '/inbox', icon: Inbox },
    ],
  },
  {
    id: 'work-management',
    label: 'WORK MANAGEMENT',
    requiredAction: 'view:workspace',
    items: [
      { label: 'Teams', to: '/teams', icon: Users },
      {
        label: 'Projects',
        to: '/projects',
        icon: FolderKanban,
        hasTree: true,
      },
    ],
  },
  {
    id: 'insights-governance',
    label: 'INSIGHTS & GOVERNANCE',
    requiredAction: 'view:workspace',
    items: [
      { label: 'Audit History', to: '/audit', icon: ScrollText },
    ],
  },
  {
    id: 'administration',
    label: 'ADMINISTRATION',
    requiredAction: 'view:admin',
    items: [
      { label: 'Users', to: '/admin/users', icon: Users },
      { label: 'Roles', to: '/admin/roles', icon: ShieldCheck },
      { label: 'System Settings', to: '/admin/settings', icon: Settings },
    ],
  },
];

function readInitialProjectsExpanded(): boolean {
  return safeGetFlag(STORAGE_KEYS.sidebarProjectsExpanded) === true;
}

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onMobileClose,
}: SidebarProps) {
  const { user } = useAuth();
  const [projectsExpanded, setProjectsExpanded] = React.useState<boolean>(
    readInitialProjectsExpanded,
  );
  const autoExpandCheckedRef = React.useRef(false);

  const projectsQuery = useProjectsList({ page: 1, limit: 10 });

  React.useEffect(() => {
    if (autoExpandCheckedRef.current) return;
    if (!projectsQuery.data) return;

    autoExpandCheckedRef.current = true;
    const stored = safeGetFlag(STORAGE_KEYS.sidebarProjectsExpanded);
    const total =
      projectsQuery.data.meta?.total ?? projectsQuery.data.data.length;

    if (stored === null && total === 1) {
      setProjectsExpanded(true);
      safeSetFlag(STORAGE_KEYS.sidebarProjectsExpanded, true);
    }
  }, [projectsQuery.data]);

  const handleToggleProjectsExpanded = React.useCallback(() => {
    setProjectsExpanded((prev) => {
      const next = !prev;
      safeSetFlag(STORAGE_KEYS.sidebarProjectsExpanded, next);
      return next;
    });
  }, []);

  const visibleGroups = React.useMemo(() => {
    if (!user) return [];
    const ctx = { globalRole: user.globalRole };
    return NAV_GROUPS.filter((group) => can(ctx, group.requiredAction));
  }, [user]);

  const renderNavContent = (isCollapsed: boolean, isMobile: boolean) => {
    const submenuId = isMobile ? 'projects-submenu-mobile' : 'projects-submenu';

    return (
      <div className="flex h-full flex-col bg-white border-r border-border">
        {/* Brand header */}
        <div
          className={cn(
            'flex h-16 shrink-0 items-center border-b border-border',
            isCollapsed ? 'justify-center px-2' : 'justify-between px-4',
          )}
        >
          <NavLink
            to="/overview"
            onClick={isMobile ? onMobileClose : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-button focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
              isCollapsed && 'justify-center',
            )}
            aria-label="VoloDesk Overview"
          >
            <img
              src="/logo.svg"
              alt="VoloDesk"
              className="h-8 w-8 shrink-0"
            />
            {!isCollapsed && (
              <span className="text-[16px] font-semibold leading-none tracking-tight text-text whitespace-nowrap">
                VoloDesk
              </span>
            )}
          </NavLink>

          {isMobile && (
            <button
              type="button"
              onClick={onMobileClose}
              aria-label="Close navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-button text-muted hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Navigation groups */}
        <nav
          aria-label="Workspace navigation"
          className="flex-1 overflow-y-auto px-3 py-4 space-y-6"
        >
          {visibleGroups.map((group) => (
            <div key={group.id}>
              {!isCollapsed ? (
                <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wider text-muted select-none">
                  {group.label}
                </p>
              ) : (
                <div className="mx-auto mb-2 h-px w-8 bg-border" aria-hidden="true" />
              )}

              <ul className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const linkNode = (
                    <NavLink
                      to={item.to}
                      end={Boolean(item.hasTree)}
                      onClick={isMobile ? onMobileClose : undefined}
                      className={({ isActive }) =>
                        cn(
                          'group relative flex h-9 items-center rounded-button text-[13px] transition-colors duration-150 ease-out',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                          isCollapsed ? 'justify-center px-0' : 'flex-1 gap-2.5 px-3',
                          isActive
                            ? 'bg-primary-soft font-semibold text-primary'
                            : 'font-medium text-muted hover:bg-surface hover:text-text',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-primary"
                            />
                          )}
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0 transition-colors duration-150',
                              isActive ? 'text-primary' : 'text-muted group-hover:text-text',
                            )}
                            aria-hidden="true"
                          />
                          {!isCollapsed && (
                            <span className="truncate whitespace-nowrap">{item.label}</span>
                          )}
                        </>
                      )}
                    </NavLink>
                  );

                  if (item.hasTree) {
                    return (
                      <li key={item.label}>
                        {isCollapsed ? (
                          <Tooltip content={item.label} side="right">
                            {linkNode}
                          </Tooltip>
                        ) : (
                          <>
                            <div className="flex items-center gap-1">
                              {linkNode}
                              <button
                                type="button"
                                onClick={handleToggleProjectsExpanded}
                                aria-expanded={projectsExpanded}
                                aria-controls={submenuId}
                                aria-label={
                                  projectsExpanded
                                    ? 'Collapse projects tree'
                                    : 'Expand projects tree'
                                }
                                className={cn(
                                  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-button text-muted',
                                  'transition-colors duration-150 hover:bg-surface hover:text-text',
                                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                                )}
                              >
                                {projectsExpanded ? (
                                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            </div>
                            {projectsExpanded && (
                              <SidebarProjectTree
                                submenuId={submenuId}
                                onNavigate={isMobile ? onMobileClose : undefined}
                              />
                            )}
                          </>
                        )}
                      </li>
                    );
                  }

                  return (
                    <li key={item.label}>
                      {isCollapsed ? (
                        <Tooltip content={item.label} side="right">
                          {linkNode}
                        </Tooltip>
                      ) : (
                        linkNode
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Collapse toggle (desktop) */}
        {!isMobile && (
          <div className="shrink-0 border-t border-border p-3">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!isCollapsed}
              className={cn(
                'flex h-9 w-full items-center rounded-button text-[13px] font-medium text-muted',
                'transition-colors duration-150 hover:bg-surface hover:text-text',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
                isCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3',
              )}
            >
              <ChevronLeft
                className={cn(
                  'h-4 w-4 shrink-0 transition-transform duration-200 ease-out',
                  isCollapsed && 'rotate-180',
                )}
                aria-hidden="true"
              />
              {!isCollapsed && <span className="whitespace-nowrap">Collapse</span>}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'hidden lg:block shrink-0 transition-[width] duration-200 ease-out',
          collapsed ? 'w-[72px]' : 'w-[248px]',
        )}
      >
        <div className="sticky top-0 h-screen">{renderNavContent(collapsed, false)}</div>
      </aside>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-text/30 backdrop-blur-[1px]"
            onClick={onMobileClose}
            aria-hidden="true"
          />
          <aside className="relative z-50 h-full w-[248px] shrink-0 shadow-xl">
            {renderNavContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
