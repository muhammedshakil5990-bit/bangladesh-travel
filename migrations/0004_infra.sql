-- Audit-2 infrastructure: AI answer cache + POST idempotency keys.
--
-- HOW TO RUN (live DB): Cloudflare dashboard -> Storage & Databases -> D1
-- -> travel-db -> Console tab -> paste this whole file -> Execute.
-- SAFE TO RE-RUN: every statement is CREATE ... IF NOT EXISTS, nothing is
-- altered or dropped, existing users/trips/friends are untouched.
--
-- Fresh database setup order: 0001_init.sql -> 0002_google_auth.sql ->
-- 0003_friends.sql -> 0004_infra.sql (0002/0003 contain ALTER TABLE lines
-- and are run-once; this file is not).
--
-- Note: the API also self-heals missing tables at runtime (schema probe,
-- once per isolate — see ensureSchema in functions/api/[[route]].js), so
-- deploying before running this file does not break anything; running it
-- is still the documented, preferred path.

-- ছুটি AI shared answer cache (6-hour TTL enforced in code). Only
-- standalone questions with no personal data are ever stored here.
CREATE TABLE IF NOT EXISTS ai_cache (
  cache_key TEXT PRIMARY KEY,          -- SHA-256 of question + spot context
  answer TEXT NOT NULL,
  spots_json TEXT NOT NULL,
  created_at INTEGER NOT NULL          -- epoch milliseconds
);

-- POST idempotency: one row per (user, scope, client Idempotency-Key).
-- status 0 = claimed/in-progress; >0 = completed and response_json is
-- replayed verbatim on a retry with the same key. Rows are purged after
-- 7 days by the API. Invite-link responses are never stored here (they
-- contain a raw token; only its hash may live in the database).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,                 -- e.g. 'POST /trips'
  idem_key TEXT NOT NULL,              -- client-generated UUID
  status INTEGER NOT NULL DEFAULT 0,
  response_json TEXT,
  created_at INTEGER NOT NULL,         -- epoch milliseconds
  PRIMARY KEY (user_id, scope, idem_key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_created
  ON idempotency_keys(created_at);

-- Rate-limit / reset / friend tables, repeated as IF NOT EXISTS so this
-- file also repairs a database where 0002/0003 table creation was skipped
-- (their ALTER TABLE columns still need those files on a fresh DB).
CREATE TABLE IF NOT EXISTS auth_attempts (
  id TEXT PRIMARY KEY,
  bucket TEXT NOT NULL,                -- SHA-256 of e.g. "login:<email>:<ip>"
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_bucket
  ON auth_attempts(bucket, created_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reset_tokens_user
  ON password_reset_tokens(user_id);

CREATE TABLE IF NOT EXISTS friendships (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  blocked_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_friendships_pair
  ON friendships(min(requester_id, addressee_id), max(requester_id, addressee_id));
CREATE INDEX IF NOT EXISTS idx_friendships_addressee
  ON friendships(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_requester
  ON friendships(requester_id, status);

CREATE TABLE IF NOT EXISTS trip_members (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (trip_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_trip_members_user
  ON trip_members(user_id);

CREATE TABLE IF NOT EXISTS trip_invites (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  UNIQUE(trip_id, invitee_id)
);
CREATE INDEX IF NOT EXISTS idx_trip_invites_invitee
  ON trip_invites(invitee_id, status);

CREATE TABLE IF NOT EXISTS trip_invite_links (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  max_joins INTEGER NOT NULL DEFAULT 10,
  join_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invite_links_trip
  ON trip_invite_links(trip_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  trip_id TEXT REFERENCES trips(id) ON DELETE CASCADE,
  ref_id TEXT,
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON notifications(user_id, is_read, created_at);
