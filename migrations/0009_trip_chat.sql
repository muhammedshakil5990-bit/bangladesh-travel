-- Trip group chat (Phase 1 messaging, 2026-12-29).
-- Text only. Member-only enforced in API. sender_id has no FK so
-- account deletion can anonymise messages instead of deleting history.
ALTER TABLE users ADD COLUMN message_notify INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS trip_messages (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  sender_id TEXT,
  sender_name TEXT NOT NULL,
  body TEXT,
  client_id TEXT,
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER,
  UNIQUE(trip_id, sender_id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_trip_messages_trip
  ON trip_messages(trip_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_trip_messages_sender
  ON trip_messages(sender_id, created_at);

CREATE TABLE IF NOT EXISTS trip_message_reads (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (trip_id, user_id)
);
