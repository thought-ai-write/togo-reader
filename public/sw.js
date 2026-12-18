/* Small offline app shell cache. Book payloads live in IndexedDB, not Cache Storage. */
const CACHE_NAME = 'folio-shell-v44';
const APP_ASSETS = ['/index.html', '/style.css', '/app.js', '/progress.js', '/pdf-reader.js', '/document-engine.mjs', '/document-quality.mjs', '/document-formatting.mjs', '/reading-navigation.mjs', '/book-pagination.mjs', '/sync-model.mjs', '/account-sync.mjs', '/import-model.mjs', '/docling-import.mjs', '/epub-archive.mjs', '/reader-performance.mjs', '/text-pagination.mjs', '/unified-library.mjs', '/study-desk.js', '/language-learning.js', '/listen-follow.js', '/technical-pdf.js', '/ambient-sound.js', '/reading-queue.js', '/backup-restore.js', '/pwa.js', '/favicon.svg', '/site.webmanifest', '/icons/folio-192.png', '/icons/folio-512.png', '/icons/folio-512-maskable.png'];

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
  // PDF.js is loaded only when a PDF is opened. Cache its exact pinned CDN fallback
  // requests as CORS responses so a previously opened PDF can work offline if the
  // Netlify buffered proxy endpoint was too large for the platform.
  const pinnedPdfJsCdn = (url.origin === 'https://cdn.jsdelivr.net' || url.origin === 'https://unpkg.com')
    && /\/pdfjs-dist@6\.4\.299\/build\/(pdf|pdf\.worker)\.mjs$/.test(url.pathname);
  if (pinnedPdfJsCdn) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) {
        event.waitUntil(fetch(request).then(async response => {
          if (response.ok && response.type !== 'opaque') await cache.put(request, response.clone());
        }).catch(() => undefined));
        return cached;
      }
      const response = await fetch(request);
      if (response.ok && response.type !== 'opaque') {
        try { await cache.put(request, response.clone()); } catch (_) { /* cache denial must not block PDF viewing */ }
      }
      return response;
    })());
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put('/index.html', response.clone()));
      return response;
    }).catch(async () => (await caches.match('/index.html')) || Response.error()));
    return;
  }

  // Cache the compact bundled ambience only when the user presses Play. It is not precached
  // during installation. Cache the full file under a non-range key, then answer media Range
  // requests locally so offline playback still works in browsers that seek within MP3 files.
  if (url.pathname === '/audio/folio-lofi-loop.mp3') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const key = new Request(`${url.origin}${url.pathname}`, { method: 'GET', credentials: 'same-origin' });
      let full = await cache.match(key);
      if (!full) {
        const fetched = await fetch(key);
        if (!fetched.ok) return fetched;
        full = fetched.clone();
        try { await cache.put(key, fetched.clone()); } catch (_) { /* storage denial should not block playback */ }
      }
      const bytes = await full.arrayBuffer();
      const headers = new Headers(full.headers);
      headers.set('Content-Type', 'audio/mpeg'); headers.set('Accept-Ranges', 'bytes');
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      const range = request.headers.get('Range');
      if (!range) { headers.set('Content-Length', String(bytes.byteLength)); return new Response(bytes, { status: 200, headers }); }
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
      let start, end;
      if (!match[1]) { const suffix = Number(match[2]); start = Math.max(0, bytes.byteLength - suffix); end = bytes.byteLength - 1; }
      else { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1; }
      if (start >= bytes.byteLength || end < start) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
      const slice = bytes.slice(start, end + 1); headers.set('Content-Length', String(slice.byteLength)); headers.set('Content-Range', `bytes ${start}-${end}/${bytes.byteLength}`);
      return new Response(slice, { status: 206, headers });
    })());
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

  if ((url.origin===self.location.origin && url.pathname.startsWith('/vendor/imports/fonts/')) || APP_ASSETS.includes(url.pathname) || ['/vendor/imports/import-libraries.mjs','/vendor/imports/docx-worker.mjs','/vendor/imports/epub-import.mjs','/vendor/imports/reading-fonts.css'].includes(url.pathname)) {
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
