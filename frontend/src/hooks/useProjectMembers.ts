// Phase 7 readiness: `membership.changed` socket event will
// invalidate projectKeys.members(projectId) and projectKeys.detail(projectId).
// DO NOT change the shape of these keys without updating the Phase 7 handler.

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  addProjectMember,
  listProjectMembers,
  removeProjectMember,
  updateProjectMemberRole,
} from '@/api/projectMembers';
import { projectKeys } from '@/hooks/useProjects';
import { ApiClientError } from '@/types/api';
import type {
  AddProjectMemberRequest,
  ProjectMember,
  ProjectRole,
} from '@/types/projectMember';

export { projectKeys };

const LAST_MANAGER_ERROR_MESSAGE =
  "You can't remove or demote the last Manager. Promote another member to Manager first.";

function isLastManagerError(err: ApiClientError): boolean {
  if (err.status !== 403) return false;
  if (err.code === 'AUTHZ_LAST_MANAGER_REMOVAL') return true;
  return err.message.toLowerCase().includes('last manager');
}

/** GET /projects/:projectId/members — Administrator or existing project member. */
export function useProjectMembers(
  projectId: string | undefined,
  options?: { enabled?: boolean },
): UseQueryResult<ProjectMember[], unknown> {
  return useQuery({
    queryKey: projectKeys.members(projectId ?? ''),
    queryFn: () => listProjectMembers(projectId!),
    staleTime: 30_000,
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

/** POST /projects/:projectId/members — Add a member to a project. */
export function useAddProjectMember(
  projectId: string,
): UseMutationResult<ProjectMember, unknown, AddProjectMemberRequest> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: AddProjectMemberRequest): Promise<ProjectMember> =>
      addProjectMember(projectId, body),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.members(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(projectId),
        }),
      ]);
      toast.success('Member added');
    },
    onError: (err: unknown) => {
      if (err instanceof ApiClientError) {
        if (err.status === 409) {
          void queryClient.invalidateQueries({
            queryKey: projectKeys.members(projectId),
          });
          return;
        }
        // 422 is surfaced inline in AddProjectMemberDialog; 403/429/5xx handled by interceptor
        if (err.status === 422 || err.handledByInterceptor) {
          return;
        }
        toast.error(err.message || 'Failed to add member');
        return;
      }
      toast.error(err instanceof Error ? err.message : 'Failed to add member');
    },
  });
}

interface UpdateRoleVariables {
  userId: string;
  role: ProjectRole;
}

interface UpdateRoleContext {
  prev: ProjectMember[] | undefined;
}

/** PATCH /projects/:projectId/members/:userId — Optimistic role update with rollback on error. */
export function useUpdateProjectMemberRole(
  projectId: string,
): UseMutationResult<
  ProjectMember,
  unknown,
  UpdateRoleVariables,
  UpdateRoleContext
> {
  const queryClient = useQueryClient();

  return useMutation<
    ProjectMember,
    unknown,
    UpdateRoleVariables,
    UpdateRoleContext
  >({
    mutationFn: ({ userId, role }: UpdateRoleVariables): Promise<ProjectMember> =>
      updateProjectMemberRole(projectId, userId, { role }),
    onMutate: async ({ userId, role }) => {
      const membersKey = projectKeys.members(projectId);
      await queryClient.cancelQueries({ queryKey: membersKey });
      const prev = queryClient.getQueryData<ProjectMember[]>(membersKey);

      if (prev) {
        queryClient.setQueryData<ProjectMember[]>(
          membersKey,
          prev.map((member) =>
            member.userId === userId ? { ...member, role } : member,
          ),
        );
      }

      return { prev };
    },
    onSuccess: () => {
      toast.success('Role updated');
    },
    onError: (err: unknown, _variables, context) => {
      if (context?.prev !== undefined) {
        queryClient.setQueryData<ProjectMember[]>(
          projectKeys.members(projectId),
          context.prev,
        );
      }

      if (err instanceof ApiClientError) {
        if (isLastManagerError(err)) {
          toast.error(LAST_MANAGER_ERROR_MESSAGE);
          return;
        }
        if (err.status === 409) {
          void queryClient.invalidateQueries({
            queryKey: projectKeys.members(projectId),
          });
          if (!err.handledByInterceptor) {
            toast.warning('This record was changed by someone else');
          }
          return;
        }
        if (err.handledByInterceptor) {
          return;
        }
        toast.error(err.message || 'Failed to update member role');
        return;
      }

      toast.error(
        err instanceof Error ? err.message : 'Failed to update member role',
      );
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.members(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(projectId),
        }),
      ]);
    },
  });
}

interface RemoveMemberVariables {
  userId: string;
}

/** DELETE /projects/:projectId/members/:userId — Remove a member from a project. */
export function useRemoveProjectMember(
  projectId: string,
): UseMutationResult<void, unknown, RemoveMemberVariables> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ userId }: RemoveMemberVariables): Promise<void> =>
      removeProjectMember(projectId, userId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: projectKeys.members(projectId),
        }),
        queryClient.invalidateQueries({
          queryKey: projectKeys.detail(projectId),
        }),
      ]);
      toast.success('Member removed');
    },
    onError: (err: unknown) => {
      if (err instanceof ApiClientError) {
        if (isLastManagerError(err)) {
          toast.error(LAST_MANAGER_ERROR_MESSAGE);
          return;
        }
        if (err.status === 409) {
          void queryClient.invalidateQueries({
            queryKey: projectKeys.members(projectId),
          });
          if (!err.handledByInterceptor) {
            toast.warning('This record was changed by someone else');
          }
          return;
        }
        if (err.handledByInterceptor) {
          return;
        }
        toast.error(err.message || 'Failed to remove member');
        return;
      }
      toast.error(
        err instanceof Error ? err.message : 'Failed to remove member',
      );
    },
  });
}
