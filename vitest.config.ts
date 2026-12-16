import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@rules': fileURLToPath(new URL('./server/pb_hooks/lib', import.meta.url)) },
  },
  test: {
    include: ['tests/**/*.test.{js,ts}', 'web/src/**/*.test.{ts,tsx}'],
    environmentMatchGlobs: [['web/src/**', 'jsdom']],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // API tests spawn PocketBase processes; keep them in separate workers per file.
    fileParallelism: true,
  },
});
