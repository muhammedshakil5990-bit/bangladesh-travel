-- Batch E: person-ID identity + idempotency claim integrity.
--
-- Root cause removed: "who paid / who owes whom" was stored as display
-- text (paid_by / from_name / to_name: '', 'সবাই', 'id:<person-id>' or a
-- plain name), so identity depended on names staying unique and current.
-- Now expenses/settlements carry a real FK to trip_people; the text
-- columns stay only as a legacy/display mirror for old clients and for
-- rows whose payer cannot be identified unambiguously.
--
-- Backfill rule (never force-attribute): a row is linked only when the
-- legacy value identifies exactly one person in the same trip —
-- 'id:<person-id>' that still exists, a paid_by_user_id matching one
-- linked person row, or a plain name matching exactly one person.
-- Shared ('সবাই'/blank), deleted-person and duplicate-name rows stay
-- NULL and are labelled unresolved in the UI; settle-up totals for
-- them are unchanged (shared/unattributed, as before).
--
-- Idempotency: body_hash binds a key to one request body (same key +
-- different body = 409, not a silent replay of the old response);
-- claim_token is the compare-and-swap token for stale-claim reclaim.
-- trip_invite_links.join_claim_token lets the join-slot claim and the
-- membership inserts commit in ONE batch (guarded statements).
--
-- Apply BEFORE deploying Batch E code (migration-first, Batch B rule):
--   npm run db:migrate:remote
-- or paste into D1 Console, then record in the ledger (see README).

ALTER TABLE expenses ADD COLUMN paid_by_person_id TEXT
  REFERENCES trip_people(id) ON DELETE SET NULL;
ALTER TABLE settlements ADD COLUMN from_person_id TEXT
  REFERENCES trip_people(id) ON DELETE SET NULL;
ALTER TABLE settlements ADD COLUMN to_person_id TEXT
  REFERENCES trip_people(id) ON DELETE SET NULL;
ALTER TABLE idempotency_keys ADD COLUMN body_hash TEXT;
ALTER TABLE idempotency_keys ADD COLUMN claim_token TEXT;
ALTER TABLE trip_invite_links ADD COLUMN join_claim_token TEXT;

-- expenses: 'id:<person-id>' that still exists in the same trip.
UPDATE expenses SET paid_by_person_id = substr(paid_by, 4)
WHERE paid_by LIKE 'id:%'
  AND EXISTS (SELECT 1 FROM trip_people p
              WHERE p.id = substr(expenses.paid_by, 4)
                AND p.trip_id = expenses.trip_id);
-- expenses: account payer matching exactly one linked person row.
UPDATE expenses SET paid_by_person_id = (
  SELECT p.id FROM trip_people p
  WHERE p.trip_id = expenses.trip_id AND p.user_id = expenses.paid_by_user_id)
WHERE paid_by_person_id IS NULL
  AND paid_by_user_id IS NOT NULL
  AND paid_by NOT IN ('', 'সবাই')
  AND (SELECT COUNT(*) FROM trip_people p
       WHERE p.trip_id = expenses.trip_id
         AND p.user_id = expenses.paid_by_user_id) = 1;
-- expenses: plain legacy name matching exactly one person.
UPDATE expenses SET paid_by_person_id = (
  SELECT p.id FROM trip_people p
  WHERE p.trip_id = expenses.trip_id AND p.name = expenses.paid_by)
WHERE paid_by_person_id IS NULL
  AND paid_by NOT IN ('', 'সবাই')
  AND paid_by NOT LIKE 'id:%'
  AND (SELECT COUNT(*) FROM trip_people p
       WHERE p.trip_id = expenses.trip_id
         AND p.name = expenses.paid_by) = 1;

-- settlements: same three rules per side (no account column to use).
UPDATE settlements SET from_person_id = substr(from_name, 4)
WHERE from_name LIKE 'id:%'
  AND EXISTS (SELECT 1 FROM trip_people p
              WHERE p.id = substr(settlements.from_name, 4)
                AND p.trip_id = settlements.trip_id);
UPDATE settlements SET to_person_id = substr(to_name, 4)
WHERE to_name LIKE 'id:%'
  AND EXISTS (SELECT 1 FROM trip_people p
              WHERE p.id = substr(settlements.to_name, 4)
                AND p.trip_id = settlements.trip_id);
UPDATE settlements SET from_person_id = (
  SELECT p.id FROM trip_people p
  WHERE p.trip_id = settlements.trip_id AND p.name = settlements.from_name)
WHERE from_person_id IS NULL
  AND from_name NOT IN ('', 'সবাই')
  AND from_name NOT LIKE 'id:%'
  AND (SELECT COUNT(*) FROM trip_people p
       WHERE p.trip_id = settlements.trip_id
         AND p.name = settlements.from_name) = 1;
UPDATE settlements SET to_person_id = (
  SELECT p.id FROM trip_people p
  WHERE p.trip_id = settlements.trip_id AND p.name = settlements.to_name)
WHERE to_person_id IS NULL
  AND to_name NOT IN ('', 'সবাই')
  AND to_name NOT LIKE 'id:%'
  AND (SELECT COUNT(*) FROM trip_people p
       WHERE p.trip_id = settlements.trip_id
         AND p.name = settlements.to_name) = 1;

-- One linked person row per (trip, account): duplicates could only
-- come from the old check-then-insert race. Merge them into the
-- earliest row, repointing identity FKs and legacy text refs, so the
-- unique index below can exist. Totals do not change: the merged
-- rows were the same account in the same trip.
UPDATE expenses SET paid_by_person_id = (
  SELECT p2.id FROM trip_people p2
  WHERE p2.trip_id = expenses.trip_id
    AND p2.user_id = (SELECT p1.user_id FROM trip_people p1
                      WHERE p1.id = expenses.paid_by_person_id)
  ORDER BY p2.rowid ASC LIMIT 1)
WHERE paid_by_person_id IS NOT NULL
  AND (SELECT p1.user_id FROM trip_people p1
       WHERE p1.id = expenses.paid_by_person_id) IS NOT NULL;
UPDATE settlements SET from_person_id = (
  SELECT p2.id FROM trip_people p2
  WHERE p2.trip_id = settlements.trip_id
    AND p2.user_id = (SELECT p1.user_id FROM trip_people p1
                      WHERE p1.id = settlements.from_person_id)
  ORDER BY p2.rowid ASC LIMIT 1)
WHERE from_person_id IS NOT NULL
  AND (SELECT p1.user_id FROM trip_people p1
       WHERE p1.id = settlements.from_person_id) IS NOT NULL;
UPDATE settlements SET to_person_id = (
  SELECT p2.id FROM trip_people p2
  WHERE p2.trip_id = settlements.trip_id
    AND p2.user_id = (SELECT p1.user_id FROM trip_people p1
                      WHERE p1.id = settlements.to_person_id)
  ORDER BY p2.rowid ASC LIMIT 1)
WHERE to_person_id IS NOT NULL
  AND (SELECT p1.user_id FROM trip_people p1
       WHERE p1.id = settlements.to_person_id) IS NOT NULL;
DELETE FROM trip_people
WHERE user_id IS NOT NULL
  AND rowid NOT IN (SELECT MIN(rowid) FROM trip_people
                    WHERE user_id IS NOT NULL
                    GROUP BY trip_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_people_trip_user
  ON trip_people(trip_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_paid_by_person
  ON expenses(paid_by_person_id);
CREATE INDEX IF NOT EXISTS idx_settlements_from_person
  ON settlements(from_person_id);
CREATE INDEX IF NOT EXISTS idx_settlements_to_person
  ON settlements(to_person_id);
