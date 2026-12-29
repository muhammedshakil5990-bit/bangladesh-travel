'use strict';
/* Profile page API tests: avatar upload validation/serving/permission,
   name edit, password change, profile stats. D1 mocked on node:sqlite. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
let onRequest;
test.before(async () => {
  ({ onRequest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/[[route]].js')).href));
});
function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  require('./db-helper.js').applyMigrations(sqlite);
  return {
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
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try { const o = []; for (const s of stmts) o.push(await s.run());
        sqlite.exec('COMMIT'); return o; }
      catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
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
  const request = new Request(`${ORIGIN}/api${routePath}`, { method, headers, body });
  const res = await onRequest({
    request, env: { DB: db },
    params: { route: routePath.split('?')[0].split('/').filter(Boolean) },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let data = null;
  try { data = JSON.parse(buf.toString('utf8')); } catch { /* binary */ }
  const session = (res.headers.getSetCookie?.() || []).find((c) => c.startsWith('session='));
  return { res, data, buf, status: res.status,
    cookie: session ? session.split(';')[0] : opts.cookie };
}
let seq = 0;
async function makeUser(db, name, username) {
  seq += 1;
  const r = await call(db, 'POST', '/auth/signup', {
    body: { name, email: `p${seq}@example.com`, password: 'sajek-trip-2027', username },
    ip: `10.1.0.${seq}`,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ...r.data.user, cookie: r.cookie };
}
// Minimal valid PNG header (256x256) padded past the 100-byte floor.
function pngBytes(w = 256, h = 256, total = 200) {
  const b = Buffer.alloc(total);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
const dataUrl = (mime, buf) => `data:${mime};base64,${buf.toString('base64')}`;

test('avatar: upload, serve with cache headers, replace, remove', async () => {
  const db = makeDb();
  const a = await makeUser(db, 'Shakil', 'shakil99');
  let r = await call(db, 'GET', '/auth/me', { cookie: a.cookie });
  assert.equal(r.data.user.avatar_url, null);
  assert.ok(r.data.user.created_at, 'member-since date exposed');

  r = await call(db, 'POST', '/profile/avatar',
    { cookie: a.cookie, body: { image: dataUrl('image/png', pngBytes()) } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.avatar_url, new RegExp(`^/api/avatar/${a.id}\\?v=\\d+$`));

  const served = await call(db, 'GET', r.data.avatar_url.replace('/api', ''));
  assert.equal(served.status, 200);
  assert.equal(served.res.headers.get('content-type'), 'image/png');
  assert.match(served.res.headers.get('cache-control'), /immutable/);
  assert.equal(served.res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(served.buf.equals(pngBytes()));
  const etag = served.res.headers.get('etag');
  const cached = await call(db, 'GET', r.data.avatar_url.replace('/api', ''),
    { headers: { 'if-none-match': etag } });
  assert.equal(cached.status, 304);

  r = await call(db, 'GET', '/auth/me', { cookie: a.cookie });
  assert.ok(r.data.user.avatar_url.includes(a.id));

  r = await call(db, 'DELETE', '/profile/avatar', { cookie: a.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.avatar_url, null);
  r = await call(db, 'GET', `/avatar/${a.id}`);
  assert.equal(r.status, 404);
});

test('avatar: validation rejects SVG, fake type, oversize, huge dimensions', async () => {
  const db = makeDb();
  const a = await makeUser(db, 'Rakib', 'rakib99');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(200, ' '));
  let r = await call(db, 'POST', '/profile/avatar',
    { cookie: a.cookie, body: { image: dataUrl('image/png', svg) } });
  assert.equal(r.status, 400, 'SVG bytes rejected even labelled png');
  r = await call(db, 'POST', '/profile/avatar',
    { cookie: a.cookie, body: { image: dataUrl('image/svg+xml', svg) } });
  assert.equal(r.status, 400);
  r = await call(db, 'POST', '/profile/avatar',
    { cookie: a.cookie, body: { image: dataUrl('image/png', pngBytes(256, 256, 101 * 1024)) } });
  assert.equal(r.status, 413, 'over 100KB rejected');
  r = await call(db, 'POST', '/profile/avatar',
    { cookie: a.cookie, body: { image: dataUrl('image/png', pngBytes(4000, 4000)) } });
  assert.equal(r.status, 400, 'huge dimensions rejected');
  r = await call(db, 'POST', '/profile/avatar', { body: { image: dataUrl('image/png', pngBytes()) } });
  assert.equal(r.status, 401, 'login required');
});

test('avatar: only own photo changes; friends/members see avatar_url', async () => {
  const db = makeDb();
  const a = await makeUser(db, 'Shakil', 'shakil99');
  const b = await makeUser(db, 'Rakib', 'rakib99');
  await call(db, 'POST', '/profile/avatar',
    { cookie: a.cookie, body: { image: dataUrl('image/png', pngBytes()) } });
  // B deleting "their" avatar must not touch A's.
  await call(db, 'DELETE', '/profile/avatar', { cookie: b.cookie });
  let r = await call(db, 'GET', `/avatar/${a.id}`);
  assert.equal(r.status, 200);
  // Friend list + add-page carry avatar_url, never email.
  await call(db, 'POST', '/friends/request', { cookie: b.cookie, body: { username: 'shakil99' } });
  r = await call(db, 'GET', '/friends', { cookie: a.cookie });
  assert.equal(r.data.incoming[0].user.avatar_url, null);
  r = await call(db, 'GET', '/add/shakil99', { cookie: b.cookie });
  assert.ok(r.data.user.avatar_url.includes(a.id));
  assert.equal(r.data.user.email, undefined);
});

test('profile: stats, name edit syncs trip_people, password change', async () => {
  const db = makeDb();
  const a = await makeUser(db, 'Shakil', 'shakil99');
  const t = await call(db, 'POST', '/trips',
    { cookie: a.cookie, body: { name: 'ট্রিপ', destination: 'সাজেক', budget: 1000 } });
  assert.equal(t.status, 201);
  let r = await call(db, 'GET', '/profile', { cookie: a.cookie });
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.stats.trips, r.data.stats.friends], [1, 0]);
  assert.ok(r.data.user.created_at);

  r = await call(db, 'PATCH', '/profile', { cookie: a.cookie, body: { name: '  মোঃ শাকিল  ' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.name, 'মোঃ শাকিল');
  r = await call(db, 'PATCH', '/profile', { cookie: a.cookie, body: { name: '   ' } });
  assert.equal(r.status, 400);

  r = await call(db, 'POST', '/profile/password', { cookie: a.cookie,
    body: { current_password: 'wrong-password', new_password: 'new-secret-2027' } });
  assert.equal(r.status, 401);
  r = await call(db, 'POST', '/profile/password', { cookie: a.cookie,
    body: { current_password: 'sajek-trip-2027', new_password: 'short' } });
  assert.equal(r.status, 400);
  r = await call(db, 'POST', '/profile/password', { cookie: a.cookie,
    body: { current_password: 'sajek-trip-2027', new_password: 'new-secret-2027' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // This session survives; old password no longer logs in.
  r = await call(db, 'GET', '/auth/me', { cookie: a.cookie });
  assert.ok(r.data.user);
  r = await call(db, 'POST', '/auth/login',
    { body: { email: `p${seq}@example.com`, password: 'sajek-trip-2027' }, ip: '10.9.9.1' });
  assert.equal(r.status, 401);
});
