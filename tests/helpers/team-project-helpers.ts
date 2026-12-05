/**
 * @file tests/helpers/team-project-helpers.ts
 * @description Test helpers for seeding and cleaning up isolated Teams in
 * API integration tests.
 *
 * Mirrors tests/helpers/auth-test-helpers.ts: tracks created Team IDs in a
 * module-level array and removes them in reverse order during teardown.
 *
 * Cleanup contract (IMPORTANT — do not "simplify" this back to `delete()`):
 *   Several API tests deliberately call `DELETE /api/v1/teams/:teamId`
 *   or `DELETE /api/v1/teams/:teamId` (with a project cascade) — which
 *   removes the row *before* `afterAll` runs. Using `prisma.team.delete()`
 *   in cleanup would then throw Prisma P2025 ("record not found"), and
 *   Prisma logs that at `level:50` (fatal) **before** any `catch {}`
 *   can swallow it — producing false-alarm fatal lines in CI logs.
 *
 *   `deleteMany()` is idempotent by design: it issues the same SQL DELETE,
 *   so DB-level ON DELETE CASCADE still fires, but a missing row returns
 *   `{ count: 0 }` instead of throwing. Real FK violations (P2003) still
 *   surface because deleteMany does not swallow them.
 */

import { randomUUID } from 'node:crypto';
import { prisma } from '../../src/core/db/prisma.js';

const createdTeamIds: string[] = [];

/**
 * Valid team membership roles per SRS v3.0 §6.2 (CH-44).
 *
 * NOTE: SRS v3.0 replaced the earlier `Owner | Member` pair with
 * `Admin-Assigned | Member`. The "Owner" concept is not an authorization
 * principal anywhere in this codebase (ERRATA-001 E-001 / SRS §4.2).
 */
export type TeamRole = 'Admin-Assigned' | 'Member';

/**
 * Optional fields when seeding a temporary team for test setup.
 */
export interface SeedTeamOptions {
  name?: string;
  description?: string | null;
}

/**
 * Creates a Team via direct Prisma write (bypasses HTTP API) and enrolls
 * `creatorId` as an `"Admin-Assigned"` member.
 * Tracks the created team ID for `cleanupTeams()`.
 */
export async function seedTempTeam(
  creatorId: string,
  options: SeedTeamOptions = {},
): Promise<{ id: string; name: string }> {
  const name = options.name ?? `Test Team ${randomUUID().slice(0, 8)}`;
  const team = await prisma.team.create({
    data: {
      name,
      description: options.description ?? null,
      members: {
        create: [
          {
            userId: creatorId,
            role: 'Admin-Assigned',
            assignedBy: creatorId,
          },
        ],
      },
    },
  });
  createdTeamIds.push(team.id);
  return { id: team.id, name: team.name };
}

/**
 * Adds a user to a team via direct Prisma write. Use only in test setup —
 * for API-based member management tests, use `POST /api/v1/teams/:teamId/members`.
 */
export async function addTeamMember(
  teamId: string,
  userId: string,
  role: TeamRole = 'Member',
  assignedBy?: string,
): Promise<void> {
  await prisma.teamMember.create({
    data: {
      teamId,
      userId,
      role,
      assignedBy: assignedBy ?? null,
    },
  });
}

/**
 * Deletes all teams created via `seedTempTeam` in reverse order.
 *
 * Uses `deleteMany` (not `delete`) so that:
 *   1. A team already removed by an API test does NOT throw P2025 — the
 *      cleanup is idempotent and CI logs stay clean.
 *   2. DB-level ON DELETE CASCADE still removes `team_members` and any
 *      `projects` linked to the team.
 *   3. Genuine integrity errors (P2003 FK violations) still propagate —
 *      we are not hiding real bugs.
 */
export async function cleanupTeams(): Promise<void> {
  for (const tid of [...createdTeamIds].reverse()) {
    await prisma.team.deleteMany({ where: { id: tid } });
  }
  createdTeamIds.length = 0;
}

const createdProjectIds: string[] = [];

/**
 * Valid project membership roles per SRS v3.0 §6.2.
 */
export type ProjectRole = 'Manager' | 'Contributor' | 'Viewer';

/**
 * Optional fields when seeding a temporary project for test setup.
 */
export interface SeedProjectOptions {
  title?: string;
  description?: string | null;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status?: 'Active' | 'OnHold' | 'Completed' | 'Archived';
  startDate?: Date | null;
  endDate?: Date | null;
  deadline?: Date | null;
}

/**
 * Creates a Project via direct Prisma write (bypasses API) and enrolls
 * `creatorId` as `"Manager"` (A2 behavior mirrored). Returns `{ id, title }`.
 * Project ID is tracked for `cleanupProjects()`.
 */
export async function seedTempProject(
  teamId: string,
  creatorId: string,
  options: SeedProjectOptions = {},
): Promise<{ id: string; title: string }> {
  const title = options.title ?? `Test Project ${randomUUID().slice(0, 8)}`;
  const project = await prisma.project.create({
    data: {
      teamId,
      title,
      description: options.description ?? null,
      ...(options.priority !== undefined ? { priority: options.priority } : {}),
      ...(options.status !== undefined ? { status: options.status } : {}),
      startDate: options.startDate ?? null,
      endDate: options.endDate ?? null,
      deadline: options.deadline ?? null,
      members: {
        create: [{ userId: creatorId, role: 'Manager' }],
      },
    },
  });
  createdProjectIds.push(project.id);
  return { id: project.id, title: project.title };
}

/**
 * Adds a user to a project via direct Prisma write (setup only).
 */
export async function addProjectMember(
  projectId: string,
  userId: string,
  role: ProjectRole = 'Contributor',
): Promise<void> {
  await prisma.projectMember.create({
    data: { projectId, userId, role },
  });
}

/**
 * Deletes all projects created by `seedTempProject` in reverse order.
 *
 * Uses `deleteMany` for the same idempotency reason as `cleanupTeams()`:
 * a project may already have been cascade-deleted by an upstream
 * `DELETE /teams/:teamId` test. Missing row → `{ count: 0 }`, no P2025.
 */
export async function cleanupProjects(): Promise<void> {
  for (const pid of [...createdProjectIds].reverse()) {
    await prisma.project.deleteMany({ where: { id: pid } });
  }
  createdProjectIds.length = 0;
}
