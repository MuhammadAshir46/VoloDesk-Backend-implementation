/**
 * @file src/core/audit/sanitize.ts
 * @description Recursive audit payload sanitizer redacting sensitive keys while preserving key presence.
 */

const SENSITIVE_KEYS = new Set([
  'passwordHash',
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'refreshToken',
  'accessToken',
  'jwt',
  'secret',
  'apiKey',
  'authorization',
  'cookie',
  'DATABASE_URL',
  'REDIS_URL',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
]);

export function sanitizeAuditValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(sanitizeAuditValue);
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.has(k) ? '[REDACTED]' : sanitizeAuditValue(v);
    }
    return out;
  }

  return value;
}
