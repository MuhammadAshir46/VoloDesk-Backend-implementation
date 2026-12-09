/**
 * @file tests/unit/attachments/permissions.test.ts
 * @description Role and membership authorization matrix tests for Attachments
 * (DEC-904, DEC-905, DEC-923).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { prisma } from '../../../src/core/db/prisma.js';
import { ERROR_CODES } from '../../../src/core/errors/codes.js';
import {
  uploadAttachment,
  getAttachmentForDownload,
  deleteAttachment,
  restoreAttachment,
} from '../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  addProjectMember,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments Authorization Matrix', () => {
  let uploader: TempUser;
  let contributor: TempUser;
  let viewer: TempUser;
  let manager: TempUser;
  let admin: TempUser;
  let outsider: TempUser;
  let taskId: string;
  let tempBasePath: string;
  let attachmentId: string;

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    contributor = await seedTempUser({ globalRole: 'Team Member' });
    viewer = await seedTempUser({ globalRole: 'Viewer' });
    manager = await seedTempUser({ globalRole: 'Project Manager' });
    admin = await seedTempUser({ globalRole: 'Administrator' });
    outsider = await seedTempUser({ globalRole: 'Team Member' });

    const team = await seedTempTeam(manager.id);
    const project = await seedTempProject(team.id, manager.id);

    await addProjectMember(project.id, uploader.id, 'Contributor');
    await addProjectMember(project.id, contributor.id, 'Contributor');
    await addProjectMember(project.id, viewer.id, 'Viewer');

    const task = await seedTempTask(project.id, manager.id);
    taskId = task.id;
  });

  beforeEach(async () => {
    await prisma.attachment.deleteMany({ where: { taskId } });
    tempBasePath = path.join(os.tmpdir(), `fyp-att-perm-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });

    const created = await uploadAttachment({
      parent: { taskId },
      originalFilename: 'matrix.txt',
      mimeType: 'text/plain',
      fileSize: 6n,
      source: Readable.from([Buffer.from('matrix')]),
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    attachmentId = created.id;
  });

  afterEach(async () => {
    __resetStorageAdapterForTest();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { taskId } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
    await deleteTempUser(contributor.id);
    await deleteTempUser(viewer.id);
    await deleteTempUser(manager.id);
    await deleteTempUser(admin.id);
    await deleteTempUser(outsider.id);
  });

  it('Read — Contributor is allowed', async () => {
    const res = await getAttachmentForDownload({
      id: attachmentId,
      actorId: contributor.id,
      actorGlobalRole: 'Team Member',
    });
    res.readStream.destroy();
    expect(res.attachment.id).toBe(attachmentId);
  });

  it('Read — Viewer is allowed', async () => {
    const res = await getAttachmentForDownload({
      id: attachmentId,
      actorId: viewer.id,
      actorGlobalRole: 'Viewer',
    });
    res.readStream.destroy();
    expect(res.attachment.id).toBe(attachmentId);
  });

  it('Read — non-member receives 404 ATTACHMENT_NOT_FOUND (DEC-905)', async () => {
    await expect(
      getAttachmentForDownload({
        id: attachmentId,
        actorId: outsider.id,
        actorGlobalRole: 'Team Member',
      }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.ATTACHMENT_NOT_FOUND,
    });
  });

  it('Read — Global Administrator bypass is allowed', async () => {
    const res = await getAttachmentForDownload({
      id: attachmentId,
      actorId: admin.id,
      actorGlobalRole: 'Administrator',
    });
    res.readStream.destroy();
    expect(res.attachment.id).toBe(attachmentId);
  });

  it('Delete — uploader is allowed', async () => {
    await expect(
      deleteAttachment({
        id: attachmentId,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      }),
    ).resolves.toBeUndefined();
  });

  it('Delete — project Manager is allowed', async () => {
    await expect(
      deleteAttachment({
        id: attachmentId,
        actorId: manager.id,
        actorGlobalRole: 'Project Manager',
        correlationId: randomUUID(),
      }),
    ).resolves.toBeUndefined();
  });

  it('Delete — global Administrator bypass is allowed', async () => {
    await expect(
      deleteAttachment({
        id: attachmentId,
        actorId: admin.id,
        actorGlobalRole: 'Administrator',
        correlationId: randomUUID(),
      }),
    ).resolves.toBeUndefined();
  });

  it('Delete — non-uploader Contributor receives 403 AUTHZ_FORBIDDEN', async () => {
    await expect(
      deleteAttachment({
        id: attachmentId,
        actorId: contributor.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTHZ_FORBIDDEN,
    });
  });

  it('Restore — uploader is allowed', async () => {
    await deleteAttachment({
      id: attachmentId,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

    const res = await restoreAttachment({
      id: attachmentId,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    expect(res.restored).toBe(true);
  });

  it('Restore — non-uploader Contributor receives 403 AUTHZ_FORBIDDEN', async () => {
    await deleteAttachment({
      id: attachmentId,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

    await expect(
      restoreAttachment({
        id: attachmentId,
        actorId: contributor.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: ERROR_CODES.AUTHZ_FORBIDDEN,
    });
  });
});
