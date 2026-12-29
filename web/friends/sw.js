// Offline support for a show journal (ADR 0011): every file the page needs is saved on the first visit, and the page is then
// served from those copies without asking the network. A refresh runs in the background after each load, so an update shows
// on the next open. Identical in every show: the folder is read from this file's own address.
// Reference copy: skill/new-show-journal/template/sw.js; never edit a show's copy. Bump VERSION when a file is removed or
// renamed, so the old copies are deleted on activate.
const VERSION = 2;
const SCOPE_PATH = new URL('./', self.location).pathname; // "/friends/"
const CACHE_NAME = `${SCOPE_PATH.replace(/\//g, '')}-v${VERSION}`;

// Every file the page loads, relative to this file. One missing file stops the worker from installing.
const PRECACHE = [
  './',
  'app.js',
  'logic.js',
  'storage.js',
  'browser-data.js',
  'data.js',
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
];

self.addEventListener('install', event => {
  // `reload` skips the browser's HTTP cache, so the saved copies are the server's current files.
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE.map(p => new Request(p, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

// Saved copy first; the network only refreshes it. Only GET requests under this folder are handled: anything else passes through.
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async cache => {
      const saved = await cache.match(request, { ignoreSearch: true });
      const refresh = fetch(request)
        .then(response => {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => null);
      if (saved) {
        event.waitUntil(refresh);
        return saved;
      }
      return (await refresh) || Response.error();
    })
  );
});
