'use strict';
/* Batch C: data validation gate for the build.
 *
 * Runs BEFORE any generated output is deleted or written (prerender
 * calls it first; `npm run build` runs it as step 1), so bad data
 * fails the deploy instead of shipping stale/half-generated pages.
 *
 * Rules: duplicate/missing ids, missing required fields, unknown
 * status, and broken budgets are build errors. A budget may be an
 * explicit null pair (known-unknown, e.g. a closed place with no
 * budget — rendered as "বাজেট জানা নেই", never ৳0); a missing key,
 * a one-sided pair, zero/negative, or min > max is an error.
 */
const fs = require('fs');
const path = require('path');
const L = require('../public/js/logic.js');

const REQUIRED_STRING = ['id', 'name_bn', 'name_en', 'district', 'type',
  'region_group', 'status_checked_at', 'budget_basis_bn'];
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validateSpots(data) {
  const errors = [];
  if (!data || !Array.isArray(data.spots) || !data.spots.length)
    return ['spots.json: "spots" must be a non-empty array'];
  if (data.count != null && data.count !== data.spots.length)
    errors.push(`spots.json: count=${data.count} but ${data.spots.length} spots present`);
  if (!/^\d{4}-\d{2}-\d{2}/.test(data.prepared || ''))
    errors.push('spots.json: "prepared" must be an ISO date (YYYY-MM-DD)');

  const seen = new Map();
  data.spots.forEach((spot, i) => {
    const at = `spots[${i}]${spot && spot.id ? ` (${spot.id})` : ''}`;
    if (!spot || typeof spot !== 'object') { errors.push(`${at}: not an object`); return; }
    for (const field of REQUIRED_STRING)
      if (typeof spot[field] !== 'string' || !spot[field].trim())
        errors.push(`${at}: missing required field "${field}"`);
    if (spot.id) {
      if (!ID_RE.test(spot.id)) errors.push(`${at}: id is not a clean slug`);
      if (seen.has(spot.id)) errors.push(`${at}: duplicate id (also spots[${seen.get(spot.id)}])`);
      else seen.set(spot.id, i);
    }
    try { L.validateSpotStatus(spot); }
    catch (e) { errors.push(`${at}: ${e.message}`); }

    if (!('budget_min_bdt' in spot) || !('budget_max_bdt' in spot))
      errors.push(`${at}: budget_min_bdt/budget_max_bdt keys must be present (use explicit null pair if unknown)`);
    else if ((spot.budget_min_bdt == null) !== (spot.budget_max_bdt == null))
      errors.push(`${at}: budget must be both numbers or both null`);
    else if (spot.budget_min_bdt != null) {
      if (!(spot.budget_min_bdt > 0) || !(spot.budget_max_bdt > 0))
        errors.push(`${at}: budget must be positive (never ৳0)`);
      else if (spot.budget_min_bdt > spot.budget_max_bdt)
        errors.push(`${at}: budget_min_bdt > budget_max_bdt`);
    }

    /* Empty best_months is legitimate only for a closed place (no good
     * time to go); open/caution places must name their months. */
    if (!Array.isArray(spot.best_months)
      || (!spot.best_months.length && spot.status !== 'closed')
      || spot.best_months.some((m) => !Number.isInteger(m) || m < 1 || m > 12))
      errors.push(`${at}: best_months must be months 1-12 (empty only when closed)`);
    if (!Array.isArray(spot.aliases) || !spot.aliases.length)
      errors.push(`${at}: aliases must be a non-empty array (English search)`);
    if (spot.lat != null && (typeof spot.lat !== 'number' || spot.lat < -90 || spot.lat > 90))
      errors.push(`${at}: lat out of range`);
    if (spot.lng != null && (typeof spot.lng !== 'number' || spot.lng < -180 || spot.lng > 180))
      errors.push(`${at}: lng out of range`);
  });
  return errors;
}

function assertValidSpots(data) {
  const errors = validateSpots(data);
  if (errors.length)
    throw new Error(`spots.json validation failed (${errors.length}):\n  - ` + errors.join('\n  - '));
  return data.spots;
}

if (require.main === module) {
  const file = path.join(__dirname, '..', 'public', 'data', 'spots.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assertValidSpots(data);
  console.log(`validate-data: ${data.spots.length} spots OK`);
}

module.exports = { validateSpots, assertValidSpots };
