export type GlobalRole =
  | 'Administrator'
  | 'Project Manager'
  | 'Team Member'
  | 'Viewer';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
  rule?: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: ApiErrorDetail[];
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorPayload;
}

export interface User {
  id: string;
  email: string;
  fullName: string;
  globalRole: GlobalRole;
  configuredCapacityHours: number;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse extends TokenPair {
  user?: User;
}

export interface RefreshRequest {
  refreshToken: string;
}

export interface LogoutRequest {
  refreshToken: string;
}

export interface UpdateProfileRequest {
  fullName?: string;
  configuredCapacityHours?: number;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface CreateUserRequest {
  email: string;
  password: string;
  fullName: string;
  globalRole: GlobalRole;
  configuredCapacityHours?: number;
}

export interface UpdateUserRoleRequest {
  globalRole: GlobalRole;
}

export interface UpdateUserStatusRequest {
  isActive: boolean;
}

export interface UserListParams {
  page?: number;
  limit?: number;
  search?: string;
  role?: GlobalRole;
  isActive?: boolean;
}

export type UserListResponse = ApiSuccessResponse<User[]> & {
  meta: PaginationMeta;
};

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];
  public readonly retryAfterSeconds?: number;
  public readonly handledByInterceptor: boolean;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    retryAfterSeconds?: number;
    handledByInterceptor?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.retryAfterSeconds = params.retryAfterSeconds;
    this.handledByInterceptor = params.handledByInterceptor ?? false;
  }
}

export type TeamRole = 'Admin-Assigned' | 'Member';

export interface Team {
  id: string;
  name: string;
  description: string | null;
  memberCount?: number;
  createdAt: string;
}

export interface TeamMember {
  teamId: string;
  userId: string;
  user: Pick<User, 'id' | 'email' | 'fullName' | 'globalRole'>;
  role: TeamRole;
  assignedBy?: string | null;
  assignedAt: string;
}

export interface CreateTeamRequest {
  name: string;
  description?: string | null;
}

export interface UpdateTeamRequest {
  name?: string;
  description?: string | null;
}

export interface AddTeamMemberRequest {
  userId: string;
  role?: TeamRole;
}

export interface TeamListParams {
  page?: number;
  limit?: number;
}

// ---- Phase 4 Chunk 1: Projects ----

export type ProjectStatus = 'Active' | 'OnHold' | 'Completed' | 'Archived';

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface Project {
  id: string;
  teamId: string;
  title: string;
  description: string | null;
  status: ProjectStatus;
  priority: Priority;
  startDate: string | null;
  endDate: string | null;
  deadline: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMember {
  projectId: string;
  userId: string;
  role: 'Manager' | 'Contributor' | 'Viewer';
  joinedAt: string;
  user: {
    id: string;
    fullName: string;
    email: string;
    globalRole: GlobalRole;
  };
}

export interface CreateProjectRequest {
  teamId: string;
  title: string;
  description?: string | null;
  priority?: Priority;
  startDate?: string | null;
  endDate?: string | null;
  deadline?: string | null;
}

export interface UpdateProjectRequest {
  title?: string;
  description?: string | null;
  status?: ProjectStatus;
  priority?: Priority;
  startDate?: string | null;
  endDate?: string | null;
  deadline?: string | null;
}

export interface AddProjectMemberRequest {
  userId: string;
  role: 'Manager' | 'Contributor' | 'Viewer';
}

export interface UpdateProjectMemberRoleRequest {
  role: 'Manager' | 'Contributor' | 'Viewer';
}

export interface ProjectListFilters {
  teamId?: string;
  status?: ProjectStatus;
  priority?: Priority;
  page?: number;
  limit?: number;
}
