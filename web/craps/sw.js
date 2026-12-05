// Retired (ADR 0008 item 3): this page loads code from a CDN, so it ships no service worker.
// Browsers that installed the old worker pick this one up, which clears its caches and unregisters itself.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.registration.unregister())
  );
});
