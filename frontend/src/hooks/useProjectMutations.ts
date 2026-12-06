/** Projects mutations — Phase 4 Chunk 1. Backend endpoints frozen (OpenAPI v3.0.0). */

import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  addProjectMember,
  archiveProject,
  createProject,
  removeProjectMember,
  updateProject,
  updateProjectMemberRole,
} from '@/api/projects';
import { projectKeys } from '@/hooks/useProjects';
import {
  ApiClientError,
  type AddProjectMemberRequest,
  type CreateProjectRequest,
  type Project,
  type ProjectMember,
  type UpdateProjectMemberRoleRequest,
  type UpdateProjectRequest,
} from '@/types/api';

type UpdateProjectVariables =
  | { projectId: string; body: UpdateProjectRequest }
  | UpdateProjectRequest;

type AddProjectMemberVariables =
  | { projectId: string; body: AddProjectMemberRequest }
  | AddProjectMemberRequest;

type UpdateProjectMemberRoleVariables =
  | { projectId: string; userId: string; body: UpdateProjectMemberRoleRequest }
  | { userId: string; body: UpdateProjectMemberRoleRequest };

type RemoveProjectMemberVariables =
  | { projectId: string; userId: string }
  | { userId: string };

function handleProjectMutationError(
  err: unknown,
  overrides: {
    on403?: string;
    on409?: (code: string) => string | undefined;
  } = {},
): void {
  if (err instanceof ApiClientError) {
    if (err.handledByInterceptor) return;

    if (err.status === 409) {
      const overrideMessage = overrides.on409?.(err.code);
      if (overrideMessage) {
        toast.error(overrideMessage);
        return;
      }
      if (err.code === 'PROJECT_MEMBER_ALREADY_EXISTS') {
        toast.error('This user is already a member of this project');
        return;
      }
      if (err.code === 'PROJECT_NAME_EXISTS') {
        toast.error('A project with this title already exists in this team');
        return;
      }
    }

    if (err.status === 403) {
      toast.error(
        overrides.on403 ?? "You don't have permission to perform this action",
      );
      return;
    }

    if (err.status === 422) {
      toast.error(err.message || 'Validation failed');
      return;
    }

    toast.error(err.message || 'Something went wrong');
    return;
  }

  toast.error(
    err instanceof Error ? err.message : 'Something went wrong',
  );
}

/** Calls POST /projects — Administrator or Project Manager (member of teamId). */
export function useCreateProject(): UseMutationResult<
  Project,
  unknown,
  CreateProjectRequest
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateProjectRequest): Promise<Project> =>
      createProject(body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists() });
      toast.success('Project created');
    },
    onError: (err: unknown) => {
      handleProjectMutationError(err);
    },
  });
}

/** Calls PATCH /projects/:projectId — Administrator or Project Manager with Manager project role. */
export function useUpdateProject(): UseMutationResult<
  Project,
  unknown,
  { projectId: string; body: UpdateProjectRequest }
>;
export function useUpdateProject(
  projectId: string,
): UseMutationResult<Project, unknown, UpdateProjectRequest>;
export function useUpdateProject(
  boundProjectId?: string,
):
  | UseMutationResult<
      Project,
      unknown,
      { projectId: string; body: UpdateProjectRequest }
    >
  | UseMutationResult<Project, unknown, UpdateProjectRequest> {
  const queryClient = useQueryClient();

  const mutation = useMutation<Project, unknown, UpdateProjectVariables>({
    mutationFn: (variables: UpdateProjectVariables): Promise<Project> => {
      if ('projectId' in variables && 'body' in variables) {
        return updateProject(variables.projectId, variables.body);
      }
      if (!boundProjectId) {
        throw new Error('projectId is required to update a project');
      }
      return updateProject(boundProjectId, variables);
    },
    onSuccess: async (project) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(project.id),
        }),
        queryClient.invalidateQueries({ queryKey: projectKeys.lists() }),
      ]);
      toast.success('Project updated');
    },
    onError: (err: unknown) => {
      handleProjectMutationError(err, {
        on403: "You don't have permission to edit this project",
      });
    },
  });

  return mutation as unknown as
    | UseMutationResult<
        Project,
        unknown,
        { projectId: string; body: UpdateProjectRequest }
      >
    | UseMutationResult<Project, unknown, UpdateProjectRequest>;
}

/** Calls DELETE /projects/:projectId — Administrator or Project Manager with Manager project role (archives project). */
export function useArchiveProject(): UseMutationResult<
  void,
  unknown,
  { projectId: string }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ projectId }: { projectId: string }): Promise<void> =>
      archiveProject(projectId),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(variables.projectId),
        }),
        queryClient.invalidateQueries({ queryKey: projectKeys.lists() }),
      ]);
      toast.success('Project archived');
    },
    onError: (err: unknown) => {
      handleProjectMutationError(err, {
        on403: "You don't have permission to archive this project",
      });
    },
  });
}

/** Calls POST /projects/:projectId/members — Administrator or Project Manager with Manager project role. */
export function useAddProjectMember(): UseMutationResult<
  ProjectMember,
  unknown,
  { projectId: string; body: AddProjectMemberRequest }
>;
export function useAddProjectMember(
  projectId: string,
): UseMutationResult<ProjectMember, unknown, AddProjectMemberRequest>;
export function useAddProjectMember(
  boundProjectId?: string,
):
  | UseMutationResult<
      ProjectMember,
      unknown,
      { projectId: string; body: AddProjectMemberRequest }
    >
  | UseMutationResult<ProjectMember, unknown, AddProjectMemberRequest> {
  const queryClient = useQueryClient();

  const mutation = useMutation<
    ProjectMember,
    unknown,
    AddProjectMemberVariables
  >({
    mutationFn: (
      variables: AddProjectMemberVariables,
    ): Promise<ProjectMember> => {
      if ('projectId' in variables && 'body' in variables) {
        return addProjectMember(variables.projectId, variables.body);
      }
      if (!boundProjectId) {
        throw new Error('projectId is required to add a project member');
      }
      return addProjectMember(boundProjectId, variables);
    },
    onSuccess: async (_member, variables) => {
      const targetProjectId =
        'projectId' in variables ? variables.projectId : (boundProjectId ?? '');
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.members(targetProjectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(targetProjectId),
        }),
      ]);
      toast.success('Member added');
    },
    onError: (err: unknown) => {
      handleProjectMutationError(err, {
        on403: "You don't have permission to add members",
      });
    },
  });

  return mutation as unknown as
    | UseMutationResult<
        ProjectMember,
        unknown,
        { projectId: string; body: AddProjectMemberRequest }
      >
    | UseMutationResult<ProjectMember, unknown, AddProjectMemberRequest>;
}

/** Calls PATCH /projects/:projectId/members/:userId — Administrator or Project Manager with Manager project role. */
export function useUpdateProjectMemberRole(): UseMutationResult<
  ProjectMember,
  unknown,
  { projectId: string; userId: string; body: UpdateProjectMemberRoleRequest }
>;
export function useUpdateProjectMemberRole(
  projectId: string,
): UseMutationResult<
  ProjectMember,
  unknown,
  { userId: string; body: UpdateProjectMemberRoleRequest }
>;
export function useUpdateProjectMemberRole(
  boundProjectId?: string,
):
  | UseMutationResult<
      ProjectMember,
      unknown,
      { projectId: string; userId: string; body: UpdateProjectMemberRoleRequest }
    >
  | UseMutationResult<
      ProjectMember,
      unknown,
      { userId: string; body: UpdateProjectMemberRoleRequest }
    > {
  const queryClient = useQueryClient();

  const mutation = useMutation<
    ProjectMember,
    unknown,
    UpdateProjectMemberRoleVariables
  >({
    mutationFn: (
      variables: UpdateProjectMemberRoleVariables,
    ): Promise<ProjectMember> => {
      const targetProjectId =
        'projectId' in variables ? variables.projectId : boundProjectId;
      if (!targetProjectId) {
        throw new Error(
          'projectId is required to update a project member role',
        );
      }
      return updateProjectMemberRole(
        targetProjectId,
        variables.userId,
        variables.body,
      );
    },
    onSuccess: async (_member, variables) => {
      const targetProjectId =
        'projectId' in variables ? variables.projectId : (boundProjectId ?? '');
      await queryClient.invalidateQueries({
        queryKey: projectKeys.members(targetProjectId),
      });
      toast.success('Member role updated');
    },
    onError: (err: unknown) => {
      handleProjectMutationError(err, {
        on403: "You don't have permission to change member roles",
      });
    },
  });

  return mutation as unknown as
    | UseMutationResult<
        ProjectMember,
        unknown,
        { projectId: string; userId: string; body: UpdateProjectMemberRoleRequest }
      >
    | UseMutationResult<
        ProjectMember,
        unknown,
        { userId: string; body: UpdateProjectMemberRoleRequest }
      >;
}

/** Calls DELETE /projects/:projectId/members/:userId — Administrator or Project Manager with Manager project role. */
export function useRemoveProjectMember(): UseMutationResult<
  void,
  unknown,
  { projectId: string; userId: string }
>;
export function useRemoveProjectMember(
  projectId: string,
): UseMutationResult<void, unknown, { userId: string }>;
export function useRemoveProjectMember(
  boundProjectId?: string,
):
  | UseMutationResult<void, unknown, { projectId: string; userId: string }>
  | UseMutationResult<void, unknown, { userId: string }> {
  const queryClient = useQueryClient();

  const mutation = useMutation<void, unknown, RemoveProjectMemberVariables>({
    mutationFn: (variables: RemoveProjectMemberVariables): Promise<void> => {
      const targetProjectId =
        'projectId' in variables ? variables.projectId : boundProjectId;
      if (!targetProjectId) {
        throw new Error('projectId is required to remove a project member');
      }
      return removeProjectMember(targetProjectId, variables.userId);
    },
    onSuccess: async (_data, variables) => {
      const targetProjectId =
        'projectId' in variables ? variables.projectId : (boundProjectId ?? '');
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.members(targetProjectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(targetProjectId),
        }),
      ]);
      toast.success('Member removed');
    },
    onError: (err: unknown) => {
      handleProjectMutationError(err, {
        on403: "You don't have permission to remove members",
      });
    },
  });

  return mutation as unknown as
    | UseMutationResult<void, unknown, { projectId: string; userId: string }>
    | UseMutationResult<void, unknown, { userId: string }>;
}
