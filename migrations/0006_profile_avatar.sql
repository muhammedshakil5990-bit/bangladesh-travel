-- Profile picture (avatar). Additive only; the API also auto-creates
-- this table on first probe, so running this by hand is optional.
-- One small square image per user (client crops to 256px, server caps
-- at 100KB and verifies magic bytes; SVG is never accepted).
CREATE TABLE IF NOT EXISTS user_avatars (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
