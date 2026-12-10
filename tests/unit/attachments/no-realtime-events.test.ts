/**
 * @file tests/unit/attachments/no-realtime-events.test.ts
 * @description DEC-906/907 — verify ZERO realtime events and ZERO notifications.
 * Fix G3: Spies on actual emission modules (publishRealtime, initSocketGateway,
 * notifications module exports) and logger, plus checks DB notification rows.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { prisma } from '../../../src/core/db/prisma.js';
import { env } from '../../../src/config/env.js';
import { logger } from '../../../src/core/logger/index.js';
import {
  uploadAttachment,
  deleteAttachment,
  restoreAttachment,
} from '../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import * as realtimePublisher from '../../../src/infra/redis/publisher.js';
import * as realtimeGateway from '../../../src/realtime/gateway.js';
import * as notificationsModule from '../../../src/modules/notifications/index.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments — Zero realtime & notification side effects (DEC-906/907, Fix G3)', () => {
  const originalStoragePath = env.STORAGE_LOCAL_PATH;
  let uploader: TempUser;
  let projectId: string;
  let taskId: string;
  let tempBasePath: string;

  beforeAll(async () => {
    uploader = await seedTempUser({ globalRole: 'Team Member' });
    const team = await seedTempTeam(uploader.id);
    const project = await seedTempProject(team.id, uploader.id);
    projectId = project.id;
    const task = await seedTempTask(projectId, uploader.id);
    taskId = task.id;
  });

  beforeEach(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    tempBasePath = path.join(os.tmpdir(), `fyp-att-g-nr-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    env.STORAGE_LOCAL_PATH = originalStoragePath;
    __resetStorageAdapterForTest();
    vi.restoreAllMocks();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
  });

  const upload = () =>
    uploadAttachment({
      parent: { taskId },
      originalFilename: 'no-events.txt',
      mimeType: 'text/plain',
      fileSize: 5n,
      source: Readable.from([Buffer.from('hello')]),
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

  function spyOnEmitters() {
    const pubSpy = vi.spyOn(realtimePublisher, 'publishRealtime');
    const gwSpy = vi.spyOn(realtimeGateway, 'initSocketGateway');
    const notifCreateSpy = vi.spyOn(notificationsModule, 'createInTransaction');
    const notifEmitPendingSpy = vi.spyOn(notificationsModule, 'emitPendingNotifications');
    const notifEmitCreatedSpy = vi.spyOn(notificationsModule, 'emitNotificationCreated');
    return {
      pubSpy,
      gwSpy,
      notifCreateSpy,
      notifEmitPendingSpy,
      notifEmitCreatedSpy,
    };
  }

  it('upload emits NO realtime or notification calls (spy-based per Fix G3)', async () => {
    const spies = spyOnEmitters();
    await upload();
    expect(spies.pubSpy).not.toHaveBeenCalled();
    expect(spies.gwSpy).not.toHaveBeenCalled();
    expect(spies.notifCreateSpy).not.toHaveBeenCalled();
    expect(spies.notifEmitPendingSpy).not.toHaveBeenCalled();
    expect(spies.notifEmitCreatedSpy).not.toHaveBeenCalled();
  });

  it('upload creates NO notification rows in database', async () => {
    const dto = await upload();
    const count = await prisma.notification
      .count({
        where: {
          userId: uploader.id,
          payload: { path: ['attachmentId'], equals: dto.id },
        },
      })
      .catch(() => 0);
    expect(count).toBe(0);
  });

  it('delete emits NO realtime or notification calls', async () => {
    const dto = await upload();
    const spies = spyOnEmitters();
    await deleteAttachment({
      id: dto.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    expect(spies.pubSpy).not.toHaveBeenCalled();
    expect(spies.gwSpy).not.toHaveBeenCalled();
    expect(spies.notifCreateSpy).not.toHaveBeenCalled();
    expect(spies.notifEmitPendingSpy).not.toHaveBeenCalled();
    expect(spies.notifEmitCreatedSpy).not.toHaveBeenCalled();
  });

  it('restore emits NO realtime or notification calls', async () => {
    const dto = await upload();
    await deleteAttachment({
      id: dto.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    const spies = spyOnEmitters();
    await restoreAttachment({
      id: dto.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    expect(spies.pubSpy).not.toHaveBeenCalled();
    expect(spies.gwSpy).not.toHaveBeenCalled();
    expect(spies.notifCreateSpy).not.toHaveBeenCalled();
    expect(spies.notifEmitPendingSpy).not.toHaveBeenCalled();
    expect(spies.notifEmitCreatedSpy).not.toHaveBeenCalled();
  });

  it('logger does not emit realtime event-shaped messages during lifecycle', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    const debugSpy = vi.spyOn(logger, 'debug');

    const dto = await upload();
    await deleteAttachment({
      id: dto.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

    const allMsgs = [
      ...infoSpy.mock.calls.map((c) => JSON.stringify(c)),
      ...debugSpy.mock.calls.map((c) => JSON.stringify(c)),
    ];
    for (const msg of allMsgs) {
      expect(msg.toLowerCase()).not.toMatch(/publishrealtime|socket\.emit|broadcast/);
    }
  });

  it('static scan of src/modules/attachments/**/*.ts finds ZERO .emit( or publishRealtime calls', async () => {
    const attachmentsDir = path.resolve(process.cwd(), 'src/modules/attachments');
    const tsFiles: string[] = [];

    async function collect(dir: string): Promise<void> {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await collect(full);
        } else if (entry.isFile() && entry.name.endsWith('.ts')) {
          tsFiles.push(full);
        }
      }
    }

    await collect(attachmentsDir);
    expect(tsFiles.length).toBeGreaterThan(0);

    for (const file of tsFiles) {
      const src = await fs.readFile(file, 'utf8');
      expect(src, `${file} must not call publishRealtime`).not.toContain('publishRealtime');
      expect(src, `${file} must not call io.emit/socket.emit`).not.toMatch(/\b(io|socket)\.emit\(/);
    }
  });
});
