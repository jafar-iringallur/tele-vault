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
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        navigateFallback: '/index.html',
        // The API lives on the same origin: never answer it with the app shell.
        navigateFallbackDenylist: [/^\/v1\//, /^\/health$/],
      },
      manifest: {
        name: 'TeleVault',
        short_name: 'TeleVault',
        description: 'Zero-knowledge cloud drive on Telegram',
        theme_color: '#ffffff',
        background_color: '#f8fafd',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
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
