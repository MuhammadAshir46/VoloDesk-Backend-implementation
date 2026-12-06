import type {
  AddProjectMemberRequest,
  GlobalRole,
  ProjectMember,
  UpdateProjectMemberRoleRequest,
} from '@/types/api';

export type ProjectRole = 'Manager' | 'Contributor' | 'Viewer';

export type {
  AddProjectMemberRequest,
  GlobalRole,
  ProjectMember,
  UpdateProjectMemberRoleRequest,
};

export interface ProjectRoleMeta {
  label: string;
  description: string;
  tone: 'primary' | 'info' | 'muted';
}

export const PROJECT_ROLE_LABELS: Record<ProjectRole, ProjectRoleMeta> = {
  Manager: {
    label: 'Manager',
    description: 'Full control over project settings, tasks, and members.',
    tone: 'primary',
  },
  Contributor: {
    label: 'Contributor',
    description: 'Can create and edit tasks, comments, and attachments.',
    tone: 'info',
  },
  Viewer: {
    label: 'Viewer',
    description: 'Read-only access to project details and tasks.',
    tone: 'muted',
  },
};
