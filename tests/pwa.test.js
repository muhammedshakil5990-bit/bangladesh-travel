'use strict';
/* PWA Phase 1 tests: manifest installability fields, real PNG icons at
   the declared sizes, service-worker cache contract (API never cached,
   shell precached with current versioned assets), install UI wiring.
   Run: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function pngSize(buf, label) {
  assert.equal(buf.subarray(1, 4).toString(), 'PNG', `${label} is a PNG`);
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('manifest has installability fields in Bangla', () => {
  const m = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(m.name, 'ছুটি প্ল্যান');
  assert.equal(m.short_name, 'ছুটি প্ল্যান');
  assert.equal(m.id, '/');
  assert.equal(m.start_url, '/');
  assert.equal(m.scope, '/');
  assert.equal(m.display, 'standalone');
  assert.equal(m.lang, 'bn');
  assert.ok(m.description && m.description.length > 20);
  assert.equal(m.theme_color, '#007B70');
  assert.ok(m.background_color);
  assert.ok(m.categories.includes('travel'));
  const byPurpose = (p) => m.icons.filter((i) => i.purpose === p);
  assert.ok(byPurpose('any').some((i) => i.sizes === '192x192' && i.type === 'image/png'));
  assert.ok(byPurpose('any').some((i) => i.sizes === '512x512' && i.type === 'image/png'));
  assert.ok(byPurpose('maskable').some((i) => i.sizes === '512x512'));
});

test('manifest PNG icons are served by the icons function at declared sizes', async () => {
  /* Icons are base64 text in functions/icons/_icons-data.js (the repo
     push path is UTF-8 only); the function serves real PNG bytes. */
  const { ICONS } = await import(
    new URL('../functions/icons/_icons-data.js', `file://${__filename}`).href);
  const { onRequest } = await import(
    new URL('../functions/icons/[name].js', `file://${__filename}`).href);
  const m = JSON.parse(read('public/manifest.webmanifest'));
  for (const icon of m.icons) {
    if (icon.type !== 'image/png') {
      assert.ok(exists('public' + icon.src), `${icon.src} exists`);
      continue;
    }
    const name = path.basename(icon.src);
    assert.ok(ICONS[name], `${name} in icon data`);
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.deepEqual(pngSize(Buffer.from(ICONS[name], 'base64'), name), [w, h],
      `${name} is really ${icon.sizes}`);
    const res = await onRequest({
      params: { name }, request: new Request('https://x.test' + icon.src) });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.deepEqual(pngSize(Buffer.from(await res.arrayBuffer()), name), [w, h]);
  }
  assert.deepEqual(
    pngSize(Buffer.from(ICONS['apple-touch-icon.png'], 'base64'), 'apple'),
    [180, 180]);
  const missing = await onRequest({
    params: { name: 'nope.png' }, request: new Request('https://x.test/icons/nope.png') });
  assert.equal(missing.status, 404);
});

test('index.html wires manifest, apple icon and footer install button', () => {
  const html = read('public/index.html');
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"/);
  assert.match(html, /apple-mobile-web-app-title" content="ছুটি প্ল্যান"/);
  assert.match(html, /id="footerInstall"[^>]*>📱 ফোনে অ্যাপ হিসেবে ইনস্টল করুন/);
});

test('service worker: API never cached, offline fallback, update flow', () => {
  const sw = read('public/sw.js');
  // API branch returns before any cache use and answers offline in Bangla.
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  assert.match(sw, /Internet নেই — সংযোগ ফিরলে আবার চেষ্টা করুন/);
  assert.doesNotMatch(sw, /cache\.put\([^)]*api/);
  // Navigations network-first with shell + offline fallback.
  assert.match(sw, /request\.mode === 'navigate'/);
  assert.match(sw, /\/offline\.html/);
  // Google Fonts pass through: worker fetch of font CSS hits CSP
  // connect-src and fails in console; stylesheet load is style-src.
  assert.match(sw, /fonts\.googleapis\.com'[\s\S]{0,120}return;/);
  assert.doesNotMatch(sw, /fonts\.googleapis\.com[\s\S]{0,200}respondWith/);
  // Guide data stale-while-revalidate; versioned assets cache-first.
  assert.match(sw, /startsWith\('\/data\/'\)/);
  assert.match(sw, /searchParams\.has\('v'\)/);
  // Update waits for the user's tap; old caches are deleted.
  assert.match(sw, /SKIP_WAITING/);
  assert.match(sw, /caches\.delete/);
  assert.ok(exists('public/offline.html'));
  assert.match(read('public/offline.html'), /Internet নেই/);
});

test('sw.js precache stamp matches current asset hashes', () => {
  const { ASSETS, INLINE_ASSETS, hashOf, swVersion, shellAssets } =
    require('../scripts/version-assets.js');
  const hashes = {};
  for (const [url, rel] of Object.entries({ ...ASSETS, ...INLINE_ASSETS }))
    hashes[url] = hashOf(path.join(ROOT, 'public', rel));
  const sw = read('public/sw.js');
  assert.ok(sw.includes(`const CACHE_VERSION = '${swVersion(hashes, sw)}';`),
    'CACHE_VERSION is current (run: npm run version-assets)');
  for (const asset of shellAssets(hashes))
    assert.ok(sw.includes(`"${asset}"`), `SHELL_ASSETS contains ${asset}`);
  // Every precached path (minus query) exists as a file or the root doc.
  for (const asset of shellAssets(hashes)) {
    const p = asset.split('?')[0];
    if (p === '/') continue;
    if (p.startsWith('/icons/')) continue; // served by functions/icons
    assert.ok(exists('public' + p), `precached ${p} exists`);
  }
});

test('install UI: prompt capture, standalone hide, iOS/Android steps, dismissal', () => {
  const app = read('public/js/app.js');
  assert.match(app, /beforeinstallprompt/);
  assert.match(app, /appinstalled/);
  assert.match(app, /display-mode: standalone/);
  assert.match(app, /navigator\.standalone/);
  assert.match(app, /অ্যাপ ইনস্টল করুন/);
  assert.match(app, /Add to Home Screen/);
  assert.match(app, /Install app/);
  assert.match(app, /pwaInstallDismissedAt/);
  assert.match(app, /id="installBannerWrap"/);
  assert.match(app, /profileInstallBtn/);
  // Service worker registration + Bangla update bar.
  assert.match(app, /serviceWorker\.register\('\/sw\.js'\)/);
  assert.match(app, /নতুন version এসেছে/);
  assert.match(app, /Refresh করুন/);
});

test('_headers: sw.js and manifest always revalidate', () => {
  const headers = read('public/_headers');
  for (const p of ['/sw.js', '/manifest.webmanifest', '/offline.html']) {
    const re = new RegExp('^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      + '\\n\\s+Cache-Control: public, max-age=0, must-revalidate', 'm');
    assert.match(headers, re, `${p} always revalidates`);
  }
});

test('photos: SW never intercepts/caches cross-origin images (opaque poison)', () => {
  const sw = read('public/sw.js');
  assert.doesNotMatch(sw, /res\.type === 'opaque'/);
  assert.match(sw, /request\.destination === 'image' && url\.origin === self\.location\.origin/);
  assert.match(sw, /chhuti-img-v2/); // v1 cache purged on activate
  const app = read('public/js/app.js');
  assert.match(read('public/js/logic.js'), /replace\(\/,\/g, '%2C'\)/); // srcset comma-safe (shared logic)
  assert.match(app, /dataset\.retried/); // onerror retry without srcset
  assert.match(app, /idx < 4/); // first cards eager
  assert.doesNotMatch(read('public/css/styles.css'), /\.spot-card\{content-visibility/);
});
