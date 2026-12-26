// Offline support: cache the page's own files, never the requests the page sends.
// Bump CACHE_NAME when a file is removed or renamed so the old entries are deleted on activate.
const CACHE_NAME = 'square-tetromino-fidget-v1';
const SCOPE_PATH = '/square-tetromino-fidget/';

const PRECACHE = [
  '/square-tetromino-fidget/',
  '/square-tetromino-fidget/app.js',
  '/square-tetromino-fidget/squares.js',
  '/square-tetromino-fidget/browser-data.js',
  '/square-tetromino-fidget/manifest.webmanifest',
  '/square-tetromino-fidget/icon.svg',
  '/square-tetromino-fidget/icon-192.png',
  '/square-tetromino-fidget/icon-512.png',
  '/square-tetromino-fidget/apple-touch-icon.png',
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
