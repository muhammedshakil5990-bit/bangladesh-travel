-- Maintenance mode flag (2026-12-29).
--
-- One tiny key/value table so maintenance can be toggled instantly
-- (POST /api/admin/maintenance) without a redeploy — Pages env vars
-- only take effect on a new deployment, which defeats the purpose.
-- The middleware tolerates this table being absent (maintenance
-- simply off), so code and migration can land in either order; run
-- this before first use:
--   npm run db:migrate:remote
-- or paste into the D1 Console, then record it in the ledger:
--   INSERT OR IGNORE INTO d1_migrations (name)
--     VALUES ('0008_site_flags.sql');

CREATE TABLE IF NOT EXISTS site_flags (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0
);
