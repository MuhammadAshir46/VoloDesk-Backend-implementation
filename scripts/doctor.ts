import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import { envSchema, formatEnvValidationError } from '../src/config/env.js';
import { prisma, connectDatabaseOrFail, disconnectDatabase } from '../src/core/db/prisma.js';
import { redisLifecycle } from '../src/infra/redis/client.js';

const execFileAsync = promisify(execFile);

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

function sanitizeOutput(text: string): string {
  return text
    .replace(/\b(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s,'"]+/gi, '[REDACTED_URL]')
    .replace(/(password|token|secret)=([^\s&'"]+)/gi, '$1=[REDACTED]');
}

function checkNodeVersion(): CheckResult {
  const pkgPath = path.resolve(process.cwd(), 'package.json');
  const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as { engines?: { node?: string } };
  const required = pkg.engines?.node ?? '>=24.0.0';
  const current = process.versions.node;
  const currentMajor = Number(current.split('.')[0] ?? 0);
  const match = /(\d+)/.exec(required);
  const requiredMajor = match ? Number(match[1]) : 24;
  const ok = currentMajor >= requiredMajor;
  return {
    name: 'Node.js engine',
    ok,
    detail: `running v${current}, required ${required}`,
  };
}

function checkEnvValidation(): CheckResult {
  dotenv.config();
  const parsed = envSchema.safeParse(process.env);
  if (parsed.success) {
    return {
      name: 'Environment validation',
      ok: true,
      detail: `NODE_ENV=${parsed.data.NODE_ENV}, PORT=${parsed.data.PORT}`,
    };
  }
  return {
    name: 'Environment validation',
    ok: false,
    detail: formatEnvValidationError(parsed.error),
  };
}

function checkPrismaClientLoaded(): CheckResult {
  const loaded =
    typeof prisma.$queryRaw === 'function' &&
    typeof prisma.$disconnect === 'function' &&
    'user' in prisma;
  return {
    name: 'Prisma client',
    ok: loaded,
    detail: loaded ? 'PrismaClient instantiated with model delegates' : 'PrismaClient missing delegates',
  };
}

async function checkPostgresConnectivity(): Promise<CheckResult> {
  try {
    await connectDatabaseOrFail();
    return {
      name: 'PostgreSQL connectivity',
      ok: true,
      detail: 'SELECT 1 succeeded within 3000ms',
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? sanitizeOutput(err.message) : 'Unknown error';
    return {
      name: 'PostgreSQL connectivity',
      ok: false,
      detail: message,
    };
  }
}

async function checkRedisConnectivity(): Promise<CheckResult> {
  try {
    await redisLifecycle.connectAll();
    const report = await redisLifecycle.verifyReady();
    const summary = `main=${report.clients.main}, pub=${report.clients.publisher}, sub=${report.clients.subscriber}, jti=${report.clients.jti}`;
    return {
      name: 'Redis connectivity (4 clients)',
      ok: report.ready,
      detail: summary,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? sanitizeOutput(err.message) : 'Unknown error';
    return {
      name: 'Redis connectivity (4 clients)',
      ok: false,
      detail: message,
    };
  }
}

async function checkMigrationStatus(): Promise<CheckResult> {
  try {
    const { stdout } = await execFileAsync('npx', ['prisma', 'migrate', 'status'], {
      timeout: 10000,
      env: process.env,
    });
    const clean = sanitizeOutput(stdout).trim().split('\n').slice(-2).join(' | ');
    return {
      name: 'Prisma migrations (read-only)',
      ok: true,
      detail: clean || 'Database schema is up to date',
    };
  } catch (err: unknown) {
    const errObj = err as { stdout?: string; stderr?: string; message?: string };
    const combined = sanitizeOutput(
      [errObj.stderr, errObj.stdout, errObj.message].filter(Boolean).join(' '),
    )
      .trim()
      .slice(0, 240);
    return {
      name: 'Prisma migrations (read-only)',
      ok: false,
      detail: combined || 'prisma migrate status returned non-zero',
    };
  }
}

async function runDoctor(): Promise<void> {
  const results: CheckResult[] = [];

  try {
    results.push(checkNodeVersion());
    results.push(checkEnvValidation());
    results.push(checkPrismaClientLoaded());
    results.push(await checkPostgresConnectivity());
    results.push(await checkRedisConnectivity());
    results.push(await checkMigrationStatus());
  } finally {
    await redisLifecycle.disconnectAll();
    await disconnectDatabase();
  }

  console.info('\n=== FYP PM Backend Doctor Report ===');
  for (const r of results) {
    const tag = r.ok ? 'PASS' : 'FAIL';
    console.info(`[${tag}] ${r.name}: ${r.detail}`);
  }
  console.info('====================================\n');

  const allPassed = results.every((r) => r.ok);
  process.exit(allPassed ? 0 : 1);
}

runDoctor().catch((err: unknown) => {
  const msg = err instanceof Error ? sanitizeOutput(err.message) : 'Unexpected error';
  console.error(`[FAIL] Doctor execution error: ${msg}`);
  process.exit(1);
});
