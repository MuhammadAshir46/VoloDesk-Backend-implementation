import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiClientError } from '@/types/api';

function handleGlobalQueryError(error: unknown): void {
  if (!(error instanceof ApiClientError)) {
    toast.error('Something went wrong. Please try again.');
    return;
  }

  // Already handled by axios interceptor (403, 409, 429, 500+, refresh redirect)
  // or intentionally surfaced inline by forms/auth guards (401, 422, 423).
  if (
    error.handledByInterceptor ||
    error.status === 401 ||
    error.status === 422 ||
    error.status === 423
  ) {
    return;
  }

  if (error.code === 'NETWORK_ERROR') {
    toast.error('Unable to connect to the server. Please check your network.');
    return;
  }

  if (error.message) {
    toast.error(error.message);
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => {
      handleGlobalQueryError(error);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      handleGlobalQueryError(error);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});
