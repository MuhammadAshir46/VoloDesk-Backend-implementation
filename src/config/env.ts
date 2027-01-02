import dotenv from 'dotenv';
import { z } from 'zod';
import { normalizeCorsOrigins } from './cors-origins.js';
import { RATE_LIMIT_POLICY } from './policy.js';

// Load environment variables from .env
dotenv.config();

/**
 * Development / Test defaults (never applied in production).
 */
export const DEV_DEFAULTS = {
  PORT: 3000,
  HOST: '0.0.0.0',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/fyp_pm_dev',
  REDIS_URL: 'redis://localhost:6379',
  REDIS_DB: 0,
  REDIS_JTI_DB: 1,
  JWT_ACCESS_SECRET: 'dev_jwt_access_secret_key_minimum_32_characters_long_12345',
  JWT_REFRESH_SECRET: 'dev_jwt_refresh_secret_key_minimum_32_characters_long_12345',
  CORS_ORIGIN: 'http://localhost:3000',
} as const;

const DANGEROUS_SECRET_PREFIXES = ['dev_jwt', 'changeme', 'test_'] as const;

/**
 * Strict integer parsing via Zod coercion without `parseInt` permissiveness.
 * Rejects partial numeric strings (e.g., "12abc"), floats, empty strings, and booleans.
 */
export const strictIntSchema = z
  .union([z.number(), z.string().trim().min(1, 'Must be an integer')])
  .pipe(z.coerce.number().int('Must be an integer'));

/**
 * Strict boolean parsing accepting only booleans or "true" | "false" | "1" | "0".
 */
export const envBooleanSchema = z
  .union([
    z.boolean(),
    z.enum(['true', 'false', '1', '0'], {
      errorMap: () => ({ message: 'Boolean value must be one of: true, false, 1, 0' }),
    }),
  ])
  .transform((val) => (typeof val === 'boolean' ? val : val === 'true' || val === '1'));

function parseUrlWithProtocols(raw: string, protocols: readonly string[]): URL | null {
  try {
    const parsed = new URL(raw);
    return protocols.includes(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]';
}

function validateCorsOrigins(
  raw: string,
  isProd: boolean,
): { ok: true; normalized: string } | { ok: false; message: string } {
  let origins: string[];
  try {
    origins = normalizeCorsOrigins(raw, { allowWildcard: !isProd });
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Invalid CORS_ORIGIN configuration',
    };
  }

  if (origins.length === 0) {
    return {
      ok: false,
      message: 'CORS_ORIGIN must contain at least one origin',
    };
  }

  for (const origin of origins) {
    if (origin === '*') {
      continue;
    }
    const parsed = parseUrlWithProtocols(origin, ['http:', 'https:']);
    if (!parsed) {
      return {
        ok: false,
        message: 'Each CORS_ORIGIN entry must be a valid http:// or https:// URL',
      };
    }
    if (isProd && isLocalHostname(parsed.hostname)) {
      return {
        ok: false,
        message: 'CORS_ORIGIN must not contain localhost or 127.0.0.1 in production',
      };
    }
  }

  return { ok: true, normalized: origins.join(',') };
}

/**
 * Raw Zod object schema for deployment environment variables (NFR-SEC-03).
 * Deployment values only — domain/policy constants live in `src/config/policy.ts`.
 */
const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: strictIntSchema
    .pipe(z.number().int().min(1, 'PORT must be >= 1').max(65535, 'PORT must be <= 65535'))
    .optional(),
  HOST: z.string().trim().min(1, 'HOST cannot be empty').default(DEV_DEFAULTS.HOST),
  APP_URL: z.string().url('APP_URL must be a valid URL').default('http://localhost:3000'),

  // PostgreSQL (Prisma) — required in production, local fallback in dev/test
  DATABASE_URL: z.string().trim().optional(),

  // Redis — required + rediss:// in production; redis:// or rediss:// in dev/test
  REDIS_URL: z.string().trim().optional(),
  REDIS_DB: strictIntSchema
    .pipe(z.number().int().min(0, 'REDIS_DB must be >= 0').max(15, 'REDIS_DB must be <= 15'))
    .default(DEV_DEFAULTS.REDIS_DB),
  REDIS_JTI_DB: strictIntSchema
    .pipe(
      z.number().int().min(0, 'REDIS_JTI_DB must be >= 0').max(15, 'REDIS_JTI_DB must be <= 15'),
    )
    .default(DEV_DEFAULTS.REDIS_JTI_DB),
  // REDIS_PASSWORD was removed — Node.js reads auth from REDIS_URL.
  // The Redis container itself still uses REDIS_PASSWORD via
  // ops/provision-secrets.sh and docker/docker-compose.prod.yml.
  // Phase 13 D3: allow plain redis:// in production for internal-network-only
  // deployments (e.g., single-host Docker with internal: true bridge network).
  // Default false — prod requires rediss:// unless explicitly overridden.
  REDIS_ALLOW_PLAIN_IN_PROD: envBooleanSchema.default(false),

  // JWT & Cryptography (CA-06, DC-10)
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_ACCESS_EXPIRES_IN: strictIntSchema
    .pipe(z.number().int().positive('JWT_ACCESS_EXPIRES_IN must be positive'))
    .default(900),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_REFRESH_EXPIRES_IN: strictIntSchema
    .pipe(z.number().int().positive('JWT_REFRESH_EXPIRES_IN must be positive'))
    .default(604800),
  BCRYPT_SALT_ROUNDS: strictIntSchema
    .pipe(z.number().int().min(12, 'BCrypt cost factor must be >= 12 per SRS DC-10'))
    .default(12),

  // CORS (NFR-SEC-05)
  CORS_ORIGIN: z.string().optional(),

  // Logging
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  LOG_PRETTY: envBooleanSchema.default(false),

  // Storage & Attachments
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_PATH: z.string().trim().min(1).default('./uploads'),
  STORAGE_MAX_FILE_SIZE_BYTES: strictIntSchema
    .pipe(z.number().int().positive('STORAGE_MAX_FILE_SIZE_BYTES must be positive'))
    .default(10485760),
  ATTACHMENTS_ENABLED: envBooleanSchema.default(false),

  // Rate Limiting (NFR-SEC-08) — optional overrides defaulting to policy.ts
  RATE_LIMIT_MAX: strictIntSchema
    .pipe(z.number().int().positive('RATE_LIMIT_MAX must be positive'))
    .default(RATE_LIMIT_POLICY.MAX_REQUESTS),
  RATE_LIMIT_WINDOW_MS: strictIntSchema
    .pipe(z.number().int().positive('RATE_LIMIT_WINDOW_MS must be positive'))
    .default(RATE_LIMIT_POLICY.WINDOW_MS),
});

export const envSchema = baseEnvSchema
  .superRefine((data, ctx) => {
    const isProd = data.NODE_ENV === 'production';

    // 1. PORT required in production; defaults to 3000 in development/test
    if (isProd && data.PORT === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PORT'],
        message: 'Invalid value for PORT: required in production',
      });
    }

    // 2. Redis DB separation (sessions vs JTI blacklist)
    if (data.REDIS_DB === data.REDIS_JTI_DB) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_JTI_DB'],
        message: 'Invalid value for REDIS_JTI_DB: must differ from REDIS_DB',
      });
    }

    // 3. DATABASE_URL validation
    const dbUrl = data.DATABASE_URL ?? (isProd ? undefined : DEV_DEFAULTS.DATABASE_URL);
    if (!dbUrl || dbUrl.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'Invalid value for DATABASE_URL: required in production',
      });
    } else if (!parseUrlWithProtocols(dbUrl, ['postgresql:', 'postgres:'])) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'Invalid value for DATABASE_URL: must be a postgresql:// or postgres:// URL',
      });
    }

    // 4. REDIS_URL validation
    const redisUrl = data.REDIS_URL ?? (isProd ? undefined : DEV_DEFAULTS.REDIS_URL);
    if (!redisUrl || redisUrl.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'Invalid value for REDIS_URL: required in production',
      });
    } else {
      // Phase 13 D3: REDIS_ALLOW_PLAIN_IN_PROD=true permits plain redis:// in prod
      // for internal-network-only deployments (documented — decision log).
      const requireRedisTls = isProd && !data.REDIS_ALLOW_PLAIN_IN_PROD;
      const allowedProtocols = requireRedisTls ? ['rediss:'] : ['redis:', 'rediss:'];
      if (!parseUrlWithProtocols(redisUrl, allowedProtocols)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['REDIS_URL'],
          message: requireRedisTls
            ? 'Invalid value for REDIS_URL: must use rediss:// in production (set REDIS_ALLOW_PLAIN_IN_PROD=true to allow plain redis:// on internal network)'
            : 'Invalid value for REDIS_URL: must be a redis:// or rediss:// URL',
        });
      }
    }

    // 5. JWT secrets validation
    const accessSecret =
      data.JWT_ACCESS_SECRET ?? (isProd ? undefined : DEV_DEFAULTS.JWT_ACCESS_SECRET);
    const refreshSecret =
      data.JWT_REFRESH_SECRET ?? (isProd ? undefined : DEV_DEFAULTS.JWT_REFRESH_SECRET);

    if (!accessSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'Invalid value for JWT_ACCESS_SECRET: required in production',
      });
    } else if (accessSecret.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'Invalid value for JWT_ACCESS_SECRET: must be at least 32 characters long',
      });
    }

    if (!refreshSecret) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'Invalid value for JWT_REFRESH_SECRET: required in production',
      });
    } else if (refreshSecret.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'Invalid value for JWT_REFRESH_SECRET: must be at least 32 characters long',
      });
    }

    if (isProd) {
      if (accessSecret) {
        const lowered = accessSecret.toLowerCase();
        if (
          accessSecret === DEV_DEFAULTS.JWT_ACCESS_SECRET ||
          DANGEROUS_SECRET_PREFIXES.some((prefix) => lowered.includes(prefix))
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['JWT_ACCESS_SECRET'],
            message:
              'Invalid value for JWT_ACCESS_SECRET: development default is forbidden in production',
          });
        }
      }

      if (refreshSecret) {
        const lowered = refreshSecret.toLowerCase();
        if (
          refreshSecret === DEV_DEFAULTS.JWT_REFRESH_SECRET ||
          DANGEROUS_SECRET_PREFIXES.some((prefix) => lowered.includes(prefix))
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['JWT_REFRESH_SECRET'],
            message:
              'Invalid value for JWT_REFRESH_SECRET: development default is forbidden in production',
          });
        }
      }

      if (accessSecret && refreshSecret && accessSecret === refreshSecret) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_REFRESH_SECRET'],
          message: 'Invalid value for JWT_REFRESH_SECRET: must differ from JWT_ACCESS_SECRET',
        });
      }
    }

    // 6. CORS_ORIGIN validation (NFR-SEC-05)
    const rawCors = data.CORS_ORIGIN ?? (isProd ? '' : DEV_DEFAULTS.CORS_ORIGIN);
    if (isProd && rawCors.trim() === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message: 'Invalid value for CORS_ORIGIN: required in production',
      });
    } else if (rawCors.trim() !== '') {
      const corsResult = validateCorsOrigins(rawCors, isProd);
      if (!corsResult.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: `Invalid value for CORS_ORIGIN: ${corsResult.message}`,
        });
      }
    }
  })
  .transform((data) => {
    const isProd = data.NODE_ENV === 'production';
    const rawCors = data.CORS_ORIGIN ?? DEV_DEFAULTS.CORS_ORIGIN;
    const corsResult = validateCorsOrigins(rawCors, isProd);

    return {
      NODE_ENV: data.NODE_ENV,
      PORT: data.PORT ?? DEV_DEFAULTS.PORT,
      HOST: data.HOST,
      APP_URL: data.APP_URL,
      DATABASE_URL: data.DATABASE_URL ?? DEV_DEFAULTS.DATABASE_URL,
      REDIS_URL: data.REDIS_URL ?? DEV_DEFAULTS.REDIS_URL,
      REDIS_DB: data.REDIS_DB,
      REDIS_JTI_DB: data.REDIS_JTI_DB,
      REDIS_ALLOW_PLAIN_IN_PROD: data.REDIS_ALLOW_PLAIN_IN_PROD,
      JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET ?? DEV_DEFAULTS.JWT_ACCESS_SECRET,
      JWT_ACCESS_EXPIRES_IN: data.JWT_ACCESS_EXPIRES_IN,
      JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET ?? DEV_DEFAULTS.JWT_REFRESH_SECRET,
      JWT_REFRESH_EXPIRES_IN: data.JWT_REFRESH_EXPIRES_IN,
      BCRYPT_SALT_ROUNDS: data.BCRYPT_SALT_ROUNDS,
      CORS_ORIGIN: corsResult.ok ? corsResult.normalized : DEV_DEFAULTS.CORS_ORIGIN,
      LOG_LEVEL: data.LOG_LEVEL,
      LOG_PRETTY: data.LOG_PRETTY,
      STORAGE_DRIVER: data.STORAGE_DRIVER,
      STORAGE_LOCAL_PATH: data.STORAGE_LOCAL_PATH,
      STORAGE_MAX_FILE_SIZE_BYTES: data.STORAGE_MAX_FILE_SIZE_BYTES,
      ATTACHMENTS_ENABLED: data.ATTACHMENTS_ENABLED,
      RATE_LIMIT_MAX: data.RATE_LIMIT_MAX,
      RATE_LIMIT_WINDOW_MS: data.RATE_LIMIT_WINDOW_MS,
    };
  });

export type Env = z.infer<typeof envSchema>;

const SENSITIVE_FIELD_PATTERNS = [
  'SECRET',
  'PASSWORD',
  'TOKEN',
  'KEY',
  'DATABASE_URL',
  'REDIS_URL',
];

function sanitizeMessage(field: string, message: string): string {
  const upperField = field.toUpperCase();
  const isSensitiveField = SENSITIVE_FIELD_PATTERNS.some((p) => upperField.includes(p));
  // Strip any accidental connection strings or credentials from messages
  const strippedUrls = message.replace(
    /\b(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s,'"]+/gi,
    '[REDACTED_URL]',
  );
  if (isSensitiveField) {
    return strippedUrls.replace(/received\s+["'][^"']*["']/gi, 'received [REDACTED]');
  }
  return strippedUrls;
}

/**
 * Formats Zod validation errors safely without exposing secrets, passwords, tokens,
 * keys, or connection strings.
 */
export function formatEnvValidationError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const field = issue.path.join('.') || 'env';
      return ` - [${field}]: ${sanitizeMessage(field, issue.message)}`;
    })
    .join('\n');
}

let parsedEnv: Env;

// In non-production dev environments, normalize a scheme-less Postgres DSN
// (e.g. injected without the `postgresql://` prefix) so startup does not abort.
const rawDbUrl = process.env.DATABASE_URL?.trim();
if (
  process.env.NODE_ENV !== 'production' &&
  rawDbUrl &&
  !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawDbUrl) &&
  rawDbUrl.includes('@')
) {
  process.env.DATABASE_URL = `postgresql://${rawDbUrl}`;
}

try {
  parsedEnv = envSchema.parse(process.env);
} catch (error: unknown) {
  if (error instanceof z.ZodError) {
    console.error('❌ Environment validation failed:\n' + formatEnvValidationError(error));
  } else {
    console.error('❌ Unexpected error during environment validation');
  }
  process.exit(1);
}

export const env: Env = parsedEnv;

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = parsedEnv.DATABASE_URL;
}
