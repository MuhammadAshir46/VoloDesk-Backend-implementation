/**
 * @file tests/unit/attachments/path-traversal.test.ts
 * @description E2E path traversal defense tests (DEC-901c).
 * Fix G2: Uses SHA-256 hash comparison before/after upload for /etc/passwd.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto, { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { sanitizeFilename } from '../../../src/modules/attachments/index.js';
import { prisma } from '../../../src/core/db/prisma.js';
import { env } from '../../../src/config/env.js';
import {
  uploadAttachment,
  getAttachmentForDownload,
  generateStorageKey,
} from '../../../src/modules/attachments/index.js';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../src/modules/attachments/storage/storage-factory.js';
import { seedTempUser, deleteTempUser, type TempUser } from '../../helpers/auth-test-helpers.js';
import {
  seedTempTeam,
  seedTempProject,
  cleanupTeams,
  cleanupProjects,
} from '../../helpers/team-project-helpers.js';
import { seedTempTask, cleanupTasks } from '../../helpers/task-test-helpers.js';

describe('Attachments — Path traversal defense (DEC-901c)', () => {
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
    tempBasePath = path.join(os.tmpdir(), `fyp-att-g-pt-${randomUUID()}`);
    await fs.mkdir(tempBasePath, { recursive: true });
    env.STORAGE_LOCAL_PATH = tempBasePath;
    __resetStorageAdapterForTest();
    getStorageAdapter({ driver: 'local', localPath: tempBasePath });
  });

  afterEach(async () => {
    env.STORAGE_LOCAL_PATH = originalStoragePath;
    __resetStorageAdapterForTest();
    await fs.rm(tempBasePath, { recursive: true, force: true });
  });

  afterAll(async () => {
    await prisma.attachment.deleteMany({ where: { task: { projectId } } });
    await cleanupTasks();
    await cleanupProjects();
    await cleanupTeams();
    await deleteTempUser(uploader.id);
  });

  describe('L1 — storage-key generation ignores filename', () => {
    it('generateStorageKey derives extension solely from MIME type', () => {
      const key = generateStorageKey('application/pdf');
      expect(key).toMatch(/\.pdf$/);
    });

    it('two calls with same MIME produce distinct UUID keys', () => {
      const k1 = generateStorageKey('text/plain');
      const k2 = generateStorageKey('text/plain');
      expect(k1).not.toBe(k2);
    });

    it('generated key never contains traversal tokens or absolute prefix', () => {
      const key = generateStorageKey('text/plain');
      expect(key).not.toContain('..');
      expect(key).not.toContain('/./');
      expect(path.isAbsolute(key)).toBe(false);
    });
  });

  describe('L2 — LocalStorageAdapter rejects malicious keys', () => {
    const adapter = () => getStorageAdapter();

    it('adapter.delete("../etc/passwd") -> INVALID_STORAGE_KEY', async () => {
      await expect(adapter().delete('../etc/passwd')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });

    it('adapter.delete("../../etc/passwd") -> INVALID_STORAGE_KEY', async () => {
      await expect(adapter().delete('../../etc/passwd')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });

    it('adapter.delete("attachments/../../etc/passwd") -> INVALID_STORAGE_KEY', async () => {
      await expect(adapter().delete('attachments/../../etc/passwd')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });

    it('adapter.delete("/etc/passwd") -> INVALID_STORAGE_KEY (absolute)', async () => {
      await expect(adapter().delete('/etc/passwd')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });

    it('adapter.delete("attachments/./../../etc/passwd") -> INVALID_STORAGE_KEY', async () => {
      await expect(adapter().delete('attachments/./../../etc/passwd')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });

    it('adapter.read with traversal throws INVALID_STORAGE_KEY synchronously', () => {
      expect(() => adapter().read('../../etc/passwd')).toThrow(
        expect.objectContaining({ code: 'INVALID_STORAGE_KEY' }),
      );
    });

    it('adapter.exists with traversal rejects INVALID_STORAGE_KEY', async () => {
      await expect(adapter().exists('../../etc/passwd')).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });

    it('rejects sibling-directory prefix attack (../xxx-evil/foo)', async () => {
      const sibling = `${path.basename(tempBasePath)}-evil`;
      await expect(adapter().delete(`../${sibling}/foo`)).rejects.toMatchObject({
        code: 'INVALID_STORAGE_KEY',
      });
    });
  });

  describe('E2E — attacker filename cannot escape storage (Fix G2)', () => {
    it('uploads ../../etc/passwd-named file — storage safe, /etc/passwd SHA-256 unchanged', async () => {
      const targetPath = '/etc/passwd';
      const before = await fs.readFile(targetPath).catch(() => null);
      const beforeHash = before ? crypto.createHash('sha256').update(before).digest('hex') : null;

      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: '../../etc/passwd',
        mimeType: 'text/plain',
        fileSize: 10n,
        source: Readable.from([Buffer.from('malicious!')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: dto.id } });
      expect(row.storageKey).toMatch(/^attachments\/\d{4}\/\d{2}\//);
      expect(row.storageKey).not.toContain('..');

      const fullPath = path.join(tempBasePath, row.storageKey);
      expect((await fs.stat(fullPath)).isFile()).toBe(true);

      const after = await fs.readFile(targetPath).catch(() => null);
      const afterHash = after ? crypto.createHash('sha256').update(after).digest('hex') : null;
      expect(afterHash).toBe(beforeHash);
    });

    it('uploads ..\\..\\windows\\system32\\cmd.exe-named file — storage key safe (Windows-safe)', async () => {
      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: '..\\..\\windows\\system32\\cmd.exe',
        mimeType: 'text/plain',
        fileSize: 14n,
        source: Readable.from([Buffer.from('windows attack')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: dto.id } });
      expect(row.storageKey).toMatch(/^attachments\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.txt$/);
    });

    it('NUL byte stripped by sanitizeFilename (production flow) — storage key safe', async () => {
      // Production flow: Package D controller calls sanitizeFilename() before
      // passing to uploadAttachment(). Service assumes pre-sanitized input.
      // This test mirrors that flow — verifies NUL/CRLF stripping + path safety.
      const raw = 'innocent.txt\x00../../etc/passwd';
      const sanitized = sanitizeFilename(raw);

      expect(sanitized).not.toContain('\x00');
      expect(sanitized).toBe('innocent.txt../../etc/passwd'); // NUL stripped, rest preserved

      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: sanitized,
        mimeType: 'text/plain',
        fileSize: 4n,
        source: Readable.from([Buffer.from('data')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });

      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: dto.id } });
      expect(row.storageKey).not.toContain('..');
      expect(row.storageKey).not.toContain('\x00');
      // Storage key is UUID-based (never derived from filename)
      expect(row.storageKey).toMatch(/^attachments\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.txt$/);
      // originalFilename in DB contains sanitized value (NUL stripped)
      expect(row.originalFilename).not.toContain('\x00');
    });
    it('download of malicious-name attachment works and reads strictly from isolated storage', async () => {
      const dto = await uploadAttachment({
        parent: { taskId },
        originalFilename: '../../evil.txt',
        mimeType: 'text/plain',
        fileSize: 4n,
        source: Readable.from([Buffer.from('data')]),
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
        correlationId: randomUUID(),
      });
      const { readStream } = await getAttachmentForDownload({
        id: dto.id,
        actorId: uploader.id,
        actorGlobalRole: 'Team Member',
      });
      const chunks: Buffer[] = [];
      for await (const chunk of readStream) chunks.push(chunk as Buffer);
      expect(Buffer.concat(chunks).toString('utf8')).toBe('data');
    });
  });
});
