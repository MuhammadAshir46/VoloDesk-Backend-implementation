import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getStorageAdapter,
  __resetStorageAdapterForTest,
} from '../../../../src/modules/attachments/storage/storage-factory.js';
import { LocalStorageAdapter } from '../../../../src/modules/attachments/storage/local-storage.adapter.js';
import * as attachmentsBarrel from '../../../../src/modules/attachments/index.js';

describe('storage factory', () => {
  beforeEach(() => {
    __resetStorageAdapterForTest();
  });

  afterEach(() => {
    __resetStorageAdapterForTest();
  });

  it('returns LocalStorageAdapter for driver=local', () => {
    const adapter = getStorageAdapter({
      driver: 'local',
      localPath: '/tmp/test-storage',
    });
    expect(adapter).toBeInstanceOf(LocalStorageAdapter);
  });

  it('returns same instance on second call (singleton)', () => {
    const config = { driver: 'local' as const, localPath: '/tmp/test-storage' };
    const a = getStorageAdapter(config);
    const b = getStorageAdapter(config);
    expect(a).toBe(b);
  });

  it('throws for s3 driver with clear message', () => {
    expect(() =>
      getStorageAdapter({ driver: 's3', localPath: '/tmp/test-storage' }),
    ).toThrow(/S3.*Phase 13/);
  });

  it('throws for unknown driver', () => {
    expect(() =>
      getStorageAdapter({
        driver: 'unknown' as never,
        localPath: '/tmp/test-storage',
      }),
    ).toThrow(/Unknown STORAGE_DRIVER/);
  });

  it('returns fresh instance after __resetStorageAdapterForTest', () => {
    const config = { driver: 'local' as const, localPath: '/tmp/test-storage' };
    const a = getStorageAdapter(config);
    __resetStorageAdapterForTest();
    const b = getStorageAdapter(config);
    expect(a).not.toBe(b);
  });

  it('does not export __resetStorageAdapterForTest from attachments barrel', () => {
    expect('__resetStorageAdapterForTest' in attachmentsBarrel).toBe(false);
  });
});
