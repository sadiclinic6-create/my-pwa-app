/* WASHINGTON CAR WASH — PWA Service Worker (iPhone 17 Pro / iOS Safari + Android + Desktop)
 * - Precaches core app shell for fast launch and offline shell availability.
 * - NEVER caches Google Apps Script backend requests, POST/non-GET requests, or live API responses.
 * - Uses Network-First for HTML navigation so newly deployed versions load immediately when online.
 * - Uses Stale-While-Revalidate for static UI/CDN assets so offline mode stays responsive after first load.
 */

const SW_VERSION = 'wcw-pwa-v1.0.0';
const APP_SHELL_CACHE = `wcw-shell-${SW_VERSION}`;
const RUNTIME_ASSET_CACHE = `wcw-assets-${SW_VERSION}`;

const APP_SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

const CACHEABLE_CDN_HOSTS = new Set([
  'cdn.tailwindcss.com',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'tessdata.projectnaptha.com'
]);

function isBackendOrDynamicRequest(url) {
  const host = url.hostname.toLowerCase();
  if (
    host === 'script.google.com' ||
    host === 'script.googleusercontent.com' ||
    host.endsWith('.googleusercontent.com') ||
    host === 'drive.google.com' ||
    host === 'docs.google.com'
  ) {
    return true;
  }
  if (host.endsWith('.googleapis.com') && host !== 'fonts.googleapis.com') {
    return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) =>
      Promise.allSettled(
        APP_SHELL_FILES.map((assetUrl) =>
          cache.add(new Request(assetUrl, { cache: 'reload' }))
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== APP_SHELL_CACHE && key !== RUNTIME_ASSET_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests (all Apps Script sync/save/edit/delete calls are POST)
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  // Only handle http(s) requests
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Strictly bypass Google Apps Script & Google Drive APIs (never cache live data)
  if (isBackendOrDynamicRequest(url)) return;

  const isSameOrigin = url.origin === self.location.origin;

  // 1. HTML Navigation: Network-First so new deployments arrive immediately when online
  if (request.mode === 'navigate' || (isSameOrigin && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')))) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-cache' }))
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(APP_SHELL_CACHE).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match('./index.html', { ignoreSearch: true })
            .then((cached) => cached || caches.match('./', { ignoreSearch: true }))
        )
    );
    return;
  }

  // 2. Same-origin static PWA files (manifest, icons): Stale-While-Revalidate
  if (isSameOrigin) {
    event.respondWith(
      caches.open(APP_SHELL_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const networkFetch = fetch(request)
            .then((resp) => {
              if (resp && resp.ok) {
                cache.put(request, resp.clone()).catch(() => {});
              }
              return resp;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
    return;
  }

  // 3. Static CDN scripts, fonts, and OCR models: Stale-While-Revalidate for offline support
  if (CACHEABLE_CDN_HOSTS.has(url.hostname.toLowerCase())) {
    event.respondWith(
      caches.open(RUNTIME_ASSET_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const networkFetch = fetch(request)
            .then((resp) => {
              if (resp && (resp.ok || resp.type === 'opaque')) {
                cache.put(request, resp.clone()).catch(() => {});
              }
              return resp;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
  }
});

// Handle notification clicks for Daily Unpaid Reminders (iOS 16.4+ Home Screen PWA & Android)
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          try {
            client.postMessage({ type: 'WCW_OPEN_UNPAID' });
          } catch (_) {}
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html');
      }
    })
  );
});