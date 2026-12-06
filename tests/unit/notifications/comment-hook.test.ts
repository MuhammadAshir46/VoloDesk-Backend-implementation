/**
 * @file tests/unit/notifications/comment-hook.test.ts
 * @description Real-PostgreSQL unit tests for `commentNotificationHook` (Phase 8 Package D — NP-01, DEC-803).
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../../src/core/db/prisma.js';
import { logger } from '../../../src/core/logger/index.js';
import { commentNotificationHook } from '../../../src/modules/comments/comments.notifications.hook.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  addTeamMember,
  cleanupTeams,
  seedTempProject,
  addProjectMember,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('commentNotificationHook (Real PostgreSQL)', () => {
  let author: TempUser;
  let member1: TempUser;
  let member2: TempUser;
  let member3: TempUser;
  const createdUserIds: string[] = [];

  let teamId: string;
  let projectId: string;
  let taskId: string;
  let taskTitle: string;

  beforeAll(async () => {
    author = await seedTempUser({ globalRole: 'Project Manager' });
    await prisma.user.update({
      where: { id: author.id },
      data: { fullName: 'Author Alice' },
    });
    member1 = await seedTempUser({ globalRole: 'Team Member' });
    member2 = await seedTempUser({ globalRole: 'Team Member' });
    member3 = await seedTempUser({ globalRole: 'Team Member' });
    createdUserIds.push(author.id, member1.id, member2.id, member3.id);

    const team = await seedTempTeam(author.id);
    teamId = team.id;
    await addTeamMember(teamId, member1.id, 'Member', author.id);
    await addTeamMember(teamId, member2.id, 'Member', author.id);
    await addTeamMember(teamId, member3.id, 'Member', author.id);

    const project = await seedTempProject(teamId, author.id);
    projectId = project.id;
    await addProjectMember(projectId, member1.id, 'Contributor');
    await addProjectMember(projectId, member2.id, 'Contributor');
    await addProjectMember(projectId, member3.id, 'Viewer');

    const task = await seedTempTask(projectId, author.id, {
      title: 'Fix Real-Time Mention Pipeline',
    });
    taskId = task.id;
    taskTitle = task.title;
  }, 60_000);

  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    for (const userId of createdUserIds) {
      await deleteTempUser(userId);
    }
  }, 30_000);

  it('fast-paths to empty array and creates 0 rows when mentionedUserIds is empty', async () => {
    const commentId = randomUUID();

    const pending = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId,
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [],
        body: 'Just a regular comment with no mentions',
        tx,
      }),
    );

    expect(pending).toEqual([]);
    const dbCount = await prisma.notification.count({
      where: { userId: { in: createdUserIds } },
    });
    expect(dbCount).toBe(0);
  });

  it('persists 1 COMMENT_MENTION row with exact 7-key payload and returns PendingNotificationEmit', async () => {
    const commentId = randomUUID();
    const body = 'Please review the PR before EOD @Bob';

    const pending = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId,
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member1.id],
        body,
        tx,
      }),
    );

    expect(pending).toHaveLength(1);
    const emit = pending[0]!;
    expect(emit.userId).toBe(member1.id);
    expect(emit.type).toBe('COMMENT_MENTION');
    expect(emit.projectId).toBe(projectId);
    expect(emit.payload).toEqual({
      projectId,
      taskId,
      taskTitle,
      commentId,
      actorId: author.id,
      actorName: 'Author Alice',
      snippet: body,
    });
    expect(Object.keys(emit.payload).sort()).toEqual([
      'actorId',
      'actorName',
      'commentId',
      'projectId',
      'snippet',
      'taskId',
      'taskTitle',
    ]);

    const persisted = await prisma.notification.findUnique({
      where: { id: emit.notificationId },
    });
    expect(persisted).not.toBeNull();
    expect(persisted?.userId).toBe(member1.id);
    expect(persisted?.type).toBe('COMMENT_MENTION');
    expect(persisted?.readAt).toBeNull();
    expect(persisted?.payload).toEqual(emit.payload);
  });

  it('truncates snippet >160 chars to 157 chars + "..." while leaving <=160 chars intact', async () => {
    const exact160 = 'a'.repeat(160);
    const over200 = 'b'.repeat(200);

    const pendingExact = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member1.id],
        body: exact160,
        tx,
      }),
    );

    const pendingLong = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member2.id],
        body: over200,
        tx,
      }),
    );

    expect(pendingExact[0]?.payload.snippet).toBe(exact160);
    expect((pendingExact[0]?.payload.snippet as string).length).toBe(160);

    const truncated = pendingLong[0]?.payload.snippet as string;
    expect(truncated.length).toBe(160);
    expect(truncated).toBe(`${'b'.repeat(157)}...`);
  });

  it('suppresses self-mention while preserving other mentioned recipients', async () => {
    const onlySelf = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [author.id],
        body: 'Note to self',
        tx,
      }),
    );
    expect(onlySelf).toEqual([]);

    const mixed = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [author.id, member1.id],
        body: 'Self + member1 mention',
        tx,
      }),
    );
    expect(mixed).toHaveLength(1);
    expect(mixed[0]?.userId).toBe(member1.id);

    const authorNotifications = await prisma.notification.count({
      where: { userId: author.id },
    });
    expect(authorNotifications).toBe(0);
  });

  it('creates 3 distinct notifications when 3 distinct project members are mentioned', async () => {
    const commentId = randomUUID();
    const body = 'Syncing with @Bob @Carol @Dave on deployment';

    const pending = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId,
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member1.id, member2.id, member3.id],
        body,
        tx,
      }),
    );

    expect(pending).toHaveLength(3);
    expect(pending.map((p) => p.userId).sort()).toEqual(
      [member1.id, member2.id, member3.id].sort(),
    );
    expect(new Set(pending.map((p) => p.notificationId)).size).toBe(3);

    const rows = await prisma.notification.findMany({
      where: { userId: { in: [member1.id, member2.id, member3.id] } },
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.type).toBe('COMMENT_MENTION');
      expect((row.payload as Record<string, unknown>).commentId).toBe(commentId);
      expect((row.payload as Record<string, unknown>).snippet).toBe(body);
    }
  });

  it('deduplicates duplicate userId entries within the same comment via commentId dedupeKey', async () => {
    const commentId = randomUUID();

    const pending = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId,
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member1.id, member1.id, member1.id],
        body: 'Double ping @Bob',
        tx,
      }),
    );

    expect(pending).toHaveLength(1);
    expect(pending[0]?.userId).toBe(member1.id);

    const count = await prisma.notification.count({ where: { userId: member1.id } });
    expect(count).toBe(1);
  });

  it('returns empty array and logs warning without throwing when actor or task is missing', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    try {
      const missingActorPending = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: randomUUID(),
          taskId,
          projectId,
          authorId: randomUUID(),
          mentionedUserIds: [member1.id],
          body: 'Missing actor test',
          tx,
        }),
      );

      expect(missingActorPending).toEqual([]);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      const missingTaskPending = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: randomUUID(),
          taskId: randomUUID(),
          projectId,
          authorId: author.id,
          mentionedUserIds: [member1.id],
          body: 'Missing task test',
          tx,
        }),
      );

      expect(missingTaskPending).toEqual([]);
      expect(warnSpy).toHaveBeenCalledTimes(2);

      const count = await prisma.notification.count({
        where: { userId: { in: createdUserIds } },
      });
      expect(count).toBe(0);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('handles empty body, 161-char, 1000-char, and unicode emoji snippets safely', async () => {
    const emptyRes = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member1.id],
        body: '',
        tx,
      }),
    );
    expect(emptyRes[0]?.payload.snippet).toBe('');

    const res161 = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member2.id],
        body: 'c'.repeat(161),
        tx,
      }),
    );
    expect(res161[0]?.payload.snippet).toBe(`${'c'.repeat(157)}...`);

    const res1000 = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member3.id],
        body: 'z'.repeat(1000),
        tx,
      }),
    );
    expect(res1000[0]?.payload.snippet).toBe(`${'z'.repeat(157)}...`);

    const emojiBody = '🚀'.repeat(100);
    const emojiRes = await prisma.$transaction((tx) =>
      commentNotificationHook({
        commentId: randomUUID(),
        taskId,
        projectId,
        authorId: author.id,
        mentionedUserIds: [member1.id],
        body: emojiBody,
        tx,
      }),
    );
    const emojiSnippet = emojiRes[0]?.payload.snippet as string;
    expect(emojiSnippet.endsWith('...')).toBe(true);
    // Surrogate-safe truncation produces ≤160 UTF-16 units. When an emoji
    // would push past the 160-unit budget, we stop before it (159 units),
    // never splitting the surrogate pair. Asserting ≤160 preserves the
    // security invariant without forcing exact 160.
    expect(emojiSnippet.length).toBeLessThanOrEqual(160);
    expect(emojiSnippet.length).toBeGreaterThan(0);
  });

  it('logs commentId metadata when both actor and task are missing', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const missingCommentId = randomUUID();

    try {
      const res = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: missingCommentId,
          taskId: randomUUID(),
          projectId,
          authorId: randomUUID(),
          mentionedUserIds: [member1.id],
          body: 'Orphaned comment hook call',
          tx,
        }),
      );

      expect(res).toEqual([]);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toMatchObject({ commentId: missingCommentId });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('filters actor and inactive users accurately across mixed recipient combinations', async () => {
    await prisma.user.update({
      where: { id: member3.id },
      data: { isActive: false },
    });

    try {
      // 3 mentioned with 1 actor -> 2 persisted
      const twoOfThree = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: randomUUID(),
          taskId,
          projectId,
          authorId: author.id,
          mentionedUserIds: [author.id, member1.id, member2.id],
          body: 'Actor + 2 active members',
          tx,
        }),
      );
      expect(twoOfThree.map((p) => p.userId).sort()).toEqual([member1.id, member2.id].sort());

      // 3 mentioned with 1 inactive -> 2 persisted
      const activeOnly = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: randomUUID(),
          taskId,
          projectId,
          authorId: author.id,
          mentionedUserIds: [member1.id, member2.id, member3.id],
          body: '2 active + 1 inactive',
          tx,
        }),
      );
      expect(activeOnly.map((p) => p.userId).sort()).toEqual([member1.id, member2.id].sort());

      // 3 mentioned with 1 actor + 1 inactive -> 1 persisted
      const singleSurvivor = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: randomUUID(),
          taskId,
          projectId,
          authorId: author.id,
          mentionedUserIds: [author.id, member1.id, member3.id],
          body: 'Actor + active + inactive',
          tx,
        }),
      );
      expect(singleSurvivor).toHaveLength(1);
      expect(singleSurvivor[0]?.userId).toBe(member1.id);
      expect(singleSurvivor[0]?.payload.taskTitle).toBe(taskTitle);
      expect(singleSurvivor[0]?.payload.actorName).toBe('Author Alice');

      // All inactive -> 0 persisted
      const allInactive = await prisma.$transaction((tx) =>
        commentNotificationHook({
          commentId: randomUUID(),
          taskId,
          projectId,
          authorId: author.id,
          mentionedUserIds: [member3.id],
          body: 'Inactive only',
          tx,
        }),
      );
      expect(allInactive).toEqual([]);
    } finally {
      await prisma.user.update({
        where: { id: member3.id },
        data: { isActive: true },
      });
    }
  });
});
