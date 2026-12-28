'use strict';
/* Migration test: 0002_google_auth.sql applied on top of a 0001 database
   that already has a user, session, trip and expense. Existing data must
   survive untouched (additive-only migration). Run: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const sql = (name) => fs.readFileSync(path.join(ROOT, 'migrations', name), 'utf8');

function seededDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(sql('0001_init.sql'));
  db.prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)')
    .run('u1', 'Shakil', 'shakil@example.com', 'pbkdf2$100000$c2FsdA==$aGFzaA==');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run('tokenhash', 'u1', '2027-01-01T00:00:00.000Z');
  db.prepare(`INSERT INTO trips (id, user_id, name, destination, budget)
              VALUES (?, ?, ?, ?, ?)`)
    .run('t1', 'u1', 'Saint Martin', 'সেন্টমার্টিন', 24000);
  db.prepare(`INSERT INTO expenses (id, trip_id, date, amount, category, method, bkash_number)
              VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run('e1', 't1', '2027-01-10', 1200, 'টিকিট', 'bkash', '01700000000');
  return db;
}

test('0002 preserves existing users/sessions/trips/expenses', () => {
  const db = seededDb();
  db.exec(sql('0002_google_auth.sql'));

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get('u1');
  assert.equal(user.email, 'shakil@example.com');
  assert.equal(user.password_hash, 'pbkdf2$100000$c2FsdA==$aGFzaA==');
  assert.equal(user.google_id, null);
  assert.equal(Number(user.email_verified), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM trips').get().n, 1);
  const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get('e1');
  assert.equal(Number(expense.amount), 1200);
  // Old bkash_number value stays in the (now unused) column, harmless.
  assert.equal(expense.bkash_number, '01700000000');

  // New tables exist and are usable.
  db.prepare('INSERT INTO auth_attempts (id, bucket, created_at) VALUES (?, ?, ?)')
    .run('a1', 'deadbeef', 123);
  db.prepare(`INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
              VALUES (?, ?, ?, ?)`)
    .run('r1', 'u1', 'abc', '2027-01-01T00:00:00.000Z');
});

test('0002: Google-only user insert works, google_id is unique', () => {
  const db = seededDb();
  db.exec(sql('0002_google_auth.sql'));
  const insert = db.prepare(
    `INSERT INTO users (id, name, email, password_hash, google_id, email_verified)
     VALUES (?, ?, ?, 'google-only', ?, 1)`);
  insert.run('u2', 'G', 'g@example.com', 'google-sub-1');
  assert.throws(
    () => insert.run('u3', 'G2', 'g2@example.com', 'google-sub-1'),
    /UNIQUE constraint failed/);
  // Multiple password-only users with NULL google_id are fine.
  db.prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)')
    .run('u4', 'P', 'p@example.com', 'pbkdf2$210000$c2FsdA==$aGFzaA==');
});

test('0002 is run-once: a second run fails on duplicate column (documented)', () => {
  const db = seededDb();
  db.exec(sql('0002_google_auth.sql'));
  assert.throws(() => db.exec(sql('0002_google_auth.sql')), /duplicate column name/);
  // Data is still intact after the failed re-run.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
});
