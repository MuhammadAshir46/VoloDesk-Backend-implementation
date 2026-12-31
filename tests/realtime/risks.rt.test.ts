/**
 * @file tests/realtime/risks.rt.test.ts
 * @description Real Socket.IO end-to-end tests for PIRAE risk events (Phase 12 Chunk 12-D).
 *
 * Verifies:
 *  - Handshake JWT authentication (missing, invalid, valid)
 *  - Project room authorization (`subscribe:project` membership gate)
 *  - Real Redis `rt:events` Pub/Sub → subscriber → Socket.IO transport
 *  - Strict wire envelope + key-count + Zod schema validation (12D-D4)
 *  - Bidirectional cross-project room isolation (`projectA` ↔ `projectB`)
 *  - `unsubscribe:project` delivery stop
 *
 * Zero vi.mock / vi.spyOn — 100% real HTTP + Socket.IO + Redis + PostgreSQL.
 * Requires live PostgreSQL + Redis.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import type { Socket as ClientSocket } from 'socket.io-client';

import { createApp } from '../../src/app.js';
import {
  initSocketGateway,
  type AppSocketServer,
} from '../../src/realtime/gateway.js';
import { prisma } from '../../src/core/db/prisma.js';
import {
  seedTempUser,
  loginAs,
  bearer,
  deleteTempUser,
  type TempUser,
  type LoginResult,
} from '../helpers/auth-test-helpers.js';
import {
  connectTestSocket,
  waitForEvent,
  waitForConnectError,
} from '../helpers/socket-test-helpers.js';
import { projectRoom, REALTIME_EVENTS } from '../../shared/socket.contract.js';
import {
  RiskDetectedSchema,
  RiskUpdatedSchema,
} from '../../shared/event-schemas.js';
import { PIRAE_SYSTEM_ACTOR_ID } from '../../src/modules/risks/risk.publisher.js';
import { processProjectEvaluation } from '../../src/modules/risks/risk.worker.js';

const SUFFIX = randomUUID().slice(0, 8);

interface SocketEnvelope<T = unknown> {
  eventId: string;
  event: string;
  timestamp: string;
  actorId: string;
  projectId: string;
  data: T;
}

interface RiskDetectedData {
  riskId: string;
  riskType: 'WORKLOAD' | 'DELAY' | 'DEPENDENCY' | 'PRIORITY';
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  reason: string;
}

interface RiskUpdatedData {
  riskId: string;
  status: 'Open' | 'Resolved';
  resolvedAt: string | null;
}

interface SubscribeAck {
  ok: boolean;
  room?: string;
  error?: { code: string; message?: string };
}

interface UnsubscribeAck {
  ok: boolean;
  room?: string;
  error?: { code: string; message?: string };
}

function waitForConnect(socket: ClientSocket, timeoutMs = 3000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onConnect = (): void => {
      clearTimeout(timer);
      socket.off('connect_error', onError);
      resolve();
    };
    const onError = (err: Error): void => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      reject(err);
    };
    const timer = setTimeout(() => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
      reject(new Error(`Socket connect timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
  });
}

function subscribeToProject(
  socket: ClientSocket,
  projectId: string,
  timeoutMs = 3000,
): Promise<SubscribeAck> {
  return new Promise<SubscribeAck>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`subscribe:project timeout for ${projectId}`)),
      timeoutMs,
    );
    socket.emit('subscribe:project', { projectId }, (ack: SubscribeAck) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

function unsubscribeFromProject(
  socket: ClientSocket,
  projectId: string,
  timeoutMs = 3000,
): Promise<UnsubscribeAck> {
  return new Promise<UnsubscribeAck>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`unsubscribe:project timeout for ${projectId}`)),
      timeoutMs,
    );
    socket.emit('unsubscribe:project', { projectId }, (ack: UnsubscribeAck) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

function expectNoEvent(
  socket: ClientSocket,
  eventName: string,
  waitMs = 1000,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;

    function handler(data: unknown): void {
      if (timer) clearTimeout(timer);
      socket.off(eventName, handler);
      reject(new Error(`Unexpected event "${eventName}": ${JSON.stringify(data)}`));
    }

    timer = setTimeout(() => {
      socket.off(eventName, handler);
      resolve();
    }, waitMs);

    socket.on(eventName, handler);
  });
}

describe('PIRAE Risk Realtime (Real Socket.IO + Redis + PostgreSQL)', () => {
  let app: Express;
  let server: Server;
  let ioServer: AppSocketServer;
  let port: number;

  let admin: TempUser;
  let pmA: TempUser;
  let pmB: TempUser;
  let workerUser: TempUser;

  let adminLogin: LoginResult;
  let pmALogin: LoginResult;
  let pmBLogin: LoginResult;

  let teamId = '';
  let projectAId = '';
  let projectBId = '';

  const sockets: ClientSocket[] = [];

  function trackSocket(socket: ClientSocket): ClientSocket {
    sockets.push(socket);
    return socket;
  }

  async function seedOpenRisk(
    projectId: string,
    targetKey: string,
    affectedUserId: string,
  ): Promise<string> {
    const risk = await prisma.riskAssessment.create({
      data: {
        projectId,
        riskType: 'WORKLOAD',
        riskScore: 50,
        severity: 'Medium',
        reason: `Seeded test risk ${SUFFIX}`,
        recommendation: 'Seeded test recommendation',
        status: 'Open',
        targetKey,
        affectedUserId,
        generatedAt: new Date(),
      },
    });
    return risk.id;
  }

  beforeAll(async () => {
    app = createApp();
    server = createServer(app);
    ioServer = await initSocketGateway(server);

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo | null;
        if (!addr || typeof addr === 'string') {
          reject(new Error('Failed to bind ephemeral HTTP server'));
          return;
        }
        port = addr.port;
        resolve();
      });
    });

    // 1. Seed 4 isolated temp users
    admin = await seedTempUser({
      globalRole: 'Administrator',
      email: `risks-rt-admin-${SUFFIX}@fyp.local`,
    });
    pmA = await seedTempUser({
      globalRole: 'Project Manager',
      email: `risks-rt-pma-${SUFFIX}@fyp.local`,
    });
    pmB = await seedTempUser({
      globalRole: 'Project Manager',
      email: `risks-rt-pmb-${SUFFIX}@fyp.local`,
    });
    workerUser = await seedTempUser({
      globalRole: 'Team Member',
      email: `risks-rt-worker-${SUFFIX}@fyp.local`,
    });

    await prisma.user.update({
      where: { id: workerUser.id },
      data: {
        fullName: `RT Worker ${SUFFIX}`,
        configuredCapacityHours: 40,
      },
    });

    // 2. Authenticate active HTTP/Socket callers (workerUser is DB-only)
    [adminLogin, pmALogin, pmBLogin] = await Promise.all([
      loginAs(app, admin.email, admin.password),
      loginAs(app, pmA.email, pmA.password),
      loginAs(app, pmB.email, pmB.password),
    ]);

    // 3. Seed 1 team + 2 isolated projects
    const team = await prisma.team.create({
      data: { name: `RisksRtTeam-${SUFFIX}` },
    });
    teamId = team.id;

    const projectA = await prisma.project.create({
      data: {
        teamId,
        title: `RT Project A ${SUFFIX}`,
        status: 'Active',
        members: {
          create: [
            { userId: pmA.id, role: 'Manager' },
            { userId: workerUser.id, role: 'Contributor' },
          ],
        },
      },
    });
    projectAId = projectA.id;

    const projectB = await prisma.project.create({
      data: {
        teamId,
        title: `RT Project B ${SUFFIX}`,
        status: 'Active',
        members: {
          create: [{ userId: pmB.id, role: 'Manager' }],
        },
      },
    });
    projectBId = projectB.id;

    // 4. Seed 1 active task in projectA: 50h / 40h = 1.25 > 1.20 → Critical WORKLOAD
    // NOTE: NO risks seeded in beforeAll (per-test seeding per 12D-D8)
    await prisma.task.create({
      data: {
        projectId: projectAId,
        title: `Risks RT Task ${SUFFIX}`,
        status: 'TODO',
        priority: 'MEDIUM',
        estimatedEffort: 50,
        assignees: { create: [{ userId: workerUser.id }] },
      },
    });
  }, 120_000);

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.disconnect();
    }

    // Drain late Redis Pub/Sub frames before clearing per-test risks
    await new Promise<void>((resolve) => setTimeout(resolve, 40));

    if (projectAId && projectBId) {
      await prisma.riskAssessment.deleteMany({
        where: { projectId: { in: [projectAId, projectBId] } },
      });
    }
  });

  afterAll(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.disconnect();
    }

    if (teamId) {
      await prisma.team.delete({ where: { id: teamId } }).catch(() => undefined);
    }

    const users = [admin, pmA, pmB, workerUser].filter(Boolean);
    await Promise.all(users.map((u) => deleteTempUser(u.id)));

    if (ioServer) {
      await new Promise<void>((resolve) => ioServer.close(() => resolve()));
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60_000);

  // ==========================================================================
  // Suite 1 — Handshake Auth & Room Authorization (3 tests)
  // ==========================================================================
  describe('Handshake Auth & Room Authorization', () => {
    it('rejects missing token with AUTH_TOKEN_MISSING', async () => {
      const socket = trackSocket(connectTestSocket(port, null));
      const err = await waitForConnectError(socket);
      expect(err.message).toMatch(/AUTH_TOKEN_MISSING/);
    });

    it('rejects invalid token with AUTH_TOKEN_INVALID', async () => {
      const socket = trackSocket(connectTestSocket(port, 'invalid.jwt.token'));
      const err = await waitForConnectError(socket);
      expect(err.message).toMatch(/AUTH_TOKEN_INVALID/);
    });

    it('PM-A subscribes to projectA (ok), projectB (rejected AUTHZ_NOT_PROJECT_MEMBER)', async () => {
      const socket = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      await waitForConnect(socket);

      const ackA = await subscribeToProject(socket, projectAId);
      expect(ackA.ok).toBe(true);
      expect(ackA.room).toBe(projectRoom(projectAId));

      const ackB = await subscribeToProject(socket, projectBId);
      expect(ackB.ok).toBe(false);
      expect(ackB.error?.code).toBe('AUTHZ_NOT_PROJECT_MEMBER');
    });
  });

  // ==========================================================================
  // Suite 2 — risk.detected End-to-End (2 tests)
  // ==========================================================================
  describe('risk.detected End-to-End (via processProjectEvaluation)', () => {
    it('PM-A receives risk.detected for Critical WORKLOAD detection', async () => {
      const socket = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      await waitForConnect(socket);
      const ack = await subscribeToProject(socket, projectAId);
      expect(ack.ok).toBe(true);

      const eventPromise = waitForEvent<SocketEnvelope<RiskDetectedData>>(
        socket,
        REALTIME_EVENTS.RISK_DETECTED,
      );
      await processProjectEvaluation(projectAId, new Date());
      const envelope = await eventPromise;

      expect(envelope.projectId).toBe(projectAId);
      expect(envelope.data.riskType).toBe('WORKLOAD');
      expect(envelope.data.severity).toBe('Critical');
    });

    it('risk.detected envelope has strict 4-key contract and passes RiskDetectedSchema', async () => {
      const socket = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      await waitForConnect(socket);
      const ack = await subscribeToProject(socket, projectAId);
      expect(ack.ok).toBe(true);

      const eventPromise = waitForEvent<SocketEnvelope<RiskDetectedData>>(
        socket,
        REALTIME_EVENTS.RISK_DETECTED,
      );
      await processProjectEvaluation(projectAId, new Date());
      const envelope = await eventPromise;

      expect(envelope.event).toBe('risk.detected');
      expect(envelope.projectId).toBe(projectAId);
      expect(envelope.actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
      expect(Object.keys(envelope.data).sort()).toEqual([
        'reason',
        'riskId',
        'riskType',
        'severity',
      ]);
      expect(RiskDetectedSchema.safeParse(envelope.data).success).toBe(true);
    });
  });

  // ==========================================================================
  // Suite 3 — risk.updated End-to-End (1 test)
  // ==========================================================================
  describe('risk.updated End-to-End (via PATCH /resolve)', () => {
    it('PM-A receives risk.updated with strict 3-key contract after manual resolve', async () => {
      const riskId = await seedOpenRisk(projectAId, `user:${admin.id}`, admin.id);

      const socket = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      await waitForConnect(socket);
      const ack = await subscribeToProject(socket, projectAId);
      expect(ack.ok).toBe(true);

      const eventPromise = waitForEvent<SocketEnvelope<RiskUpdatedData>>(
        socket,
        REALTIME_EVENTS.RISK_UPDATED,
      );
      const res = await request(app)
        .patch(`/api/v1/risks/${riskId}/resolve`)
        .set(bearer(pmALogin.accessToken));
      expect(res.status).toBe(200);

      const envelope = await eventPromise;
      expect(envelope.event).toBe('risk.updated');
      expect(envelope.projectId).toBe(projectAId);
      expect(envelope.actorId).toBe(PIRAE_SYSTEM_ACTOR_ID);
      expect(Object.keys(envelope.data).sort()).toEqual([
        'resolvedAt',
        'riskId',
        'status',
      ]);
      expect(envelope.data.riskId).toBe(riskId);
      expect(envelope.data.status).toBe('Resolved');
      expect(envelope.data.resolvedAt).not.toBeNull();
      expect(RiskUpdatedSchema.safeParse(envelope.data).success).toBe(true);
    });
  });

  // ==========================================================================
  // Suite 4 — Cross-Project Room Isolation & Unsubscribe (3 tests)
  // ==========================================================================
  describe('Cross-Project Room Isolation & Unsubscribe', () => {
    it('PM-A (projectA) receives risk.detected; PM-B (projectB) does NOT', async () => {
      const socketA = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      const socketB = trackSocket(connectTestSocket(port, pmBLogin.accessToken));
      await Promise.all([waitForConnect(socketA), waitForConnect(socketB)]);
      const [ackA, ackB] = await Promise.all([
        subscribeToProject(socketA, projectAId),
        subscribeToProject(socketB, projectBId),
      ]);
      expect(ackA.ok).toBe(true);
      expect(ackB.ok).toBe(true);

      const eventA = waitForEvent<SocketEnvelope<RiskDetectedData>>(
        socketA,
        REALTIME_EVENTS.RISK_DETECTED,
      );
      const noEventB = expectNoEvent(socketB, REALTIME_EVENTS.RISK_DETECTED, 1000);

      await processProjectEvaluation(projectAId, new Date());

      const [envelopeA] = await Promise.all([eventA, noEventB]);
      expect(envelopeA.projectId).toBe(projectAId);
    });

    it('PM-B (projectB) receives risk.updated; PM-A (projectA) does NOT', async () => {
      const riskBId = await seedOpenRisk(projectBId, `user:${admin.id}`, admin.id);

      const socketA = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      const socketB = trackSocket(connectTestSocket(port, pmBLogin.accessToken));
      await Promise.all([waitForConnect(socketA), waitForConnect(socketB)]);
      const [ackA, ackB] = await Promise.all([
        subscribeToProject(socketA, projectAId),
        subscribeToProject(socketB, projectBId),
      ]);
      expect(ackA.ok).toBe(true);
      expect(ackB.ok).toBe(true);

      const eventB = waitForEvent<SocketEnvelope<RiskUpdatedData>>(
        socketB,
        REALTIME_EVENTS.RISK_UPDATED,
      );
      const noEventA = expectNoEvent(socketA, REALTIME_EVENTS.RISK_UPDATED, 1000);

      const res = await request(app)
        .patch(`/api/v1/risks/${riskBId}/resolve`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);

      const [envelopeB] = await Promise.all([eventB, noEventA]);
      expect(envelopeB.projectId).toBe(projectBId);
    });

    it('Unsubscribe stops delivery — PM-A receives no risk.updated after unsubscribe', async () => {
      const riskId = await seedOpenRisk(projectAId, `user:${admin.id}`, admin.id);

      const socket = trackSocket(connectTestSocket(port, pmALogin.accessToken));
      await waitForConnect(socket);
      const subAck = await subscribeToProject(socket, projectAId);
      expect(subAck.ok).toBe(true);

      const unsubAck = await unsubscribeFromProject(socket, projectAId);
      expect(unsubAck.ok).toBe(true);

      const noEvent = expectNoEvent(socket, REALTIME_EVENTS.RISK_UPDATED, 1000);
      const res = await request(app)
        .patch(`/api/v1/risks/${riskId}/resolve`)
        .set(bearer(adminLogin.accessToken));
      expect(res.status).toBe(200);

      await noEvent;
    });
  });
});
