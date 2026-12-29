'use strict';
/* Re-audit timeouts: every outbound fetch (server + frontend api) must
   carry an AbortController timeout so a hung upstream fails honestly
   instead of leaving buttons/requests stuck forever. Source-level
   guarantees, matching frontend-ui.test.js style. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const route = fs.readFileSync(
  path.join(ROOT, 'functions/api/[[route]].js'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');

test('server: no bare fetch outside fetchWithTimeout helper', () => {
  const bare = route.match(/(?<![\w.])fetch\(/g) || []; // env.ASSETS.fetch is internal
  assert.equal(bare.length, 1, 'only the helper itself may call fetch()');
  assert.match(route, /async function fetchWithTimeout\(url, opts = \{\}, ms = 10000\)/);
  assert.match(route, /signal: ctrl\.signal/);
  // Google token + userinfo, Resend, avatar import, Gemini (25s),
  // spots.json fallback — all routed through the helper.
  for (const needle of [
    "fetchWithTimeout('https://oauth2.googleapis.com/token'",
    "fetchWithTimeout('https://openidconnect.googleapis.com/v1/userinfo'",
    "fetchWithTimeout('https://api.resend.com/emails'",
    'fetchWithTimeout(pictureUrl',
    'fetchWithTimeout(url, {}, 10000)',
    '}, 25000);',
  ]) assert.ok(route.includes(needle), needle);
});

test('frontend: api() aborts per attempt with Bangla timeout error', () => {
  assert.match(app, /const ctrl = new AbortController\(\);\s*\n\s*const timer = setTimeout\(\(\) => ctrl\.abort\(\), opts\.timeoutMs \|\| 15000\);/);
  assert.match(app, /signal: ctrl\.signal/);
  assert.match(app, /সার্ভার উত্তর দিতে দেরি করছে/);
  assert.match(app, /finally \{ clearTimeout\(timer\); \}/);
  // AI chat must outlast the server's 25s Gemini budget.
  assert.match(app, /api\('\/ai\/chat', \{ method: 'POST', timeoutMs: 35000,/);
  // guard() re-enables the triggering button on failure (existing).
  assert.match(app, /finally \{ if \(btn && btn\.isConnected\) btn\.disabled = false; \}/);
});
