import * as React from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import * as Avatar from '@radix-ui/react-avatar';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Bell,
  ChevronRight,
  LogOut,
  Menu,
  Search,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { useAuth } from '@/hooks/useAuth';
import { useProjectDetails } from '@/hooks/useProjects';
import { SocketStatusChip } from '@/components/layout/SocketStatusChip';
import { Tooltip } from '@/components/ui/Tooltip';

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function HeaderBreadcrumb() {
  const { projectId } = useParams<{ projectId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  const isProjectRoute =
    Boolean(projectId) && /^\/projects\/[^/]+/.test(location.pathname);
  const projectQ = useProjectDetails(isProjectRoute ? projectId : undefined);

  const project = projectQ.isError ? undefined : projectQ.data;
  const crumbAriaLabel = project
    ? `VoloDesk — current project: ${project.title}`
    : 'VoloDesk home — go to Overview';

  return (
    <div
      aria-label={crumbAriaLabel}
      className="flex items-center gap-2 min-w-0"
    >
      <img
        src="/logo.svg"
        alt="VoloDesk"
        className="h-6 w-6 shrink-0 lg:hidden"
      />
      <button
        type="button"
        onClick={() => navigate('/overview')}
        className="hidden truncate rounded-sm text-sm text-muted transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 lg:inline-block"
        aria-label="VoloDesk home — go to Overview"
      >
        VoloDesk
      </button>
      {project ? (
        <>
          <ChevronRight
            className="hidden h-3 w-3 shrink-0 text-muted lg:inline-block"
            aria-hidden="true"
          />
          <span className="max-w-[240px] truncate whitespace-nowrap text-sm font-medium text-text">
            {project.title}
          </span>
        </>
      ) : isProjectRoute && projectQ.isLoading ? (
        <>
          <ChevronRight
            className="hidden h-3 w-3 shrink-0 text-muted lg:inline-block"
            aria-hidden="true"
          />
          <span className="truncate text-sm text-muted">Loading…</span>
        </>
      ) : null}
    </div>
  );
}

export interface HeaderProps {
  onOpenMobileMenu: () => void;
}

export function Header({ onOpenMobileMenu }: HeaderProps) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);

  const handleSearchClick = () => {
    toast.info('Search coming in a later phase');
  };

  const handleBellClick = () => {
    toast.info('No unread notifications');
  };

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setIsLoggingOut(false);
    }
  };

  const initials = user ? getInitials(user.fullName) : 'VD';

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border bg-white px-4 lg:px-6">
      {/* Left: mobile menu + workspace context breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className={cn(
            'inline-flex h-9 w-9 items-center justify-center rounded-button text-muted lg:hidden',
            'transition-colors duration-150 hover:bg-surface hover:text-text',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
          )}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <HeaderBreadcrumb />
      </div>

      {/* Center: search stub pill with ⌘K hint */}
      <div className="hidden sm:flex flex-1 justify-center max-w-md">
        <button
          type="button"
          onClick={handleSearchClick}
          aria-label="Search workspace"
          className={cn(
            'flex h-9 w-full items-center justify-between gap-3 rounded-full border border-border bg-surface px-3.5',
            'text-[13px] text-muted transition-colors duration-150 hover:border-primary/40 hover:bg-white hover:text-text',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
          )}
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <span className="truncate">Search projects, tasks, people...</span>
          </span>
          <kbd className="inline-flex shrink-0 items-center rounded border border-border bg-white px-1.5 py-0.5 text-[11px] font-medium text-muted">
            ⌘K
          </kbd>
        </button>
      </div>

      {/* Right: Socket status, notification bell, avatar dropdown */}
      <div className="flex items-center gap-2.5 shrink-0">
        <SocketStatusChip />

        <Tooltip content="Notifications" side="bottom">
          <button
            type="button"
            onClick={handleBellClick}
            aria-label="Notifications (0 unread)"
            className={cn(
              'relative inline-flex h-9 w-9 items-center justify-center rounded-button border border-border bg-white text-muted',
              'transition-colors duration-150 hover:bg-surface hover:text-text',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
            )}
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-surface border border-border px-1 text-[10px] font-semibold tabular-nums text-muted"
            >
              0
            </span>
          </button>
        </Tooltip>

        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Account menu"
              className={cn(
                'inline-flex items-center gap-2 rounded-full p-0.5 transition-opacity duration-150 hover:opacity-90',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
              )}
            >
              <Avatar.Root className="inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-primary/25 bg-primary-soft">
                <Avatar.Fallback className="text-xs font-semibold text-primary select-none">
                  {initials}
                </Avatar.Fallback>
              </Avatar.Root>
            </button>
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="end"
              sideOffset={8}
              className="z-50 w-60 rounded-card border border-border bg-white p-1.5 shadow-lg focus:outline-none"
            >
              <div className="px-2.5 py-2">
                <p className="truncate text-sm font-semibold text-text">
                  {user?.fullName ?? 'VoloDesk User'}
                </p>
                <p className="truncate text-xs text-muted">{user?.email ?? ''}</p>
                {user?.globalRole && (
                  <p className="mt-0.5 text-[11px] font-medium text-primary">
                    {user.globalRole}
                  </p>
                )}
              </div>

              <DropdownMenu.Separator className="my-1 h-px bg-border" />

              <DropdownMenu.Item
                onSelect={() => navigate('/profile')}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-button px-2.5 py-2 text-[13px] font-medium text-text',
                  'outline-none transition-colors duration-150 data-[highlighted]:bg-surface',
                )}
              >
                <UserIcon className="h-4 w-4 text-muted" aria-hidden="true" />
                <span>Profile</span>
              </DropdownMenu.Item>

              <DropdownMenu.Item
                disabled={isLoggingOut}
                onSelect={() => {
                  void handleLogout();
                }}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-button px-2.5 py-2 text-[13px] font-medium text-danger',
                  'outline-none transition-colors duration-150 data-[highlighted]:bg-danger/10',
                  'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
                )}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{isLoggingOut ? 'Logging out...' : 'Log out'}</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
