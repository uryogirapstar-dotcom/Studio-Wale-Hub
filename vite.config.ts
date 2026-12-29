import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

type AppBuildMode = 'client' | 'admin' | 'all';

function resolveAppMode(): AppBuildMode {
  const raw = (process.env.VITE_APP_MODE || '').trim().toLowerCase();
  if (raw === 'client') return 'client';
  if (raw === 'admin') return 'admin';
  return 'all';
}

export default defineConfig(() => {
  const appMode = resolveAppMode();
  const isAdminOnly = appMode === 'admin';
  const isClientOnly = appMode === 'client';
  const outDirName = isAdminOnly ? 'dist-admin' : isClientOnly ? 'dist-client' : 'dist';

  return {
    define: {
      __APP_BUILD_MODE__: JSON.stringify(appMode),
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(isAdminOnly
        ? [
            {
              name: 'admin-html-transform',
              transformIndexHtml(html: string) {
                return html
                  .replace(/href="\/manifest\.webmanifest"/g, 'href="/admin-manifest.webmanifest"')
                  .replace(/href="\/apple-touch-icon\.png"/g, 'href="/admin-apple-touch-icon.png"')
                  .replace(/href="\/pwa-192x192\.png"/g, 'href="/admin-pwa-192x192.png"')
                  .replace(/href="\/pwa-512x512\.png"/g, 'href="/admin-pwa-512x512.png"')
                  .replace(/<title>[^<]*<\/title>/i, '<title>SW Admin</title>')
                  .replace(
                    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
                    '<meta name="description" content="SW Admin Control Panel" />',
                  )
                  .replace(
                    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
                    '<meta property="og:title" content="SW Admin" />',
                  )
                  .replace(
                    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
                    '<meta property="og:description" content="SW Admin Control Panel" />',
                  )
                  .replace(
                    /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/i,
                    '<meta name="theme-color" content="#030617" />',
                  )
                  .replace(
                    /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
                    '<meta name="apple-mobile-web-app-title" content="SW Admin" />',
                  );
              },
            },
          ]
        : []),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        includeAssets: isAdminOnly
          ? [
              'offline.html',
              'admin-apple-touch-icon.png',
              'admin-pwa-192x192.png',
              'admin-pwa-512x512.png',
              'admin-pwa-maskable-512x512.png',
            ]
          : [
              'offline.html',
              'apple-touch-icon.png',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
            ],
        manifestFilename: isAdminOnly ? 'admin-manifest.webmanifest' : 'manifest.webmanifest',
        manifest: isAdminOnly
          ? {
              id: '/',
              name: 'SW Admin',
              short_name: 'SW Admin',
              description: 'SW Admin Control Panel',
              theme_color: '#030617',
              background_color: '#030617',
              display: 'standalone',
              display_override: ['standalone'],
              orientation: 'portrait',
              start_url: '/',
              scope: '/',
              lang: 'en',
              icons: [
                {
                  src: '/admin-pwa-192x192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/admin-pwa-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/admin-pwa-maskable-512x512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            }
          : {
              id: '/',
              name: 'STUDIO WALE HUB',
              short_name: 'Studio Wale',
              description: 'STUDIO WALE HUB — Social Media Growth & Wallet App',
              theme_color: '#070917',
              background_color: '#070917',
              display: 'standalone',
              display_override: ['standalone'],
              orientation: 'portrait',
              start_url: '/',
              scope: '/',
              lang: 'en',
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
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,svg,woff,woff2}'],
          globIgnores: isAdminOnly
            ? ['**/pwa-*', '**/apple-touch-icon.png']
            : isClientOnly
              ? ['**/admin-*']
              : [],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: isClientOnly || isAdminOnly
            ? [/^\/api\//, /^\/__\//, /^\/\.well-known\//]
            : [
                /^\/api\//,
                /^\/__\//,
                /^\/\.well-known\//,
                /^\/sw-admin(\/|$)/,
                /^\/admin(\/|$)/,
                /^\/admin-manifest\.webmanifest$/,
              ],
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          runtimeCaching: [
            ...(!isClientOnly && !isAdminOnly
              ? [
                  {
                    urlPattern: ({ url, request }: { url: URL; request: Request }) =>
                      request.mode === 'navigate' &&
                      (url.pathname === '/sw-admin' ||
                        url.pathname.startsWith('/sw-admin/') ||
                        url.pathname === '/admin' ||
                        url.pathname.startsWith('/admin/')),
                    handler: 'NetworkFirst' as const,
                    options: {
                      cacheName: 'admin-shell-cache',
                      networkTimeoutSeconds: 4,
                      expiration: {
                        maxEntries: 5,
                        maxAgeSeconds: 60 * 60 * 24 * 7,
                      },
                      cacheableResponse: {
                        statuses: [200],
                      },
                    },
                  },
                ]
              : []),
            {
              urlPattern: ({ url, request }) =>
                request.method === 'GET' &&
                (url.pathname === '/api/bootstrap' ||
                  url.pathname === '/api/app-settings' ||
                  url.pathname === '/api/services'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'public-catalog-cache',
                networkTimeoutSeconds: 4,
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [200],
                },
              },
            },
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
          type: 'module',
        },
      }),
      // Isolate output directories cleanly for Client vs Admin standalone APK builds
      {
        name: 'isolate-build-mode-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(ROOT_DIR, outDirName);
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }

          if (isClientOnly && fs.existsSync(distDir)) {
            for (const file of [
              'admin-manifest.webmanifest',
              'admin-pwa-192x192.png',
              'admin-pwa-512x512.png',
              'admin-pwa-maskable-512x512.png',
              'admin-apple-touch-icon.png',
            ]) {
              const target = path.join(distDir, file);
              if (fs.existsSync(target)) fs.rmSync(target, { force: true });
            }
          }

          if (isAdminOnly && fs.existsSync(distDir)) {
            for (const file of [
              'manifest.webmanifest',
              'pwa-192x192.png',
              'pwa-512x512.png',
              'pwa-maskable-512x512.png',
              'apple-touch-icon.png',
            ]) {
              const target = path.join(distDir, file);
              if (fs.existsSync(target)) fs.rmSync(target, { force: true });
            }
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
