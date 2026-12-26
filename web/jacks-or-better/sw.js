// Offline support: cache the page's own files, never the requests the page sends.
// Bump CACHE_NAME when a file is removed or renamed so the old entries are deleted on activate.
const CACHE_NAME = 'jacks-or-better-v2';
const SCOPE_PATH = '/jacks-or-better/';

const PRECACHE = [
  '/jacks-or-better/',
  '/jacks-or-better/app.js',
  '/jacks-or-better/game.js',
  '/jacks-or-better/coach.js',
  '/jacks-or-better/ev-worker.js',
  '/jacks-or-better/journal.js',
  '/jacks-or-better/journal/',
  '/jacks-or-better/card/',
  '/jacks-or-better/journal/app.js',
  '/jacks-or-better/manifest.webmanifest',
  '/jacks-or-better/icon.svg',
  '/jacks-or-better/icon-192.png',
  '/jacks-or-better/icon-512.png',
  '/jacks-or-better/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network first so updates show up; the cache is the offline fallback.
// A page that calls APIs or user URLs must not have those cached: its own fetch() calls to other URLs (and to same-origin paths
// outside /jacks-or-better/, such as /api/*) pass through untouched: never cached, never replayed.
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;

  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
