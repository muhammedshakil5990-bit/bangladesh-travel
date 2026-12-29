-- ONE-TIME ledger seed for the live travel-db (Batch B, 2026-12-29).
--
-- Why: migrations 0001-0008 were applied to the live database before
-- wrangler's migration ledger existed (D1 Console paste + the old
-- runtime self-heal). Wrangler tracks applied migrations in a table
-- named d1_migrations; without this seed, the first
--   wrangler d1 migrations apply travel-db --remote
-- would try to re-run 0001-0008 and fail on duplicate columns.
--
-- What this does: creates ONLY the ledger table and records
-- 0001-0008 as already applied. It does not touch users, trips, or
-- any other table. Safe to re-run (INSERT OR IGNORE).
--
-- HOW TO RUN (once): Cloudflare dashboard -> Storage & Databases ->
-- D1 -> travel-db -> Console tab -> paste this whole file -> Execute.
-- After that, new migrations are applied with:
--   npm run db:migrate:remote
-- and only genuinely new migration files will run.

CREATE TABLE IF NOT EXISTS d1_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

INSERT OR IGNORE INTO d1_migrations (name) VALUES
  ('0001_init.sql'),
  ('0002_google_auth.sql'),
  ('0003_friends.sql'),
  ('0004_infra.sql'),
  ('0005_tombstone_creator.sql'),
  ('0006_profile_avatar.sql'),
  ('0007_person_identity.sql'),
  ('0008_site_flags.sql'),
  ('0009_trip_chat.sql');
