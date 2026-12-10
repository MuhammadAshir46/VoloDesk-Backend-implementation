/**
 * @file tests/unit/attachments/streaming-backpressure.test.ts
 * @description Streaming download backpressure + disconnect verification (DEC-910).
 * Fix G6: Uses Writable with callback-based backpressure (not PassThrough + pause/resume).
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { Readable, Writable, PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { prisma } from '../../../src/core/db/prisma.js';
import { env } from '../../../src/config/env.js';
import {
  uploadAttachment,
  getAttachmentForDownload,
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

describe('Attachments — Streaming backpressure (DEC-910)', () => {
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
    tempBasePath = path.join(os.tmpdir(), `fyp-att-g-str-${randomUUID()}`);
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

  async function seedAttachment(sizeBytes: number, fillByte = 0x61): Promise<string> {
    const buf = Buffer.alloc(sizeBytes, fillByte);
    const dto = await uploadAttachment({
      parent: { taskId },
      originalFilename: `stream-${sizeBytes}.txt`,
      mimeType: 'text/plain',
      fileSize: BigInt(buf.length),
      source: Readable.from([buf]),
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });
    return dto.id;
  }

  it('download streams 1 MB file in multiple chunks (chunkCount > 1)', async () => {
    const id = await seedAttachment(1024 * 1024);
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    let chunkCount = 0;
    let totalBytes = 0;
    for await (const chunk of readStream) {
      chunkCount += 1;
      totalBytes += (chunk as Buffer).length;
    }

    expect(totalBytes).toBe(1024 * 1024);
    // fs.createReadStream uses default highWaterMark = 64 KB -> ~16 chunks for 1 MB.
    expect(chunkCount).toBeGreaterThan(1);
  });

  it('pipeline() respects backpressure — slow Writable throttles readStream (Fix G6)', async () => {
    const id = await seedAttachment(256 * 1024); // 256 KB (> 64 KB highWaterMark)
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    let consumed = 0;
    const slowSink = new Writable({
      highWaterMark: 1024,
      write(chunk: Buffer, _enc, cb) {
        consumed += chunk.length;
        setTimeout(cb, 25); // 25ms per >=64KB chunk -> >=100ms
      },
    });

    const start = Date.now();
    await pipeline(readStream, slowSink);
    const elapsed = Date.now() - start;

    expect(consumed).toBe(256 * 1024);
    expect(elapsed).toBeGreaterThan(50);
  });

  it('stream destroy() on client disconnect does not leak or crash server', async () => {
    const id = await seedAttachment(1024 * 1024);
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    let firstChunkSeen = false;
    for await (const _chunk of readStream) {
      if (!firstChunkSeen) {
        firstChunkSeen = true;
        readStream.destroy();
        break;
      }
    }
    expect(firstChunkSeen).toBe(true);
    expect(readStream.destroyed).toBe(true);
  });

  it('missing file after upload — stream error (ENOENT) propagated via pipeline', async () => {
    const id = await seedAttachment(1024);
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id } });
    await getStorageAdapter().delete(row.storageKey);

    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    await expect(pipeline(readStream, new PassThrough())).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('5 concurrent downloads of same file do not interfere and return exact bytes', async () => {
    const id = await seedAttachment(128 * 1024);
    const reads = await Promise.all(
      Array.from({ length: 5 }, () =>
        getAttachmentForDownload({
          id,
          actorId: uploader.id,
          actorGlobalRole: 'Team Member',
        }),
      ),
    );
    const totals = await Promise.all(
      reads.map(async ({ readStream }) => {
        let total = 0;
        for await (const c of readStream) total += (c as Buffer).length;
        return total;
      }),
    );
    expect(totals).toEqual([
      128 * 1024,
      128 * 1024,
      128 * 1024,
      128 * 1024,
      128 * 1024,
    ]);
  });

  it('readStream defaults to 64 KB highWaterMark and emits <= 64 KB chunks', async () => {
    const id = await seedAttachment(256 * 1024);
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    // fs.createReadStream default highWaterMark = 64 KB (65536 bytes)
    expect(readStream.readableHighWaterMark).toBe(64 * 1024);
    const chunkSizes: number[] = [];
    for await (const chunk of readStream) {
      chunkSizes.push((chunk as Buffer).length);
    }
    expect(Math.max(...chunkSizes)).toBeLessThanOrEqual(64 * 1024);
  });

  it('byte-for-byte content match via SHA-256 hash comparison', async () => {
    const payload = crypto.randomBytes(4096);
    const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');

    const dto = await uploadAttachment({
      parent: { taskId },
      originalFilename: 'hash-verify.txt',
      mimeType: 'text/plain',
      fileSize: BigInt(payload.length),
      source: Readable.from([payload]),
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
      correlationId: randomUUID(),
    });

    const { readStream } = await getAttachmentForDownload({
      id: dto.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    const received: Buffer[] = [];
    for await (const chunk of readStream) {
      received.push(chunk as Buffer);
    }
    const actualHash = crypto
      .createHash('sha256')
      .update(Buffer.concat(received))
      .digest('hex');
    expect(actualHash).toBe(expectedHash);
  });

  it('upload -> download round-trip preserves multi-chunk text content', async () => {
    const text = 'line-one\nline-two\n' + 'Z'.repeat(70_000);
    const dto = await uploadAttachment({
      parent: { taskId },
      originalFilename: 'roundtrip.txt',
      mimeType: 'text/plain',
      fileSize: BigInt(Buffer.byteLength(text, 'utf8')),
      source: Readable.from([Buffer.from(text, 'utf8')]),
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
    for await (const c of readStream) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString('utf8')).toBe(text);
  });

  it('empty file (0 bytes seeded in storage/DB) streams without error', async () => {
    const key = `attachments/2026/12/${randomUUID()}.txt`;
    await getStorageAdapter().write(key, Readable.from([]));
    const row = await prisma.attachment.create({
      data: {
        taskId,
        storageKey: key,
        mimeType: 'text/plain',
        fileSize: 0n,
        originalFilename: 'empty.txt',
        uploadedBy: uploader.id,
      },
    });

    const { readStream } = await getAttachmentForDownload({
      id: row.id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });
    let total = 0;
    for await (const c of readStream) total += (c as Buffer).length;
    expect(total).toBe(0);
  });

  it('very large file (5 MB) streams cleanly in chunks without buffering full payload in one chunk', async () => {
    const id = await seedAttachment(5 * 1024 * 1024, 0x42);
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    let total = 0;
    let chunks = 0;
    for await (const c of readStream) {
      chunks += 1;
      total += (c as Buffer).length;
    }
    expect(total).toBe(5 * 1024 * 1024);
    expect(chunks).toBeGreaterThanOrEqual(80); // 5 MB / 64 KB = 80 chunks
  });

  it('paused readStream stops emitting data events until resumed', async () => {
    const id = await seedAttachment(256 * 1024);
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    readStream.pause();
    let bytesWhilePaused = 0;
    readStream.on('data', (chunk: Buffer) => {
      bytesWhilePaused += chunk.length;
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(bytesWhilePaused).toBe(0);

    await new Promise<void>((resolve, reject) => {
      readStream.on('end', resolve);
      readStream.on('error', reject);
      readStream.resume();
    });
    expect(bytesWhilePaused).toBe(256 * 1024);
  });

  it('destroyed readStream emits close event cleanly', async () => {
    const id = await seedAttachment(256 * 1024);
    const { readStream } = await getAttachmentForDownload({
      id,
      actorId: uploader.id,
      actorGlobalRole: 'Team Member',
    });

    const closedPromise = new Promise<boolean>((resolve) => {
      readStream.on('close', () => resolve(true));
    });
    readStream.destroy();
    expect(await closedPromise).toBe(true);
  });
});
