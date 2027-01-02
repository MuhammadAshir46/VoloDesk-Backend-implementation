import path from 'path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    globalSetup: ['./tests/setup/global-setup.ts'],
    setupFiles: ['./tests/setup/infra-readiness.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      include: ['src/modules/attachments/**/*.ts'],
      exclude: [
        'src/modules/attachments/**/*.d.ts',
        'src/modules/attachments/attachments.types.ts',
        'src/modules/attachments/index.ts',
        'src/modules/attachments/storage/index.ts',
        'src/modules/attachments/cleanup/index.ts',
      ],
      thresholds: {
        lines: 80,
        branches: 80,
        functions: 80,
        statements: 80,
        'src/modules/attachments/storage/local-storage.adapter.ts': {
          lines: 95,
          branches: 90,
        },
      },
    },
    testTimeout: 60000,
    hookTimeout: 120000,

    pool: 'forks',
    poolOptions: {
      forks: {
        singleFork: true, // Fully sequential — no contention
      },
    },
  },

  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, './shared'),
      '@tests': path.resolve(__dirname, './tests'),
    },
  },
});
