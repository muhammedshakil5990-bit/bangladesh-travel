-- Bangladesh Travel Guide + Trip Tracker schema (Cloudflare D1 / SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- pbkdf2$iterations$salt_b64$hash_b64
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- SHA-256 of the cookie token (raw token never stored)
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  destination TEXT NOT NULL DEFAULT '',
  start_date TEXT,                      -- YYYY-MM-DD
  return_date TEXT,
  budget INTEGER NOT NULL DEFAULT 0,    -- total budget, BDT
  notes TEXT NOT NULL DEFAULT '',
  cover_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_trips_user ON trips(user_id);

CREATE TABLE IF NOT EXISTS trip_people (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  date TEXT NOT NULL,                   -- YYYY-MM-DD
  amount INTEGER NOT NULL,              -- BDT, > 0
  category TEXT NOT NULL DEFAULT 'অন্যান্য',
  description TEXT NOT NULL DEFAULT '',
  paid_by TEXT NOT NULL DEFAULT '',     -- person name, or 'সবাই' for shared
  method TEXT NOT NULL DEFAULT 'cash',  -- cash | bkash | bank | card
  bkash_trxid TEXT,                     -- Transaction ID only. NEVER store PIN/password.
  bkash_number TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_expenses_trip ON expenses(trip_id, date);

CREATE TABLE IF NOT EXISTS plan_items (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  day_label TEXT NOT NULL,              -- 'First Day' | 'Second Day' | ... | 'Return Journey'
  day_index INTEGER NOT NULL DEFAULT 1, -- 1..n, 999 = return journey
  time_text TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS trip_places (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  day_label TEXT                        -- NULL = আইডিয়া list (not assigned yet)
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'অন্যান্য', -- জাহাজ | হোটেল | বাস | ট্রেন | অন্যান্য
  provider TEXT NOT NULL DEFAULT '',
  date TEXT,
  status TEXT NOT NULL DEFAULT 'বুক হয়নি', -- বুক হয়নি | অগ্রিম দেওয়া | পুরো পেমেন্ট
  total INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  booking_ref TEXT NOT NULL DEFAULT '',
  seat_room TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS checklist_items (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settlements (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  from_name TEXT NOT NULL,
  to_name TEXT NOT NULL,
  amount INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
