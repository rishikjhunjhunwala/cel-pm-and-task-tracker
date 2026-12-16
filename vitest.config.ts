import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const alias = { '@rules': fileURLToPath(new URL('./server/pb_hooks/lib', import.meta.url)) };

export default defineConfig({
  test: {
    projects: [
      {
        // API and unit tests: node. API tests spawn PocketBase processes (one per file).
        resolve: { alias },
        test: {
          name: 'node',
          include: ['tests/**/*.test.{js,ts}', 'web/src/**/*.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 120_000,
          fileParallelism: true,
        },
      },
      {
        // Web component tests: jsdom.
        resolve: { alias },
        test: {
          name: 'web',
          include: ['web/src/**/*.test.tsx'],
          environment: 'jsdom',
          setupFiles: ['web/src/test-setup.ts'],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
