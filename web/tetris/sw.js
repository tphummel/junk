// Offline support: cache the page's own files, never the requests the page sends.
// Bump CACHE_NAME when a file is removed or renamed so the old entries are deleted on activate.
const CACHE_NAME = 'tetris-v3';
const SCOPE_PATH = '/tetris/';

const PRECACHE = [
  '/tetris/',
  '/tetris/src/main.js',
  '/tetris/src/game/bag.js',
  '/tetris/src/game/board.js',
  '/tetris/src/game/difficulty.js',
  '/tetris/src/game/pieces.js',
  '/tetris/src/game/rules.js',
  '/tetris/src/game/squares.js',
  '/tetris/src/game/state.js',
  '/tetris/src/game/stats.js',
  '/tetris/src/input/actions.js',
  '/tetris/src/input/gamepad.js',
  '/tetris/src/input/keyboard.js',
  '/tetris/src/ui/backup.js',
  '/tetris/src/ui/browser-data.js',
  '/tetris/src/ui/effects.js',
  '/tetris/src/ui/hud.js',
  '/tetris/src/ui/render.js',
  '/tetris/src/ui/scorecard.js',
  '/tetris/src/ui/scores.js',
  '/tetris/src/ui/tween.js',
  '/tetris/manifest.webmanifest',
  '/tetris/icon.svg',
  '/tetris/icon-192.png',
  '/tetris/icon-512.png',
  '/tetris/apple-touch-icon.png',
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
// outside /tetris/, such as /api/*) pass through untouched: never cached, never replayed.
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
