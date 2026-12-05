/**
 * @file tests/realtime/auth-consistency.test.ts
 * @description Integration tests verifying HTTP REST and Socket.IO authentication consistency
 * via shared AuthVerifier and immediate socket disconnection on Redis auth:revoke events.
 */

import http from 'http';
import { AddressInfo } from 'net';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import { createApp } from '../../src/app.js';
import { initSocketGateway, type AppSocketServer } from '../../src/realtime/gateway.js';
import { prisma } from '../../src/core/db/prisma.js';
import { redisJti } from '../../src/infra/redis/client.js';
import { tokenService } from '../../src/modules/auth/token.service.js';
import { publishAuthRevocation } from '../../src/infra/redis/auth-channel.js';
import { ERROR_CODES } from '../../src/core/errors/codes.js';
import {
  seedTempUser,
  deleteTempUser,
  bearer,
  buildExpiredAccessToken,
  type TempUser,
} from '../helpers/auth-test-helpers.js';
import {
  buildTestJwt,
  connectTestSocket,
  waitForEvent,
  waitForConnectError,
} from '../helpers/socket-test-helpers.js';

describe('Package C — HTTP & Socket.IO Auth Consistency + auth:revoke (F06)', () => {
  let app: Express;
  let server: http.Server;
  let io: AppSocketServer;
  let port: number;

  const createdUserIds: string[] = [];
  const trackedJtis: string[] = [];
  const openSockets: ClientSocket[] = [];

  beforeAll(async () => {
    app = createApp();
    server = http.createServer(app);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        port = addr.port;
        resolve();
      });
    });

    io = await initSocketGateway(server);
  });

  afterEach(async () => {
    for (const socket of openSockets) {
      if (socket.connected) {
        socket.disconnect();
      }
    }
    openSockets.length = 0;

    if (trackedJtis.length > 0) {
      const keys = trackedJtis.map((jti) => `auth:blacklist:${jti}`);
      await redisJti.del(...keys).catch(() => {});
      trackedJtis.length = 0;
    }
  });

  afterAll(async () => {
    if (io) {
      await new Promise<void>((resolve) => io.close(() => resolve()));
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (createdUserIds.length > 0) {
      await Promise.all(createdUserIds.map((id) => deleteTempUser(id)));
    }
    await prisma.$disconnect();
  });

  async function createTrackedUser(): Promise<TempUser> {
    const user = await seedTempUser({ globalRole: 'Team Member' });
    createdUserIds.push(user.id);
    return user;
  }

  it('accepts a valid active user token on both REST and Socket.IO', async () => {
    const user = await createTrackedUser();
    const { token } = tokenService.signAccessToken({
      id: user.id,
      email: user.email,
      globalRole: user.globalRole,
    });

    const httpRes = await request(app).get('/api/v1/auth/me').set(bearer(token));
    expect(httpRes.status).toBe(200);
    expect(httpRes.body.data.id).toBe(user.id);

    const socket = connectTestSocket(port, token);
    openSockets.push(socket);
    await waitForEvent(socket, 'connect');
    expect(socket.connected).toBe(true);
  });

  it('rejects a blacklisted JTI on both REST and Socket.IO', async () => {
    const user = await createTrackedUser();
    const { token, jti } = tokenService.signAccessToken({
      id: user.id,
      email: user.email,
      globalRole: user.globalRole,
    });
    trackedJtis.push(jti);

    await tokenService.blacklistAccessJti(jti, 60);

    const httpRes = await request(app).get('/api/v1/auth/me').set(bearer(token));
    expect(httpRes.status).toBe(401);
    expect(httpRes.body.error.code).toBe(ERROR_CODES.TOKEN_BLACKLISTED);

    const socket = connectTestSocket(port, token);
    openSockets.push(socket);
    const err = await waitForConnectError(socket);
    expect(err.message).toBe(ERROR_CODES.AUTH_TOKEN_INVALID);
    expect(socket.connected).toBe(false);
  });

  it('rejects a deactivated user on both REST and Socket.IO', async () => {
    const user = await createTrackedUser();
    const { token } = tokenService.signAccessToken({
      id: user.id,
      email: user.email,
      globalRole: user.globalRole,
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { isActive: false },
    });

    const httpRes = await request(app).get('/api/v1/auth/me').set(bearer(token));
    expect(httpRes.status).toBe(403);
    expect(httpRes.body.error.code).toBe(ERROR_CODES.ACCOUNT_DEACTIVATED);

    const socket = connectTestSocket(port, token);
    openSockets.push(socket);
    const err = await waitForConnectError(socket);
    expect(err.message).toBe(ERROR_CODES.AUTH_ACCOUNT_INACTIVE);
    expect(socket.connected).toBe(false);
  });

  it('rejects an expired token on both REST and Socket.IO', async () => {
    const user = await createTrackedUser();
    const expiredToken = buildExpiredAccessToken({
      id: user.id,
      email: user.email,
      globalRole: user.globalRole,
    });

    await new Promise((r) => setTimeout(r, 15));

    const httpRes = await request(app).get('/api/v1/auth/me').set(bearer(expiredToken));
    expect(httpRes.status).toBe(401);
    expect(httpRes.body.error.code).toBe(ERROR_CODES.TOKEN_EXPIRED);

    const socket = connectTestSocket(port, expiredToken);
    openSockets.push(socket);
    const err = await waitForConnectError(socket);
    expect(err.message).toBe(ERROR_CODES.AUTH_TOKEN_EXPIRED);
    expect(socket.connected).toBe(false);
  });

  it('rejects a tampered token on both REST and Socket.IO', async () => {
    const user = await createTrackedUser();
    const tamperedToken = buildTestJwt(user.id, {
      secret: 'wrong-secret-key-that-does-not-match-env-32-chars',
      jwtid: randomUUID(),
    });

    const httpRes = await request(app).get('/api/v1/auth/me').set(bearer(tamperedToken));
    expect(httpRes.status).toBe(401);
    expect(httpRes.body.error.code).toBe(ERROR_CODES.TOKEN_INVALID);

    const socket = connectTestSocket(port, tamperedToken);
    openSockets.push(socket);
    const err = await waitForConnectError(socket);
    expect(err.message).toBe(ERROR_CODES.AUTH_TOKEN_INVALID);
    expect(socket.connected).toBe(false);
  });

  it('disconnects active user sockets immediately on Redis auth:revoke without affecting other users', async () => {
    const revokedUser = await createTrackedUser();
    const bystanderUser = await createTrackedUser();

    const revokedToken = buildTestJwt(revokedUser.id, { globalRole: revokedUser.globalRole });
    const bystanderToken = buildTestJwt(bystanderUser.id, { globalRole: bystanderUser.globalRole });

    const revokedSocket = connectTestSocket(port, revokedToken);
    const bystanderSocket = connectTestSocket(port, bystanderToken);
    openSockets.push(revokedSocket, bystanderSocket);

    await Promise.all([
      waitForEvent(revokedSocket, 'connect'),
      waitForEvent(bystanderSocket, 'connect'),
    ]);

    const disconnectPromise = waitForEvent<string>(revokedSocket, 'disconnect', undefined, 5000);

    const published = await publishAuthRevocation(revokedUser.id, 'logout');
    expect(published).toBe(true);

    await disconnectPromise;
    expect(revokedSocket.connected).toBe(false);
    expect(bystanderSocket.connected).toBe(true);
  });
});
