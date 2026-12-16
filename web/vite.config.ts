import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const rules = fileURLToPath(new URL('../server/pb_hooks/lib', import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'CEL Task Tracker',
        short_name: 'Task Tracker',
        description: 'Maintenance Task Tracker, Century Extrusions Limited',
        theme_color: '#0A5F02',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: { navigateFallbackDenylist: [/^\/api\//, /^\/_\//] },
    }),
  ],
  resolve: { alias: { '@rules': rules } },
  // The shared rules are CommonJS (they also run inside PocketBase); pre-bundle them for dev
  // and let Rollup convert them for the build.
  optimizeDeps: { include: ['@rules/dates.js', '@rules/rules.js', '@rules/metrics.js', '@rules/sorting.js'] },
  build: { commonjsOptions: { include: [/server\/pb_hooks\/lib/, /node_modules/], transformMixedEsModules: true } },
  server: {
    fs: { allow: ['..'] },
    // The API is served from the same origin; in dev, proxy it to PocketBase.
    proxy: { '/api': { target: process.env.VITE_PB_URL || 'http://127.0.0.1:8090', changeOrigin: true } },
  },
  preview: {
    proxy: { '/api': { target: process.env.VITE_PB_URL || 'http://127.0.0.1:8090', changeOrigin: true } },
  },
});
