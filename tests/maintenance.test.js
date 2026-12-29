'use strict';
/* Maintenance mode: D1 flag toggle (instant, no redeploy), env force,
   Bangla 503 page/API, admin bypass, health + static assets pass.
   Run: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const ORIGIN = 'https://bangladesh-travel.pages.dev';
let mw;
test.before(async () => {
  mw = await import(pathToFileURL(path.join(ROOT, 'functions/_middleware.js')).href);
});

function makeDb({ withTable = true, on = false } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  if (withTable) {
    sqlite.exec(fs.readFileSync(path.join(ROOT, 'migrations/0008_site_flags.sql'), 'utf8'));
    if (on)
      sqlite.prepare("INSERT INTO site_flags VALUES ('maintenance','1',0)").run();
  }
  return {
    _sqlite: sqlite,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) { params = p; return stmt; },
        async first() { return sqlite.prepare(sql).get(...params) ?? null; },
        async run() {
          const r = sqlite.prepare(sql).run(...params);
          return { meta: { changes: Number(r.changes) } };
        },
      };
      return stmt;
    },
  };
}

async function call(env, method, p, opts = {}) {
  mw._resetFlagCacheForTests();
  const headers = { ...(opts.headers || {}) };
  let body;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  if (opts.cookie) headers.cookie = opts.cookie;
  const request = new Request(ORIGIN + p, { method, headers, body });
  return mw.onRequest({
    request, env,
    next: async () => new Response('NEXT', { status: 200 }),
  });
}

const TOKEN = 'test-bypass-token-123';

test('off (default): pages and API pass through', async () => {
  const env = { DB: makeDb() };
  for (const p of ['/', '/spot/sajek-valley-39', '/api/trips', '/friends'])
    assert.equal(await (await call(env, 'GET', p)).text(), 'NEXT', p);
});

test('missing flag table (pre-0008): site stays up, toggle is honest', async () => {
  const env = { DB: makeDb({ withTable: false }), MAINTENANCE_BYPASS: TOKEN };
  assert.equal(await (await call(env, 'GET', '/')).text(), 'NEXT');
  const res = await call(env, 'POST', '/api/admin/maintenance', {
    headers: { 'x-maintenance-bypass': TOKEN }, body: { on: true },
  });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /0008/);
});

test('on: HTML routes get Bangla 503 page, no-store, Retry-After', async () => {
  const env = { DB: makeDb({ on: true }) };
  for (const p of ['/', '/spot/sajek-valley-39', '/friends', '/about', '/add/@x']) {
    const res = await call(env, 'GET', p);
    assert.equal(res.status, 503, p);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(res.headers.get('retry-after'));
    const html = await res.text();
    assert.match(html, /কাজ চলছে, একটু পরেই ফিরছি/);
    assert.match(html, /ছুটি প্ল্যান/);
    assert.doesNotMatch(html, /countdown|setInterval/i, 'no fake countdown');
  }
});

test('on: API 503 Bangla JSON except health; static assets pass', async () => {
  const env = { DB: makeDb({ on: true }) };
  const api = await call(env, 'GET', '/api/trips');
  assert.equal(api.status, 503);
  const data = await api.json();
  assert.equal(data.maintenance, true);
  assert.match(data.error, /কাজ চলছে/);
  assert.equal(await (await call(env, 'GET', '/api/health')).text(), 'NEXT');
  for (const p of ['/css/styles.css?v=x', '/js/app.js?v=x', '/favicon.svg',
    '/sw.js', '/manifest.webmanifest', '/icons/icon-192.png',
    '/data/spots-index.json', '/robots.txt'])
    assert.equal(await (await call(env, 'GET', p)).text(), 'NEXT', p);
});

test('bypass: header and cookie pass; wrong token does not', async () => {
  const env = { DB: makeDb({ on: true }), MAINTENANCE_BYPASS: TOKEN };
  assert.equal(await (await call(env, 'GET', '/', {
    headers: { 'x-maintenance-bypass': TOKEN } })).text(), 'NEXT');
  assert.equal(await (await call(env, 'GET', '/', {
    cookie: `maintenance_bypass=${TOKEN}` })).text(), 'NEXT');
  assert.equal((await call(env, 'GET', '/', {
    headers: { 'x-maintenance-bypass': 'wrong-token-1234567' } })).status, 503);
});

test('bypass link: sets HttpOnly cookie, redirects to clean URL', async () => {
  const env = { DB: makeDb({ on: true }), MAINTENANCE_BYPASS: TOKEN };
  const res = await call(env, 'GET', `/?maintenance_bypass=${TOKEN}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  // Wrong token in query: no cookie, maintenance page.
  const bad = await call(env, 'GET', '/?maintenance_bypass=nope');
  assert.equal(bad.status, 503);
  assert.equal(bad.headers.get('set-cookie'), null);
});

test('toggle endpoint: auth, on/off round-trip, state read', async () => {
  const env = { DB: makeDb(), MAINTENANCE_BYPASS: TOKEN };
  assert.equal((await call(env, 'POST', '/api/admin/maintenance',
    { body: { on: true } })).status, 403);
  assert.equal((await call(env, 'POST', '/api/admin/maintenance',
    { headers: { 'x-maintenance-bypass': TOKEN }, body: {} })).status, 400);

  const on = await call(env, 'POST', '/api/admin/maintenance',
    { headers: { 'x-maintenance-bypass': TOKEN }, body: { on: true } });
  assert.equal(on.status, 200);
  assert.equal((await on.json()).maintenance, true);
  assert.equal((await call(env, 'GET', '/')).status, 503);

  const state = await call(env, 'GET', '/api/admin/maintenance',
    { headers: { 'x-maintenance-bypass': TOKEN } });
  assert.equal((await state.json()).maintenance, true);

  const off = await call(env, 'POST', '/api/admin/maintenance',
    { headers: { 'x-maintenance-bypass': TOKEN }, body: { on: false } });
  assert.equal((await off.json()).maintenance, false);
  assert.equal(await (await call(env, 'GET', '/')).text(), 'NEXT');
});

test('toggle without secret configured: honest 503 setup message', async () => {
  const res = await call({ DB: makeDb() }, 'POST', '/api/admin/maintenance',
    { body: { on: true } });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /MAINTENANCE_BYPASS/);
});

test('env MAINTENANCE_MODE forces on; endpoint cannot turn it off', async () => {
  const env = { DB: makeDb(), MAINTENANCE_MODE: '1', MAINTENANCE_BYPASS: TOKEN };
  assert.equal((await call(env, 'GET', '/')).status, 503);
  const res = await call(env, 'POST', '/api/admin/maintenance',
    { headers: { 'x-maintenance-bypass': TOKEN }, body: { on: false } });
  const data = await res.json();
  assert.equal(data.maintenance, true);
  assert.equal(data.forcedByEnv, true);
});

test('cache hardening: HTML/data revalidate, versioned assets immutable, SW atomic', () => {
  const headers = fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8');
  for (const p of ['/', '/about', '/terms', '/privacy', '/spot/*', '/data/*', '/sw.js'])
    assert.match(headers, new RegExp(
      `^${p.replace(/[/*]/g, '\\$&')}\\n  Cache-Control: public, max-age=0, must-revalidate`, 'm'), p);
  assert.match(headers, /\/js\/\*\n  Cache-Control: public, max-age=31536000, immutable/);
  const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
  assert.match(sw, /if \(!res\.ok\) throw new Error\(`shell asset/);
  assert.doesNotMatch(sw, /tolerate a missing optional asset/);
});
