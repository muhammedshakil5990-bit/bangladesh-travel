'use strict';
/* Friend + Shared Trip API tests. D1 mocked on node:sqlite (real SQL).
   Covers username rules, friendship flows, notification scope, trip
   permission matrix + cross-user isolation, shared expenses/settle data,
   invite links (expiry/revoke/cap), account-deletion handover. */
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

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  applyMigrations(sqlite);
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
}

const ORIGIN = 'https://bangladesh-travel.pages.dev';
async function call(db, method, routePath, opts = {}) {
  const headers = { 'cf-connecting-ip': opts.ip || '1.2.3.4' };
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
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ignore */ }
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const session = setCookies.find((c) => c.startsWith('session='));
  return {
    status: res.status, data,
    cookie: session ? session.split(';')[0] : opts.cookie,
  };
}
let seq = 0;
async function makeUser(db, name, username) {
  seq += 1;
  const email = `user${seq}@example.com`;
  const r = await call(db, 'POST', '/auth/signup', {
    body: { name, email, password: 'sajek-trip-2027', username },
    ip: `10.0.0.${seq}`,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ...r.data.user, email, cookie: r.cookie };
}
async function befriend(db, a, b) {
  const req = await call(db, 'POST', '/friends/request',
    { cookie: a.cookie, body: { username: b.username } });
  assert.equal(req.status, 201, JSON.stringify(req.data));
  const list = await call(db, 'GET', '/friends', { cookie: b.cookie });
  const incoming = list.data.incoming[0];
  assert.ok(incoming, 'incoming request visible');
  const acc = await call(db, 'POST', `/friends/${incoming.friendship_id}/accept`,
    { cookie: b.cookie, body: {} });
  assert.equal(acc.status, 200);
  return incoming.friendship_id;
}
async function makeTrip(db, owner, extra = {}) {
  const r = await call(db, 'POST', '/trips', {
    cookie: owner.cookie,
    body: { name: 'সেন্টমার্টিন ট্রিপ', destination: 'সেন্টমার্টিন', budget: 30000, ...extra },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.trip;
}


async function sharedTrip(db) {
  const owner = await makeUser(db, 'Shakil', 'shakil_chat');
  const member = await makeUser(db, 'Rakib', 'rakib_chat');
  const outsider = await makeUser(db, 'Jalil', 'jalil_chat');
  await befriend(db, owner, member);
  const trip = await makeTrip(db, owner);
  const inv = await call(db, 'POST', `/trips/${trip.id}/invites`,
    { cookie: owner.cookie, body: { user_ids: [member.id] } });
  assert.equal(inv.status, 201, JSON.stringify(inv.data));
  const notifs = await call(db, 'GET', '/notifications', { cookie: member.cookie });
  const inviteNotif = notifs.data.notifications.find((n) => n.type === 'trip_invite');
  const acc = await call(db, 'POST', `/invites/${inviteNotif.ref_id}/accept`,
    { cookie: member.cookie, body: {} });
  assert.equal(acc.status, 200, JSON.stringify(acc.data));
  return { owner, member, outsider, trip };
}

test('trip chat: member-only, send/read/unread, idempotent client_id', async () => {
  const db = makeDb();
  const { owner, member, outsider, trip } = await sharedTrip(db);
  // Outsider: same 404 as missing trip, read + write.
  assert.equal((await call(db, 'GET', `/trips/${trip.id}/messages`,
    { cookie: outsider.cookie })).status, 404);
  assert.equal((await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: outsider.cookie, body: { body: 'হাই' } })).status, 404);
  // No login: 401.
  assert.equal((await call(db, 'GET', `/trips/${trip.id}/messages`)).status, 401);
  const sent = await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'ট্রেন কয়টায়?', client_id: 'client_abc123' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  assert.equal(sent.data.message.mine, true);
  const dup = await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'ট্রেন কয়টায়?', client_id: 'client_abc123' } });
  assert.equal(dup.data.duplicate, true);
  assert.equal(dup.data.message.id, sent.data.message.id);
  // Member sees it, unread badge on trip detail + list.
  const list = await call(db, 'GET', `/trips/${trip.id}/messages`,
    { cookie: member.cookie });
  assert.equal(list.data.messages.length, 1);
  assert.equal(list.data.messages[0].sender_name, 'Shakil');
  assert.equal(list.data.messages[0].mine, false);
  const detail = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(detail.data.chat_unread, 1);
  const trips = await call(db, 'GET', '/trips', { cookie: member.cookie });
  assert.equal(trips.data.trips[0].chat_unread, 1);
  assert.match(trips.data.trips[0].last_message, /ট্রেন কয়টায়/);
  // Own message does not raise own unread; read clears member's.
  const ownDetail = await call(db, 'GET', `/trips/${trip.id}`, { cookie: owner.cookie });
  assert.equal(ownDetail.data.chat_unread, 0);
  await call(db, 'POST', `/trips/${trip.id}/messages/read`,
    { cookie: member.cookie, body: {} });
  const after = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(after.data.chat_unread, 0);
  // Validation.
  assert.equal((await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: '   ' } })).status, 400);
  assert.equal((await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'x'.repeat(2001) } })).status, 400);
});

test('trip chat: own edit/delete only, owner cannot delete others, pagination', async () => {
  const db = makeDb();
  const { owner, member, trip } = await sharedTrip(db);
  const m1 = (await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: member.cookie, body: { body: 'আমি যাচ্ছি' } })).data.message;
  // Owner cannot edit/delete member's message (user decision).
  assert.equal((await call(db, 'DELETE', `/trips/${trip.id}/messages/${m1.id}`,
    { cookie: owner.cookie })).status, 403);
  assert.equal((await call(db, 'PATCH', `/trips/${trip.id}/messages/${m1.id}`,
    { cookie: owner.cookie, body: { body: 'বদল' } })).status, 403);
  const edited = await call(db, 'PATCH', `/trips/${trip.id}/messages/${m1.id}`,
    { cookie: member.cookie, body: { body: 'আমি অবশ্যই যাচ্ছি' } });
  assert.equal(edited.status, 200);
  assert.ok(edited.data.message.edited_at);
  const deleted = await call(db, 'DELETE', `/trips/${trip.id}/messages/${m1.id}`,
    { cookie: member.cookie });
  assert.equal(deleted.data.message.deleted, true);
  assert.equal(deleted.data.message.body, null);
  // Pagination: 3 more, before-cursor walks back.
  for (const t of ['এক', 'দুই', 'তিন'])
    await call(db, 'POST', `/trips/${trip.id}/messages`,
      { cookie: owner.cookie, body: { body: t } });
  const page = await call(db, 'GET', `/trips/${trip.id}/messages?limit=2`,
    { cookie: owner.cookie });
  assert.equal(page.data.messages.length, 2);
  assert.equal(page.data.has_more, true);
  const older = await call(db, 'GET',
    `/trips/${trip.id}/messages?before=${page.data.messages[0].id}`,
    { cookie: owner.cookie });
  assert.ok(older.data.messages.length >= 1);
  const after = await call(db, 'GET',
    `/trips/${trip.id}/messages?after=${page.data.messages[0].id}`,
    { cookie: owner.cookie });
  assert.equal(after.data.messages.length, 1);
});

test('trip chat: opt-in notification hourly cap, default off', async () => {
  const db = makeDb();
  const { owner, member, trip } = await sharedTrip(db);
  await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'প্রথম' } });
  let notifs = await call(db, 'GET', '/notifications', { cookie: member.cookie });
  assert.equal(notifs.data.notifications.filter((n) => n.type === 'message').length, 0);
  const on = await call(db, 'PATCH', '/profile/message-notify',
    { cookie: member.cookie, body: { enabled: true } });
  assert.equal(on.data.message_notify, true);
  const profile = await call(db, 'GET', '/profile', { cookie: member.cookie });
  assert.equal(profile.data.user.message_notify, true);
  await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'দ্বিতীয়' } });
  await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'তৃতীয়' } });
  notifs = await call(db, 'GET', '/notifications', { cookie: member.cookie });
  assert.equal(notifs.data.notifications.filter((n) => n.type === 'message').length, 1);
});

test('trip chat: trip delete removes chat; account delete anonymises', async () => {
  const db = makeDb();
  const { owner, member, trip } = await sharedTrip(db);
  await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: member.cookie, body: { body: 'থাকবে' } });
  const del = await call(db, 'DELETE', '/auth/account',
    { cookie: member.cookie, body: { password: 'sajek-trip-2027' } });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  const list = await call(db, 'GET', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie });
  assert.equal(list.data.messages[0].sender_name, 'মুছে ফেলা account');
  assert.equal(list.data.messages[0].body, 'থাকবে');
  await call(db, 'DELETE', `/trips/${trip.id}`, { cookie: owner.cookie });
  assert.equal(db._sqlite.prepare(
    'SELECT COUNT(*) AS n FROM trip_messages').get().n, 0);
});

test('trip chat sync: edits/deletes/read ticks refresh, outsider 404, no cross-trip leak', async () => {
  const db = makeDb();
  const { owner, member, outsider, trip } = await sharedTrip(db);
  const sync = (cookie, body) =>
    call(db, 'POST', `/trips/${trip.id}/messages/sync`, { cookie, body });
  // Outsider: same 404 as a missing trip, even with valid-looking ids.
  assert.equal((await sync(outsider.cookie, { ids: [], after: null })).status, 404);
  assert.equal((await call(db, 'POST', `/trips/${trip.id}/messages/sync`,
    { body: { ids: [] } })).status, 401);
  // Validation: ids must be an array of at most 200 strings; after a
  // string id or null.
  assert.equal((await sync(owner.cookie, { ids: 'x' })).status, 400);
  assert.equal((await sync(owner.cookie, { ids: [123] })).status, 400);
  assert.equal((await sync(owner.cookie,
    { ids: Array.from({ length: 201 }, (_, i) => `id-${i}`) })).status, 400);
  assert.equal((await sync(owner.cookie, { ids: [], after: 123 })).status, 400);
  // Empty sync is a valid poll (nothing loaded yet).
  const empty = await sync(owner.cookie, { ids: [], after: null });
  assert.equal(empty.status, 200, JSON.stringify(empty.data));
  assert.deepEqual(empty.data.messages, []);
  assert.equal(empty.data.has_more, false);
  assert.equal(empty.data.my_last_read_at, 0);

  const m1 = (await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'আগের লেখা' } })).data.message;
  const m2 = (await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: member.cookie, body: { body: 'এটা মুছবো' } })).data.message;
  // Pin created_at so the after-cursor order is deterministic
  // (same-millisecond sends tie-break on random uuid ids).
  db._sqlite.prepare('UPDATE trip_messages SET created_at = ? WHERE id = ?')
    .run(Date.now() - 2000, m1.id);
  db._sqlite.prepare('UPDATE trip_messages SET created_at = ? WHERE id = ?')
    .run(Date.now() - 1000, m2.id);
  // A message in a different trip must never leak through ids/after.
  const otherTrip = await makeTrip(db, owner, { name: 'অন্য ট্রিপ' });
  const secret = (await call(db, 'POST', `/trips/${otherTrip.id}/messages`,
    { cookie: owner.cookie, body: { body: 'অন্য ট্রিপের গোপন কথা' } })).data.message;

  // Read tick: unread before member marks read, read_count 1 after.
  let res = await sync(owner.cookie, { ids: [m1.id], after: null });
  assert.equal(res.data.messages[0].read_count, 0);
  await call(db, 'POST', `/trips/${trip.id}/messages/read`,
    { cookie: member.cookie, body: {} });
  // Edit + delete after the client loaded them; then a brand-new
  // message arrives beyond the client's cursor (m2).
  await call(db, 'PATCH', `/trips/${trip.id}/messages/${m1.id}`,
    { cookie: owner.cookie, body: { body: 'বদলানো লেখা' } });
  await call(db, 'DELETE', `/trips/${trip.id}/messages/${m2.id}`,
    { cookie: member.cookie });
  const m3 = (await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: member.cookie, body: { body: 'নতুন message' } })).data.message;

  res = await sync(owner.cookie,
    { ids: [m1.id, m2.id, secret.id, 'no-such-id', m1.id], after: m2.id });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.messages.map((m) => m.id), [m1.id, m2.id, m3.id],
    'edited + tombstone + after-cursor new, deduped, oldest first, no leak');
  const [edited, tombstone, fresh] = res.data.messages;
  assert.equal(edited.body, 'বদলানো লেখা');
  assert.ok(edited.edited_at);
  assert.equal(edited.read_count, 1, 'read tick refreshed by sync');
  assert.equal(tombstone.deleted, true);
  assert.equal(tombstone.body, null);
  assert.equal(fresh.body, 'নতুন message');
  assert.equal(typeof res.data.my_last_read_at, 'number');
  // after cursor from another trip: 404, same as GET ?after=.
  assert.equal((await sync(owner.cookie, { ids: [], after: secret.id })).status, 404);

  // Inbox preview: latest message deleted -> sender + deleted context,
  // never the deleted body.
  const m4 = (await call(db, 'POST', `/trips/${trip.id}/messages`,
    { cookie: member.cookie, body: { body: 'গোপন মুছে ফেলবো' } })).data.message;
  await call(db, 'DELETE', `/trips/${trip.id}/messages/${m4.id}`,
    { cookie: member.cookie });
  const trips = await call(db, 'GET', '/trips', { cookie: owner.cookie });
  const row = trips.data.trips.find((t) => t.id === trip.id);
  assert.equal(row.last_message, 'Rakib: মোছা message');
  assert.ok(!row.last_message.includes('গোপন'));
});

test('header chat entry + inbox + full-screen chat wiring', () => {
  const app = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public/css/styles.css'), 'utf8');
  const index = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.match(app, /href="#\/chats"/);
  assert.match(app, /id="chatBadge"/);
  assert.match(app, /async function renderChats\(\)/);
  assert.match(app, /async function renderChatFull\(id\)/);
  assert.match(app, /chat-unread-sep/);
  assert.match(app, /chat-ticks/);
  assert.match(index, /id="menuChats"/);
  assert.match(css, /body\.no-footer \.footer\{display:none\}/);
  assert.match(css, /\.tabs\{position:fixed/);
  assert.match(css, /body\.chat-fullscreen \.footer/);
  const about = fs.readFileSync(path.join(ROOT, 'public/about.html'), 'utf8');
  assert.match(about, /header-icons\.js\?v=/);
});
