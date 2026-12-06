import { api } from '@/lib/axios';
import type {
  AddProjectMemberRequest,
  ProjectMember,
  UpdateProjectMemberRoleRequest,
} from '@/types/projectMember';

/** GET /api/v1/projects/:projectId/members — Administrator or project member. */
export async function listProjectMembers(
  projectId: string,
): Promise<ProjectMember[]> {
  return api.get<ProjectMember[]>(`/projects/${projectId}/members`);
}

/** POST /api/v1/projects/:projectId/members — Administrator or Project Manager (Manager role). */
export async function addProjectMember(
  projectId: string,
  body: AddProjectMemberRequest,
): Promise<ProjectMember> {
  return api.post<ProjectMember, AddProjectMemberRequest>(
    `/projects/${projectId}/members`,
    body,
  );
}

/** PATCH /api/v1/projects/:projectId/members/:userId — Administrator or Project Manager (Manager role). */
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

/** DELETE /api/v1/projects/:projectId/members/:userId — Administrator or Project Manager (Manager role). */
export async function removeProjectMember(
  projectId: string,
  userId: string,
): Promise<void> {
  await api.delete<null>(`/projects/${projectId}/members/${userId}`);
}
