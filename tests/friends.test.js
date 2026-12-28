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
const MIGRATION_1 = fs.readFileSync(path.join(ROOT, 'migrations/0001_init.sql'), 'utf8');
const MIGRATION_2 = fs.readFileSync(path.join(ROOT, 'migrations/0002_google_auth.sql'), 'utf8');

let onRequest;
test.before(async () => {
  ({ onRequest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/[[route]].js')).href));
});

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec(MIGRATION_1);
  sqlite.exec(MIGRATION_2);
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
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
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

test('username: validation, reserved, uniqueness, check, claim + cooldown', async () => {
  const db = makeDb();
  for (const bad of ['ab', '1abc', 'a b', 'Admin', 'support', 'a__b', 'x'.repeat(21)]) {
    const r = await call(db, 'GET', `/username/check?u=${encodeURIComponent(bad)}`);
    assert.equal(r.data.available, false, bad);
  }
  let r = await call(db, 'GET', '/username/check?u=@Shakil99');
  assert.deepEqual([r.data.username, r.data.available], ['shakil99', true]);

  const a = await makeUser(db, 'Shakil', 'shakil99');
  r = await call(db, 'GET', '/username/check?u=shakil99');
  assert.equal(r.data.available, false);
  const dup = await call(db, 'POST', '/auth/signup', {
    body: { name: 'Other', email: 'other@example.com', password: 'sajek-trip-2027', username: 'shakil99' },
    ip: '10.9.9.9',
  });
  assert.equal(dup.status, 409);

  // Existing user without username claims one; changing again hits cooldown.
  const b = await makeUser(db, 'Rakib');
  assert.equal(b.username, null);
  r = await call(db, 'PATCH', '/profile/username',
    { cookie: b.cookie, body: { username: '@rakib_travel' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.username, 'rakib_travel');
  r = await call(db, 'PATCH', '/profile/username',
    { cookie: b.cookie, body: { username: 'rakib2' } });
  assert.equal(r.status, 429);
  // Same username again is a no-op, not a cooldown error.
  r = await call(db, 'PATCH', '/profile/username',
    { cookie: b.cookie, body: { username: 'rakib_travel' } });
  assert.equal(r.status, 200);
  // me carries username
  r = await call(db, 'GET', '/auth/me', { cookie: a.cookie });
  assert.equal(r.data.user.username, 'shakil99');
});

test('friendship: request/accept/decline/block/remove, privacy, limits', async () => {
  const db = makeDb();
  const a = await makeUser(db, 'Asha', 'asha_t');
  const b = await makeUser(db, 'Babul', 'babul_t');
  const c = await makeUser(db, 'Chitra', 'chitra_t');

  // Self + unknown
  let r = await call(db, 'POST', '/friends/request',
    { cookie: a.cookie, body: { username: 'asha_t' } });
  assert.equal(r.status, 400);
  r = await call(db, 'POST', '/friends/request',
    { cookie: a.cookie, body: { username: 'nobody_here' } });
  assert.equal(r.status, 404);

  // Public add lookup: name+username only, no email anywhere.
  r = await call(db, 'GET', '/add/@babul_t');
  assert.equal(r.status, 200);
  assert.equal(r.data.user.name, 'Babul');
  assert.ok(!JSON.stringify(r.data).includes('@example.com'));

  await befriend(db, a, b);
  r = await call(db, 'GET', '/friends', { cookie: a.cookie });
  assert.equal(r.data.friends.length, 1);
  assert.ok(!JSON.stringify(r.data).includes('@example.com'), 'email never exposed');
  // Duplicate request to a friend
  r = await call(db, 'POST', '/friends/request',
    { cookie: a.cookie, body: { username: 'babul_t' } });
  assert.equal(r.status, 409);
  // Notification went to b (friend_request only)
  r = await call(db, 'GET', '/notifications', { cookie: b.cookie });
  assert.equal(r.data.notifications.length, 1);
  assert.equal(r.data.notifications[0].type, 'friend_request');
  assert.equal(r.data.unread, 0, 'accept marked it read');

  // Decline + 7-day cooldown
  r = await call(db, 'POST', '/friends/request',
    { cookie: c.cookie, body: { username: 'asha_t' } });
  assert.equal(r.status, 201);
  const incoming = (await call(db, 'GET', '/friends', { cookie: a.cookie })).data.incoming[0];
  r = await call(db, 'POST', `/friends/${incoming.friendship_id}/decline`,
    { cookie: a.cookie, body: {} });
  assert.equal(r.status, 200);
  r = await call(db, 'POST', '/friends/request',
    { cookie: c.cookie, body: { username: 'asha_t' } });
  assert.equal(r.status, 429, 'decline cooldown');

  // Block: lookup + request look like "not found"; unblock restores.
  const fid = (await call(db, 'GET', '/friends', { cookie: a.cookie })).data.friends[0].friendship_id;
  r = await call(db, 'POST', `/friends/${fid}/block`, { cookie: a.cookie, body: {} });
  assert.equal(r.status, 200);
  r = await call(db, 'GET', '/add/@asha_t', { cookie: b.cookie });
  assert.equal(r.status, 404, 'blocked lookup is invisible');
  r = await call(db, 'POST', '/friends/request',
    { cookie: b.cookie, body: { username: 'asha_t' } });
  assert.equal(r.status, 404);
  r = await call(db, 'GET', '/friends', { cookie: b.cookie });
  assert.equal(r.data.friends.length + r.data.blocked.length, 0, 'blocked side sees nothing');
  r = await call(db, 'POST', `/friends/${fid}/unblock`, { cookie: b.cookie, body: {} });
  assert.equal(r.status, 404, 'only blocker can unblock');
  r = await call(db, 'POST', `/friends/${fid}/unblock`, { cookie: a.cookie, body: {} });
  assert.equal(r.status, 200);

  // Remove friend
  await befriend(db, a, b);
  const fid2 = (await call(db, 'GET', '/friends', { cookie: a.cookie })).data.friends[0].friendship_id;
  r = await call(db, 'DELETE', `/friends/${fid2}`, { cookie: b.cookie });
  assert.equal(r.status, 200);
  r = await call(db, 'GET', '/friends', { cookie: a.cookie });
  assert.equal(r.data.friends.length, 0);

  // Pending cap: 20
  const spammer = await makeUser(db, 'Spam', 'spammer_t');
  for (let i = 0; i < 20; i++) {
    const u = await makeUser(db, 'Target' + i, 'target_' + i);
    const rr = await call(db, 'POST', '/friends/request',
      { cookie: spammer.cookie, body: { username: u.username } });
    assert.equal(rr.status, 201, 'request ' + i);
  }
  const extra = await makeUser(db, 'Extra', 'extra_t');
  r = await call(db, 'POST', '/friends/request',
    { cookie: spammer.cookie, body: { username: extra.username } });
  assert.equal(r.status, 400, 'pending cap');
});

test('shared trip: invite/join, permission matrix, isolation, expenses', async () => {
  const db = makeDb();
  const owner = await makeUser(db, 'Owner', 'owner_t');
  const member = await makeUser(db, 'Member', 'member_t');
  const stranger = await makeUser(db, 'Stranger', 'stranger_t');
  await befriend(db, owner, member);
  const trip = await makeTrip(db, owner, { people: ['Guest Mama'] });

  // Non-member isolation: every trip endpoint 404s for a stranger.
  for (const [method, p, body] of [
    ['GET', `/trips/${trip.id}`],
    ['PATCH', `/trips/${trip.id}`, { name: 'x' }],
    ['DELETE', `/trips/${trip.id}`],
    ['POST', `/trips/${trip.id}/expenses`, { amount: 100, date: '2027-01-10' }],
    ['GET', `/trips/${trip.id}/members`],
    ['POST', `/trips/${trip.id}/invites`, { user_ids: [stranger.id] }],
  ]) {
    const r = await call(db, method, p, { cookie: stranger.cookie, body });
    assert.equal(r.status, 404, `${method} ${p}`);
  }
  // Cannot invite a non-friend.
  let r = await call(db, 'POST', `/trips/${trip.id}/invites`,
    { cookie: owner.cookie, body: { user_ids: [stranger.id] } });
  assert.deepEqual(r.data.invited, []);
  // Member cannot invite (not yet member -> 404; after join -> 403).
  r = await call(db, 'POST', `/trips/${trip.id}/invites`,
    { cookie: owner.cookie, body: { user_ids: [member.id] } });
  assert.deepEqual(r.data.invited, [member.id]);
  // Duplicate invite skipped.
  r = await call(db, 'POST', `/trips/${trip.id}/invites`,
    { cookie: owner.cookie, body: { user_ids: [member.id] } });
  assert.deepEqual(r.data.invited, []);

  // Invite notification; decline then re-invite then accept.
  r = await call(db, 'GET', '/notifications', { cookie: member.cookie });
  const inviteNote = r.data.notifications.find((n) => n.type === 'trip_invite');
  assert.ok(inviteNote && inviteNote.ref_id);
  r = await call(db, 'POST', `/invites/${inviteNote.ref_id}/decline`,
    { cookie: member.cookie, body: {} });
  assert.equal(r.status, 200);
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(r.status, 404, 'declined = still no access');
  await call(db, 'POST', `/trips/${trip.id}/invites`,
    { cookie: owner.cookie, body: { user_ids: [member.id] } });
  r = await call(db, 'POST', `/invites/${inviteNote.ref_id}/accept`,
    { cookie: member.cookie, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.data.trip_id, trip.id);

  // Trip appears in member list with role; owner sees member + people rows.
  r = await call(db, 'GET', '/trips', { cookie: member.cookie });
  assert.equal(r.data.trips.length, 1);
  assert.equal(r.data.trips[0].my_role, 'member');
  assert.equal(r.data.trips[0].owner_name, 'Owner');
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(r.data.trip.my_role, 'member');
  assert.equal(r.data.members.length, 2);
  const peopleNames = r.data.people.map((p) => p.name).sort();
  assert.deepEqual(peopleNames, ['Guest Mama', 'Member', 'Owner']);
  const memberPerson = r.data.people.find((p) => p.user_id === member.id);
  const ownerPerson = r.data.people.find((p) => p.user_id === owner.id);
  const guestPerson = r.data.people.find((p) => p.name === 'Guest Mama');

  // Member permissions: budget/booking/invite/delete/member-remove denied.
  for (const [method, p, body] of [
    ['PATCH', `/trips/${trip.id}`, { budget: 1 }],
    ['POST', `/trips/${trip.id}/bookings`, { kind: 'হোটেল' }],
    ['POST', `/trips/${trip.id}/invites`, { user_ids: [stranger.id] }],
    ['POST', `/trips/${trip.id}/invite-link`, {}],
    ['DELETE', `/trips/${trip.id}`],
    ['DELETE', `/trips/${trip.id}/members/${owner.id}`],
  ]) {
    const rr = await call(db, method, p, { cookie: member.cookie, body });
    assert.equal(rr.status, 403, `${method} ${p} -> ${rr.status}`);
  }
  // Member can: notes, plan, checklist, guest person, expense.
  r = await call(db, 'PATCH', `/trips/${trip.id}`,
    { cookie: member.cookie, body: { notes: 'member note' } });
  assert.equal(r.status, 200);
  r = await call(db, 'POST', `/trips/${trip.id}/plan`,
    { cookie: member.cookie, body: { title: 'সকালে নাস্তা' } });
  assert.equal(r.status, 201);
  r = await call(db, 'POST', `/trips/${trip.id}/people`,
    { cookie: member.cookie, body: { name: 'আরেক অতিথি' } });
  assert.equal(r.status, 201);

  // Shared expenses with attribution.
  r = await call(db, 'POST', `/trips/${trip.id}/expenses`, {
    cookie: member.cookie,
    body: { amount: 900, date: '2027-01-10', category: 'খাবার', paid_by: `id:${memberPerson.id}` },
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.item.added_by_user_id, member.id);
  assert.equal(r.data.item.paid_by_user_id, member.id);
  const memberExpense = r.data.item.id;
  r = await call(db, 'POST', `/trips/${trip.id}/expenses`, {
    cookie: owner.cookie,
    body: { amount: 600, date: '2027-01-10', paid_by: `id:${guestPerson.id}` },
  });
  const ownerExpense = r.data.item.id;
  assert.equal(r.data.item.paid_by_user_id, null, 'guest payer has no account');
  // Member edits own, not owner's; owner edits any.
  r = await call(db, 'PATCH', `/trips/${trip.id}/expenses/${memberExpense}`,
    { cookie: member.cookie, body: { amount: 1000 } });
  assert.equal(r.status, 200);
  r = await call(db, 'PATCH', `/trips/${trip.id}/expenses/${ownerExpense}`,
    { cookie: member.cookie, body: { amount: 1 } });
  assert.equal(r.status, 403);
  r = await call(db, 'DELETE', `/trips/${trip.id}/expenses/${ownerExpense}`,
    { cookie: member.cookie });
  assert.equal(r.status, 403);
  // Booking: owner adds, member views but cannot edit/delete.
  r = await call(db, 'POST', `/trips/${trip.id}/bookings`,
    { cookie: owner.cookie, body: { kind: 'জাহাজ', provider: 'Baro Aulia', total: 3600 } });
  assert.equal(r.status, 201);
  const bookingId = r.data.item.id;
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(r.data.bookings.length, 1, 'member can view booking');
  r = await call(db, 'PATCH', `/trips/${trip.id}/bookings/${bookingId}`,
    { cookie: member.cookie, body: { paid: 3600 } });
  assert.equal(r.status, 403);
  // Linked person row cannot be deleted as a guest.
  r = await call(db, 'DELETE', `/trips/${trip.id}/people/${memberPerson.id}`,
    { cookie: owner.cookie });
  assert.equal(r.status, 400);
  void ownerPerson;

  // No expense/plan notifications (user decision).
  r = await call(db, 'GET', '/notifications', { cookie: owner.cookie });
  assert.ok(r.data.notifications.every((n) =>
    ['friend_request', 'trip_invite', 'trip_deleted'].includes(n.type)));

  // Member leaves: access gone, expenses + person row remain for settle.
  r = await call(db, 'POST', `/trips/${trip.id}/leave`, { cookie: member.cookie, body: {} });
  assert.equal(r.status, 200);
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(r.status, 404);
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: owner.cookie });
  assert.equal(r.data.expenses.length, 2, 'expenses survive leaving');
  const leftPerson = r.data.people.find((p) => p.user_id === member.id);
  assert.ok(leftPerson && leftPerson.left_at, 'person marked left');
  // Owner cannot leave own trip.
  r = await call(db, 'POST', `/trips/${trip.id}/leave`, { cookie: owner.cookie, body: {} });
  assert.equal(r.status, 400);
});

test('invite link: preview hides budget, join auto-friends, expiry/revoke/cap', async () => {
  const db = makeDb();
  const owner = await makeUser(db, 'Owner', 'link_owner');
  const guest = await makeUser(db, 'Guest', 'link_guest');
  const trip = await makeTrip(db, owner);
  let r = await call(db, 'POST', `/trips/${trip.id}/invite-link`,
    { cookie: owner.cookie, body: {} });
  assert.equal(r.status, 201);
  const token = r.data.url.split('/join/')[1];
  assert.ok(token);
  // Public preview: no budget, no expenses.
  r = await call(db, 'GET', `/join/${token}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.trip.name, 'সেন্টমার্টিন ট্রিপ');
  assert.ok(!('budget' in r.data.trip));
  assert.equal(r.data.owner.username, 'link_owner');
  // Join requires login.
  r = await call(db, 'POST', `/join/${token}`, { body: {} });
  assert.equal(r.status, 401);
  r = await call(db, 'POST', `/join/${token}`, { cookie: guest.cookie, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.data.trip_id, trip.id);
  // Auto-friend with owner + member access.
  r = await call(db, 'GET', '/friends', { cookie: guest.cookie });
  assert.equal(r.data.friends.length, 1);
  assert.equal(r.data.friends[0].user.username, 'link_owner');
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: guest.cookie });
  assert.equal(r.status, 200);
  // Re-join is idempotent and does not consume another slot.
  r = await call(db, 'POST', `/join/${token}`, { cookie: guest.cookie, body: {} });
  assert.equal(r.data.already_member, true);

  // Cap: max_joins=1 link dies after one join.
  const trip2 = await makeTrip(db, owner, { name: 'দ্বিতীয় ট্রিপ' });
  r = await call(db, 'POST', `/trips/${trip2.id}/invite-link`,
    { cookie: owner.cookie, body: { max_joins: 1 } });
  const token2 = r.data.url.split('/join/')[1];
  const g2 = await makeUser(db, 'G2', 'guest_two');
  const g3 = await makeUser(db, 'G3', 'guest_three');
  assert.equal((await call(db, 'POST', `/join/${token2}`, { cookie: g2.cookie, body: {} })).status, 200);
  assert.equal((await call(db, 'POST', `/join/${token2}`, { cookie: g3.cookie, body: {} })).status, 404);
  assert.equal((await call(db, 'GET', `/join/${token2}`)).status, 404);

  // Revoke + expiry (simulate expiry in DB).
  r = await call(db, 'POST', `/trips/${trip2.id}/invite-link`,
    { cookie: owner.cookie, body: {} });
  const linkId = r.data.id;
  const token3 = r.data.url.split('/join/')[1];
  r = await call(db, 'DELETE', `/trips/${trip2.id}/invite-link/${linkId}`,
    { cookie: owner.cookie });
  assert.equal(r.status, 200);
  assert.equal((await call(db, 'GET', `/join/${token3}`)).status, 404);
  r = await call(db, 'POST', `/trips/${trip2.id}/invite-link`,
    { cookie: owner.cookie, body: {} });
  const token4 = r.data.url.split('/join/')[1];
  db._sqlite.prepare(
    "UPDATE trip_invite_links SET expires_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal((await call(db, 'GET', `/join/${token4}`)).status, 404, 'expired link');
});

test('owner delete notifies members; account deletion hands over shared trip', async () => {
  const db = makeDb();
  const owner = await makeUser(db, 'Owner', 'del_owner');
  const member = await makeUser(db, 'Member', 'del_member');
  await befriend(db, owner, member);
  const trip = await makeTrip(db, owner);
  await call(db, 'POST', `/trips/${trip.id}/invites`,
    { cookie: owner.cookie, body: { user_ids: [member.id] } });
  const note = (await call(db, 'GET', '/notifications', { cookie: member.cookie }))
    .data.notifications.find((n) => n.type === 'trip_invite');
  await call(db, 'POST', `/invites/${note.ref_id}/accept`, { cookie: member.cookie, body: {} });

  // Account deletion: member becomes owner, trip + history survive.
  let r = await call(db, 'DELETE', '/auth/account',
    { cookie: owner.cookie, body: { password: 'sajek-trip-2027' } });
  assert.equal(r.status, 200);
  r = await call(db, 'GET', `/trips/${trip.id}`, { cookie: member.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.trip.my_role, 'owner');
  assert.equal(r.data.trip.user_id, member.id);

  // Owner deletes shared trip -> member notified (trip_deleted).
  const owner2 = await makeUser(db, 'Owner2', 'del_owner2');
  const member2 = await makeUser(db, 'Member2', 'del_member2');
  await befriend(db, owner2, member2);
  const trip2 = await makeTrip(db, owner2);
  await call(db, 'POST', `/trips/${trip2.id}/invites`,
    { cookie: owner2.cookie, body: { user_ids: [member2.id] } });
  const note2 = (await call(db, 'GET', '/notifications', { cookie: member2.cookie }))
    .data.notifications.find((n) => n.type === 'trip_invite');
  await call(db, 'POST', `/invites/${note2.ref_id}/accept`, { cookie: member2.cookie, body: {} });
  r = await call(db, 'DELETE', `/trips/${trip2.id}`, { cookie: owner2.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.notified, 1);
  r = await call(db, 'GET', '/notifications', { cookie: member2.cookie });
  assert.ok(r.data.notifications.some((n) => n.type === 'trip_deleted'));
  r = await call(db, 'GET', `/trips/${trip2.id}`, { cookie: member2.cookie });
  assert.equal(r.status, 404);
});

test('notifications: unread count + mark read; only request/invite types', async () => {
  const db = makeDb();
  const a = await makeUser(db, 'A', 'note_a');
  const b = await makeUser(db, 'B', 'note_b');
  await call(db, 'POST', '/friends/request', { cookie: a.cookie, body: { username: 'note_b' } });
  let r = await call(db, 'GET', '/notifications', { cookie: b.cookie });
  assert.equal(r.data.unread, 1);
  r = await call(db, 'POST', '/notifications/read', { cookie: b.cookie, body: {} });
  assert.equal(r.data.unread, 0);
  r = await call(db, 'GET', '/notifications', { cookie: b.cookie });
  assert.equal(r.data.unread, 0);
  assert.equal(r.data.notifications.length, 1, 'item stays after reading');
  // Unauthenticated
  r = await call(db, 'GET', '/notifications');
  assert.equal(r.status, 401);
  r = await call(db, 'GET', '/friends');
  assert.equal(r.status, 401);
});
