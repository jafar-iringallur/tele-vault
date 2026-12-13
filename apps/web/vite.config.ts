import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // App shell only. Never cache decrypted user data.
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2,png}'],
        // The HEIC decoder is 2 MB and rarely needed: cached the first time it is used instead.
        globIgnores: ['stream-sw.js', '**/wasm-bundle-*.js'],
        runtimeCaching: [
          {
            // The face-recognition runtime (15 MB), cached the first time People is turned on.
            urlPattern: /\/assets\/ort-wasm-.*\.(wasm|mjs)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'face-runtime', expiration: { maxEntries: 4 } },
          },
          {
            urlPattern: /\/assets\/wasm-bundle-.*\.js$/,
            handler: 'CacheFirst',
            options: { cacheName: 'heic-decoder', expiration: { maxEntries: 2 } },
          },
        ],
        navigateFallback: '/index.html',
        // The API lives on the same origin: never answer it with the app shell.
        navigateFallbackDenylist: [/^\/v1\//, /^\/health$/, /^\/_stream\//],
        // Streams video and audio to the player while it downloads (see lib/stream.ts).
        importScripts: ['stream-sw.js'],
        skipWaiting: true,
        clientsClaim: true,
      },
      manifest: {
        name: 'TeleVault',
        short_name: 'TeleVault',
        description: 'Zero-knowledge cloud drive on Telegram',
        theme_color: '#6a5cf8',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        id: '/',
        categories: ['productivity', 'utilities'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
  server: {
    // In development the API runs in `wrangler dev`; proxying keeps everything same-origin.
    proxy: {
      '/v1': process.env.API_ORIGIN ?? 'http://localhost:8787',
      '/health': process.env.API_ORIGIN ?? 'http://localhost:8787',
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'], testTimeout: 30_000 },
});
