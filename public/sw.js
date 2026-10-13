/* Small offline app shell cache. Book payloads live in IndexedDB, not Cache Storage. */
const CACHE_NAME = 'folio-shell-v15';
const APP_ASSETS = ['/index.html', '/style.css', '/app.js', '/progress.js', '/pdf-reader.js', '/study-desk.js', '/favicon.svg', '/site.webmanifest'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('folio-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put('/index.html', response.clone()));
      return response;
    }).catch(async () => (await caches.match('/index.html')) || Response.error()));
    return;
  }

  // The PDF.js module and worker are fetched only when a PDF is opened. Cache each same-origin
  // endpoint after use so a document already imported can be reopened offline without precaching
  // the sizeable PDF engine for users who only read HTML books.
  if (url.pathname === '/vendor/pdfjs/pdf.mjs' || url.pathname === '/vendor/pdfjs/pdf.worker.mjs') {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) {
        event.waitUntil(fetch(request).then(async response => {
          if (response.ok) await (await caches.open(CACHE_NAME)).put(request, response.clone());
        }).catch(() => undefined));
        return cached;
      }
      const response = await fetch(request);
      if (response.ok) await (await caches.open(CACHE_NAME)).put(request, response.clone());
      return response;
    })());
    return;
  }

  if (APP_ASSETS.includes(url.pathname)) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      const refresh = fetch(request).then(async response => {
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      });
      if (cached) {
        // Return the saved asset immediately; keep the refresh alive to update future visits.
        event.waitUntil(refresh.then(() => undefined).catch(() => undefined));
        return cached;
      }
      return refresh;
    })());
  }
});
