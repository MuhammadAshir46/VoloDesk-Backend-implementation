/** Projects API client — Phase 4 Chunk 1. Backend endpoints frozen (OpenAPI v3.0.0). */

import { api } from '@/lib/axios';
import type {
  AddProjectMemberRequest,
  CreateProjectRequest,
  PaginationMeta,
  Project,
  ProjectListFilters,
  ProjectMember,
  UpdateProjectMemberRoleRequest,
  UpdateProjectRequest,
} from '@/types/api';

function buildProjectQueryParams(
  filters: ProjectListFilters,
): Record<string, string | number> {
  const query: Record<string, string | number> = {};

  if (filters.teamId) query.teamId = filters.teamId;
  if (filters.status) query.status = filters.status;
  if (filters.priority) query.priority = filters.priority;
  if (typeof filters.page === 'number') query.page = filters.page;
  if (typeof filters.limit === 'number') query.limit = filters.limit;

  return query;
}

/** GET /projects — any authenticated user (backend scopes visibility by role and membership). */
export async function listProjects(
  filters: ProjectListFilters = {},
): Promise<{ data: Project[]; meta: PaginationMeta }> {
  const result = await api.getWithMeta<Project[]>('/projects', {
    params: buildProjectQueryParams(filters),
  });

  const limit = filters.limit ?? 20;
  const fallbackMeta: PaginationMeta = {
    page: filters.page ?? 1,
    limit,
    total: result.data.length,
    totalPages: Math.max(1, Math.ceil(result.data.length / limit)),
  };

  return {
    data: result.data,
    meta: result.meta ?? fallbackMeta,
  };
}

/** POST /projects — Administrator or Project Manager (PM must belong to teamId). */
export async function createProject(
  body: CreateProjectRequest,
): Promise<Project> {
  return api.post<Project, CreateProjectRequest>('/projects', body);
}

/** GET /projects/:projectId — Administrator or existing project member. */
export async function getProject(projectId: string): Promise<Project> {
  return api.get<Project>(`/projects/${projectId}`);
}

/** PATCH /projects/:projectId — Administrator or Project Manager with Manager project role. */
export async function updateProject(
  projectId: string,
  body: UpdateProjectRequest,
): Promise<Project> {
  return api.patch<Project, UpdateProjectRequest>(
    `/projects/${projectId}`,
    body,
  );
}

/** DELETE /projects/:projectId — Administrator or Project Manager with Manager project role (archives project). */
export async function archiveProject(projectId: string): Promise<void> {
  await api.delete<null>(`/projects/${projectId}`);
}

/** GET /projects/:projectId/members — Administrator or existing project member. */
export async function listProjectMembers(
  projectId: string,
): Promise<ProjectMember[]> {
  return api.get<ProjectMember[]>(`/projects/${projectId}/members`);
}

/** POST /projects/:projectId/members — Administrator or Project Manager with Manager project role. */
export async function addProjectMember(
  projectId: string,
  body: AddProjectMemberRequest,
): Promise<ProjectMember> {
  return api.post<ProjectMember, AddProjectMemberRequest>(
    `/projects/${projectId}/members`,
    body,
  );
}

/** PATCH /projects/:projectId/members/:userId — Administrator or Project Manager with Manager project role. */
export async function updateProjectMemberRole(
  projectId: string,
  userId: string,
  body: UpdateProjectMemberRoleRequest,
): Promise<ProjectMember> {
  return api.patch<ProjectMember, UpdateProjectMemberRoleRequest>(
    `/projects/${projectId}/members/${userId}`,
    body,
  );
}

/** DELETE /projects/:projectId/members/:userId — Administrator or Project Manager with Manager project role. */
export async function removeProjectMember(
  projectId: string,
  userId: string,
): Promise<void> {
  await api.delete<null>(`/projects/${projectId}/members/${userId}`);
}
