-- Batch 3 (audit H1/H2): Google login, rate limiting, password reset.
--
-- HOW TO RUN: Cloudflare dashboard -> Storage & Databases -> D1 -> travel-db
-- -> Console tab -> paste this whole file -> Execute. Run it ONCE: the two
-- ALTER TABLE ... ADD COLUMN lines fail with "duplicate column name" on a
-- second run, which simply means it was already applied.
--
-- ADDITIVE ONLY, on purpose: no table rebuild, no DROP. Existing users,
-- sessions and trips are untouched. password_hash therefore stays NOT NULL;
-- Google-only accounts store the unusable marker 'google-only' there (it can
-- never verify as a password) until/unless they set a password via reset.
-- A rebuild to make it nullable was rejected: DROP TABLE users with foreign
-- keys enforced would cascade-delete sessions/trips in D1.
--
-- The two new tables are ALSO auto-created by the API code
-- (CREATE TABLE IF NOT EXISTS), so rate limiting + password reset work even
-- before this file is run. Only Google login needs this migration.

-- Google account link. NULL for password-only accounts.
ALTER TABLE users ADD COLUMN google_id TEXT;
-- 1 only when email ownership is proven: Google (email_verified) or a
-- password-reset link. Guards Google linking against pre-hijacking: an
-- unverified password account is never auto-linked by email.
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id
  ON users(google_id) WHERE google_id IS NOT NULL;

-- Rate limiting buckets (bucket is a SHA-256 of e.g. "login:<email>:<ip>",
-- so emails/IPs are not stored in plain text). Rows older than 2 days are
-- purged opportunistically by the API.
CREATE TABLE IF NOT EXISTS auth_attempts (
  id TEXT PRIMARY KEY,
  bucket TEXT NOT NULL,
  created_at INTEGER NOT NULL           -- epoch milliseconds
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_bucket
  ON auth_attempts(bucket, created_at);

-- Password reset tokens: only the SHA-256 of the emailed token is stored,
-- 1-hour expiry, single use (used_at).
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

-- Audit Low: child tables were missing trip_id indexes (expenses had one),
-- and expired-session purge needs an expiry index.
CREATE INDEX IF NOT EXISTS idx_trip_people_trip ON trip_people(trip_id);
CREATE INDEX IF NOT EXISTS idx_plan_items_trip ON plan_items(trip_id);
CREATE INDEX IF NOT EXISTS idx_trip_places_trip ON trip_places(trip_id);
CREATE INDEX IF NOT EXISTS idx_bookings_trip ON bookings(trip_id);
CREATE INDEX IF NOT EXISTS idx_checklist_trip ON checklist_items(trip_id);
CREATE INDEX IF NOT EXISTS idx_settlements_trip ON settlements(trip_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
