import * as React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { can } from '@/lib/permissions';

export interface RequireTeamManagerProps {
  children?: React.ReactNode;
}

export function RequireTeamManager({ children }: RequireTeamManagerProps) {
  const { user, status } = useAuth();
  const warnedRef = React.useRef(false);

  const isLoading = status === 'loading' || !user;

  const canManage = user
    ? can({ globalRole: user.globalRole }, 'edit:teams') ||
      can({ globalRole: user.globalRole }, 'manage:team-members')
    : false;

  React.useEffect(() => {
    if (!isLoading && !canManage && !warnedRef.current) {
      warnedRef.current = true;
      toast.warning('Administrator or Project Manager access required');
    }
  }, [isLoading, canManage]);

  if (isLoading) {
    return null;
  }

  if (!canManage) {
    return <Navigate to="/teams" replace />;
  }

  return <>{children ?? <Outlet />}</>;
}
