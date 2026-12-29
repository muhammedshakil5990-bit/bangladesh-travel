'use strict';
/* Asset versioning (audit-2 Critical 1).
 *
 * Rewrites JS/CSS references in the hand-written HTML pages to
 *   /js/app.js?v=<sha256-10>   /js/logic.js?v=...   /css/styles.css?v=...
 * so HTML (always revalidated, see public/_headers) can never pair with
 * a stale cached script — the bug that showed বন্ধুরা as "পাতাটা পাওয়া
 * যায়নি" for returning visitors. Versioned assets are served immutable.
 *
 * Run after editing any JS/CSS:  npm run version-assets
 * (npm run deploy runs it first; npm test fails if a reference is
 * unversioned or its hash no longer matches the file.)
 * Idempotent: re-running with unchanged assets changes nothing.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
// URL path -> file on disk. Add new JS/CSS here when it appears.
const ASSETS = {
  '/js/app.js': 'js/app.js',
  '/js/logic.js': 'js/logic.js',
  '/js/header-icons.js': 'js/header-icons.js',
  '/css/styles.css': 'css/styles.css',
  '/assets/logo-wide.svg': 'assets/logo-wide.svg',
  '/assets/logo-wide-green.svg': 'assets/logo-wide-green.svg',
  '/favicon.svg': 'favicon.svg',
};
/* Assets referenced from inside app.js (not HTML): stamped in app.js
 * itself before app.js is hashed, so a changed icon gets a new URL and
 * browsers/SW can never serve the previous icon from cache (the
 * unversioned /assets/bhrama.svg kept showing the old artwork). */
const INLINE_ASSETS = {
  '/assets/bhrama.svg': 'assets/bhrama.svg',
};
const INLINE_HOST = 'js/app.js';
// Hand-written pages that reference the assets. Prerendered spot/404
// pages use inline CSS and no JS, so they need no versioning.
const PAGES = ['index.html', 'privacy.html', 'about.html', 'terms.html'];
/* Batch C: every expected reference must actually be stamped. A rename
 * that makes a replace silently no-op now fails the build instead of
 * shipping an unversioned (stale-cache-prone) reference. */
const EXPECTED_REFS = {
  'index.html': ['/js/app.js', '/js/logic.js', '/css/styles.css', '/assets/logo-wide.svg', '/assets/logo-wide-green.svg', '/favicon.svg'],
  'privacy.html': ['/js/header-icons.js', '/css/styles.css', '/assets/logo-wide.svg', '/assets/logo-wide-green.svg', '/favicon.svg'],
  'about.html': ['/js/header-icons.js', '/css/styles.css', '/assets/logo-wide.svg', '/assets/logo-wide-green.svg', '/favicon.svg'],
  'terms.html': ['/js/header-icons.js', '/css/styles.css', '/assets/logo-wide.svg', '/assets/logo-wide-green.svg', '/favicon.svg'],
};

const hashOf = (file) => crypto.createHash('sha256')
  .update(fs.readFileSync(file)).digest('hex').slice(0, 10);

/* Service worker stamping (PWA): CACHE_VERSION + the precache list in
 * public/sw.js carry the same content hashes, so any JS/CSS change
 * changes sw.js byte-for-byte and browsers install the new worker
 * (which then offers the Bangla update bar). Without this the worker
 * file would never change and installed apps could pin stale JS. */
const SW_FILE = 'sw.js';
const SW_BLOCK_RE = /\/\* version-assets:start[\s\S]*?\/\* version-assets:end \*\//;
function swVersion(hashes, swSource = '') {
  /* Include the worker's own logic (outside the stamped block): a
     sw.js-only fix must also roll CACHE_VERSION, or old caches with
     the same name survive activate and can serve a mixed shell. */
  const body = String(swSource).replace(SW_BLOCK_RE, '');
  return crypto.createHash('sha256')
    .update(Object.entries(hashes).sort().map(([u, h]) => `${u}?v=${h}`).join('\n'))
    .update('\n--sw-body--\n').update(body)
    .digest('hex').slice(0, 10);
}
function shellAssets(hashes) {
  return ['/', '/offline.html', '/manifest.webmanifest',
    `/favicon.svg?v=${hashes['/favicon.svg']}`,
    `/assets/logo-wide.svg?v=${hashes['/assets/logo-wide.svg']}`,
    `/assets/logo-wide-green.svg?v=${hashes['/assets/logo-wide-green.svg']}`,
    '/icons/icon-192.png', '/icons/icon-512.png',
    `/css/styles.css?v=${hashes['/css/styles.css']}`,
    `/js/logic.js?v=${hashes['/js/logic.js']}`,
    `/js/app.js?v=${hashes['/js/app.js']}`,
    `/assets/bhrama.svg?v=${hashes['/assets/bhrama.svg']}`,
    '/data/spots-index.json'];
}
function stampSw(sw, hashes) {
  const block = '/* version-assets:start — rewritten by scripts/version-assets.js, do not edit by hand */\n'
    + `const CACHE_VERSION = '${swVersion(hashes, sw)}';\n`
    + `const SHELL_ASSETS = ${JSON.stringify(shellAssets(hashes))};\n`
    + '/* version-assets:end */';
  if (!SW_BLOCK_RE.test(sw)) throw new Error('sw.js: version-assets markers missing — stamp would no-op');
  return sw.replace(SW_BLOCK_RE, block);
}

function versionHtml(html, hashes) {
  let out = html;
  const counts = {};
  for (const [url, hash] of Object.entries(hashes)) {
    const re = new RegExp(
      url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\?v=[A-Za-z0-9_-]+)?', 'g');
    counts[url] = (out.match(re) || []).length;
    out = out.replace(re, `${url}?v=${hash}`);
  }
  versionHtml.lastCounts = counts;
  return out;
}

function main() {
  const hashes = {};
  for (const [url, rel] of Object.entries(INLINE_ASSETS))
    hashes[url] = hashOf(path.join(PUBLIC, rel));
  { // Stamp inline references first: app.js content (and its hash) must
    // already carry the current icon URL.
    const host = path.join(PUBLIC, INLINE_HOST);
    const before = fs.readFileSync(host, 'utf8');
    const after = versionHtml(before, hashes);
    for (const url of Object.keys(INLINE_ASSETS))
      if (!versionHtml.lastCounts[url])
        throw new Error(`${INLINE_HOST}: expected asset reference ${url} not found — stamp would no-op`);
    if (after !== before) fs.writeFileSync(host, after);
    console.log(`version-assets: ${INLINE_HOST} inline ${after === before ? 'unchanged' : 'updated'}`);
  }
  for (const [url, rel] of Object.entries(ASSETS))
    hashes[url] = hashOf(path.join(PUBLIC, rel));
  for (const page of PAGES) {
    const file = path.join(PUBLIC, page);
    const before = fs.readFileSync(file, 'utf8');
    const after = versionHtml(before, hashes);
    for (const url of EXPECTED_REFS[page] || [])
      if (!versionHtml.lastCounts[url])
        throw new Error(`${page}: expected asset reference ${url} not found — stamp would no-op`);
    if (after !== before) fs.writeFileSync(file, after);
    console.log(`version-assets: ${page} ${after === before ? 'unchanged' : 'updated'}`);
  }
  for (const [url, hash] of Object.entries(hashes))
    console.log(`  ${url}?v=${hash}`);
  const swPath = path.join(PUBLIC, SW_FILE);
  if (!fs.existsSync(swPath)) throw new Error('sw.js missing — cannot stamp service worker');
  {
    const before = fs.readFileSync(swPath, 'utf8');
    const after = stampSw(before, hashes);
    if (after !== before) fs.writeFileSync(swPath, after);
    console.log(`version-assets: ${SW_FILE} ${after === before ? 'unchanged' : 'updated'}`
      + ` (cache ${swVersion(hashes, after)})`);
  }
}

if (require.main === module) main();
module.exports = { ASSETS, INLINE_ASSETS, INLINE_HOST, PAGES, EXPECTED_REFS, SW_FILE, hashOf, versionHtml,
  swVersion, shellAssets, stampSw };
