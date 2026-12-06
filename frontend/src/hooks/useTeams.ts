import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getTeam, listTeamMembers, listTeams } from '@/api/teams';
import type { TeamListParams } from '@/types/api';

export const teamKeys = {
  all: ['teams'] as const,
  lists: () => [...teamKeys.all, 'list'] as const,
  list: (params: TeamListParams) => [...teamKeys.lists(), params] as const,
  details: () => [...teamKeys.all, 'detail'] as const,
  detail: (id: string) => [...teamKeys.details(), id] as const,
  members: (id: string) => [...teamKeys.detail(id), 'members'] as const,
};

export function useTeamsList(params: TeamListParams = {}) {
  return useQuery({
    queryKey: teamKeys.list(params),
    queryFn: () => listTeams(params),
    placeholderData: keepPreviousData,
  });
}

export function useTeam(teamId: string | undefined) {
  return useQuery({
    queryKey: teamKeys.detail(teamId ?? ''),
    queryFn: () => getTeam(teamId!),
    enabled: Boolean(teamId),
  });
}

export function useTeamMembers(teamId: string | undefined) {
  return useQuery({
    queryKey: teamKeys.members(teamId ?? ''),
    queryFn: () => listTeamMembers(teamId!),
    enabled: Boolean(teamId),
  });
}
