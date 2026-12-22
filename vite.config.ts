import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Ensures hidden .map files never remain in the deployed dist/ output even
 * when SENTRY_AUTH_TOKEN is absent (e.g. local or preview builds).
 */
function deleteResidualSourceMapsPlugin(): Plugin {
  const removeMaps = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        removeMaps(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.map')) {
        try {
          fs.unlinkSync(fullPath);
        } catch {}
      }
    }
  };

  return {
    name: 'delete-residual-source-maps',
    apply: 'build',
    closeBundle() {
      removeMaps(path.resolve(__dirname, 'dist'));
    },
  };
}

export default defineConfig(() => {
  const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
  const sentryOrg = process.env.SENTRY_ORG;
  const sentryProject = process.env.SENTRY_PROJECT;
  const hasSentryUploadConfig = Boolean(sentryAuthToken && sentryOrg && sentryProject);

  return {
    // Only expose the variables the browser actually needs. A broad
    // `VITE_` prefix also leaks Vercel-injected build metadata (git commit
    // message, author, deployment/repo IDs) into the public JS bundle.
    envPrefix: [
      'VITE_SUPABASE_',
      'VITE_SENTRY_',
      'VITE_APP_',
      'VITE_STRICT_',
      'NEXT_PUBLIC_SUPABASE_',
    ],
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: [
          'favicon.ico',
          'apple-touch-icon.png',
          'icon.svg',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'Trip Expense Splitter',
          short_name: 'TripSplit',
          description: 'Private group travel expense management with offline sync, automated debt calculation, and bill splitting.',
          theme_color: '#0B1726',
          background_color: '#F7F5F0',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Never emit service-worker source maps into dist/ (build.sourcemap is "hidden").
          sourcemap: false,
          cleanupOutdatedCaches: true,
          // Prompt strategy: the new service worker waits until the user taps
          // "Update Now" in the banner, instead of force-reloading open tabs
          // mid-use on every deploy (which looked like an app crash).
          skipWaiting: false,
          clientsClaim: false,
          navigateFallbackDenylist: [/^\/api\//],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      ...(hasSentryUploadConfig
        ? [
            sentryVitePlugin({
              org: sentryOrg,
              project: sentryProject,
              authToken: sentryAuthToken,
              release: process.env.VITE_APP_VERSION
                ? { name: process.env.VITE_APP_VERSION }
                : undefined,
              sourcemaps: {
                filesToDeleteAfterUpload: ['./dist/**/*.map'],
              },
              telemetry: false,
            }),
          ]
        : [deleteResidualSourceMapsPlugin()]),
    ],
    build: {
      sourcemap: 'hidden' as const,
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom'],
            'vendor-supabase': ['@supabase/supabase-js'],
            'vendor-ui': ['lucide-react', 'motion', 'canvas-confetti'],
            'vendor-charts': ['recharts'],
            'vendor-pdf': ['jspdf', 'jspdf-autotable'],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        react: path.resolve(__dirname, 'node_modules/react'),
        'react-dom': path.resolve(__dirname, 'node_modules/react-dom'),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: ['react', 'react-dom'],
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      ws: false as const,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
    },
  };
});
