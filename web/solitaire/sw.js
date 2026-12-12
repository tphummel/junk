const CACHE_NAME = 'solitaire-v10';
const STATE_CACHE = 'solitaire-state';

const PRECACHE = [
  '/solitaire/',
  '/solitaire/efficiency.js',
  '/solitaire/manifest.webmanifest',
  '/solitaire/icon-192.png',
  '/solitaire/icon-512.png',
  '/solitaire/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME && k !== STATE_CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// network first so page updates show up; cache is the offline fallback
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});

// ---- app badge ----
// The page reports the date of the last daily puzzle played; a periodic sync badges the icon
// when that is not today (Pacific time, like the page).
const pacificDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

async function updateBadge() {
  if (!('setAppBadge' in self.navigator)) return;
  const cache = await caches.open(STATE_CACHE);
  const res = await cache.match('last-played');
  const last = res ? await res.text() : '';
  if (last === pacificDate()) await self.navigator.clearAppBadge();
  else await self.navigator.setAppBadge();
}

self.addEventListener('message', event => {
  const m = event.data;
  if (!m || m.type !== 'daily-played' || typeof m.date !== 'string') return;
  event.waitUntil(
    caches.open(STATE_CACHE)
      .then(cache => cache.put('last-played', new Response(m.date)))
      .then(updateBadge)
  );
});

self.addEventListener('periodicsync', event => {
  if (event.tag === 'daily-badge') event.waitUntil(updateBadge());
});
