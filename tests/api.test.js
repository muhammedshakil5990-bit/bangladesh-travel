'use strict';
/* API tests (batch 3: auth/security). The D1 binding is mocked on top of
   node:sqlite so the real SQL, migrations and constraints run; Google and
   Resend HTTP calls are stubbed via global fetch. Run: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const { applyMigrations } = require('./db-helper.js');

let onRequest;
test.before(async () => {
  ({ onRequest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/[[route]].js')).href));
});

function makeDb({ migrated = true, ledger = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  // Batch B: no runtime DDL — tests build the DB like production:
  // all migrations applied + ledger. migrated=false = 0001 only
  // (migration not applied: API must fail fast, see schema tests).
  applyMigrations(sqlite, migrated ? { ledger } : { count: 1, ledger: false });
  const db = {
    _sqlite: sqlite,
    prepare(sql) {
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
    // D1 batch is a transaction: all statements or none (Batch E).
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
  return db;
}

const ORIGIN = 'https://bangladesh-travel.pages.dev';
async function call(db, env, method, routePath, opts = {}) {
  const headers = { 'cf-connecting-ip': opts.ip || '1.2.3.4', ...(opts.headers || {}) };
  let body;
  if (opts.rawBody !== undefined) {
    body = opts.rawBody;
    if (opts.contentType) headers['content-type'] = opts.contentType;
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  if (opts.cookie) headers.cookie = opts.cookie;
  const request = new Request(`${ORIGIN}/api${routePath}`, { method, headers, body });
  const res = await onRequest({
    request,
    env: { DB: db, ...env },
    // Pages params never include the query string.
    params: { route: routePath.split('?')[0].split('/').filter(Boolean) },
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* redirects have no body */ }
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const session = setCookies.find((c) => c.startsWith('session='));
  return {
    res, data, setCookies,
    status: res.status,
    location: res.headers.get('location'),
    cookie: session ? session.split(';')[0] : null,
  };
}
const signup = (db, email = 'a@example.com', password = 'sajek-trip-2027', opts = {}) =>
  call(db, {}, 'POST', '/auth/signup', { body: { name: 'Test', email, password }, ...opts });
const login = (db, email = 'a@example.com', password = 'sajek-trip-2027', opts = {}) =>
  call(db, {}, 'POST', '/auth/login', { body: { email, password }, ...opts });

function stubFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return () => { globalThis.fetch = original; };
}
const jsonResponse = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json' },
});

/* ---------- schema gate (Batch B: no runtime DDL) ---------- */

test('migration not applied (0001 only): API fails fast 503, health says why', async () => {
  const db = makeDb({ migrated: false });
  const health = await call(db, {}, 'GET', '/health');
  assert.equal(health.status, 503);
  assert.equal(health.data.ok, false);
  assert.equal(health.data.schema, 'missing');
  assert.ok(health.data.missing.includes('table:friendships'));
  assert.ok(health.data.missing.includes('column:users.google_id'));
  // Nothing half-works: signup/login/Google all 503, no user created.
  assert.equal((await signup(db)).status, 503);
  assert.equal((await login(db)).status, 503);
  const env = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' };
  assert.equal((await call(db, env, 'GET', '/auth/google')).status, 503);
  assert.equal(
    db._sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  // Applying the migrations afterwards recovers WITHOUT a redeploy
  // (failed probe is not cached): same db object, now complete.
  const { applyMigrations } = require('./db-helper.js');
  // 0001 already applied; apply the rest + ledger like wrangler would.
  const fs2 = require('node:fs'); const path2 = require('node:path');
  for (const f of ['0002_google_auth.sql', '0003_friends.sql',
    '0004_infra.sql', '0005_tombstone_creator.sql',
    '0006_profile_avatar.sql',
    '0007_person_identity.sql', '0008_site_flags.sql',
    '0009_trip_chat.sql'])
    db._sqlite.exec(fs2.readFileSync(path2.join(ROOT, 'migrations', f), 'utf8'));
  db._sqlite.exec(fs2.readFileSync(
    path2.join(ROOT, 'scripts/seed-migration-ledger.sql'), 'utf8'));
  assert.equal((await signup(db)).status, 201);
  assert.equal((await login(db)).status, 200);
  const health2 = await call(db, {}, 'GET', '/health');
  assert.deepEqual(health2.data,
    { ok: true, schema: 'ok', migration: '0009_trip_chat.sql' });
});

test('live-DB transition: complete schema, no ledger yet -> works, health honest', async () => {
  const db = makeDb({ ledger: false }); // pre-Batch-B live state
  assert.equal((await signup(db)).status, 201);
  assert.equal((await login(db)).status, 200);
  const health = await call(db, {}, 'GET', '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.data,
    { ok: true, schema: 'ledger-pending', migration: null });
});

test('Google without env vars: honest setup message (schema complete)', async () => {
  const db = makeDb();
  const r = await call(db, {}, 'GET', '/auth/google');
  assert.equal(r.status, 302);
  assert.match(r.location, /msg=google-setup/);
});

test('config endpoint reports what is configured', async () => {
  const db = makeDb();
  let r = await call(db, {}, 'GET', '/auth/config');
  assert.deepEqual(r.data, { google_configured: false, email_reset_configured: false });
  r = await call(db, {
    GOOGLE_CLIENT_ID: 'i', GOOGLE_CLIENT_SECRET: 's',
    RESEND_API_KEY: 'k', EMAIL_FROM: 'x@y.z',
  }, 'GET', '/auth/config');
  assert.deepEqual(r.data, { google_configured: true, email_reset_configured: true });
});

/* ---------- password policy + enumeration ---------- */

test('password policy: short / all-numeric / common / too long rejected', async () => {
  const db = makeDb();
  for (const password of ['short1', '12345678', '87654321', 'password123',
    'bangladesh', 'a'.repeat(129)]) {
    const r = await signup(db, 'x@example.com', password);
    assert.equal(r.status, 400, password);
  }
  assert.equal((await signup(db, 'x@example.com', 'meghna-river-9')).status, 201);
  const dup = await signup(db, 'X@example.com', 'meghna-river-9');
  assert.equal(dup.status, 409);
});

test('unknown email and wrong password get the identical 401', async () => {
  const db = makeDb({ migrated: true });
  await signup(db);
  const wrong = await login(db, 'a@example.com', 'wrong-password');
  const unknown = await login(db, 'nobody@example.com', 'wrong-password');
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.data.error, unknown.data.error);
});

/* ---------- rate limiting ---------- */

test('login rate limit: 5 failures / 15 min per email+IP, then 429 with wait', async () => {
  const db = makeDb();
  await signup(db);
  for (let i = 0; i < 5; i++)
    assert.equal((await login(db, 'a@example.com', 'bad-password')).status, 401);
  const blocked = await login(db); // even the correct password waits
  assert.equal(blocked.status, 429);
  assert.match(blocked.data.error, /মিনিট/);
  assert.ok(Number(blocked.res.headers.get('retry-after')) > 0);
  // A different IP is a different bucket.
  assert.equal((await login(db, 'a@example.com', 'sajek-trip-2027', { ip: '9.9.9.9' })).status, 200);
});

test('successful login clears the failure bucket', async () => {
  const db = makeDb();
  await signup(db);
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 4; i++)
      assert.equal((await login(db, 'a@example.com', 'bad-password')).status, 401);
    assert.equal((await login(db)).status, 200);
  }
});

test('signup rate limit: 20 per IP per hour (CGNAT-friendly)', async () => {
  const db = makeDb();
  for (let i = 0; i < 20; i++)
    assert.equal((await signup(db, `u${i}@example.com`)).status, 201);
  assert.equal((await signup(db, 'u20@example.com')).status, 429);
  assert.equal((await signup(db, 'u20@example.com', 'sajek-trip-2027', { ip: '9.9.9.9' })).status, 201);
});

/* ---------- CSRF / body / method handling ---------- */

test('CSRF: cross-origin Origin and Sec-Fetch-Site rejected; JSON required', async () => {
  const db = makeDb();
  const body = { name: 'T', email: 'a@example.com', password: 'sajek-trip-2027' };
  let r = await call(db, {}, 'POST', '/auth/signup',
    { body, headers: { origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  r = await call(db, {}, 'POST', '/auth/signup',
    { body, headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(r.status, 403);
  r = await call(db, {}, 'POST', '/auth/signup',
    { rawBody: JSON.stringify(body), contentType: 'text/plain' });
  assert.equal(r.status, 415);
  r = await call(db, {}, 'POST', '/auth/signup',
    { body, headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } });
  assert.equal(r.status, 201);
});

test('non-object / malformed JSON is 400, wrong method 405, unknown route 404', async () => {
  const db = makeDb();
  for (const rawBody of ['[1,2]', '"text"', '42', 'null', '{broken']) {
    const r = await call(db, {}, 'POST', '/auth/login',
      { rawBody, contentType: 'application/json' });
    assert.equal(r.status, 400, rawBody);
  }
  let r = await call(db, {}, 'GET', '/auth/login');
  assert.equal(r.status, 405);
  assert.equal(r.res.headers.get('allow'), 'POST');
  r = await call(db, {}, 'DELETE', '/auth/me');
  assert.equal(r.status, 405);
  r = await call(db, {}, 'GET', '/auth/nope');
  assert.equal(r.status, 404);
  r = await call(db, {}, 'GET', '/whatever');
  assert.equal(r.status, 404);
});

test('API JSON carries nosniff + no-store', async () => {
  const db = makeDb();
  const r = await call(db, {}, 'GET', '/health');
  assert.equal(r.res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  assert.equal(r.res.headers.get('x-frame-options'), 'DENY');
});

/* ---------- validation unification ---------- */

async function userWithTrip(db) {
  const s = await signup(db);
  const cookie = s.cookie;
  const t = await call(db, {}, 'POST', '/trips', {
    cookie,
    body: {
      name: 'Sajek', destination: 'সাজেক', start_date: '2027-01-10',
      return_date: '2027-01-12', budget: 30000, people: ['Shakil', 'Rakib', 'shakil'],
    },
  });
  assert.equal(t.status, 201);
  return { cookie, trip: t.data.trip };
}

test('trip validation: real dates, return>=start, budget cap, cover_url scheme', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const post = (body) => call(db, {}, 'POST', '/trips', { cookie, body });
  assert.equal((await post({ name: 'x', start_date: '2027-02-30' })).status, 400);
  assert.equal((await post({ name: 'x', start_date: '2027-13-01' })).status, 400);
  assert.equal((await post({
    name: 'x', start_date: '2027-01-12', return_date: '2027-01-10',
  })).status, 400);
  assert.equal((await post({ name: 'x', budget: 999999999 })).status, 400);
  assert.equal((await post({ name: 'x', budget: -5 })).status, 400);
  // javascript: cover is dropped, https kept.
  let r = await post({ name: 'x', cover_url: 'javascript:alert(1)' });
  assert.equal(r.data.trip.cover_url, null);
  r = await post({ name: 'x', cover_url: 'https://example.com/a.jpg' });
  assert.equal(r.data.trip.cover_url, 'https://example.com/a.jpg');
  // PATCH is held to the same rules, merged with existing dates.
  const patch = (body) => call(db, {}, 'PATCH', `/trips/${trip.id}`, { cookie, body });
  assert.equal((await patch({ return_date: '2027-01-01' })).status, 400);
  assert.equal((await patch({ budget: -100 })).status, 400);
  assert.equal((await patch({ start_date: 'not-a-date' })).status, 400);
  r = await patch({ cover_url: 'http://example.com/a.jpg' });
  assert.equal(r.data.trip.cover_url, null);
  // Duplicate people were de-duplicated on create.
  const detail = await call(db, {}, 'GET', `/trips/${trip.id}`, { cookie });
  assert.equal(detail.data.people.length, 2);
});

test('expense validation identical on POST and PATCH; bkash_number never stored', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const post = (body) => call(db, {}, 'POST', `/trips/${trip.id}/expenses`, { cookie, body });
  const good = {
    amount: 500, date: '2027-01-10', category: 'খাবার', paid_by: 'Shakil', method: 'cash',
  };
  for (const body of [
    { ...good, amount: 0 }, { ...good, amount: -5 }, { ...good, amount: 10000001 },
    { ...good, amount: 'abc' }, { ...good, date: '2027-02-30' },
    { ...good, method: 'bitcoin' }, { ...good, category: 'ঘুষ' },
    { ...good, paid_by: 'Stranger' }, { ...good, description: 'x'.repeat(201) },
  ]) assert.equal((await post(body)).status, 400, JSON.stringify(body));

  // The UI sends paid_by as "id:<person-id>" — must be accepted; a stranger
  // id must not.
  const detail0 = await call(db, {}, 'GET', `/trips/${trip.id}`, { cookie });
  const personId = detail0.data.people[0].id;
  assert.equal((await post({ ...good, paid_by: `id:${personId}` })).status, 201);
  assert.equal((await post({ ...good, paid_by: 'id:not-a-person' })).status, 400);
  assert.equal((await post({ ...good, paid_by: 'সবাই' })).status, 201);

  const created = await post({
    ...good, method: 'bkash', bkash_trxid: 'ABC123', bkash_number: '01700000000',
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.item.bkash_trxid, 'ABC123');
  assert.ok(!('bkash_number' in created.data.item));
  const id = created.data.item.id;
  const detail = await call(db, {}, 'GET', `/trips/${trip.id}`, { cookie });
  assert.ok(detail.data.expenses.every((e) => !('bkash_number' in e)));
  const stored = db._sqlite.prepare('SELECT bkash_number FROM expenses WHERE id = ?').get(id);
  assert.equal(stored.bkash_number, null);

  const patch = (body) => call(db, {}, 'PATCH', `/trips/${trip.id}/expenses/${id}`, { cookie, body });
  assert.equal((await patch({ amount: -1 })).status, 400);
  assert.equal((await patch({ amount: 0 })).status, 400);
  assert.equal((await patch({ method: 'bitcoin' })).status, 400);
  assert.equal((await patch({ category: 'ঘুষ' })).status, 400);
  assert.equal((await patch({ date: '2027-02-30' })).status, 400);
  assert.equal((await patch({ amount: 750 })).status, 200);
  // Switching away from bKash clears the TrxID.
  assert.equal((await patch({ method: 'cash' })).status, 200);
  const after = await call(db, {}, 'GET', `/trips/${trip.id}`, { cookie });
  const patched = after.data.expenses.find((e) => e.id === id);
  assert.equal(patched.amount, 750);
  assert.equal(patched.bkash_trxid, null);
});

test('prototype-key collections and extra segments are 404, not 500', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  for (const collection of ['constructor', '__proto__', 'toString']) {
    const r = await call(db, {}, 'POST', `/trips/${trip.id}/${collection}`,
      { cookie, body: { name: 'x' } });
    assert.equal(r.status, 404, collection);
  }
  const r = await call(db, {}, 'GET', `/trips/${trip.id}/expenses/abc/extra`, { cookie });
  assert.equal(r.status, 404);
  const wrong = await call(db, {}, 'PUT', `/trips/${trip.id}`, { cookie, body: {} });
  assert.equal(wrong.status, 405);
});

test('people duplicate names allowed (identity by id), settlement rules, pagination caps', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  // Batch E: same-name people are distinct rows keyed by person id.
  let r = await call(db, {}, 'POST', `/trips/${trip.id}/people`,
    { cookie, body: { name: 'shakil' } });
  assert.equal(r.status, 201);
  r = await call(db, {}, 'POST', `/trips/${trip.id}/settlements`,
    { cookie, body: { from_name: 'Shakil', to_name: 'Shakil', amount: 100 } });
  assert.equal(r.status, 400);
  r = await call(db, {}, 'GET', '/trips?limit=99999&offset=-3', { cookie });
  assert.equal(r.data.limit, 200);
  assert.equal(r.data.offset, 0);
  assert.equal(r.data.total, 1);
});

/* ---------- PBKDF2 rehash ---------- */

test('old lower-iteration hash still logs in and is rehashed to 100k (Workers cap)', async () => {
  const db = makeDb();
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode('old-password-1'),
    'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 50000, hash: 'SHA-256' }, key, 256);
  const hash = `pbkdf2$50000$${Buffer.from(salt).toString('base64')}$${Buffer.from(bits).toString('base64')}`;
  db._sqlite.prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)')
    .run('u1', 'Old', 'old@example.com', hash);
  assert.equal((await login(db, 'old@example.com', 'old-password-1')).status, 200);
  const stored = db._sqlite.prepare('SELECT password_hash FROM users WHERE id = ?').get('u1');
  assert.match(stored.password_hash, /^pbkdf2\$100000\$/);
});

/* ---------- password reset ---------- */

test('forgot without email provider: honest 503, no token created or leaked', async () => {
  const db = makeDb({ migrated: true });
  await signup(db);
  const r = await call(db, {}, 'POST', '/auth/forgot', { body: { email: 'a@example.com' } });
  assert.equal(r.status, 503);
  assert.match(r.data.error, /setup বাকি/);
  const n = db._sqlite.prepare('SELECT COUNT(*) AS n FROM password_reset_tokens').get();
  assert.equal(Number(n.n), 0);
});

test('reset flow via Resend: hashed, expiring, single-use, sessions revoked', async () => {
  const db = makeDb({ migrated: true });
  const env = { RESEND_API_KEY: 're_test', EMAIL_FROM: 'Travel <noreply@example.com>' };
  const s = await signup(db);
  const sent = [];
  const restore = stubFetch(async (url, opts) => {
    assert.match(String(url), /api\.resend\.com/);
    sent.push(JSON.parse(opts.body));
    return jsonResponse({ id: 'email_1' });
  });
  try {
    // Unknown email: same generic answer, nothing sent (no enumeration).
    let r = await call(db, env, 'POST', '/auth/forgot', { body: { email: 'ghost@example.com' } });
    assert.equal(r.status, 200);
    assert.equal(sent.length, 0);

    r = await call(db, env, 'POST', '/auth/forgot', { body: { email: 'a@example.com' } });
    assert.equal(r.status, 200);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].to, ['a@example.com']);
    const token = sent[0].text.match(/token=([A-Za-z0-9_-]+)/)[1];
    // Only the hash is stored.
    const row = db._sqlite.prepare('SELECT token_hash FROM password_reset_tokens').get();
    assert.notEqual(row.token_hash, token);
    assert.match(row.token_hash, /^[0-9a-f]{64}$/);

    // Weak password does not burn the token.
    r = await call(db, env, 'POST', '/auth/reset', { body: { token, password: '12345678' } });
    assert.equal(r.status, 400);
    r = await call(db, env, 'POST', '/auth/reset',
      { body: { token, password: 'new-river-pass-7' } });
    assert.equal(r.status, 200);
    // Single use.
    r = await call(db, env, 'POST', '/auth/reset',
      { body: { token, password: 'another-pass-8' } });
    assert.equal(r.status, 400);
    // Old session revoked; old password dead; new password works.
    r = await call(db, env, 'GET', '/auth/me', { cookie: s.cookie });
    assert.equal(r.data.user, null);
    assert.equal((await login(db)).status, 401);
    assert.equal((await login(db, 'a@example.com', 'new-river-pass-7')).status, 200);
    // Reset proved email ownership.
    const user = db._sqlite.prepare('SELECT email_verified FROM users').get();
    assert.equal(Number(user.email_verified), 1);

    // Expired token is rejected.
    await call(db, env, 'POST', '/auth/forgot', { body: { email: 'a@example.com' } });
    const token2 = sent[1].text.match(/token=([A-Za-z0-9_-]+)/)[1];
    db._sqlite.prepare("UPDATE password_reset_tokens SET expires_at = '2000-01-01T00:00:00.000Z'")
      .run();
    r = await call(db, env, 'POST', '/auth/reset',
      { body: { token: token2, password: 'expired-pass-9' } });
    assert.equal(r.status, 400);
  } finally { restore(); }
});

/* ---------- Google OAuth ---------- */

const GOOGLE_ENV = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' };
function stubGoogle(profile) {
  return stubFetch(async (url) => {
    if (String(url).includes('oauth2.googleapis.com/token'))
      return jsonResponse({ access_token: 'at', token_type: 'Bearer' });
    if (String(url).includes('openidconnect.googleapis.com'))
      return jsonResponse(profile);
    throw new Error('unexpected fetch ' + url);
  });
}
async function googleRoundTrip(db, env, opts = {}) {
  const start = await call(db, env, 'GET', '/auth/google', opts);
  assert.equal(start.status, 302);
  const stateCookie = start.setCookies.find((c) => c.startsWith('oauth_state='));
  assert.ok(stateCookie, 'state cookie set');
  assert.match(stateCookie, /HttpOnly/);
  const state = new URL(start.location).searchParams.get('state');
  assert.ok(state);
  const pkceCookie = start.setCookies.find((c) => c.startsWith('oauth_pkce='));
  assert.ok(pkceCookie, 'PKCE verifier cookie set');
  assert.match(pkceCookie, /HttpOnly/);
  const cookie = [stateCookie.split(';')[0], pkceCookie.split(';')[0],
    opts.cookie].filter(Boolean).join('; ');
  return call(db, env, 'GET',
    `/auth/google/callback?code=auth-code&state=${encodeURIComponent(state)}`,
    { ...opts, cookie });
}

test('Google start redirects to Google with state + exact redirect_uri', async () => {
  const db = makeDb({ migrated: true });
  const r = await call(db, GOOGLE_ENV, 'GET', '/auth/google');
  const url = new URL(r.location);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('redirect_uri'),
    'https://bangladesh-travel.pages.dev/api/auth/google/callback');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.ok(url.searchParams.get('state'));
  // PKCE S256: challenge in the URL, verifier only in the HttpOnly cookie.
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
});

test('Google login creates a Google-only account; password login stays generic', async () => {
  const db = makeDb({ migrated: true });
  const restore = stubGoogle({
    sub: 'g-1', email: 'GUser@Example.com', email_verified: true, name: 'G User',
  });
  try {
    const r = await googleRoundTrip(db, GOOGLE_ENV);
    assert.equal(r.status, 302);
    assert.equal(r.location, '/#/trips');
    assert.ok(r.cookie && r.cookie.startsWith('session='));
    const me = await call(db, GOOGLE_ENV, 'GET', '/auth/me', { cookie: r.cookie });
    assert.equal(me.data.user.email, 'guser@example.com');
    assert.equal(me.data.user.has_google, true);
    assert.equal(me.data.user.has_password, false);
    // No password exists to guess.
    assert.equal((await login(db, 'guser@example.com', 'whatever-123')).status, 401);
    // Second Google login reuses the same account.
    const again = await googleRoundTrip(db, GOOGLE_ENV);
    assert.equal(again.location, '/#/trips');
    const n = db._sqlite.prepare('SELECT COUNT(*) AS n FROM users').get();
    assert.equal(Number(n.n), 1);
  } finally { restore(); }
});

test('pre-hijack guard: unverified password account is NOT auto-linked by email', async () => {
  const db = makeDb({ migrated: true });
  await signup(db, 'victim@example.com');
  const restore = stubGoogle({
    sub: 'g-2', email: 'victim@example.com', email_verified: true, name: 'Victim',
  });
  try {
    const r = await googleRoundTrip(db, GOOGLE_ENV);
    assert.match(r.location, /msg=google-link/);
    assert.equal(r.cookie, null);
    const row = db._sqlite.prepare('SELECT google_id FROM users').get();
    assert.equal(row.google_id, null);

    // Safe path: password login first, then link while logged in.
    const session = await login(db, 'victim@example.com');
    const linked = await googleRoundTrip(db, GOOGLE_ENV, { cookie: session.cookie });
    assert.match(linked.location, /msg=google-linked/);
    const after = db._sqlite.prepare('SELECT google_id, email_verified FROM users').get();
    assert.equal(after.google_id, 'g-2');
    assert.equal(Number(after.email_verified), 1);

    // Now plain Google login works.
    const plain = await googleRoundTrip(db, GOOGLE_ENV);
    assert.equal(plain.location, '/#/trips');
    assert.ok(plain.cookie);
  } finally { restore(); }
});

test('verified password account auto-links; unverified Google email rejected', async () => {
  const db = makeDb({ migrated: true });
  await signup(db, 'verified@example.com');
  db._sqlite.prepare('UPDATE users SET email_verified = 1').run();
  let restore = stubGoogle({
    sub: 'g-3', email: 'verified@example.com', email_verified: true, name: 'V',
  });
  try {
    const r = await googleRoundTrip(db, GOOGLE_ENV);
    assert.match(r.location, /msg=google-linked/);
    assert.ok(r.cookie);
  } finally { restore(); }

  restore = stubGoogle({
    sub: 'g-4', email: 'unverified@example.com', email_verified: false, name: 'U',
  });
  try {
    const r = await googleRoundTrip(db, GOOGLE_ENV);
    assert.match(r.location, /msg=google-email-unverified/);
    assert.equal(r.cookie, null);
  } finally { restore(); }
});

test('Google callback rejects a forged state', async () => {
  const db = makeDb({ migrated: true });
  const restore = stubGoogle({
    sub: 'g-5', email: 'x@example.com', email_verified: true, name: 'X',
  });
  try {
    const r = await call(db, GOOGLE_ENV, 'GET',
      '/auth/google/callback?code=c&state=forged',
      { cookie: 'oauth_state=real-state' });
    assert.match(r.location, /msg=google-failed/);
    assert.equal(r.cookie, null);
  } finally { restore(); }
});

/* ---------- account deletion ---------- */

test('account deletion needs the password and removes everything', async () => {
  const db = makeDb({ migrated: true });
  const { cookie, trip } = await userWithTrip(db);
  await call(db, {}, 'POST', `/trips/${trip.id}/expenses`, {
    cookie, body: { amount: 100, date: '2027-01-10', category: 'খাবার' },
  });
  let r = await call(db, {}, 'DELETE', '/auth/account',
    { cookie, body: { password: 'wrong-password' } });
  assert.equal(r.status, 401);
  r = await call(db, {}, 'GET', '/auth/me', { cookie });
  assert.ok(r.data.user);

  r = await call(db, {}, 'DELETE', '/auth/account',
    { cookie, body: { password: 'sajek-trip-2027' } });
  assert.equal(r.status, 200);
  for (const table of ['users', 'trips', 'expenses', 'trip_people', 'sessions']) {
    const n = db._sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
    assert.equal(Number(n.n), 0, table);
  }
  r = await call(db, {}, 'GET', '/auth/me', { cookie });
  assert.equal(r.data.user, null);
  // The email is free to register again.
  assert.equal((await signup(db)).status, 201);
});

test('Google-only account deletion confirms by typing the email', async () => {
  const db = makeDb({ migrated: true });
  const restore = stubGoogle({
    sub: 'g-6', email: 'only@example.com', email_verified: true, name: 'Only',
  });
  try {
    const r = await googleRoundTrip(db, GOOGLE_ENV);
    let del = await call(db, GOOGLE_ENV, 'DELETE', '/auth/account',
      { cookie: r.cookie, body: { confirm_email: 'wrong@example.com' } });
    assert.equal(del.status, 400);
    del = await call(db, GOOGLE_ENV, 'DELETE', '/auth/account',
      { cookie: r.cookie, body: { confirm_email: 'Only@Example.com' } });
    assert.equal(del.status, 200);
    const n = db._sqlite.prepare('SELECT COUNT(*) AS n FROM users').get();
    assert.equal(Number(n.n), 0);
  } finally { restore(); }
});
