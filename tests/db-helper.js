'use strict';
/* Shared test DB setup (Batch B): the API no longer creates schema at
   runtime, so tests must build the database the same way production
   does — apply every migration file in order, then record them in
   wrangler's d1_migrations ledger (scripts/seed-migration-ledger.sql
   is the one-time seed for the pre-ledger live database). */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const MIGRATION_FILES = fs.readdirSync(path.join(ROOT, 'migrations'))
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort();
const LEDGER_SEED = fs.readFileSync(
  path.join(ROOT, 'scripts/seed-migration-ledger.sql'), 'utf8');

/* Apply migrations 1..count (default: all). ledger=true also seeds
   d1_migrations exactly like the one-time live step / wrangler apply.
   ledger=false simulates the current live DB before that step:
   complete schema, no ledger yet. */
function applyMigrations(sqlite, { count = MIGRATION_FILES.length, ledger = true } = {}) {
  for (const f of MIGRATION_FILES.slice(0, count))
    sqlite.exec(fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8'));
  if (ledger) sqlite.exec(LEDGER_SEED);
}

module.exports = { applyMigrations, MIGRATION_FILES, LEDGER_SEED, ROOT };
