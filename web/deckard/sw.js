// Offline first: the app opens from its own cache, never waiting on the network, and is refreshed in the background.
// The files are stored as one set, in a cache named for a hash of their contents, so a launch never mixes old and new files.
// A new set is picked up on the launch after it has been downloaded. Requests the page sends are never cached.
const PREFIX = 'deckard-';
const READY = '/deckard/.ready'; // written last: a cache without it is half-filled and is never served

const FILES = [
  '/deckard/',
  '/deckard/app.js',
  '/deckard/logic.js',
  '/deckard/calendar.js',
  '/deckard/deck.js',
  '/deckard/emoji.js',
  '/deckard/sky.js',
  '/deckard/views.js',
  '/deckard/cardfile.js',
  '/deckard/image.js',
  '/deckard/manifest.webmanifest',
  '/deckard/icon.svg',
  '/deckard/icon-192.png',
  '/deckard/icon-512.png',
  '/deckard/apple-touch-icon.png',
];

/** The newest complete cache, or null before the first set has been stored. */
async function current() {
  const names = (await caches.keys()).filter(k => k.startsWith(PREFIX)).sort().reverse();
  for (const name of names) {
    const cache = await caches.open(name);
    if (await cache.match(READY)) return cache;
  }
  return null;
}

/** Download every file (revalidating, so an unchanged file costs a 304). If anything differs from what is stored, keep the new set and drop the old. */
async function refresh() {
  const responses = await Promise.all(FILES.map(url => fetch(url, { cache: 'no-cache' })));
  if (responses.some(r => !r.ok)) return;
  const bytes = await Promise.all(responses.map(r => r.clone().arrayBuffer()));
  const all = new Uint8Array(bytes.reduce((n, b) => n + b.byteLength, 0));
  let at = 0;
  for (const b of bytes) { all.set(new Uint8Array(b), at); at += b.byteLength; }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', all)).slice(0, 8)].map(x => x.toString(16).padStart(2, '0')).join('');
  const name = PREFIX + hash;
  if (await caches.has(name) && await (await caches.open(name)).match(READY)) return;
  await caches.delete(name);
  const cache = await caches.open(name);
  await Promise.all(FILES.map((url, i) => cache.put(url, responses[i])));
  await cache.put(READY, new Response('ok'));
  await Promise.all((await caches.keys()).filter(k => k.startsWith(PREFIX) && k !== name).map(k => caches.delete(k)));
}

self.addEventListener('install', event => {
  event.waitUntil(refresh());
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/deckard/')) return;

  if (request.mode === 'navigate') event.waitUntil(refresh().catch(() => {}));
  event.respondWith(
    current()
      .then(cache => cache && cache.match(request, { ignoreSearch: true }))
      .then(hit => hit || fetch(request))
  );
});
