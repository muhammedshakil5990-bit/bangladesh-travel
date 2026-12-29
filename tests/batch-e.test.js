'use strict';
/* Batch E: transactions + person-ID identity.
   - multi-write flows commit in ONE batch: a mid-flow failure rolls
     everything back (trip create, join-link slot, password reset)
   - idempotency: body-hash binding, CAS stale reclaim, replay before
     caps, errors never degrade to "no dedupe"
   - identity: paid_by_person_id / from/to_person_id FKs, migration
     backfill only when unambiguous, same-name people stay distinct,
     legacy settle-up totals identical before/after migration 0007 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');
const L = require('../public/js/logic.js');

const ROOT = path.join(__dirname, '..');
const { applyMigrations, MIGRATION_FILES } = require('./db-helper.js');

let onRequest;
test.before(async () => {
  ({ onRequest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/[[route]].js')).href));
});

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  applyMigrations(sqlite);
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
async function call(db, method, routePath, opts = {}) {
  const headers = { 'cf-connecting-ip': '1.2.3.4', ...(opts.headers || {}) };
  let body;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.idemKey) headers['idempotency-key'] = opts.idemKey;
  const request = new Request(`${ORIGIN}/api${routePath}`, { method, headers, body });
  const res = await onRequest({
    request, env: { DB: db, ...(opts.env || {}) },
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
const signup = (db, email, name = 'Shakil', username) => call(db, 'POST', '/auth/signup', {
  body: { name, email, password: 'sajek-trip-2027', ...(username ? { username } : {}) },
});
async function userWithTrip(db, email = 'a@example.com') {
  const s = await signup(db, email, 'Shakil', 'shakil_e');
  const t = await call(db, 'POST', '/trips', {
    cookie: s.cookie,
    body: { name: 'Saint Martin', destination: 'সেন্টমার্টিন', budget: 24000,
      people: ['Shakil', 'Rakib', 'Jalil'] },
  });
  assert.equal(t.status, 201);
  const detail = await call(db, 'GET', `/trips/${t.data.trip.id}`, { cookie: s.cookie });
  return { cookie: s.cookie, trip: t.data.trip, people: detail.data.people };
}
const count = (db, sql, ...p) => db._sqlite.prepare(sql).get(...p).n;

/* ---------- migration backfill + legacy totals ---------- */

test('migration 0007: backfill only unambiguous, settle totals identical', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  applyMigrations(sqlite, { count: 6, ledger: false });
  sqlite.exec(`
    INSERT INTO users (id, name, email, password_hash) VALUES
      ('u1','Shakil','s@example.com','x'), ('u2','Rakib','r@example.com','x');
    INSERT INTO trips (id, user_id, name, budget) VALUES ('t1','u1','Trip', 30000);
    INSERT INTO trip_people (id, trip_id, name, user_id) VALUES
      ('p1','t1','Shakil','u1'), ('p2','t1','Rakib','u2'),
      ('p3','t1','Jalil',NULL), ('p4','t1','Jalil',NULL);
    INSERT INTO expenses (id, trip_id, date, amount, paid_by, paid_by_user_id) VALUES
      ('e1','t1','2027-01-10', 3000, 'id:p1', 'u1'),
      ('e2','t1','2027-01-10', 1500, 'Rakib', NULL),
      ('e3','t1','2027-01-10', 900, 'Jalil', NULL),
      ('e4','t1','2027-01-10', 600, 'সবাই', NULL),
      ('e5','t1','2027-01-10', 300, 'id:gone', NULL),
      ('e6','t1','2027-01-10', 1200, 'Shakil', 'u1');
    INSERT INTO settlements (id, trip_id, from_name, to_name, amount, done) VALUES
      ('s1','t1','id:p2','id:p1', 500, 1),
      ('s2','t1','Jalil','Shakil', 200, 1);
  `);
  const people = sqlite.prepare('SELECT * FROM trip_people').all();
  const before = L.settleCalc(people,
    sqlite.prepare('SELECT * FROM expenses').all(),
    sqlite.prepare('SELECT * FROM settlements').all());

  sqlite.exec(fs.readFileSync(
    path.join(ROOT, 'migrations/0007_person_identity.sql'), 'utf8'));

  const expenses = sqlite.prepare('SELECT * FROM expenses ORDER BY id').all();
  assert.equal(expenses[0].paid_by_person_id, 'p1'); // id: ref
  assert.equal(expenses[1].paid_by_person_id, 'p2'); // unique name
  assert.equal(expenses[2].paid_by_person_id, null); // duplicate name: preserved
  assert.equal(expenses[3].paid_by_person_id, null); // shared
  assert.equal(expenses[4].paid_by_person_id, null); // deleted person
  assert.equal(expenses[5].paid_by_person_id, 'p1'); // account payer
  const settlements = sqlite.prepare('SELECT * FROM settlements ORDER BY id').all();
  assert.equal(settlements[0].from_person_id, 'p2');
  assert.equal(settlements[0].to_person_id, 'p1');
  assert.equal(settlements[1].from_person_id, null); // ambiguous Jalil
  assert.equal(settlements[1].to_person_id, 'p1');

  const after = L.settleCalc(people, expenses, settlements);
  assert.equal(after.total, before.total);
  assert.deepEqual(after.rows.map((r) => [r.id, r.paid, r.balance]),
    before.rows.map((r) => [r.id, r.paid, r.balance]));
  assert.deepEqual(after.transfers, before.transfers);
});

/* ---------- atomicity: mid-flow failure rolls back ---------- */

test('trip create failure mid-batch leaves no trip/people, retry succeeds once', async () => {
  const db = makeDb();
  const s = await signup(db, 'atomic@example.com');
  db._sqlite.exec(`CREATE TRIGGER fail_member BEFORE INSERT ON trip_members
    BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const body = { name: 'Atomic', destination: 'সাজেক', budget: 10000,
    people: ['Shakil', 'Rakib'] };
  const r1 = await call(db, 'POST', '/trips',
    { cookie: s.cookie, body, idemKey: 'atomic-trip-1' });
  assert.equal(r1.status, 500);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM trips'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM trip_people'), 0);
  db._sqlite.exec('DROP TRIGGER fail_member');
  // Claim was released on failure: same key + same body now succeeds.
  const r2 = await call(db, 'POST', '/trips',
    { cookie: s.cookie, body, idemKey: 'atomic-trip-1' });
  assert.equal(r2.status, 201);
  const r3 = await call(db, 'POST', '/trips',
    { cookie: s.cookie, body, idemKey: 'atomic-trip-1' });
  assert.equal(r3.status, 201);
  assert.equal(r3.data.trip.id, r2.data.trip.id); // replay, not duplicate
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM trips'), 1);
});

test('join-link failure rolls back slot, membership and person row', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const link = await call(db, 'POST', `/trips/${trip.id}/invite-link`,
    { cookie, body: {} });
  assert.equal(link.status, 201);
  const token = link.data.url.split('/join/')[1];
  const guest = await signup(db, 'guest@example.com', 'Guest', 'guest_e');
  db._sqlite.exec(`CREATE TRIGGER fail_friend BEFORE INSERT ON friendships
    BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const r1 = await call(db, 'POST', `/join/${token}`,
    { cookie: guest.cookie, body: {} });
  assert.equal(r1.status, 500);
  assert.equal(count(db,
    'SELECT join_count AS n FROM trip_invite_links WHERE trip_id = ?', trip.id), 0);
  assert.equal(count(db,
    'SELECT COUNT(*) AS n FROM trip_members WHERE trip_id = ? AND role = \'member\'',
    trip.id), 0);
  assert.equal(count(db,
    'SELECT COUNT(*) AS n FROM trip_people WHERE trip_id = ? AND name = \'Guest\'',
    trip.id), 0);
  db._sqlite.exec('DROP TRIGGER fail_friend');
  const r2 = await call(db, 'POST', `/join/${token}`,
    { cookie: guest.cookie, body: {} });
  assert.equal(r2.status, 200);
  assert.equal(count(db,
    'SELECT join_count AS n FROM trip_invite_links WHERE trip_id = ?', trip.id), 1);
  // Double join does not burn a second slot.
  const r3 = await call(db, 'POST', `/join/${token}`,
    { cookie: guest.cookie, body: {} });
  assert.equal(r3.data.already_member, true);
  assert.equal(count(db,
    'SELECT join_count AS n FROM trip_invite_links WHERE trip_id = ?', trip.id), 1);
});

test('password reset failure leaves token unused and password unchanged', async () => {
  const db = makeDb();
  await signup(db, 'reset@example.com');
  const cryptoHash = async (v) => [...new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  db._sqlite.prepare(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
     SELECT 'rt1', id, ?, ? FROM users WHERE email = 'reset@example.com'`)
    .run(await cryptoHash('raw-token-1'),
      new Date(Date.now() + 3600e3).toISOString());
  const before = db._sqlite.prepare(
    "SELECT password_hash FROM users WHERE email = 'reset@example.com'").get();
  db._sqlite.exec(`CREATE TRIGGER fail_sessions BEFORE DELETE ON sessions
    BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const r1 = await call(db, 'POST', '/auth/reset',
    { body: { token: 'raw-token-1', password: 'new-password-99' } });
  assert.equal(r1.status, 500);
  assert.equal(db._sqlite.prepare(
    'SELECT used_at FROM password_reset_tokens WHERE id = ?').get('rt1').used_at, null);
  assert.equal(db._sqlite.prepare(
    "SELECT password_hash FROM users WHERE email = 'reset@example.com'")
    .get().password_hash, before.password_hash);
  db._sqlite.exec('DROP TRIGGER fail_sessions');
  const r2 = await call(db, 'POST', '/auth/reset',
    { body: { token: 'raw-token-1', password: 'new-password-99' } });
  assert.equal(r2.status, 200);
  // Twin reuse of the same link is refused, password stays the new one.
  const r3 = await call(db, 'POST', '/auth/reset',
    { body: { token: 'raw-token-1', password: 'other-password-1' } });
  assert.equal(r3.status, 400);
});

/* ---------- idempotency integrity ---------- */

test('same key + different body is 409, never a replay of the old response', async () => {
  const db = makeDb();
  const { cookie, trip, people } = await userWithTrip(db);
  const body = { amount: 500, date: '2027-01-10', category: 'খাবার',
    paid_by_person_id: people[0].id, method: 'cash' };
  const r1 = await call(db, 'POST', `/trips/${trip.id}/expenses`,
    { cookie, body, idemKey: 'expense-key-1' });
  assert.equal(r1.status, 201);
  assert.equal(r1.data.item.paid_by_person_id, people[0].id);
  const r2 = await call(db, 'POST', `/trips/${trip.id}/expenses`,
    { cookie, body, idemKey: 'expense-key-1' });
  assert.equal(r2.status, 201);
  assert.equal(r2.data.item.id, r1.data.item.id);
  const r3 = await call(db, 'POST', `/trips/${trip.id}/expenses`,
    { cookie, body: { ...body, amount: 999 }, idemKey: 'expense-key-1' });
  assert.equal(r3.status, 409);
  assert.equal(r3.data.code, 'idempotency-key-reused');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM expenses'), 1);
});

test('replay wins over the collection cap; stale claim CAS has one winner', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  const r1 = await call(db, 'POST', `/trips/${trip.id}/people`,
    { cookie, body: { name: 'Extra' }, idemKey: 'person-key-1' });
  assert.equal(r1.status, 201);
  // Fill to the cap behind its back; the retry must still replay.
  for (let i = 0; i < 60; i++)
    db._sqlite.prepare('INSERT INTO trip_people (id, trip_id, name) VALUES (?, ?, ?)')
      .run(`fill-${i}`, trip.id, `Fill ${i}`);
  const r2 = await call(db, 'POST', `/trips/${trip.id}/people`,
    { cookie, body: { name: 'Extra' }, idemKey: 'person-key-1' });
  assert.equal(r2.status, 201);
  assert.equal(r2.data.item.id, r1.data.item.id);

  // Stale claim: first reclaimer wins, twin gets in-progress.
  const userId = db._sqlite.prepare(
    "SELECT id FROM users WHERE email = 'a@example.com'").get().id;
  const bodyHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('{"name":"Stale"}')))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  db._sqlite.prepare(
    `INSERT INTO idempotency_keys
       (user_id, scope, idem_key, status, created_at, body_hash, claim_token)
     VALUES (?, ?, 'stale-key-1', 0, ?, ?, 'old-token')`)
    .run(userId, `POST /trips/${trip.id}/people`, Date.now() - 120e3, bodyHash);
  // Cap is full, so use a fresh trip for the reclaim itself.
  const t2 = await call(db, 'POST', '/trips',
    { cookie, body: { name: 'Second', destination: 'কক্সবাজার', budget: 1 } });
  db._sqlite.prepare(
    `INSERT INTO idempotency_keys
       (user_id, scope, idem_key, status, created_at, body_hash, claim_token)
     VALUES (?, ?, 'stale-key-2', 0, ?, ?, 'old-token')`)
    .run(userId, `POST /trips/${t2.data.trip.id}/people`,
      Date.now() - 120e3, bodyHash);
  const [a, b] = await Promise.all([
    call(db, 'POST', `/trips/${t2.data.trip.id}/people`,
      { cookie, body: { name: 'Stale' }, idemKey: 'stale-key-2' }),
    call(db, 'POST', `/trips/${t2.data.trip.id}/people`,
      { cookie, body: { name: 'Stale' }, idemKey: 'stale-key-2' }),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.ok(statuses[0] === 201 && (statuses[1] === 201 || statuses[1] === 409),
    `statuses ${statuses}`);
  assert.equal(count(db,
    "SELECT COUNT(*) AS n FROM trip_people WHERE trip_id = ? AND name = 'Stale'",
    t2.data.trip.id), 1);
});

/* ---------- same-name identity ---------- */

test('same-name people: expense credits the right person, ambiguous name refused', async () => {
  const db = makeDb();
  const { cookie, trip, people } = await userWithTrip(db);
  const dup = await call(db, 'POST', `/trips/${trip.id}/people`,
    { cookie, body: { name: 'Shakil' } });
  assert.equal(dup.status, 201);
  const secondShakil = dup.data.item;
  const r = await call(db, 'POST', `/trips/${trip.id}/expenses`, {
    cookie, idemKey: 'same-name-1',
    body: { amount: 900, date: '2027-01-10', category: 'খাবার',
      paid_by_person_id: secondShakil.id, method: 'cash' },
  });
  assert.equal(r.status, 201);
  const detail = await call(db, 'GET', `/trips/${trip.id}`, { cookie });
  const settle = L.settleCalc(detail.data.people, detail.data.expenses,
    detail.data.settlements);
  assert.equal(settle.rows.find((row) => row.id === secondShakil.id).paid, 900);
  assert.equal(settle.rows.find((row) => row.id === people[0].id).paid, 0);
  // Legacy plain-name input with two Shakils must not guess.
  const ambiguous = await call(db, 'POST', `/trips/${trip.id}/expenses`, {
    cookie, idemKey: 'same-name-2',
    body: { amount: 100, date: '2027-01-10', category: 'খাবার',
      paid_by: 'Shakil', method: 'cash' },
  });
  assert.equal(ambiguous.status, 400);
});

test('joining member never adopts a same-name guest row', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db); // guest 'Shakil' exists
  const link = await call(db, 'POST', `/trips/${trip.id}/invite-link`,
    { cookie, body: {} });
  const token = link.data.url.split('/join/')[1];
  const namesake = await signup(db, 'namesake@example.com', 'Shakil', 'shakil_two');
  const joined = await call(db, 'POST', `/join/${token}`,
    { cookie: namesake.cookie, body: {} });
  assert.equal(joined.status, 200);
  const rows = db._sqlite.prepare(
    "SELECT * FROM trip_people WHERE trip_id = ? AND name = 'Shakil'").all(trip.id);
  // Guest 'Shakil' + owner's linked 'Shakil' + namesake's own row:
  // the guest row was adopted by nobody.
  assert.equal(rows.length, 3);
  assert.equal(rows.filter((row) => row.user_id).length, 2);
  assert.equal(rows.filter((row) => !row.user_id).length, 1);
});

test('signup username race maps to 409, not 500', async () => {
  const db = makeDb();
  await signup(db, 'first@example.com', 'First', 'taken_name');
  const r = await signup(db, 'second@example.com', 'Second', 'taken_name');
  assert.equal(r.status, 409);
});

test('trip detail reports totals/truncated and unresolved legacy identity', async () => {
  const db = makeDb();
  const { cookie, trip } = await userWithTrip(db);
  db._sqlite.prepare(
    `INSERT INTO expenses (id, trip_id, date, amount, paid_by)
     VALUES ('legacy1', ?, '2027-01-10', 700, 'Ghost')`).run(trip.id);
  const detail = await call(db, 'GET', `/trips/${trip.id}`, { cookie });
  assert.equal(detail.data.totals.expenses, 1);
  assert.equal(detail.data.truncated.expenses, false);
  assert.equal(detail.data.expenses[0].paid_by_unresolved, true);
  assert.equal(detail.data.expenses[0].paid_by_name, null);
});

test('migration files list includes 0007 last', () => {
  assert.equal(MIGRATION_FILES[MIGRATION_FILES.length - 1],
    '0007_person_identity.sql');
});
