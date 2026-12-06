/** Teams mutations — Phase 3. Backend endpoints frozen (OpenAPI v3.0.0). */

import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  addTeamMember,
  createTeam,
  removeTeamMember,
  updateTeam,
} from '@/api/teams';
import { teamKeys } from '@/hooks/useTeams';
import { api } from '@/lib/axios';
import {
  ApiClientError,
  type AddTeamMemberRequest,
  type CreateTeamRequest,
  type Team,
  type TeamMember,
  type UpdateTeamRequest,
} from '@/types/api';

type UpdateTeamVariables =
  | { teamId: string; body: UpdateTeamRequest }
  | UpdateTeamRequest;

type AddTeamMemberVariables =
  | { teamId: string; body: AddTeamMemberRequest }
  | AddTeamMemberRequest;

type RemoveTeamMemberVariables =
  | { teamId: string; userId: string }
  | { userId: string };

function handleTeamMutationError(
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
      if (
        err.code === 'MEMBER_ALREADY_EXISTS' ||
        err.code === 'TEAM_MEMBER_ALREADY_EXISTS'
      ) {
        toast.error('This user is already a member of this team');
        return;
      }
      if (err.code === 'TEAM_OWNER_REQUIRED') {
        toast.error('Cannot remove the last Admin-Assigned member of this team');
        return;
      }
      if (err.code === 'TEAM_NAME_EXISTS' || err.code === 'TEAM_ALREADY_EXISTS') {
        toast.error('A team with this name already exists');
        return;
      }
    }

    if (err.status === 403) {
      toast.error(
        overrides.on403 ?? 'You don\'t have permission to perform this action',
      );
      return;
    }

    toast.error(err.message || 'Something went wrong');
    return;
  }

  toast.error(
    err instanceof Error ? err.message : 'Something went wrong',
  );
}

/** Calls POST /teams (Administrator only). */
export function useCreateTeam(): UseMutationResult<
  Team,
  unknown,
  CreateTeamRequest
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: CreateTeamRequest): Promise<Team> => createTeam(body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success('Team created');
    },
    onError: (err: unknown) => {
      handleTeamMutationError(err);
    },
  });
}

/** Calls PATCH /teams/:teamId (Administrator or Project Manager). */
export function useUpdateTeam(): UseMutationResult<
  Team,
  unknown,
  { teamId: string; body: UpdateTeamRequest }
>;
export function useUpdateTeam(
  teamId: string,
): UseMutationResult<Team, unknown, UpdateTeamRequest>;
export function useUpdateTeam(
  boundTeamId?: string,
):
  | UseMutationResult<Team, unknown, { teamId: string; body: UpdateTeamRequest }>
  | UseMutationResult<Team, unknown, UpdateTeamRequest> {
  const queryClient = useQueryClient();

  const mutation = useMutation<Team, unknown, UpdateTeamVariables>({
    mutationFn: (variables: UpdateTeamVariables): Promise<Team> => {
      if ('teamId' in variables && 'body' in variables) {
        return updateTeam(variables.teamId, variables.body);
      }
      if (!boundTeamId) {
        throw new Error('teamId is required to update a team');
      }
      return updateTeam(boundTeamId, variables);
    },
    onSuccess: async (team) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: teamKeys.detail(team.id) }),
        queryClient.invalidateQueries({ queryKey: teamKeys.all }),
      ]);
      toast.success('Team updated');
    },
    onError: (err: unknown) => {
      handleTeamMutationError(err);
    },
  });

  return mutation as unknown as
    | UseMutationResult<Team, unknown, { teamId: string; body: UpdateTeamRequest }>
    | UseMutationResult<Team, unknown, UpdateTeamRequest>;
}

/** Calls DELETE /teams/:teamId (Administrator only). */
export function useDeleteTeam(): UseMutationResult<
  void,
  unknown,
  { teamId: string }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ teamId }: { teamId: string }): Promise<void> => {
      await api.delete<null>(`/teams/${teamId}`);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success('Team deleted');
    },
    onError: (err: unknown) => {
      handleTeamMutationError(err, {
        on403: 'You don\'t have permission to delete this team',
      });
    },
  });
}

// PM UI refinement: AddMemberSection is Admin-only in UI (GET /users is Admin-only), though backend allows Admin + PM on POST /teams/:id/members.
/** Calls POST /teams/:teamId/members (Administrator or Project Manager). */
export function useAddTeamMember(): UseMutationResult<
  TeamMember,
  unknown,
  { teamId: string; body: AddTeamMemberRequest }
>;
export function useAddTeamMember(
  teamId: string,
): UseMutationResult<TeamMember, unknown, AddTeamMemberRequest>;
export function useAddTeamMember(
  boundTeamId?: string,
):
  | UseMutationResult<
      TeamMember,
      unknown,
      { teamId: string; body: AddTeamMemberRequest }
    >
  | UseMutationResult<TeamMember, unknown, AddTeamMemberRequest> {
  const queryClient = useQueryClient();

  const mutation = useMutation<TeamMember, unknown, AddTeamMemberVariables>({
    mutationFn: (variables: AddTeamMemberVariables): Promise<TeamMember> => {
      if ('teamId' in variables && 'body' in variables) {
        return addTeamMember(variables.teamId, variables.body);
      }
      if (!boundTeamId) {
        throw new Error('teamId is required to add a team member');
      }
      return addTeamMember(boundTeamId, variables);
    },
    onSuccess: async (_member, variables) => {
      const targetTeamId =
        'teamId' in variables ? variables.teamId : boundTeamId ?? '';
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: teamKeys.members(targetTeamId),
        }),
        queryClient.invalidateQueries({
          queryKey: teamKeys.detail(targetTeamId),
        }),
        queryClient.invalidateQueries({ queryKey: teamKeys.all }),
      ]);
      toast.success('Member added');
    },
    onError: (err: unknown) => {
      handleTeamMutationError(err, {
        on403: 'You don\'t have permission to add members to this team',
        on409: (code) =>
          code === 'MEMBER_ALREADY_EXISTS' ||
          code === 'TEAM_MEMBER_ALREADY_EXISTS'
            ? 'This user is already a member of this team'
            : undefined,
      });
    },
  });

  return mutation as unknown as
    | UseMutationResult<
        TeamMember,
        unknown,
        { teamId: string; body: AddTeamMemberRequest }
      >
    | UseMutationResult<TeamMember, unknown, AddTeamMemberRequest>;
}

/** Calls DELETE /teams/:teamId/members/:userId (Administrator or Project Manager). */
export function useRemoveTeamMember(): UseMutationResult<
  void,
  unknown,
  { teamId: string; userId: string }
>;
export function useRemoveTeamMember(
  teamId: string,
): UseMutationResult<void, unknown, { userId: string }>;
export function useRemoveTeamMember(
  boundTeamId?: string,
):
  | UseMutationResult<void, unknown, { teamId: string; userId: string }>
  | UseMutationResult<void, unknown, { userId: string }> {
  const queryClient = useQueryClient();

  const mutation = useMutation<void, unknown, RemoveTeamMemberVariables>({
    mutationFn: (variables: RemoveTeamMemberVariables): Promise<void> => {
      const targetTeamId =
        'teamId' in variables ? variables.teamId : boundTeamId;
      if (!targetTeamId) {
        throw new Error('teamId is required to remove a team member');
      }
      return removeTeamMember(targetTeamId, variables.userId);
    },
    onSuccess: async (_data, variables) => {
      const targetTeamId =
        'teamId' in variables ? variables.teamId : boundTeamId ?? '';
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: teamKeys.members(targetTeamId),
        }),
        queryClient.invalidateQueries({
          queryKey: teamKeys.detail(targetTeamId),
        }),
      ]);
      toast.success('Member removed');
    },
    onError: (err: unknown) => {
      handleTeamMutationError(err, {
        on403: 'You don\'t have permission to remove members',
        on409: (code) =>
          code === 'TEAM_OWNER_REQUIRED' || code === 'LAST_TEAM_ADMIN_PROTECTED'
            ? 'Cannot remove the last Admin-Assigned member of this team'
            : undefined,
      });
    },
  });

  return mutation as unknown as
    | UseMutationResult<void, unknown, { teamId: string; userId: string }>
    | UseMutationResult<void, unknown, { userId: string }>;
}
