'use strict';
/* Audit-2 batch 1 (infrastructure/API/AI-endpoint) tests:
   asset versioning + cache headers, schema gate (Batch B: no runtime
   DDL ever, fail-fast when a migration is missing), POST idempotency, login
   per-account/per-IP buckets + x-forwarded-for spoofing, natural URLs,
   real-404, HSTS. D1 mocked on node:sqlite, real SQL. Run: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const { applyMigrations, MIGRATION_FILES } = require('./db-helper.js');
const MIGRATIONS = MIGRATION_FILES.map((f) => read(`migrations/${f}`));

let onRequest;
test.before(async () => {
  ({ onRequest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/[[route]].js')).href));
});

/* D1 mock that also records every SQL statement, so tests can prove the
   hot path runs no DDL on a migrated database. */
function makeDb({ migrations = MIGRATION_FILES.length, ledger = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  applyMigrations(sqlite, { count: migrations, ledger });
  const statements = [];
  const db = {
    _sqlite: sqlite,
    statements,
    prepare(sql) {
      statements.push(sql);
      let params = [];
      const stmt = {
        bind(...p) { params = p; return stmt; },
        async first() { return sqlite.prepare(sql).get(...params) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() {
          const r = sqlite.prepare(sql).run(...params);
          return { meta: { changes: Number(r.changes) } };
        },
      };
      return stmt;
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
  return db;
}

const ORIGIN = 'https://bangladesh-travel.pages.dev';
async function call(db, method, routePath, opts = {}) {
  const headers = { 'cf-connecting-ip': opts.ip || '1.2.3.4', ...(opts.headers || {}) };
  let body;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.idemKey) headers['idempotency-key'] = opts.idemKey;
  const request = new Request(`${ORIGIN}/api${routePath}`, { method, headers, body });
  const res = await onRequest({
    request, env: { DB: db },
    params: { route: routePath.split('?')[0].split('/').filter(Boolean) },
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ignore */ }
  const session = (res.headers.getSetCookie?.() || [])
    .find((c) => c.startsWith('session='));
  return { res, data, status: res.status,
    cookie: session ? session.split(';')[0] : null };
}
const signup = (db, email, opts = {}) => {
  const { body, ...rest } = opts;
  return call(db, 'POST', '/auth/signup', {
    body: { name: 'Test', email, password: 'sajek-trip-2027', ...body }, ...rest,
  });
};

/* ---------- 1. asset versioning + cache headers ---------- */

test('JS/CSS references are content-hash versioned and current', () => {
  const { ASSETS, PAGES, hashOf } = require('../scripts/version-assets.js');
  for (const page of PAGES) {
    const html = read(`public/${page}`);
    for (const [url, rel] of Object.entries(ASSETS)) {
      if (!html.includes(url)) continue;
      const expected = `${url}?v=${hashOf(path.join(ROOT, 'public', rel))}`;
      assert.ok(html.includes(expected),
        `${page} must reference ${expected} (run: npm run version-assets)`);
      // No unversioned or stale reference may remain anywhere in the page.
      const refs = html.match(new RegExp(
        url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\?v=[A-Za-z0-9_-]+)?', 'g'));
      for (const ref of refs) assert.equal(ref, expected, `${page}: ${ref}`);
    }
  }
  // Inline assets (AI icon) referenced from app.js are versioned too:
  // an unversioned icon URL let browsers keep showing the old artwork.
  const { INLINE_ASSETS, INLINE_HOST } = require('../scripts/version-assets.js');
  const host = read(`public/${INLINE_HOST}`);
  for (const [url, rel] of Object.entries(INLINE_ASSETS)) {
    const expected = `${url}?v=${hashOf(path.join(ROOT, 'public', rel))}`;
    const refs = host.match(new RegExp(
      url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\?v=[A-Za-z0-9_-]+)?', 'g')) || [];
    assert.ok(refs.length >= 1, `${INLINE_HOST} references ${url}`);
    for (const ref of refs) assert.equal(ref, expected, `${INLINE_HOST}: ${ref}`);
  }
  // The app shell must load both scripts + stylesheet, versioned.
  const index = read('public/index.html');
  for (const url of Object.keys(ASSETS)) {
    // header-icons.js is for static pages only; the SPA header is app.js.
    if (url === '/js/header-icons.js') continue;
    assert.ok(index.includes(`${url}?v=`), `index.html references ${url}?v=`);
  }
});

test('old-cache scenario: fresh HTML cannot pair with stale JS', () => {
  // HTML revalidates + versioned assets immutable: a returning visitor
  // with last deploy's app.js cached gets new HTML whose ?v= URL is not
  // in their cache, so the browser must fetch the new script.
  const headers = read('public/_headers');
  assert.match(headers, /\/index\.html\n\s+Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(headers, /\/\n\s+Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(headers, /\/js\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /\/css\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
  assert.match(headers, /Strict-Transport-Security: max-age=31536000; includeSubDomains/);
  // No stale-while-revalidate left on JS/CSS (the audit-2 root cause).
  assert.ok(!/\/js\/\*[^/]*stale-while-revalidate/.test(headers));
  assert.ok(!/\/css\/\*[^/]*stale-while-revalidate/.test(headers));
  // Wikimedia preconnects (audit-2 Low).
  const index = read('public/index.html');
  assert.ok(index.includes('<link rel="preconnect" href="https://commons.wikimedia.org">'));
  assert.ok(index.includes('<link rel="preconnect" href="https://thumb.wikimedia.org">'));
});

/* ---------- 2. runtime DDL contention ---------- */

test('migrated DB: hot path runs zero DDL (read-only probe only)', async () => {
  const db = makeDb();
  const su = await signup(db, 'a@example.com');
  assert.equal(su.status, 201);
  const health = await call(db, 'GET', '/health');
  assert.deepEqual(health.data,
    { ok: true, schema: 'ok', migration: '0009_trip_chat.sql' });
  await call(db, 'GET', '/auth/me', { cookie: su.cookie });
  const ddl = db.statements.filter((s) => /^\s*(CREATE|ALTER|DROP)\b/i.test(s));
  assert.deepEqual(ddl, [], `DDL on hot path: ${ddl.join(' | ')}`);
  // Exactly one read-only probe for the whole isolate lifetime.
  const probes = db.statements.filter((s) => s.includes('sqlite_master'));
  assert.equal(probes.length, 1);
});

test('fresh DB (0001 only): no self-heal DDL, honest 503 until migrated', async () => {
  const db = makeDb({ migrations: 1, ledger: false });
  const su = await signup(db, 'fresh@example.com', { body: { username: 'fresh99' } });
  assert.equal(su.status, 503);
  assert.match(su.data.error, /database update/);
  const ddl = db.statements.filter((s) => /^\s*(CREATE|ALTER|DROP)\b/i.test(s));
  assert.deepEqual(ddl, [], `runtime DDL must be gone: ${ddl.join(' | ')}`);
  assert.equal(
    db._sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('tombstone check failure blocks username claim (fail-closed)', async () => {
  const db = makeDb();
  const su = await signup(db, 'owner@example.com', { body: { username: 'owner99' } });
  assert.equal(su.status, 201);
  // Break the tombstone table AFTER the schema probe cached ok:
  // claiming a username must now fail, never silently succeed.
  db._sqlite.exec('DROP TABLE username_tombstones');
  const claim = await signup(db, 'impostor@example.com',
    { body: { username: 'someone99' } });
  assert.equal(claim.status, 500);
  assert.equal(db._sqlite.prepare(
    "SELECT COUNT(*) AS n FROM users WHERE email = 'impostor@example.com'")
    .get().n, 0);
});

test('purgeExpired: one broken table does not skip the rest', async () => {
  const db = makeDb();
  const su = await signup(db, 'purge@example.com');
  assert.equal(su.status, 201);
  // Old idempotency row (purgeable) + a broken earlier purge target.
  db._sqlite.prepare(
    `INSERT INTO idempotency_keys (user_id, scope, idem_key, status, created_at)
     VALUES (?, 'POST /trips', 'old-key', 201, ?)`).run(su.data.user.id, 1);
  db._sqlite.exec('DROP TABLE password_reset_tokens');
  // Login creates a session -> purgeExpired. password_reset_tokens
  // purge fails (logged), idempotency purge must still happen.
  const login = await call(db, 'POST', '/auth/login',
    { body: { email: 'purge@example.com', password: 'sajek-trip-2027' } });
  assert.equal(login.status, 200);
  assert.equal(db._sqlite.prepare(
    'SELECT COUNT(*) AS n FROM idempotency_keys').get().n, 0);
});

test('0004 is re-runnable and preserves data', () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const m of MIGRATIONS) sqlite.exec(m);
  sqlite.prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)')
    .run('u1', 'Shakil', 's@example.com', 'pbkdf2$100000$c2FsdA==$aGFzaA==');
  sqlite.exec(MIGRATIONS[3]); // second run must not throw
  sqlite.exec(MIGRATIONS[3]);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  sqlite.prepare(`INSERT INTO idempotency_keys
    (user_id, scope, idem_key, status, response_json, created_at)
    VALUES ('u1', 'POST /trips', 'k1', 201, '{}', 1)`).run();
  assert.throws(() => sqlite.prepare(`INSERT INTO idempotency_keys
    (user_id, scope, idem_key, created_at) VALUES ('u1', 'POST /trips', 'k1', 2)`).run(),
    /UNIQUE constraint failed/);
});

/* ---------- 3. POST idempotency ---------- */

async function userWithTrip(db) {
  const su = await signup(db, 'owner@example.com', { body: { username: 'owner99' } });
  const t = await call(db, 'POST', '/trips', {
    cookie: su.cookie, idemKey: 'trip-key-0001',
    body: { name: 'Sajek', destination: 'সাজেক', budget: 30000, people: ['Shakil'] },
  });
  assert.equal(t.status, 201);
  return { cookie: su.cookie, trip: t.data.trip, user: su.data.user };
}

test('trip create: same Idempotency-Key replays, never duplicates', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const retry = await call(db, 'POST', '/trips', {
    cookie, idemKey: 'trip-key-0001',
    body: { name: 'Sajek', destination: 'সাজেক', budget: 30000, people: ['Shakil'] },
  });
  assert.equal(retry.status, 201);
  assert.equal(retry.data.trip.id, trip.id);
  assert.equal(retry.res.headers.get('idempotency-replayed'), 'true');
  const list = await call(db, 'GET', '/trips', { cookie });
  assert.equal(list.data.trips.length, 1);
  // A different key is a genuinely new trip.
  const other = await call(db, 'POST', '/trips', {
    cookie, idemKey: 'trip-key-0002', body: { name: 'Another' },
  });
  assert.equal(other.status, 201);
  assert.notEqual(other.data.trip.id, trip.id);
  // No key: old behaviour, creates (frontend always sends one now).
  assert.equal((await call(db, 'POST', '/trips',
    { cookie, body: { name: 'No key' } })).status, 201);
});

test('expense create: retry with same key does not double-count', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const body = { amount: 1200, date: '2027-01-10', category: 'খাবার', paid_by: 'Shakil' };
  const a = await call(db, 'POST', `/trips/${trip.id}/expenses`,
    { cookie, idemKey: 'exp-key-0001', body });
  const b = await call(db, 'POST', `/trips/${trip.id}/expenses`,
    { cookie, idemKey: 'exp-key-0001', body });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.data.item.id, a.data.item.id);
  const detail = await call(db, 'GET', `/trips/${trip.id}`, { cookie });
  assert.equal(detail.data.expenses.length, 1);
  assert.equal(detail.data.expenses[0].amount, 1200);
});

test('friend request + trip invite: replay instead of 409/duplicate notify', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const friend = await signup(db, 'friend@example.com', { body: { username: 'friend99' } });
  const req = () => call(db, 'POST', '/friends/request',
    { cookie, idemKey: 'fr-key-0001', body: { username: 'friend99' } });
  assert.equal((await req()).status, 201);
  const retry = await req(); // would be "pending" 409 without idempotency
  assert.equal(retry.status, 201);
  assert.equal(retry.data.user.username, 'friend99');
  let notifs = await call(db, 'GET', '/notifications', { cookie: friend.cookie });
  assert.equal(notifs.data.notifications
    .filter((n) => n.type === 'friend_request').length, 1);

  // Accept, then invite twice with the same key.
  const friends = await call(db, 'GET', '/friends', { cookie: friend.cookie });
  const fid = friends.data.incoming[0].friendship_id;
  await call(db, 'POST', `/friends/${fid}/accept`, { cookie: friend.cookie, body: {} });
  const invite = () => call(db, 'POST', `/trips/${trip.id}/invites`, {
    cookie, idemKey: 'inv-key-0001', body: { user_ids: [friend.data.user.id] },
  });
  const first = await invite();
  assert.equal(first.status, 201);
  const second = await invite();
  assert.equal(second.status, 201);
  assert.deepEqual(second.data.invited, first.data.invited);
  notifs = await call(db, 'GET', '/notifications', { cookie: friend.cookie });
  assert.equal(notifs.data.notifications
    .filter((n) => n.type === 'trip_invite').length, 1);
});

test('in-progress claim returns 409 idempotency-in-progress', async () => {
  const db = makeDb();
  const su = await signup(db, 'busy@example.com');
  // Simulate a twin request that claimed the key but has not finished.
  db._sqlite.prepare(`INSERT INTO idempotency_keys
    (user_id, scope, idem_key, status, created_at) VALUES (?, 'POST /trips', ?, 0, ?)`)
    .run(su.data.user.id, 'busy-key-0001', Date.now());
  const r = await call(db, 'POST', '/trips',
    { cookie: su.cookie, idemKey: 'busy-key-0001', body: { name: 'X' } });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'idempotency-in-progress');
  // A stale claim (>60s, first attempt died) is reclaimed and proceeds.
  db._sqlite.prepare('UPDATE idempotency_keys SET created_at = ?')
    .run(Date.now() - 61000);
  const ok = await call(db, 'POST', '/trips',
    { cookie: su.cookie, idemKey: 'busy-key-0001', body: { name: 'X' } });
  assert.equal(ok.status, 201);
});

test('frontend: api() retries safely and creates send Idempotency-Key', () => {
  const app = read('public/js/app.js');
  assert.match(app, /'idempotency-key': opts\.idempotencyKey/);
  assert.match(app, /method === 'GET' \? 2 : \(opts\.idempotencyKey \? 3 : 1\)/);
  assert.match(app, /idempotency-in-progress/);
  for (const site of ['/trips', '/expenses', '/friends/request', '/invites'])
    assert.ok(app.includes(site), site);
  assert.ok((app.match(/idemKeyFor\(/g) || []).length >= 8,
    'every create site passes a key');
  // Guide renders before /api/auth/me resolves.
  assert.match(app, /authReady = api\('\/auth\/me'\)/);
  assert.match(app, /if \(AUTH_PAGES\.has\(page\)\) await authReady/);
  assert.ok(!/await Promise\.all\(\[\s*loadIndex,\s*api\('\/auth\/me'\)/.test(app),
    'boot must not block first render on auth');
});

/* ---------- 4. natural URLs + 404 ---------- */

test('natural URLs redirect to hash routes, query preserved, HSTS set', async () => {
  for (const page of ['friends', 'trips', 'login', 'profile', 'notifications']) {
    const mod = await import(pathToFileURL(
      path.join(ROOT, `functions/${page}.js`)).href);
    const res = await mod.onRequest({
      request: new Request(`${ORIGIN}/${page}?msg=google-linked`),
    });
    assert.equal(res.status, 302, page);
    assert.equal(res.headers.get('location'), `/?msg=google-linked#/${page}`);
    assert.match(res.headers.get('strict-transport-security'), /max-age=31536000/);
  }
});

test('/404 returns a real 404 with recovery links', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions/404.js')).href);
  const res = await mod.onRequest({
    request: new Request(`${ORIGIN}/404`),
    env: { ASSETS: { fetch: async () => new Response(read('public/404.html'),
      { headers: { 'content-type': 'text/html' } }) } },
  });
  assert.equal(res.status, 404);
  assert.match(res.headers.get('strict-transport-security'), /max-age=31536000/);
  const html = read('public/404.html');
  for (const href of ['href="/"', 'href="/trips"', 'href="/friends"', 'href="/login"'])
    assert.ok(html.includes(href), `404 links ${href}`);
  assert.ok(html.includes('জায়গা খুঁজুন') && html.includes('আমার ট্রিপ')
    && html.includes('বন্ধুরা'));
});

/* ---------- 6/7. login buckets, IP spoofing, HSTS ---------- */

test('login: per-account bucket stops distributed guessing; success clears', async () => {
  const db = makeDb();
  await signup(db, 'victim@example.com');
  // 20 failures from 20 different IPs: pair bucket (5/IP) never trips,
  // the per-account bucket (20/15min) must.
  for (let i = 0; i < 20; i++) {
    const r = await call(db, 'POST', '/auth/login', {
      ip: `10.0.0.${i}`,
      body: { email: 'victim@example.com', password: 'wrong-password' },
    });
    assert.equal(r.status, 401, `attempt ${i}`);
  }
  const blocked = await call(db, 'POST', '/auth/login', {
    ip: '10.0.0.99',
    body: { email: 'victim@example.com', password: 'sajek-trip-2027' },
  });
  assert.equal(blocked.status, 429);
});

test('login: per-IP bucket stops credential stuffing across accounts', async () => {
  const db = makeDb();
  for (let i = 0; i < 30; i++) {
    const r = await call(db, 'POST', '/auth/login', {
      body: { email: `user${i}@example.com`, password: 'wrong-password' },
    });
    assert.equal(r.status, 401, `attempt ${i}`);
  }
  const blocked = await call(db, 'POST', '/auth/login', {
    body: { email: 'someone@example.com', password: 'wrong-password' },
  });
  assert.equal(blocked.status, 429);
  // A different IP is unaffected.
  const ok = await call(db, 'POST', '/auth/login', {
    ip: '9.9.9.9',
    body: { email: 'someone@example.com', password: 'wrong-password' },
  });
  assert.equal(ok.status, 401);
});

test('login: x-forwarded-for spoofing does not reset the pair bucket', async () => {
  const db = makeDb();
  await signup(db, 'spoof@example.com');
  for (let i = 0; i < 5; i++) {
    const r = await call(db, 'POST', '/auth/login', {
      headers: { 'x-forwarded-for': `8.8.8.${i}` },
      body: { email: 'spoof@example.com', password: 'wrong-password' },
    });
    assert.equal(r.status, 401, `attempt ${i}`);
  }
  const blocked = await call(db, 'POST', '/auth/login', {
    headers: { 'x-forwarded-for': '8.8.4.4' },
    body: { email: 'spoof@example.com', password: 'sajek-trip-2027' },
  });
  assert.equal(blocked.status, 429);
});

test('API responses carry HSTS', async () => {
  const db = makeDb();
  const r = await call(db, 'GET', '/health');
  assert.equal(r.res.headers.get('strict-transport-security'),
    'max-age=31536000; includeSubDomains');
  const nf = await call(db, 'GET', '/nope');
  assert.match(nf.res.headers.get('strict-transport-security'), /max-age=/);
});
