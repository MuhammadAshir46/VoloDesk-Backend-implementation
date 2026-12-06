import axios, {
  AxiosError,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios';
import { toast } from 'sonner';
import {
  ApiClientError,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type PaginationMeta,
  type TokenPair,
} from '@/types/api';
import { clearTokens, getAccessToken, getRefreshToken, setTokens } from '@/lib/tokenStore';

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean;
}

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

export const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

const refreshHttp = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

let refreshPromise: Promise<TokenPair> | null = null;
const rateLimitToastTimestamps = new Map<string, number>();
const RATE_LIMIT_TOAST_COOLDOWN_MS = 5000;

function isAuthBypassUrl(url?: string): boolean {
  if (!url) return false;
  return url.includes('/auth/login') || url.includes('/auth/refresh');
}

function parseRetryAfterSeconds(error: AxiosError<ApiErrorResponse>): number | undefined {
  const headerVal = error.response?.headers?.['retry-after'];
  if (typeof headerVal === 'string') {
    const parsed = Number.parseInt(headerVal, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function buildApiError(
  error: AxiosError<ApiErrorResponse>,
  handledByInterceptor = false,
): ApiClientError {
  const status = error.response?.status ?? 0;
  const payload = error.response?.data?.error;

  return new ApiClientError({
    status,
    code: payload?.code ?? (status === 0 ? 'NETWORK_ERROR' : 'UNKNOWN_ERROR'),
    message:
      payload?.message ??
      (status === 0
        ? 'Unable to reach VoloDesk server. Check your connection.'
        : error.message || 'An unexpected error occurred.'),
    details: payload?.details,
    retryAfterSeconds: parseRetryAfterSeconds(error),
    handledByInterceptor,
  });
}

async function performSingleFlightRefresh(): Promise<TokenPair> {
  if (refreshPromise) {
    return refreshPromise;
  }

  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    return Promise.reject(
      new ApiClientError({
        status: 401,
        code: 'REFRESH_TOKEN_MISSING',
        message: 'No refresh token available',
      }),
    );
  }

  refreshPromise = refreshHttp
    .post<ApiSuccessResponse<TokenPair>>('/auth/refresh', { refreshToken })
    .then((res) => {
      const tokens = res.data.data;
      setTokens(tokens);
      return tokens;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

function redirectTo(path: string): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname !== path) {
    window.location.assign(path);
  }
}

axiosInstance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const accessToken = getAccessToken();
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

axiosInstance.interceptors.response.use(
  (response) => response,
  async (rawError: unknown) => {
    if (!axios.isAxiosError<ApiErrorResponse>(rawError)) {
      return Promise.reject(rawError);
    }

    const originalRequest = rawError.config as RetryableRequestConfig | undefined;
    const status = rawError.response?.status ?? 0;
    const requestUrl = originalRequest?.url;

    // 401: Single-flight refresh & retry once (excluding /auth/login & /auth/refresh)
    if (
      status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthBypassUrl(requestUrl)
    ) {
      originalRequest._retry = true;
      try {
        const newTokens = await performSingleFlightRefresh();
        originalRequest.headers.Authorization = `Bearer ${newTokens.accessToken}`;
        return axiosInstance(originalRequest);
      } catch {
        clearTokens();
        redirectTo('/session-expired');
        return Promise.reject(buildApiError(rawError, true));
      }
    }

    // 423: Locked account (if outside /auth/login, redirect immediately)
    if (status === 423) {
      if (!requestUrl?.includes('/auth/login')) {
        clearTokens();
        redirectTo('/account-locked');
      }
      return Promise.reject(buildApiError(rawError, !requestUrl?.includes('/auth/login')));
    }

    // 429: Toast once per 5 seconds per endpoint
    if (status === 429) {
      const endpointKey = `${originalRequest?.method ?? 'GET'}:${requestUrl ?? 'unknown'}`;
      const now = Date.now();
      const lastShown = rateLimitToastTimestamps.get(endpointKey) ?? 0;
      if (now - lastShown >= RATE_LIMIT_TOAST_COOLDOWN_MS) {
        rateLimitToastTimestamps.set(endpointKey, now);
        toast.warning('Too many requests. Please wait a moment.');
      }
      return Promise.reject(buildApiError(rawError, true));
    }

    const errorCode = rawError.response?.data?.error?.code;

    // 409: Optimistic conflict (skip generic toast for specific domain codes handled by callers)
    if (status === 409) {
      if (
        errorCode === 'USER_ALREADY_EXISTS' ||
        errorCode === 'LAST_ADMIN_PROTECTED' ||
        errorCode === 'MEMBER_ALREADY_EXISTS' ||
        errorCode === 'LAST_TEAM_ADMIN_PROTECTED' ||
        // Phase 4: project member duplicate add
        errorCode === 'PROJECT_MEMBER_ALREADY_EXISTS' ||
        // Phase 5: task & dependency domain conflicts
        errorCode === 'TASK_BLOCKED_BY_DEPENDENCIES' ||
        errorCode === 'DEPENDENCY_CYCLE_DETECTED' ||
        errorCode === 'DEPENDENCY_ALREADY_EXISTS' ||
        errorCode === 'TASK_ALREADY_ASSIGNED' ||
        errorCode === 'PROJECT_ARCHIVED'
      ) {
        return Promise.reject(buildApiError(rawError, false));
      }
      toast.warning('This record was changed by someone else');
      return Promise.reject(buildApiError(rawError, true));
    }

    // 403: Forbidden (skip generic toast for LAST_ADMIN_PROTECTED so mutation can show specific guidance)
    if (status === 403) {
      if (
        errorCode === 'LAST_ADMIN_PROTECTED' ||
        errorCode === 'LAST_TEAM_ADMIN_PROTECTED'
      ) {
        return Promise.reject(buildApiError(rawError, false));
      }
      toast.error("You don't have permission for this action");
      return Promise.reject(buildApiError(rawError, true));
    }

    // 500+: Server error
    if (status >= 500) {
      toast.error('Something went wrong. Please try again.');
      return Promise.reject(buildApiError(rawError, true));
    }

    // 422 & other client errors pass through cleanly to caller/forms
    return Promise.reject(buildApiError(rawError, false));
  },
);

export interface PaginatedResult<T> {
  data: T;
  meta?: PaginationMeta;
}

export const api = {
  async get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const res = await axiosInstance.get<ApiSuccessResponse<T>>(url, config);
    return res.data.data;
  },

  async getWithMeta<T>(
    url: string,
    config?: AxiosRequestConfig,
  ): Promise<PaginatedResult<T>> {
    const res = await axiosInstance.get<ApiSuccessResponse<T>>(url, config);
    return {
      data: res.data.data,
      meta: res.data.meta,
    };
  },

  async post<T, B = unknown>(
    url: string,
    body?: B,
    config?: AxiosRequestConfig,
  ): Promise<T> {
    const res = await axiosInstance.post<ApiSuccessResponse<T>>(url, body, config);
    return res.data.data;
  },

  async patch<T, B = unknown>(
    url: string,
    body?: B,
    config?: AxiosRequestConfig,
  ): Promise<T> {
    const res = await axiosInstance.patch<ApiSuccessResponse<T>>(url, body, config);
    return res.data.data;
  },

  async put<T, B = unknown>(
    url: string,
    body?: B,
    config?: AxiosRequestConfig,
  ): Promise<T> {
    const res = await axiosInstance.put<ApiSuccessResponse<T>>(url, body, config);
    return res.data.data;
  },

  async delete<T = void>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const res = await axiosInstance.delete<ApiSuccessResponse<T>>(url, config);
    return res.data.data;
  },
};
