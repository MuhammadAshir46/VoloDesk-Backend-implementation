/**
 * @file tests/unit/analytics/analytics.mapper.test.ts
 * @description Pure unit tests for all 10 functions in `analytics.mapper.ts` (Phase 10.5-C).
 *
 * Covers defensive fallback branches in `toTaskStatus` (line 43) and `toPriority`
 * (line 59) that are unreachable via valid PostgreSQL CHECK-constrained rows, all
 * four 0-fill distribution helpers (Decision S), and all four row-to-DTO mappers.
 * Zero DB, zero Redis, zero mocks.
 */

import { describe, it, expect } from 'vitest';
import {
  toTaskStatus,
  toPriority,
  fillStatusDistribution,
  fillPriorityDistribution,
  fillRiskSeverity,
  fillRiskType,
  toWorkloadDTO,
  toOverdueTaskDTO,
  toTrendBucketDTO,
  toRiskTrendBucketDTO,
} from '../../../src/modules/analytics/analytics.mapper.js';
import type {
  WorkloadRepoRow,
  OverdueTaskRow,
  TrendBucketRow,
  RiskTrendBucketRow,
} from '../../../src/modules/analytics/analytics.repository.js';

describe('analytics.mapper', () => {
  describe('toTaskStatus (Decision N2)', () => {
    it.each(['TODO', 'IN_PROGRESS', 'DONE'] as const)(
      'narrows "%s" to itself',
      (status) => {
        expect(toTaskStatus(status)).toBe(status);
      },
    );

    it('falls back to TODO for unknown values (defensive branch line 43)', () => {
      expect(toTaskStatus('UNKNOWN')).toBe('TODO');
      expect(toTaskStatus('')).toBe('TODO');
      expect(toTaskStatus('todo')).toBe('TODO'); // case-sensitive
    });
  });

  describe('toPriority (Decision N2)', () => {
    it.each(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const)(
      'narrows "%s" to itself',
      (priority) => {
        expect(toPriority(priority)).toBe(priority);
      },
    );

    it('falls back to MEDIUM for unknown values (defensive branch line 59)', () => {
      expect(toPriority('UNKNOWN')).toBe('MEDIUM');
      expect(toPriority('')).toBe('MEDIUM');
      expect(toPriority('low')).toBe('MEDIUM'); // case-sensitive
    });
  });

  describe('fillStatusDistribution (Decision S)', () => {
    it('zero-fills all keys when partial is empty', () => {
      expect(fillStatusDistribution({})).toEqual({
        TODO: 0,
        IN_PROGRESS: 0,
        DONE: 0,
      });
    });

    it('preserves present keys and zero-fills missing', () => {
      expect(fillStatusDistribution({ TODO: 3, DONE: 5 })).toEqual({
        TODO: 3,
        IN_PROGRESS: 0,
        DONE: 5,
      });
    });
  });

  describe('fillPriorityDistribution (Decision S)', () => {
    it('zero-fills all keys when partial is empty', () => {
      expect(fillPriorityDistribution({})).toEqual({
        LOW: 0,
        MEDIUM: 0,
        HIGH: 0,
        CRITICAL: 0,
      });
    });

    it('preserves present keys and zero-fills missing', () => {
      expect(fillPriorityDistribution({ HIGH: 2 })).toEqual({
        LOW: 0,
        MEDIUM: 0,
        HIGH: 2,
        CRITICAL: 0,
      });
    });
  });

  describe('fillRiskSeverity (Decision S)', () => {
    it('zero-fills all keys when partial is empty', () => {
      expect(fillRiskSeverity({})).toEqual({
        Low: 0,
        Medium: 0,
        High: 0,
        Critical: 0,
      });
    });

    it('preserves present keys and zero-fills missing', () => {
      expect(fillRiskSeverity({ High: 1 })).toEqual({
        Low: 0,
        Medium: 0,
        High: 1,
        Critical: 0,
      });
    });
  });

  describe('fillRiskType (Decision S)', () => {
    it('zero-fills all keys when partial is empty', () => {
      expect(fillRiskType({})).toEqual({
        WORKLOAD: 0,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 0,
      });
    });

    it('preserves present keys and zero-fills missing', () => {
      expect(fillRiskType({ PRIORITY: 1 })).toEqual({
        WORKLOAD: 0,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 1,
      });
    });
  });

  describe('toWorkloadDTO', () => {
    it('maps all fields from repo row + pre-computed ratio/severity', () => {
      const row: WorkloadRepoRow = {
        userId: 'u-1',
        fullName: 'Test User',
        email: 'test@fyp.local',
        configuredCapacityHours: 40,
        activeTaskCount: 2,
        estimatedActiveHours: 25,
        estimatedCompletedHours: 15,
        overdueCount: 1,
        highPriorityActiveCount: 1,
      };
      const dto = toWorkloadDTO(row, 0.63, 'Low');
      expect(dto).toEqual({
        userId: 'u-1',
        fullName: 'Test User',
        email: 'test@fyp.local',
        configuredCapacityHours: 40,
        activeTaskCount: 2,
        estimatedActiveHours: 25,
        estimatedCompletedHours: 15,
        overdueCount: 1,
        highPriorityActiveCount: 1,
        workloadRatio: 0.63,
        severity: 'Low',
      });
    });
  });

  describe('toOverdueTaskDTO', () => {
    it('maps row + narrows status/priority + serializes dueDate', () => {
      const dueDate = new Date('2026-12-20T12:00:00.000Z');
      const row: OverdueTaskRow = {
        id: 't-1',
        title: 'Overdue test',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        dueDate,
        assignees: [{ userId: 'u-1' }, { userId: 'u-2' }],
      };
      const dto = toOverdueTaskDTO(row, 5);
      expect(dto).toEqual({
        id: 't-1',
        title: 'Overdue test',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        dueDate: '2026-12-20T12:00:00.000Z',
        daysOverdue: 5,
        assigneeIds: ['u-1', 'u-2'],
      });
    });
  });

  describe('toTrendBucketDTO', () => {
    it('serializes dates to ISO strings', () => {
      const row: TrendBucketRow = {
        periodStart: new Date('2026-11-30T00:00:00.000Z'),
        periodEnd: new Date('2026-12-07T00:00:00.000Z'),
        createdCount: 3,
        completedCount: 2,
        cumulativeCompleted: 5,
      };
      expect(toTrendBucketDTO(row)).toEqual({
        periodStart: '2026-11-30T00:00:00.000Z',
        periodEnd: '2026-12-07T00:00:00.000Z',
        createdCount: 3,
        completedCount: 2,
        cumulativeCompleted: 5,
      });
    });
  });

  describe('toRiskTrendBucketDTO', () => {
    it('serializes dates + preserves counts', () => {
      const row: RiskTrendBucketRow = {
        periodStart: new Date('2026-11-30T00:00:00.000Z'),
        periodEnd: new Date('2026-12-07T00:00:00.000Z'),
        WORKLOAD: 1,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 2,
        total: 3,
      };
      expect(toRiskTrendBucketDTO(row)).toEqual({
        periodStart: '2026-11-30T00:00:00.000Z',
        periodEnd: '2026-12-07T00:00:00.000Z',
        WORKLOAD: 1,
        DELAY: 0,
        DEPENDENCY: 0,
        PRIORITY: 2,
        total: 3,
      });
    });
  });
});
