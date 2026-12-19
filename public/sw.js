const CACHE = 'lingo-shell-v3';
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const response = await fetch('/');
    const html = await response.text();
    const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"\s]+)"/g)].map(match => match[1]))];
    await cache.addAll(['/', '/icon.svg?v=3', '/icon-192.png?v=3', '/icon-512.png?v=3', '/icon-maskable.png?v=3', '/apple-touch-icon.png?v=3', '/manifest.webmanifest', '/pcm-worklet.js', ...assets]);
  })()); self.skipWaiting();
});
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api') || url.pathname.startsWith('/live')) return;
  event.respondWith(fetch(event.request).then(response => { if (response.ok && (event.request.mode === 'navigate' || url.pathname.startsWith('/assets/'))) { const copy = response.clone(); caches.open(CACHE).then(c => c.put(event.request, copy)); } return response; }).catch(() => caches.match(event.request).then(hit => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error()))));
});
