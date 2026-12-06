import { api } from '@/lib/axios';
import type {
  CreateUserRequest,
  PaginationMeta,
  UpdateUserRoleRequest,
  UpdateUserStatusRequest,
  User,
  UserListParams,
} from '@/types/api';

function buildUserQueryParams(params: UserListParams): Record<string, string | number | boolean> {
  const query: Record<string, string | number | boolean> = {};

  if (typeof params.page === 'number') query.page = params.page;
  if (typeof params.limit === 'number') query.limit = params.limit;

  const trimmedSearch = params.search?.trim();
  if (trimmedSearch) query.search = trimmedSearch;

  if (params.role) query.role = params.role;
  if (typeof params.isActive === 'boolean') query.isActive = params.isActive;

  return query;
}

export async function listUsers(
  params: UserListParams = {},
): Promise<{ data: User[]; meta: PaginationMeta }> {
  const result = await api.getWithMeta<User[]>('/users', {
    params: buildUserQueryParams(params),
  });

  const limit = params.limit ?? 20;
  const fallbackMeta: PaginationMeta = {
    page: params.page ?? 1,
    limit,
    total: result.data.length,
    totalPages: Math.max(1, Math.ceil(result.data.length / limit)),
  };

  return {
    data: result.data,
    meta: result.meta ?? fallbackMeta,
  };
}

export async function getUser(userId: string): Promise<User> {
  return api.get<User>(`/users/${userId}`);
}

export async function createUser(body: CreateUserRequest): Promise<User> {
  return api.post<User, CreateUserRequest>('/users', body);
}

export async function updateUserRole(
  userId: string,
  body: UpdateUserRoleRequest,
): Promise<User> {
  return api.patch<User, UpdateUserRoleRequest>(`/users/${userId}/role`, body);
}

export async function updateUserStatus(
  userId: string,
  body: UpdateUserStatusRequest,
): Promise<User> {
  return api.patch<User, UpdateUserStatusRequest>(`/users/${userId}/status`, body);
}
