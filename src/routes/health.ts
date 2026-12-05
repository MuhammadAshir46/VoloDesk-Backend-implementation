import { Router, Request, Response } from 'express';
import { prisma } from '../core/db/prisma.js';
import { redisLifecycle } from '../infra/redis/client.js';
import { sendSuccess } from '../core/responses/index.js';
import { healthRegistry, withTimeout } from '../core/health/registry.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req: Request, res: Response) => {
  let dbStatus = 'down';
  let redisStatus = 'down';

  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, 500, 'Timeout');
    dbStatus = 'up';
  } catch {
    dbStatus = 'unreachable';
  }

  try {
    const pong = await withTimeout(redisLifecycle.getClient().ping(), 500, 'Timeout');
    if (pong === 'PONG') {
      redisStatus = 'up';
    }
  } catch {
    redisStatus = 'unreachable';
  }

  const overallStatus = dbStatus === 'up' && redisStatus === 'up' ? 'healthy' : 'degraded';

  return sendSuccess(res, {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    components: {
      database: dbStatus,
      redis: redisStatus,
    },
  });
});

healthRouter.get('/live', (_req: Request, res: Response) => {
  return res.status(200).json({ status: 'ok' });
});

healthRouter.get('/ready', async (_req: Request, res: Response) => {
  const status = await healthRegistry.checkReadiness();
  return res.status(status.ready ? 200 : 503).json({
    ready: status.ready,
    dependencies: status.dependencies,
  });
});
