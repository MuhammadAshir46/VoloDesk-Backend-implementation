import * as React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';

export interface RequireAdminProps {
  children?: React.ReactNode;
}

export function RequireAdmin({ children }: RequireAdminProps) {
  const { user, status } = useAuth();
  const warnedRef = React.useRef(false);

  const isLoading = status === 'loading' || !user;
  const isAdmin = user?.globalRole === 'Administrator';

  React.useEffect(() => {
    if (!isLoading && !isAdmin && !warnedRef.current) {
      warnedRef.current = true;
      toast.warning('Administrator access required');
    }
  }, [isLoading, isAdmin]);

  if (isLoading) {
    return null;
  }

  if (!isAdmin) {
    return <Navigate to="/overview" replace />;
  }

  return <>{children ?? <Outlet />}</>;
}
