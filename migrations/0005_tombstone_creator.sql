-- Audit-2 batch 3: username tombstones + plan/places/checklist creator.
--
-- HOW TO RUN (live DB): Cloudflare dashboard -> Storage & Databases -> D1
-- -> travel-db -> Console tab -> paste this whole file -> Execute.
-- RUN ONCE: the ALTER TABLE lines fail with "duplicate column" on a
-- second run (harmless; nothing is changed by the failed re-run).
--
-- Note: the API also self-heals these at runtime (schema probe, once per
-- isolate — see ensureSchema in functions/api/[[route]].js), so deploying
-- before running this file does not break anything; running it is still
-- the documented, preferred path.

-- Released usernames (changed or account deleted) stay reserved for
-- 180 days so an impostor cannot immediately re-register a shared
-- @friend-link. former_user_id lets the original owner reclaim their
-- own old username after a change; it is NULL after account deletion.
CREATE TABLE IF NOT EXISTS username_tombstones (
  username TEXT PRIMARY KEY,
  former_user_id TEXT,
  expires_at INTEGER NOT NULL  -- epoch milliseconds
);

-- Who added a plan/places/checklist item, so only the creator (or the
-- trip owner) can delete it. Legacy rows stay NULL = owner-deletable.
ALTER TABLE plan_items ADD COLUMN created_by_user_id TEXT;
ALTER TABLE trip_places ADD COLUMN created_by_user_id TEXT;
ALTER TABLE checklist_items ADD COLUMN created_by_user_id TEXT;
