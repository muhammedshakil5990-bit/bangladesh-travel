-- Profile picture (avatar). Additive only. Batch B: applied by
-- wrangler and recorded in the d1_migrations ledger; the API
-- creates NO schema at runtime.
-- One small square image per user (client crops to 256px, server caps
-- at 100KB and verifies magic bytes; SVG is never accepted).
CREATE TABLE IF NOT EXISTS user_avatars (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);
