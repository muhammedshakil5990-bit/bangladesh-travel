'use strict';
/* ছুটি প্ল্যান service worker (PWA Phase 1).
 *
 * Cache contract:
 * - App shell + guide index are precached, so the guide opens offline.
 * - JS/CSS are content-hash versioned URLs (?v=<hash>, immutable), and
 *   scripts/version-assets.js stamps CACHE_VERSION + SHELL_ASSETS below
 *   with the current hashes. Any JS/CSS change therefore changes this
 *   file byte-for-byte, the browser installs the new worker, and the
 *   page shows a Bangla "নতুন version এসেছে" bar instead of silently
 *   pairing fresh HTML with stale JS (the audit-2 বন্ধুরা bug).
 * - /api/* is NEVER cached: login, trips, expenses and ছুটি AI always
 *   go to the network. Offline they get an honest Bangla JSON error.
 * - Navigations are network-first (fresh HTML online), falling back to
 *   the cached shell, then /offline.html.
 * - Guide data is network-first (status must never render stale);
 *   photos cache-first with a size cap; Google Fonts pass through
 *   untouched (worker fetch of font CSS is blocked by CSP connect-src).
 * - Install is atomic: any missing shell asset (incl. a maintenance
 *   503) fails the install, keeping one consistent old version.
 */
/* version-assets:start — rewritten by scripts/version-assets.js, do not edit by hand */
const CACHE_VERSION = '2873c470b2';
const SHELL_ASSETS = ["/","/offline.html","/manifest.webmanifest","/favicon.svg?v=f5af0caee2","/assets/logo-wide.svg?v=546dac7030","/assets/logo-wide-green.svg?v=2d256871c2","/icons/icon-192.png","/icons/icon-512.png","/css/styles.css?v=7f376a01a7","/js/logic.js?v=3ed7db6340","/js/app.js?v=5655fd441b","/assets/chhuti-ai.svg?v=723941aa72","/data/spots-index.json"];
/* version-assets:end */
const SHELL_CACHE = 'chhuti-shell-' + CACHE_VERSION;
const DATA_CACHE = 'chhuti-data-' + CACHE_VERSION;
const IMG_CACHE = 'chhuti-img-v2'; /* v2: v1 could hold opaque cross-origin error responses forever */
const IMG_LIMIT = 120;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    /* Atomic shell (maintenance/cache hardening): fetch everything
       first, and fail the install if ANY shell asset is missing.
       Tolerating holes let a half-new shell activate and serve mixed
       old/new code during updates. A failed install keeps the old
       worker (one consistent version) or no worker — never a mix.
       Maintenance 503s are not ok, so installing during maintenance
       also fails cleanly instead of caching the maintenance page. */
    const fetched = await Promise.all(SHELL_ASSETS.map(async (url) => {
      const res = await fetch(url, { cache: 'reload' });
      if (!res.ok) throw new Error(`shell asset ${url}: HTTP ${res.status}`);
      return [url, res];
    }));
    for (const [url, res] of fetched) await cache.put(url, res);
    /* No skipWaiting here: an update waits until the user taps
       "Refresh করুন" in the update bar, so a half-filled form is
       never lost to a forced reload. First install activates at once
       because there is no previous worker. */
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, DATA_CACHE, IMG_CACHE]);
    for (const name of await caches.keys())
      if (!keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

async function trimCache(name, limit) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) { /* never cache opaque: a cross-origin 404 looks opaque too */
    cache.put(request, res.clone()).then(() => {
      if (cacheName === IMG_CACHE) trimCache(IMG_CACHE, IMG_LIMIT);
    }).catch(() => {});
  }
  return res;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const network = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  }).catch(() => null);
  return hit || (await network) || Response.error();
}

async function navigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(request);
    /* Keep a clean copy of the shell for offline starts. Only the root
       document is stored under '/', never a ?msg= variant. */
    const url = new URL(request.url);
    if (res.ok && (url.pathname === '/' || url.pathname === '/index.html'))
      cache.put('/', res.clone()).catch(() => {});
    return res;
  } catch {
    return (await cache.match(request, { ignoreSearch: true }))
      || (await cache.match('/'))
      || (await cache.match('/offline.html'))
      || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // writes always hit the network
  const url = new URL(request.url);
  if (!/^https?:$/.test(url.protocol)) return;

  /* Personal/live API: network only, never cached. Offline gets an
     honest Bangla error the app already knows how to show. */
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(request).catch(() => new Response(
      JSON.stringify({ error: 'Internet নেই — সংযোগ ফিরলে আবার চেষ্টা করুন।' }),
      { status: 503, headers: { 'content-type': 'application/json' } })));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(navigation(request));
    return;
  }

  /* Versioned JS/CSS: the URL itself is the version, cache-first. */
  if (url.origin === self.location.origin
      && /^\/(js|css)\//.test(url.pathname) && url.searchParams.has('v')) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }

  /* Guide data: network-first. Open/closed status lives here, and
     stale-while-revalidate rendered yesterday's status once before
     refreshing ("জায়গা বন্ধ দেখাচ্ছে" after a fix). Cache is only the
     offline fallback now. */
  if (url.origin === self.location.origin && url.pathname.startsWith('/data/')) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try {
        const res = await fetch(request);
        if (res.ok) cache.put(request, res.clone()).catch(() => {});
        return res;
      } catch {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }

  /* Own icons/avatars: cache-first, capped. Cross-origin photos
     (Wikimedia) are NOT intercepted: no-cors responses are opaque, so
     an error response is indistinguishable from a photo and cache-first
     would serve that error forever (photos stuck broken). The browser
     HTTP cache handles Wikimedia's own cache headers fine. */
  if (request.destination === 'image' && url.origin === self.location.origin) {
    event.respondWith(cacheFirst(request, IMG_CACHE).catch(() => Response.error()));
    return;
  }

  /* Google Fonts: pass through, never intercept. Fetching the font CSS
     from the worker turned it into a connect-src fetch, which CSP
     blocks (console ERR_FAILED) even though style-src allows it as a
     stylesheet. The browser HTTP cache handles fonts fine. */
  if (url.hostname === 'fonts.googleapis.com'
      || url.hostname === 'fonts.gstatic.com') return;

  /* Everything else same-origin: stale-while-revalidate. Cross-origin
     live data (weather, USD, gallery API) is left to the network. */
  if (url.origin === self.location.origin)
    event.respondWith(staleWhileRevalidate(request, DATA_CACHE));
});
