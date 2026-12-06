import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { authApi } from '@/api/auth';
import { createUser, updateUserRole, updateUserStatus } from '@/api/users';
import { useAuth } from '@/hooks/useAuth';
import { userKeys } from '@/hooks/useUsers';
import {
  ApiClientError,
  type ChangePasswordRequest,
  type UpdateProfileRequest,
  type UpdateUserRoleRequest,
  type UpdateUserStatusRequest,
} from '@/types/api';

export function useCreateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createUser,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: userKeys.lists() });
    },
    onError: () => {
      // Form handles 409 USER_ALREADY_EXISTS and 422 validation errors inline;
      // global interceptor handles 403/429/500+.
    },
  });
}

export function useUpdateUserRole() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userId, body }: { userId: string; body: UpdateUserRoleRequest }) =>
      updateUserRole(userId, body),
    onSuccess: async (user) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: userKeys.detail(user.id) }),
        queryClient.invalidateQueries({ queryKey: userKeys.lists() }),
      ]);
      toast.success('User role updated');
    },
    onError: (err: unknown) => {
      if (
        err instanceof ApiClientError &&
        (err.code === 'LAST_ADMIN_PROTECTED' || err.status === 409) &&
        !err.handledByInterceptor
      ) {
        toast.error('Cannot demote the last active Administrator.');
      }
    },
  });
}

export function useUpdateUserStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userId, body }: { userId: string; body: UpdateUserStatusRequest }) =>
      updateUserStatus(userId, body),
    onSuccess: async (user) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: userKeys.detail(user.id) }),
        queryClient.invalidateQueries({ queryKey: userKeys.lists() }),
      ]);
      toast.success(user.isActive ? 'User account activated' : 'User account deactivated');
    },
    onError: (err: unknown) => {
      if (
        err instanceof ApiClientError &&
        (err.code === 'LAST_ADMIN_PROTECTED' || err.status === 409) &&
        !err.handledByInterceptor
      ) {
        toast.error('Cannot deactivate the last active Administrator.');
      }
    },
  });
}

export function useUpdateProfile() {
  const { refreshUser } = useAuth();

  return useMutation({
    mutationFn: (body: UpdateProfileRequest) => authApi.updateProfile(body),
    onSuccess: async () => {
      await refreshUser();
      toast.success('Profile updated');
    },
    onError: () => {
      // Form surfaces 422 validation errors inline; global interceptor handles 403/409/429/500+.
    },
  });
}

export function useChangePassword() {
  const { logout } = useAuth();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: (body: ChangePasswordRequest) => authApi.changePassword(body),
    onSuccess: async () => {
      toast.success('Password changed. Please log in again.');
      await logout();
      navigate('/login', { replace: true });
    },
    onError: () => {
      // Form surfaces 401 (incorrect current password) and 422 validation errors inline.
    },
  });
}
