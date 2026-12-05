import { describe, it, expect } from 'vitest';
import {
  envSchema,
  envBooleanSchema,
  strictIntSchema,
  formatEnvValidationError,
  DEV_DEFAULTS,
} from '../../../src/config/env.js';
import { APP_CONSTANTS } from '../../../src/config/constants.js';
import {
  TASK_STATUSES,
  TASK_PRIORITIES,
  FROZEN_REALTIME_EVENTS,
  COMMENT_EDIT_WINDOW_MS,
  PIRAE_THRESHOLDS,
  RATE_LIMIT_POLICY,
} from '../../../src/config/policy.js';

const validProdEnv = {
  NODE_ENV: 'production' as const,
  PORT: '3000',
  HOST: '0.0.0.0',
  DATABASE_URL: 'postgresql://prod_user:hunter2@db.internal:5432/fyp_pm',
  REDIS_URL: 'rediss://:redis_secret@redis.internal:6380',
  REDIS_DB: '0',
  REDIS_JTI_DB: '1',
  JWT_ACCESS_SECRET: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2',
  JWT_REFRESH_SECRET: 'b1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2a3b4c5d6a7b8c9d0e1f2',
  CORS_ORIGIN: 'https://app.example.com,https://admin.example.com',
};

describe('Package A — envSchema validation & policy separation', () => {
  describe('Production enforcement', () => {
    it('rejects missing DATABASE_URL in production without exposing a URL', () => {
      const { DATABASE_URL: _removed, ...withoutDb } = validProdEnv;
      const result = envSchema.safeParse(withoutDb);
      expect(result.success).toBe(false);
      if (!result.success) {
        const msg = formatEnvValidationError(result.error);
        expect(msg).toContain('DATABASE_URL');
        expect(msg).not.toMatch(/postgresql:\/\/|postgres:\/\//i);
      }
    });

    it('rejects missing JWT_ACCESS_SECRET in production', () => {
      const { JWT_ACCESS_SECRET: _removed, ...withoutAccess } = validProdEnv;
      const result = envSchema.safeParse(withoutAccess);
      expect(result.success).toBe(false);
    });

    it('rejects identical JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in production', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        JWT_REFRESH_SECRET: validProdEnv.JWT_ACCESS_SECRET,
      });
      expect(result.success).toBe(false);
    });

    it('rejects dev default JWT secret in production', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        JWT_ACCESS_SECRET: DEV_DEFAULTS.JWT_ACCESS_SECRET,
      });
      expect(result.success).toBe(false);
    });

    it('rejects redis:// URL in production (must be rediss://)', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        REDIS_URL: 'redis://redis.internal:6379',
      });
      expect(result.success).toBe(false);
    });

    it('rejects missing CORS_ORIGIN in production', () => {
      const { CORS_ORIGIN: _removed, ...withoutCors } = validProdEnv;
      const result = envSchema.safeParse(withoutCors);
      expect(result.success).toBe(false);
    });

    it('rejects CORS_ORIGIN containing localhost in production', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        CORS_ORIGIN: 'https://localhost:3000',
      });
      expect(result.success).toBe(false);
    });

    it('rejects CORS_ORIGIN containing 127.0.0.1 in production', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        CORS_ORIGIN: 'https://127.0.0.1:3000',
      });
      expect(result.success).toBe(false);
    });

    it('rejects missing PORT in production', () => {
      const { PORT: _removed, ...withoutPort } = validProdEnv;
      const result = envSchema.safeParse(withoutPort);
      expect(result.success).toBe(false);
    });

    it('accepts a valid full production configuration', () => {
      const result = envSchema.safeParse(validProdEnv);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.PORT).toBe(3000);
        expect(result.data.HOST).toBe('0.0.0.0');
        expect(result.data.CORS_ORIGIN).toBe('https://app.example.com,https://admin.example.com');
      }
    });
  });

  describe('Cross-field & port rules', () => {
    it('rejects when REDIS_DB === REDIS_JTI_DB', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        REDIS_DB: '2',
        REDIS_JTI_DB: '2',
      });
      expect(result.success).toBe(false);
    });

    it('rejects PORT=0 (min 1)', () => {
      expect(envSchema.safeParse({ ...validProdEnv, PORT: '0' }).success).toBe(false);
    });

    it('rejects PORT=70000 (max 65535)', () => {
      expect(envSchema.safeParse({ ...validProdEnv, PORT: '70000' }).success).toBe(false);
    });

    it('rejects PORT="abc" (not an integer)', () => {
      expect(envSchema.safeParse({ ...validProdEnv, PORT: 'abc' }).success).toBe(false);
    });

    it('preserves PORT=8080 in development without collision fallback', () => {
      const result = envSchema.safeParse({
        NODE_ENV: 'development',
        PORT: '8080',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.PORT).toBe(8080);
      }
    });
  });

  describe('Development defaults & protocol support', () => {
    it('accepts REDIS_URL=redis://localhost:6379 in development', () => {
      const result = envSchema.safeParse({
        NODE_ENV: 'development',
        REDIS_URL: 'redis://localhost:6379',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.REDIS_URL).toBe('redis://localhost:6379');
      }
    });

    it('passes with default development configuration', () => {
      const result = envSchema.safeParse({});
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.NODE_ENV).toBe('development');
        expect(result.data.PORT).toBe(3000);
        expect(result.data.HOST).toBe('0.0.0.0');
        expect(result.data.REDIS_URL).toBe('redis://localhost:6379');
      }
    });
  });

  describe('Boolean & numeric parsing and secret redaction', () => {
    it('boolean field accepts "true", "false", "1", "0"', () => {
      expect(envBooleanSchema.parse('true')).toBe(true);
      expect(envBooleanSchema.parse('1')).toBe(true);
      expect(envBooleanSchema.parse('false')).toBe(false);
      expect(envBooleanSchema.parse('0')).toBe(false);

      const parsed = envSchema.safeParse({ NODE_ENV: 'development', LOG_PRETTY: '1' });
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.LOG_PRETTY).toBe(true);
    });

    it('boolean field rejects "yes", "no", "on", "off"', () => {
      expect(envBooleanSchema.safeParse('yes').success).toBe(false);
      expect(envBooleanSchema.safeParse('no').success).toBe(false);
      expect(envBooleanSchema.safeParse('on').success).toBe(false);
      expect(envBooleanSchema.safeParse('off').success).toBe(false);
      expect(envSchema.safeParse({ NODE_ENV: 'development', LOG_PRETTY: 'yes' }).success).toBe(
        false,
      );
    });

    it('numeric parsing rejects "12abc" without parseInt permissiveness', () => {
      expect(strictIntSchema.safeParse('12abc').success).toBe(false);
      expect(envSchema.safeParse({ ...validProdEnv, PORT: '12abc' }).success).toBe(false);
    });

    it('redacts DATABASE_URL credentials when validation fails elsewhere', () => {
      const result = envSchema.safeParse({
        ...validProdEnv,
        DATABASE_URL: 'postgresql://user:hunter2@host:5432/db',
        PORT: 'invalid',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const msg = formatEnvValidationError(result.error);
        expect(msg).not.toContain('hunter2');
      }
    });

    it('separates policy constants from env.ts without duplicates', () => {
      const constantKeys = Object.keys(APP_CONSTANTS);
      expect(constantKeys).not.toContain('DEFAULT_PORT');
      expect(constantKeys).not.toContain('ACCESS_TOKEN_EXPIRY_SEC');
      expect(constantKeys).not.toContain('REFRESH_TOKEN_EXPIRY_SEC');
      expect(constantKeys).not.toContain('BCRYPT_SALT_ROUNDS');
      expect(TASK_STATUSES).toEqual(['TODO', 'IN_PROGRESS', 'DONE']);
      expect(TASK_PRIORITIES).toEqual(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
      expect(Object.keys(FROZEN_REALTIME_EVENTS)).toHaveLength(13);
      expect(COMMENT_EDIT_WINDOW_MS).toBe(15 * 60 * 1000);
      expect(PIRAE_THRESHOLDS.WORKLOAD_HIGH_THRESHOLD).toBe(1.2);
      expect(RATE_LIMIT_POLICY.MAX_REQUESTS).toBe(100);
    });
  });
});
