/**
 * @file tests/unit/analytics/analytics.calculator.test.ts
 * @description Pure unit tests for all 10 functions in `analytics.calculator.ts` (Phase 10 Chunk A).
 *
 * Zero DB, zero Redis, zero mocks — mirrors `tests/unit/tasks/tasks.audit.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  round2,
  completionPercentage,
  workloadSeverity,
  daysOverdue,
  cycleTimeHours,
  blockerAgeHours,
  workloadRatio,
  average,
  median,
  cycleTimeStats,
} from '../../../src/modules/analytics/analytics.calculator.js';

describe('round2', () => {
  it('returns 0 for 0', () => {
    expect(round2(0)).toBe(0);
  });

  it('rounds 1.234 down to 1.23', () => {
    expect(round2(1.234)).toBe(1.23);
  });

  it('rounds 1.235 up to 1.24', () => {
    expect(round2(1.235)).toBe(1.24);
  });

  it('rounds 1.236 up to 1.24', () => {
    expect(round2(1.236)).toBe(1.24);
  });
});

describe('completionPercentage (Decision U: total, completed)', () => {
  it('returns 0 for (0, 0)', () => {
    expect(completionPercentage(0, 0)).toBe(0);
  });

  it('returns 0 for (0, 5)', () => {
    expect(completionPercentage(0, 5)).toBe(0);
  });

  it('returns 50 for (100, 50)', () => {
    expect(completionPercentage(100, 50)).toBe(50);
  });

  it('returns 100 for (100, 100)', () => {
    expect(completionPercentage(100, 100)).toBe(100);
  });

  it('returns 33.33 for (3, 1)', () => {
    expect(completionPercentage(3, 1)).toBe(33.33);
  });
});

describe('workloadSeverity (Decision R: PIRAE_THRESHOLDS)', () => {
  it('classifies exact boundary values across all 4 levels', () => {
    expect(workloadSeverity(0.0)).toBe('Low');
    expect(workloadSeverity(0.7)).toBe('Low');
    expect(workloadSeverity(0.7001)).toBe('Medium');
    expect(workloadSeverity(0.9)).toBe('Medium');
    expect(workloadSeverity(0.9001)).toBe('High');
    expect(workloadSeverity(1.2)).toBe('High');
    expect(workloadSeverity(1.2001)).toBe('Critical');
    expect(workloadSeverity(2.0)).toBe('Critical');
  });
});

describe('daysOverdue (Decision T: Math.floor)', () => {
  const baseDue = new Date('2026-12-01T12:00:00.000Z');

  it('returns 0 when now equals dueDate', () => {
    expect(daysOverdue(baseDue, new Date('2026-12-01T12:00:00.000Z'))).toBe(0);
  });

  it('returns 0 when 1h past due (<24h overdue)', () => {
    expect(daysOverdue(baseDue, new Date('2026-12-01T13:00:00.000Z'))).toBe(0);
  });

  it('returns 1 when exactly 24h past due', () => {
    expect(daysOverdue(baseDue, new Date('2026-12-02T12:00:00.000Z'))).toBe(1);
  });

  it('returns 1 when 25h past due', () => {
    expect(daysOverdue(baseDue, new Date('2026-12-02T13:00:00.000Z'))).toBe(1);
  });

  it('returns 0 when dueDate is in the future', () => {
    expect(daysOverdue(baseDue, new Date('2026-11-30T12:00:00.000Z'))).toBe(0);
  });
});

describe('cycleTimeHours (Decision D + V)', () => {
  it('computes hours from startDate when startDate is set and earlier than firstCompletedAt', () => {
    const createdAt = new Date('2026-11-01T00:00:00.000Z');
    const startDate = new Date('2026-11-02T00:00:00.000Z');
    const firstCompletedAt = new Date('2026-11-03T12:00:00.000Z');
    expect(cycleTimeHours(firstCompletedAt, startDate, createdAt)).toBe(36);
  });

  it('falls back to createdAt when startDate is null', () => {
    const createdAt = new Date('2026-11-01T00:00:00.000Z');
    const firstCompletedAt = new Date('2026-11-04T00:00:00.000Z');
    expect(cycleTimeHours(firstCompletedAt, null, createdAt)).toBe(72);
  });

  it('clamps to 0 when startDate is after firstCompletedAt (Decision V)', () => {
    const createdAt = new Date('2026-11-01T00:00:00.000Z');
    const startDate = new Date('2026-11-10T00:00:00.000Z');
    const firstCompletedAt = new Date('2026-11-05T00:00:00.000Z');
    expect(cycleTimeHours(firstCompletedAt, startDate, createdAt)).toBe(0);
  });

  it('returns 0 for identical start and completion instants', () => {
    const instant = new Date('2026-11-05T09:30:00.000Z');
    expect(cycleTimeHours(instant, instant, instant)).toBe(0);
  });

  it('returns 72 for a 72-hour difference', () => {
    const start = new Date('2026-11-01T08:00:00.000Z');
    const completed = new Date('2026-11-04T08:00:00.000Z');
    expect(cycleTimeHours(completed, start, start)).toBe(72);
  });
});

describe('blockerAgeHours (Decision V)', () => {
  const created = new Date('2026-12-01T10:00:00.000Z');

  it('returns 0 for identical timestamps', () => {
    expect(blockerAgeHours(created, new Date('2026-12-01T10:00:00.000Z'))).toBe(0);
  });

  it('returns 1 for 1 hour elapsed', () => {
    expect(blockerAgeHours(created, new Date('2026-12-01T11:00:00.000Z'))).toBe(1);
  });

  it('returns 0.5 for 30 minutes elapsed', () => {
    expect(blockerAgeHours(created, new Date('2026-12-01T10:30:00.000Z'))).toBe(0.5);
  });

  it('clamps to 0 when createdAt is in the future relative to now', () => {
    expect(blockerAgeHours(created, new Date('2026-12-01T09:00:00.000Z'))).toBe(0);
  });
});

describe('workloadRatio', () => {
  it('returns 0 when capacity is 0', () => {
    expect(workloadRatio(20, 0)).toBe(0);
  });

  it('returns 0 when capacity is negative', () => {
    expect(workloadRatio(20, -1)).toBe(0);
  });

  it('computes 0.5 for 20 active / 40 capacity', () => {
    expect(workloadRatio(20, 40)).toBe(0.5);
  });

  it('computes 1.25 for 50 active / 40 capacity', () => {
    expect(workloadRatio(50, 40)).toBe(1.25);
  });
});

describe('average', () => {
  it('returns null for empty array', () => {
    expect(average([])).toBeNull();
  });

  it('returns single element value for length 1', () => {
    expect(average([5])).toBe(5);
  });

  it('computes mean for odd and even arrays', () => {
    expect(average([1, 2, 3])).toBe(2);
    expect(average([1, 2])).toBe(1.5);
    expect(average([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('median', () => {
  it('returns null for empty array', () => {
    expect(median([])).toBeNull();
  });

  it('returns middle value for odd-length arrays', () => {
    expect(median([1])).toBe(1);
    expect(median([1, 2, 3])).toBe(2);
  });

  it('returns mean of two middle values for even-length arrays', () => {
    expect(median([1, 2])).toBe(1.5);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([1, 1, 2, 2])).toBe(1.5);
  });

  it('sorts unsorted input without mutating it', () => {
    const input = [3, 1, 2];
    expect(median(input)).toBe(2);
    expect(input).toEqual([3, 1, 2]);
  });
});

describe('cycleTimeStats (Decision D + L + Y)', () => {
  it('returns zero sampleSize and null stats for empty array', () => {
    expect(cycleTimeStats([])).toEqual({
      sampleSize: 0,
      averageHours: null,
      medianHours: null,
    });
  });

  it('returns zero sampleSize and null stats when all firstCompletedAt are null', () => {
    expect(
      cycleTimeStats([
        {
          firstCompletedAt: null,
          startDate: new Date('2026-11-01T00:00:00.000Z'),
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
        },
        {
          firstCompletedAt: null,
          startDate: null,
          createdAt: new Date('2026-11-02T00:00:00.000Z'),
        },
      ]),
    ).toEqual({
      sampleSize: 0,
      averageHours: null,
      medianHours: null,
    });
  });

  it('counts only rows with firstCompletedAt !== null (including reopened tasks)', () => {
    const stats = cycleTimeStats([
      // Excluded: never completed
      {
        firstCompletedAt: null,
        startDate: null,
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
      },
      // Included: uses startDate (24h)
      {
        firstCompletedAt: new Date('2026-11-03T00:00:00.000Z'),
        startDate: new Date('2026-11-02T00:00:00.000Z'),
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
      },
      // Included: startDate null -> uses createdAt (48h)
      {
        firstCompletedAt: new Date('2026-11-03T00:00:00.000Z'),
        startDate: null,
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
      },
      // Included: reopened task still has firstCompletedAt (72h)
      {
        firstCompletedAt: new Date('2026-11-04T00:00:00.000Z'),
        startDate: new Date('2026-11-01T00:00:00.000Z'),
        createdAt: new Date('2026-10-30T00:00:00.000Z'),
      },
    ]);

    expect(stats).toEqual({
      sampleSize: 3,
      averageHours: 48,
      medianHours: 48,
    });
  });

  it('clamps backdated startDate > firstCompletedAt to 0 inside aggregate stats', () => {
    const stats = cycleTimeStats([
      {
        firstCompletedAt: new Date('2026-11-02T00:00:00.000Z'),
        startDate: new Date('2026-11-05T00:00:00.000Z'),
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
      },
      {
        firstCompletedAt: new Date('2026-11-02T10:00:00.000Z'),
        startDate: new Date('2026-11-02T00:00:00.000Z'),
        createdAt: new Date('2026-11-01T00:00:00.000Z'),
      },
    ]);

    expect(stats).toEqual({
      sampleSize: 2,
      averageHours: 5,
      medianHours: 5,
    });
  });
});
