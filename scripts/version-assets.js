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
  '/css/styles.css': 'css/styles.css',
};
// Hand-written pages that reference the assets. Prerendered spot/404
// pages use inline CSS and no JS, so they need no versioning.
const PAGES = ['index.html', 'privacy.html', 'about.html', 'terms.html'];

const hashOf = (file) => crypto.createHash('sha256')
  .update(fs.readFileSync(file)).digest('hex').slice(0, 10);

/* Service worker stamping (PWA): CACHE_VERSION + the precache list in
 * public/sw.js carry the same content hashes, so any JS/CSS change
 * changes sw.js byte-for-byte and browsers install the new worker
 * (which then offers the Bangla update bar). Without this the worker
 * file would never change and installed apps could pin stale JS. */
const SW_FILE = 'sw.js';
function swVersion(hashes) {
  return crypto.createHash('sha256')
    .update(Object.entries(hashes).sort().map(([u, h]) => `${u}?v=${h}`).join('\n'))
    .digest('hex').slice(0, 10);
}
function shellAssets(hashes) {
  return ['/', '/offline.html', '/manifest.webmanifest', '/favicon.svg',
    '/icons/icon-192.png', '/icons/icon-512.png',
    `/css/styles.css?v=${hashes['/css/styles.css']}`,
    `/js/logic.js?v=${hashes['/js/logic.js']}`,
    `/js/app.js?v=${hashes['/js/app.js']}`,
    '/data/spots-index.json'];
}
function stampSw(sw, hashes) {
  const block = '/* version-assets:start — rewritten by scripts/version-assets.js, do not edit by hand */\n'
    + `const CACHE_VERSION = '${swVersion(hashes)}';\n`
    + `const SHELL_ASSETS = ${JSON.stringify(shellAssets(hashes))};\n`
    + '/* version-assets:end */';
  return sw.replace(
    /\/\* version-assets:start[\s\S]*?\/\* version-assets:end \*\//, block);
}

function versionHtml(html, hashes) {
  let out = html;
  for (const [url, hash] of Object.entries(hashes)) {
    const re = new RegExp(
      url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\?v=[A-Za-z0-9_-]+)?', 'g');
    out = out.replace(re, `${url}?v=${hash}`);
  }
  return out;
}

function main() {
  const hashes = {};
  for (const [url, rel] of Object.entries(ASSETS))
    hashes[url] = hashOf(path.join(PUBLIC, rel));
  for (const page of PAGES) {
    const file = path.join(PUBLIC, page);
    const before = fs.readFileSync(file, 'utf8');
    const after = versionHtml(before, hashes);
    if (after !== before) fs.writeFileSync(file, after);
    console.log(`version-assets: ${page} ${after === before ? 'unchanged' : 'updated'}`);
  }
  for (const [url, hash] of Object.entries(hashes))
    console.log(`  ${url}?v=${hash}`);
  const swPath = path.join(PUBLIC, SW_FILE);
  if (fs.existsSync(swPath)) {
    const before = fs.readFileSync(swPath, 'utf8');
    const after = stampSw(before, hashes);
    if (after !== before) fs.writeFileSync(swPath, after);
    console.log(`version-assets: ${SW_FILE} ${after === before ? 'unchanged' : 'updated'}`
      + ` (cache ${swVersion(hashes)})`);
  }
}

if (require.main === module) main();
module.exports = { ASSETS, PAGES, SW_FILE, hashOf, versionHtml,
  swVersion, shellAssets, stampSw };
