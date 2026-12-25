/**
 * RAVION Service Worker — Safe Static Asset Shell Caching
 *
 * Security & Correctness Invariants:
 * - ALL /api/* requests (auth, billing, SQLite snapshots, memory, briefing, audit logs)
 *   are strictly NETWORK-ONLY and are never stored in Cache Storage.
 * - Non-GET requests, cross-origin requests, and SSE streams are strictly bypassed.
 * - Network-first with offline shell fallback for document navigations.
 * - Stale-while-revalidate for static shell assets (JS/CSS bundles, manifest, icons).
 */
const CACHE_NAME = 'ravion-static-v4';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/manifest.json',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {})
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never cache non-GET requests (mutations, auth POSTs, checkout, uploads, etc.)
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // Strictly NETWORK-ONLY bypass for ALL API routes, auth, billing, SQLite snapshots,
  // audit logs, SSE streams, and Vite dev module paths.
  const acceptHeader = request.headers.get('accept') || '';
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/@vite/') ||
    url.pathname.startsWith('/@fs/') ||
    url.pathname.startsWith('/@id/') ||
    url.pathname.startsWith('/@react-refresh') ||
    url.pathname.startsWith('/node_modules/') ||
    acceptHeader.includes('text/event-stream')
  ) {
    return;
  }

  // Network-first (bypassing HTTP cache) for HTML navigations so republishes load immediately,
  // falling back cleanly to cached shell when offline.
  if (request.mode === 'navigate' || acceptHeader.includes('text/html')) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return networkResponse;
        })
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || caches.match('/index.html') || caches.match('/'))
        )
    );
    return;
  }

  // Stale-while-revalidate for built production static shell assets only
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    /^\/(?:manifest\.(?:json|webmanifest)|icon\.svg|pwa-\d+x\d+\.png|pwa-maskable-\d+x\d+\.png|apple-touch-icon\.png|favicon\.ico)$/i.test(
      url.pathname
    );

  if (isStaticAsset) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const networkFetch = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.ok) {
              const copy = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || networkFetch;
      })
    );
  }
});
