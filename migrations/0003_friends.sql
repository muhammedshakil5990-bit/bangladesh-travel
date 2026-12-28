-- Friend + Shared Trip (username friend code, friendships, trip members,
-- invites, invite links, notifications).
--
-- NOTE: the API auto-creates all of this on first use (ensureSocialTables in
-- functions/api/[[route]].js), exactly like the rate-limit tables in 0002.
-- Running this file manually is NOT required; it is the schema of record.
-- If you do run it in the D1 Console, run it once — the ALTER TABLE lines
-- fail with "duplicate column name" if the API already applied them, which
-- simply means everything is already in place. All changes are additive.

ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN username_changed_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username
  ON users(username) WHERE username IS NOT NULL;

ALTER TABLE expenses ADD COLUMN paid_by_user_id TEXT;
ALTER TABLE expenses ADD COLUMN added_by_user_id TEXT;
ALTER TABLE settlements ADD COLUMN created_by_user_id TEXT;
ALTER TABLE trip_people ADD COLUMN user_id TEXT;
ALTER TABLE trip_people ADD COLUMN left_at TEXT;

CREATE TABLE IF NOT EXISTS friendships (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending|accepted|declined|blocked
  blocked_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_friendships_pair
  ON friendships(min(requester_id, addressee_id), max(requester_id, addressee_id));
CREATE INDEX IF NOT EXISTS idx_friendships_addressee ON friendships(addressee_id, status);
CREATE INDEX IF NOT EXISTS idx_friendships_requester ON friendships(requester_id, status);

CREATE TABLE IF NOT EXISTS trip_members (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member', -- owner|member
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (trip_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_trip_members_user ON trip_members(user_id);

CREATE TABLE IF NOT EXISTS trip_invites (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending|accepted|declined
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  UNIQUE(trip_id, invitee_id)
);
CREATE INDEX IF NOT EXISTS idx_trip_invites_invitee ON trip_invites(invitee_id, status);

CREATE TABLE IF NOT EXISTS trip_invite_links (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, -- SHA-256 of the link token, never raw
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,        -- 7 days from creation
  max_joins INTEGER NOT NULL DEFAULT 10,
  join_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invite_links_trip ON trip_invite_links(trip_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, -- friend_request|trip_invite|trip_deleted (only these)
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  trip_id TEXT REFERENCES trips(id) ON DELETE CASCADE,
  ref_id TEXT,
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user
  ON notifications(user_id, is_read, created_at);

-- Backfill: existing trips' owners become owner members.
INSERT OR IGNORE INTO trip_members (trip_id, user_id, role)
  SELECT id, user_id, 'owner' FROM trips;
