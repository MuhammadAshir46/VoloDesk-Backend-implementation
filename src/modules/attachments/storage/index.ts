export { StorageError, type StorageAdapter } from './storage.adapter.js';
export { LocalStorageAdapter, isEnospc } from './local-storage.adapter.js';
export { generateStorageKey } from './storage-key.js';
export { getStorageAdapter } from './storage-factory.js';
// NOTE: __resetStorageAdapterForTest NOT exported — tests import directly
