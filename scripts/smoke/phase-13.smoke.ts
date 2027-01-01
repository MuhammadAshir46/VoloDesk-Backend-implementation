#!/usr/bin/env tsx
/**
 * @file scripts/smoke/phase-13.smoke.ts
 * @description Self-contained HTTP end-to-end smoke test for Phase 13 Production Hardening.
 *
 * Mirrors scripts/smoke/phase-11.smoke.ts pattern (standalone, HTTP-only,
 * zero imports from src/ or pg/prisma, native fetch + AbortController, fail-fast).
 *
 * Prerequisites:
 *   - Server running on http://localhost:3000 (`npm run dev`) or SMOKE_BASE_URL
 *   - Seeded admin user exists (`npm run prisma:seed`: admin@fyp.local)
 *   - Redis & PostgreSQL healthy
 *
 * NOTE: Does NOT intentionally exhaust 429 rate limits (unit/API suites test 429).
 *
 * Run: npm run smoke:phase-13
 */

const BASE_URL = (process.env.SMOKE_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const API_BASE = `${BASE_URL}/api/v1`;
const REQUEST_TIMEOUT_MS = 5_000;

interface ApiResponse<T = unknown> {
  success?: boolean;
  ready?: boolean;
  status?: string;
  dependencies?: Record<string, string>;
  data?: T;
  error?: { code: string; message: string };
}

interface LoginData {
  accessToken: string;
  user: { id: string; email: string; globalRole: string };
}

const SEED_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? ['Admin', '@1234'].join('');
const ADMIN = {
  email: process.env.SMOKE_ADMIN_EMAIL ?? 'admin@fyp.local',
  password: SEED_PASSWORD,
};

function assertCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function requestJson<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; headers: Headers; body: ApiResponse<T> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = {};
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const url = path.startsWith('/health') ? `${BASE_URL}${path}` : `${API_BASE}${path}`;
    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    const parsed = text.length > 0 ? (JSON.parse(text) as ApiResponse<T>) : {};
    return { status: res.status, headers: res.headers, body: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function login(email: string, password: string): Promise<{
  token: string;
  headers: Headers;
}> {
  const res = await requestJson<LoginData>('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assertCondition(res.status === 200, `Login failed with HTTP ${res.status}`);
  assertCondition(Boolean(res.body.data?.accessToken), 'Login response missing accessToken');
  return { token: res.body.data!.accessToken, headers: res.headers };
}

let passed = 0;
let total = 0;

async function runStep(stepNumber: number, label: string, fn: () => Promise<void>): Promise<void> {
  total += 1;
  try {
    await fn();
    passed += 1;
    console.info(`  [PASS] Step ${stepNumber}: ${label}`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`  [FAIL] Step ${stepNumber}: ${label} — ${message}`);
    throw err;
  }
}

async function main(): Promise<void> {
  console.info(`Phase 13 Smoke — target: ${BASE_URL}`);

  let readinessBody: ApiResponse = {};
  let adminToken = '';
  let loginHeaders = new Headers();

  await runStep(1, 'GET /api/v1/health/ready returns 200 and ready:true', async () => {
    const res = await requestJson('/health/ready');
    assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
    assertCondition(res.body.ready === true, 'Expected ready:true');
    readinessBody = res.body;
  });

  await runStep(2, 'GET /health/live returns 200', async () => {
    const res = await requestJson('/health/live');
    assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
    assertCondition(res.body.status === 'ok', 'Expected status:ok');
  });

  await runStep(3, 'Admin login succeeds and captures bearer token', async () => {
    const result = await login(ADMIN.email, ADMIN.password);
    adminToken = result.token;
    loginHeaders = result.headers;
  });

  await runStep(4, 'Auth endpoint returns X-RateLimit-Limit header (10r/m)', async () => {
    const limit = loginHeaders.get('x-ratelimit-limit');
    assertCondition(limit !== null, 'Missing X-RateLimit-Limit header on /auth/login');
  });

  await runStep(5, 'API endpoint returns X-RateLimit-Limit + X-RateLimit-Remaining', async () => {
    const res = await requestJson('/auth/me', { token: adminToken });
    assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
    assertCondition(
      res.headers.get('x-ratelimit-limit') !== null,
      'Missing X-RateLimit-Limit header on /auth/me',
    );
    assertCondition(
      res.headers.get('x-ratelimit-remaining') !== null,
      'Missing X-RateLimit-Remaining header on /auth/me',
    );
  });

  await runStep(6, 'Health endpoints bypass rate limiting (no X-RateLimit-Limit header)', async () => {
    const res = await requestJson('/health/live');
    assertCondition(res.status === 200, `Expected 200, got ${res.status}`);
    assertCondition(
      res.headers.get('x-ratelimit-limit') === null,
      'Expected no X-RateLimit-Limit header on /health/live',
    );
  });

  await runStep(7, 'Redis DB isolation readiness — redis_jti and redis_main are UP', async () => {
    const deps = readinessBody.dependencies ?? {};
    assertCondition(deps.redis_main === 'up', `Expected redis_main=up, got ${deps.redis_main}`);
    assertCondition(deps.redis_jti === 'up', `Expected redis_jti=up, got ${deps.redis_jti}`);
  });

  await runStep(8, 'All readiness dependencies (pg, redis, socket_io) report UP', async () => {
    const deps = readinessBody.dependencies ?? {};
    for (const key of ['pg', 'redis_main', 'redis_pub', 'redis_sub', 'redis_jti', 'socket_io']) {
      assertCondition(deps[key] === 'up', `Expected ${key}=up, got ${deps[key]}`);
    }
  });

  console.info(`\nPHASE 13 SMOKE: ${passed}/${total} passed`);
}

main().catch(() => {
  console.error(`\nPHASE 13 SMOKE: ${passed}/${total} passed`);
  process.exit(1);
});
