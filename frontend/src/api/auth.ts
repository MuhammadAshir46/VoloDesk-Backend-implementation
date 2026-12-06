import axios, { AxiosError } from 'axios';
import { api } from '@/lib/axios';
import { getAccessToken } from '@/lib/tokenStore';
import {
  ApiClientError,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type ChangePasswordRequest,
  type LoginRequest,
  type LoginResponse,
  type LogoutRequest,
  type RefreshRequest,
  type TokenPair,
  type UpdateProfileRequest,
  type User,
} from '@/types/api';

/**
 * Dedicated Axios instance without the 401 refresh interceptor
 * so login/refresh/logout never trigger recursive refresh loops.
 */
const authHttp = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

function toApiClientError(rawError: unknown): ApiClientError {
  if (rawError instanceof ApiClientError) {
    return rawError;
  }
  if (axios.isAxiosError<ApiErrorResponse>(rawError)) {
    const err = rawError as AxiosError<ApiErrorResponse>;
    const status = err.response?.status ?? 0;
    const payload = err.response?.data?.error;
    const retryAfterHeader = err.response?.headers?.['retry-after'];
    const retryAfterSeconds =
      typeof retryAfterHeader === 'string' ? Number.parseInt(retryAfterHeader, 10) : undefined;

    return new ApiClientError({
      status,
      code: payload?.code ?? (status === 0 ? 'NETWORK_ERROR' : 'AUTH_ERROR'),
      message:
        payload?.message ??
        (status === 0
          ? 'Unable to reach VoloDesk server. Check your connection.'
          : err.message || 'Authentication request failed.'),
      details: payload?.details,
      retryAfterSeconds: Number.isNaN(retryAfterSeconds) ? undefined : retryAfterSeconds,
      handledByInterceptor: false,
    });
  }

  return new ApiClientError({
    status: 500,
    code: 'UNKNOWN_ERROR',
    message: 'An unexpected error occurred.',
  });
}

export const authApi = {
  async login(body: LoginRequest): Promise<LoginResponse> {
    try {
      const res = await authHttp.post<ApiSuccessResponse<LoginResponse>>('/auth/login', body);
      return res.data.data;
    } catch (err: unknown) {
      throw toApiClientError(err);
    }
  },

  async refresh(body: RefreshRequest): Promise<TokenPair> {
    try {
      const res = await authHttp.post<ApiSuccessResponse<TokenPair>>('/auth/refresh', body);
      return res.data.data;
    } catch (err: unknown) {
      throw toApiClientError(err);
    }
  },

  async logout(body: LogoutRequest): Promise<void> {
    const accessToken = getAccessToken();
    try {
      await authHttp.post<ApiSuccessResponse<null>>('/auth/logout', body, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
    } catch (err: unknown) {
      throw toApiClientError(err);
    }
  },

  async me(): Promise<User> {
    return api.get<User>('/auth/me');
  },

  // Phase 2 endpoint stub — hits real PATCH /auth/me
  async updateProfile(body: UpdateProfileRequest): Promise<User> {
    return api.patch<User, UpdateProfileRequest>('/auth/me', body);
  },

  // Phase 2 endpoint stub — hits real PATCH /auth/password
  async changePassword(body: ChangePasswordRequest): Promise<void> {
    await api.patch<null, ChangePasswordRequest>('/auth/password', body);
  },
};
