/**
 * @file tests/unit/analytics/analytics.validation.test.ts
 * @description Pure unit tests for Phase 10 analytics Zod schemas.
 *
 * Mirrors `tests/unit/tasks/tasks.schemas.test.ts` pattern exactly.
 */

import { describe, it, expect } from 'vitest';
import {
  projectIdParamSchema,
  overdueQuerySchema,
  weeksQuerySchema,
} from '../../../src/modules/analytics/analytics.validation.js';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';
const NON_UUID = 'not-a-uuid';

describe('projectIdParamSchema', () => {
  it('accepts valid UUID projectId', () => {
    const result = projectIdParamSchema.safeParse({ projectId: VALID_UUID });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.projectId).toBe(VALID_UUID);
    }
  });

  it('rejects invalid non-UUID projectId', () => {
    const result = projectIdParamSchema.safeParse({ projectId: NON_UUID });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['projectId']);
    }
  });

  it('rejects empty object when projectId is missing', () => {
    const result = projectIdParamSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['projectId']);
    }
  });
});

describe('overdueQuerySchema', () => {
  it('applies defaults { page: 1, limit: 20 } on empty query', () => {
    const result = overdueQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ page: 1, limit: 20 });
    }
  });

  it('coerces valid numeric strings for page and limit', () => {
    const result = overdueQuerySchema.safeParse({ page: '3', limit: '50' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ page: 3, limit: 50 });
    }
  });

  it('accepts maximum limit of 100', () => {
    const result = overdueQuerySchema.safeParse({ limit: '100' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(100);
    }
  });

  it('rejects page equal to 0', () => {
    const result = overdueQuerySchema.safeParse({ page: '0' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['page']);
    }
  });

  it('rejects limit greater than 100', () => {
    const result = overdueQuerySchema.safeParse({ limit: '101' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['limit']);
    }
  });

  it('rejects empty string coerced to 0 by min(1)', () => {
    const result = overdueQuerySchema.safeParse({ page: '', limit: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((i) => i.path[0])).toEqual(['page', 'limit']);
    }
  });

  it('rejects non-numeric string "abc"', () => {
    const result = overdueQuerySchema.safeParse({ page: 'abc' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['page']);
    }
  });

  it('rejects decimal string "12.5" via int()', () => {
    const result = overdueQuerySchema.safeParse({ limit: '12.5' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['limit']);
    }
  });

  it('strips unknown query keys (non-strict convention)', () => {
    const result = overdueQuerySchema.safeParse({ page: '2', extra: 'ignored' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ page: 2, limit: 20 });
      expect((result.data as Record<string, unknown>).extra).toBeUndefined();
    }
  });
});

describe('weeksQuerySchema (Decision J: default = 8)', () => {
  it('defaults weeks to 8 on empty query', () => {
    const result = weeksQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.weeks).toBe(8);
    }
  });

  it('accepts minimum value 1', () => {
    const result = weeksQuerySchema.safeParse({ weeks: '1' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.weeks).toBe(1);
    }
  });

  it('accepts maximum value 52', () => {
    const result = weeksQuerySchema.safeParse({ weeks: '52' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.weeks).toBe(52);
    }
  });

  it('rejects 0', () => {
    const result = weeksQuerySchema.safeParse({ weeks: '0' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['weeks']);
    }
  });

  it('rejects 53', () => {
    const result = weeksQuerySchema.safeParse({ weeks: '53' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['weeks']);
    }
  });

  it('rejects decimal string "1.5"', () => {
    const result = weeksQuerySchema.safeParse({ weeks: '1.5' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['weeks']);
    }
  });

  it('rejects non-numeric string "abc"', () => {
    const result = weeksQuerySchema.safeParse({ weeks: 'abc' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['weeks']);
    }
  });

  it('rejects empty string ""', () => {
    const result = weeksQuerySchema.safeParse({ weeks: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['weeks']);
    }
  });
});
