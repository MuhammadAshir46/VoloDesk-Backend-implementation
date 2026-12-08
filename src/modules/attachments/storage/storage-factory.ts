/**
 * @file src/modules/attachments/storage/storage-factory.ts
 * @description Singleton factory for StorageAdapter (DEC-901e).
 * Phase 9: only 'local' implemented. Phase 13: add 's3'.
 *
 * Design: `getStorageAdapter(config?)` accepts optional config for testing.
 * Production (Package C/D) calls with no args -> reads env. Tests pass
 * explicit config -> no vi.doMock fragility (review Issue 4).
 */

import { env } from '../../../config/env.js';
import { LocalStorageAdapter } from './local-storage.adapter.js';
import type { StorageAdapter } from './storage.adapter.js';

interface StorageFactoryConfig {
  driver: 'local' | 's3';
  localPath: string;
}

let instance: StorageAdapter | null = null;

/**
 * Returns the application's storage adapter singleton.
 * - No args: reads `env.STORAGE_DRIVER` + `env.STORAGE_LOCAL_PATH`
 * - With config: uses provided config (for testing)
 */
export function getStorageAdapter(config?: StorageFactoryConfig): StorageAdapter {
  if (instance) return instance;
  const cfg: StorageFactoryConfig = config ?? {
    driver: env.STORAGE_DRIVER,
    localPath: env.STORAGE_LOCAL_PATH,
  };
  switch (cfg.driver) {
    case 'local':
      instance = new LocalStorageAdapter(cfg.localPath);
      return instance;
    case 's3':
      throw new Error(
        'S3 storage adapter not implemented in Phase 9 — deferred to Phase 13',
      );
    default:
      throw new Error(`Unknown STORAGE_DRIVER: ${String(cfg.driver)}`);
  }
}

/**
 * Test helper — reset singleton.
 * NOT exported from `src/modules/attachments/index.ts` barrel (internal only).
 * Tests import directly from this file.
 */
export function __resetStorageAdapterForTest(): void {
  instance = null;
}
