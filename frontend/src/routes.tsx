/* eslint-disable react-refresh/only-export-components */
import * as React from 'react';
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { AppShell } from '@/components/layout/AppShell';
import { RequireAdmin } from '@/components/auth/RequireAdmin';
import { RequireTeamManager } from '@/components/auth/RequireTeamManager';
import { Login } from '@/pages/auth/Login';
import { AccountLocked } from '@/pages/auth/AccountLocked';
import { SessionExpired } from '@/pages/auth/SessionExpired';
import { Overview } from '@/pages/dashboard/Overview';
import { Profile } from '@/pages/profile/Profile';
import { TeamDirectory } from '@/pages/teams/TeamDirectory';
import { CreateTeam } from '@/pages/teams/CreateTeam';
import { TeamDetails } from '@/pages/teams/TeamDetails';
import { ManageTeamMembers } from '@/pages/teams/ManageTeamMembers';
import { ProjectDirectory } from '@/pages/projects/ProjectDirectory';
import { ProjectDetails } from '@/pages/projects/ProjectDetails';
import { ProjectMembers } from '@/pages/projects/ProjectMembers';
import { TaskList } from '@/pages/tasks/TaskList';
import { KanbanPage } from '@/pages/kanban/KanbanPage';
import { UserDirectory } from '@/pages/admin/users/UserDirectory';
import { CreateUser } from '@/pages/admin/users/CreateUser';
import { UserDetails } from '@/pages/admin/users/UserDetails';
import { RoleManagement } from '@/pages/admin/roles/RoleManagement';
import { ComingSoon } from '@/pages/ComingSoon';
import { NotFound } from '@/pages/NotFound';

function FullPageSessionSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading workspace session"
      className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4"
    >
      <div className="flex flex-col items-center gap-4">
        <img src="/logo.svg" alt="VoloDesk" className="h-12 w-12 animate-pulse" />
        <div className="w-48 space-y-2">
          <div className="h-3 w-full animate-pulse rounded bg-border/80" />
          <div className="mx-auto h-3 w-32 animate-pulse rounded bg-border/60" />
        </div>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <FullPageSessionSkeleton />;
  }

  if (status === 'unauthenticated') {
    const nextTarget = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(nextTarget)}`} replace />;
  }

  return <>{children}</>;
}

export const router = createBrowserRouter([
  {
    path: '/login',
    element: <Login />,
  },
  {
    path: '/account-locked',
    element: <AccountLocked />,
  },
  {
    path: '/session-expired',
    element: <SessionExpired />,
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      {
        index: true,
        element: <Navigate to="/overview" replace />,
      },
      {
        path: 'overview',
        element: <Overview />,
      },
      {
        path: 'my-tasks',
        element: (
          <ComingSoon
            title="My Tasks"
            description="Aggregated task list across all your projects. Requires a cross-project aggregation endpoint not yet built."
            badgeLabel="Backend Phase 6+"
            badgeTone="info"
          />
        ),
      },
      {
        path: 'inbox',
        element: (
          <ComingSoon
            title="Inbox"
            description="Notifications and updates. Backend notifications module is Phase 8; frontend integration follows in Phase 6."
            badgeLabel="Backend Phase 8"
            badgeTone="info"
          />
        ),
      },
      {
        path: 'teams',
        children: [
          { index: true, element: <TeamDirectory /> },
          {
            path: 'new',
            element: (
              <RequireAdmin>
                <CreateTeam />
              </RequireAdmin>
            ),
          },
          {
            path: ':teamId',
            element: <TeamDetails />,
          },
          {
            path: ':teamId/members',
            element: (
              <RequireTeamManager>
                <ManageTeamMembers />
              </RequireTeamManager>
            ),
          },
        ],
      },
      {
        path: 'projects',
        children: [
          { index: true, element: <ProjectDirectory /> },
          {
            path: ':projectId',
            element: <ProjectDetails />,
          },
          {
            path: ':projectId/members',
            element: <ProjectMembers />,
          },
          {
            path: ':projectId/tasks',
            element: <TaskList />,
          },
          {
            path: ':projectId/boards',
            element: <KanbanPage />,
          },
          {
            path: ':projectId/analytics',
            element: (
              <ComingSoon
                title="Analytics"
                description="Project analytics — completion metrics, task distribution, priority breakdown, and workload per member. Backend analytics module is Phase 10."
                badgeLabel="Backend Phase 10"
                badgeTone="info"
              />
            ),
          },
          {
            path: ':projectId/insights',
            element: (
              <ComingSoon
                title="PIRAE Insights"
                description="Predictive risk insights — workload, delay, dependency, and priority risks with advisory recommendations. Backend PIRAE engine is Phase 11."
                badgeLabel="Backend Phase 11"
                badgeTone="info"
              />
            ),
          },
          {
            path: ':projectId/activity',
            element: (
              <ComingSoon
                title="Activity"
                description="Project activity feed — all audit-logged actions on this project. Backend audit module is Phase 11."
                badgeLabel="Backend Phase 11"
                badgeTone="info"
              />
            ),
          },
        ],
      },
      {
        path: 'tasks',
        element: (
          <ComingSoon
            title="Tasks"
            description="Tasks are managed per project. Open a project to view its task list."
            badgeTone="muted"
          />
        ),
      },
      {
        path: 'boards',
        element: (
          <ComingSoon
            title="Boards"
            description="Kanban boards are managed per project. Open a project to view its board."
            badgeTone="muted"
          />
        ),
      },
      {
        path: 'dependencies',
        element: (
          <ComingSoon
            title="Dependencies"
            description="Dependencies are managed per task. Open a project, then open a task to view or add dependencies."
            badgeTone="muted"
          />
        ),
      },
      {
        path: 'analytics',
        element: (
          <ComingSoon
            title="Analytics"
            description="Analytics is project-scoped. Open a project to view its analytics."
            badgeLabel="Backend Phase 10"
            badgeTone="info"
          />
        ),
      },
      {
        path: 'insights',
        element: (
          <ComingSoon
            title="PIRAE Insights"
            description="PIRAE risk insights are project-scoped. Open a project to view its risk assessment."
            badgeLabel="Backend Phase 11"
            badgeTone="info"
          />
        ),
      },
      {
        path: 'audit',
        element: (
          <ComingSoon
            title="Audit History"
            description="System-wide audit trail. Backend audit module is Phase 11."
            badgeLabel="Backend Phase 11"
            badgeTone="info"
          />
        ),
      },
      {
        path: 'profile',
        element: <Profile />,
      },
      {
        path: 'admin',
        element: (
          <RequireAdmin>
            <Outlet />
          </RequireAdmin>
        ),
        children: [
          {
            path: 'users',
            element: <UserDirectory />,
          },
          {
            path: 'users/new',
            element: <CreateUser />,
          },
          {
            path: 'users/:userId',
            element: <UserDetails />,
          },
          {
            path: 'roles',
            element: <RoleManagement />,
          },
          {
            path: 'settings',
            element: (
              <ComingSoon
                title="System Settings"
                description="Platform configuration. Backend admin settings module is partial."
                badgeLabel="Backend Phase 6+"
                badgeTone="info"
              />
            ),
          },
        ],
      },
      {
        path: '*',
        element: <NotFound />,
      },
    ],
  },
]);
