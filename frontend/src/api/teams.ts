import { api } from '@/lib/axios';
import type {
  AddTeamMemberRequest,
  CreateTeamRequest,
  PaginationMeta,
  Team,
  TeamListParams,
  TeamMember,
  UpdateTeamRequest,
} from '@/types/api';

function buildTeamQueryParams(
  params: TeamListParams,
): Record<string, number> {
  const query: Record<string, number> = {};

  if (typeof params.page === 'number') query.page = params.page;
  if (typeof params.limit === 'number') query.limit = params.limit;

  return query;
}

export async function listTeams(
  params: TeamListParams = {},
): Promise<{ data: Team[]; meta?: PaginationMeta }> {
  return api.getWithMeta<Team[]>('/teams', {
    params: buildTeamQueryParams(params),
  });
}

export async function getTeam(teamId: string): Promise<Team> {
  return api.get<Team>(`/teams/${teamId}`);
}

export async function createTeam(body: CreateTeamRequest): Promise<Team> {
  return api.post<Team, CreateTeamRequest>('/teams', body);
}

export async function updateTeam(
  teamId: string,
  body: UpdateTeamRequest,
): Promise<Team> {
  return api.patch<Team, UpdateTeamRequest>(`/teams/${teamId}`, body);
}

export async function listTeamMembers(teamId: string): Promise<TeamMember[]> {
  return api.get<TeamMember[]>(`/teams/${teamId}/members`);
}

export async function addTeamMember(
  teamId: string,
  body: AddTeamMemberRequest,
): Promise<TeamMember> {
  return api.post<TeamMember, AddTeamMemberRequest>(
    `/teams/${teamId}/members`,
    body,
  );
}

export async function removeTeamMember(
  teamId: string,
  userId: string,
): Promise<void> {
  await api.delete<null>(`/teams/${teamId}/members/${userId}`);
}
