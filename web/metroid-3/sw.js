// Offline support: cache the page's own files, never the requests the page sends.
// Bump CACHE_NAME when a file is removed or renamed so the old entries are deleted on activate.
const CACHE_NAME = 'metroid-3-v2';
const SCOPE_PATH = '/metroid-3/';
// How long to wait for the network before using the cached copy. A connection that is up but stalled
// used to leave the page loading forever.
const NETWORK_TIMEOUT_MS = 5000;

const PRECACHE = [
  '/metroid-3/',
  '/metroid-3/app.js',
  '/metroid-3/apple-touch-icon.png',
  '/metroid-3/engine.js',
  '/metroid-3/export.js',
  '/metroid-3/icon-192.png',
  '/metroid-3/icon-512.png',
  '/metroid-3/icon.svg',
  '/metroid-3/manifest.webmanifest',
  '/metroid-3/route.js',
  '/metroid-3/store.js',
  '/metroid-3/style.css',
  '/metroid-3/widgets.js',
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

// Network first so updates show up; the cache is the fallback when offline or when the network is too slow.
// A page that calls APIs or user URLs must not have those cached: its own fetch() calls to other URLs (and to same-origin paths
// outside /metroid-3/, such as /api/*) pass through untouched: never cached, never replayed.
function networkFirst(event) {
  const { request } = event;
  const cached = () => caches.match(request, { ignoreSearch: true });
  return new Promise(resolve => {
    let settled = false;
    const finish = response => {
      if (!settled) {
        settled = true;
        resolve(response);
      }
    };
    // Too slow: answer from the cache if there is a copy, but keep waiting for the network otherwise.
    const timer = setTimeout(() => cached().then(r => r && finish(r)), NETWORK_TIMEOUT_MS);
    fetch(request).then(
      response => {
        clearTimeout(timer);
        if (response && response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)));
        }
        finish(response);
      },
      () => {
        clearTimeout(timer);
        cached().then(r => finish(r || Response.error()));
      }
    );
  });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;
  event.respondWith(networkFirst(event));
});
