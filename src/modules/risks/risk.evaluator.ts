/**
 * @file src/modules/risks/risk.evaluator.ts
 * @description Read-only PIRAE project evaluation orchestrator (Phase 12 Chunk 12-B).
 *
 * Fetches project tasks, assignees, blocking dependencies, and active members,
 * runs all 4 frozen SRS 3.0 rule engines, and returns RiskCandidate[].
 *
 * Frozen decisions:
 *  - D13: Filters user.isActive === true for WORKLOAD members and DELAY assignee capacity
 *  - Q3: listActiveProjectIds returns all non-Archived projects
 *  - Prisma Decimal(5,2): converts task.estimatedEffort via Number(...)
 */

import { prisma } from '../../core/db/prisma.js';
import type { RiskCandidate } from './risk.types.js';
import { evaluateDelayRule } from './rules/delay.rule.js';
import { evaluateDependencyRule } from './rules/dependency.rule.js';
import { evaluatePriorityRule } from './rules/priority.rule.js';
import { evaluateWorkloadRule } from './rules/workload.rule.js';

/**
 * Evaluates all 4 PIRAE risk rules for a single project at reference instant `now`.
 * Strictly read-only — performs zero database writes.
 */
export async function evaluateProject(
  projectId: string,
  now: Date,
): Promise<RiskCandidate[]> {
  const [tasks, members] = await Promise.all([
    prisma.task.findMany({
      where: {
        projectId,
        status: { not: 'DONE' },
      },
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        startDate: true,
        dueDate: true,
        createdAt: true,
        estimatedEffort: true,
        assignees: {
          select: {
            userId: true,
            user: {
              select: {
                id: true,
                isActive: true,
                configuredCapacityHours: true,
              },
            },
          },
        },
        dependencies: {
          where: { type: 'BLOCKS' },
          select: {
            blockingTask: {
              select: {
                id: true,
                title: true,
                status: true,
                dueDate: true,
              },
            },
          },
        },
      },
    }),
    prisma.projectMember.findMany({
      where: {
        projectId,
        user: { isActive: true },
      },
      select: {
        user: {
          select: {
            id: true,
            fullName: true,
            configuredCapacityHours: true,
          },
        },
      },
    }),
  ]);

  const candidates: RiskCandidate[] = [];

  // Index non-DONE tasks by assigned active userId for WORKLOAD rule evaluation.
  const tasksByUserId = new Map<
    string,
    Array<{ id: string; status: string; estimatedEffort: number }>
  >();

  for (const task of tasks) {
    const estimatedEffort = Number(task.estimatedEffort);

    for (const assignee of task.assignees) {
      if (!assignee.user.isActive) {
        continue;
      }
      const existing = tasksByUserId.get(assignee.userId);
      const entry = {
        id: task.id,
        status: task.status,
        estimatedEffort,
      };
      if (existing) {
        existing.push(entry);
      } else {
        tasksByUserId.set(assignee.userId, [entry]);
      }
    }

    // DELAY rule (D13: sum only active assignee capacities)
    if (task.dueDate !== null) {
      const activeAssignees = task.assignees
        .filter((a) => a.user.isActive)
        .map((a) => ({
          configuredCapacityHours: a.user.configuredCapacityHours,
        }));

      const delayCandidate = evaluateDelayRule({
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          dueDate: task.dueDate,
          startDate: task.startDate,
          createdAt: task.createdAt,
          estimatedEffort,
        },
        assignees: activeAssignees,
        now,
      });
      if (delayCandidate) {
        candidates.push(delayCandidate);
      }
    }

    // DEPENDENCY rule (open blockers filtered to non-DONE)
    const openBlockers = task.dependencies
      .map((dep) => dep.blockingTask)
      .filter((blocker) => blocker.status !== 'DONE');

    if (openBlockers.length > 0) {
      const dependencyCandidate = evaluateDependencyRule({
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
        },
        openBlockers,
        now,
      });
      if (dependencyCandidate) {
        candidates.push(dependencyCandidate);
      }
    }

    // PRIORITY rule
    if (task.dueDate !== null) {
      const priorityCandidate = evaluatePriorityRule({
        task: {
          id: task.id,
          title: task.title,
          status: task.status,
          priority: task.priority,
          dueDate: task.dueDate,
        },
        now,
      });
      if (priorityCandidate) {
        candidates.push(priorityCandidate);
      }
    }
  }

  // WORKLOAD rule (D13: active project members only)
  for (const member of members) {
    const activeTasks = tasksByUserId.get(member.user.id) ?? [];
    const workloadCandidate = evaluateWorkloadRule({
      user: {
        id: member.user.id,
        fullName: member.user.fullName,
        configuredCapacityHours: member.user.configuredCapacityHours,
      },
      activeTasks,
    });
    if (workloadCandidate) {
      candidates.push(workloadCandidate);
    }
  }

  return candidates;
}

/**
 * Returns IDs of all non-Archived projects for daily cron fan-out (Q3).
 */
export async function listActiveProjectIds(): Promise<string[]> {
  const projects = await prisma.project.findMany({
    where: { status: { not: 'Archived' } },
    select: { id: true },
  });
  return projects.map((p) => p.id);
}
