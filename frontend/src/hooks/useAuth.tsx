import * as React from 'react';
import { authApi } from '@/api/auth';
import { queryClient } from '@/lib/queryClient';
import {
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setTokens,
} from '@/lib/tokenStore';
import type { User } from '@/types/api';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  user: User | null;
  status: AuthStatus;
  login: (email: string, password: string, remember?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [status, setStatus] = React.useState<AuthStatus>('loading');

  React.useEffect(() => {
    let active = true;

    async function bootstrapSession() {
      const accessToken = getAccessToken();
      const refreshToken = getRefreshToken();

      if (!accessToken && !refreshToken) {
        if (active) {
          setUser(null);
          setStatus('unauthenticated');
        }
        return;
      }

      try {
        if (!accessToken && refreshToken) {
          const refreshed = await authApi.refresh({ refreshToken });
          setTokens(refreshed);
        }
        const currentUser = await authApi.me();
        if (active) {
          setUser(currentUser);
          setStatus('authenticated');
        }
      } catch {
        clearTokens();
        if (active) {
          setUser(null);
          setStatus('unauthenticated');
        }
      }
    }

    void bootstrapSession();

    return () => {
      active = false;
    };
  }, []);

  const login = React.useCallback(
    async (email: string, password: string, remember = true): Promise<void> => {
      const tokens = await authApi.login({ email, password });
      setTokens(tokens, { remember });

      try {
        const currentUser = await authApi.me();
        setUser(currentUser);
        setStatus('authenticated');
      } catch (err: unknown) {
        clearTokens();
        setUser(null);
        setStatus('unauthenticated');
        throw err;
      }
    },
    [],
  );

  const logout = React.useCallback(async (): Promise<void> => {
    const refreshToken = getRefreshToken();
    if (refreshToken) {
      await authApi.logout({ refreshToken }).catch(() => {
        // Best-effort revocation — always clear local session state
      });
    }

    // DEFERRED — Phase 7: disconnect Socket.IO client instance here

    clearTokens();
    queryClient.clear();
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const refreshUser = React.useCallback(async (): Promise<void> => {
    const currentUser = await authApi.me();
    setUser(currentUser);
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      login,
      logout,
      refreshUser,
    }),
    [user, status, login, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
