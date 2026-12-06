import * as React from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { Breadcrumbs, PageHeaderProvider } from '@/components/layout/Breadcrumbs';
import { RightDrawerProvider } from '@/components/layout/RightDrawer';
import { cn } from '@/lib/cn';

const SIDEBAR_COLLAPSED_KEY = 'volodesk.sidebarCollapsed';

function readInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function AppShell() {
  const [collapsed, setCollapsed] = React.useState<boolean>(readInitialCollapsed);
  const [mobileOpen, setMobileOpen] = React.useState<boolean>(false);

  const handleToggleCollapse = React.useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  return (
    <RightDrawerProvider>
      <PageHeaderProvider>
        <div className="flex min-h-screen bg-canvas text-text">
          <a
            href="#main-content"
            className={cn(
              'sr-only',
              'focus:not-sr-only',
              'focus:absolute focus:top-4 focus:left-4 focus:z-50',
              'focus:rounded-md focus:bg-primary',
              'focus:px-4 focus:py-2',
              'focus:text-sm focus:font-medium focus:text-white',
              'focus:shadow-lg',
              'focus:outline-none',
              'focus:ring-2 focus:ring-white focus:ring-offset-2',
              'focus:ring-offset-primary',
            )}
          >
            Skip to main content
          </a>

          <Sidebar
            collapsed={collapsed}
            onToggleCollapse={handleToggleCollapse}
            mobileOpen={mobileOpen}
            onMobileClose={() => setMobileOpen(false)}
          />

          <div className="flex min-w-0 flex-1 flex-col">
            <Header onOpenMobileMenu={() => setMobileOpen(true)} />

            <main
              id="main-content"
              tabIndex={-1}
              className="flex-1 px-4 py-6 sm:px-6 lg:px-8"
            >
              <div className="mx-auto w-full max-w-[1280px]">
                <Breadcrumbs />
                <Outlet />
              </div>
            </main>
          </div>
        </div>
      </PageHeaderProvider>
    </RightDrawerProvider>
  );
}
