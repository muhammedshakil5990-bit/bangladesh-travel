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

const REQUIRED_STRING = ['id', 'name_bn', 'name_en', 'district_bn',
  'area_bn', 'region_id', 'type_bn', 'status_checked_at'];
/* Legacy prose/duplicate fields removed in Batch D: if they reappear,
   the structured fields are being bypassed — fail the build. */
const FORBIDDEN = ['district', 'type', 'region', 'region_group',
  'budget_basis_bn', 'prices_checked'];
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validateSpots(data) {
  const errors = [];
  if (!data || !Array.isArray(data.spots) || !data.spots.length)
    return ['spots.json: "spots" must be a non-empty array'];
  if (data.count != null && data.count !== data.spots.length)
    errors.push(`spots.json: count=${data.count} but ${data.spots.length} spots present`);
  if (!/^\d{4}-\d{2}-\d{2}/.test(data.prepared || ''))
    errors.push('spots.json: "prepared" must be an ISO date (YYYY-MM-DD)');
  if (!/^\d{4}-\d{2}$/.test(data.budget_checked_at || ''))
    errors.push('spots.json: "budget_checked_at" must be YYYY-MM (budget date lives once, top-level)');
  const regionIds = new Set();
  if (!Array.isArray(data.regions) || !data.regions.length)
    errors.push('spots.json: "regions" must be a non-empty [{id,label_bn}] list');
  else for (const r of data.regions) {
    if (!r || !ID_RE.test(r.id || '') || typeof r.label_bn !== 'string' || !r.label_bn.trim())
      errors.push(`spots.json: bad region entry ${JSON.stringify(r)}`);
    else if (regionIds.has(r.id)) errors.push(`spots.json: duplicate region id ${r.id}`);
    else regionIds.add(r.id);
  }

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

    for (const field of FORBIDDEN)
      if (field in spot)
        errors.push(`${at}: legacy field "${field}" must not return (Batch D structured data)`);
    if (spot.region_id && regionIds.size && !regionIds.has(spot.region_id))
      errors.push(`${at}: region_id "${spot.region_id}" not in top-level regions`);
    for (const field of ['district_bn', 'area_bn', 'type_bn'])
      if (typeof spot[field] === 'string' && /[A-Za-z]{3,}/.test(spot[field]))
        errors.push(`${at}: ${field} must be Bangla, got "${spot[field]}"`);
    /* Structured budget basis: every key present, null = honestly
       unknown. Types/ranges checked so UI never has to guess. */
    const range = (minF, maxF, lo, hi) => {
      if (!(minF in spot) || !(maxF in spot)) {
        errors.push(`${at}: ${minF}/${maxF} keys must be present (null if unknown)`); return;
      }
      const a = spot[minF], b = spot[maxF];
      if ((a == null) !== (b == null))
        errors.push(`${at}: ${minF}/${maxF} must be both numbers or both null`);
      else if (a != null && (!Number.isInteger(a) || !Number.isInteger(b)
        || a < lo || b > hi || a > b))
        errors.push(`${at}: ${minF}/${maxF} out of range ${lo}-${hi} or min>max`);
    };
    range('duration_days_min', 'duration_days_max', 0, 30);
    range('duration_nights_min', 'duration_nights_max', 0, 30);
    range('group_size_min', 'group_size_max', 1, 50);
    if (!('duration_kind' in spot)
      || (spot.duration_kind !== null && !L.DURATION_KINDS.includes(spot.duration_kind)))
      errors.push(`${at}: duration_kind must be ${L.DURATION_KINDS.join('|')} or null`);
    else if (spot.duration_kind === 'half_day' || spot.duration_kind === 'day_trip') {
      if (spot.duration_nights_max !== 0)
        errors.push(`${at}: ${spot.duration_kind} must have 0 nights`);
    } else if (spot.duration_kind === 'overnight'
      && !(spot.duration_nights_min >= 1))
      errors.push(`${at}: overnight must have >=1 night`);
    else if (spot.duration_kind === null
      && (spot.duration_days_min != null || spot.duration_nights_min != null))
      errors.push(`${at}: duration numbers without duration_kind`);
    for (const field of ['from_city_bn', 'budget_note_bn',
      'opening_hours_bn', 'emergency_info_bn'])
      if (!(field in spot) || (spot[field] !== null
        && (typeof spot[field] !== 'string' || !spot[field].trim())))
        errors.push(`${at}: ${field} must be a Bangla string or explicit null`);
    if (!('dhaka_estimate' in spot))
      errors.push(`${at}: dhaka_estimate key must be present (null if unknown)`);
    else if (spot.dhaka_estimate !== null) {
      const d = spot.dhaka_estimate;
      if (!d || !(d.min_bdt > 0) || !(d.max_bdt >= d.min_bdt)
        || typeof d.note_bn !== 'string' || !d.note_bn.trim())
        errors.push(`${at}: dhaka_estimate must be {min_bdt,max_bdt,note_bn} or null`);
      if (spot.from_city_bn === 'ঢাকা')
        errors.push(`${at}: main budget already from Dhaka; dhaka_estimate must be null`);
    }
    /* Booking.com destination: structured nearest-hotel-town, never
       derived from the spot name (Saint Martin -> Chattogram hotel). */
    if (typeof spot.booking_dest !== 'string'
      || !/, Bangladesh$/.test(spot.booking_dest.trim()))
      errors.push(`${at}: booking_dest must be "<town>, Bangladesh"`);
    if (typeof spot.booking_dest_bn !== 'string' || !spot.booking_dest_bn.trim()
      || /[A-Za-z]{3,}/.test(spot.booking_dest_bn))
      errors.push(`${at}: booking_dest_bn must be a Bangla town name`);
    if (typeof spot.booking_nearby !== 'boolean')
      errors.push(`${at}: booking_nearby must be true/false`);
    if (!('popularity_rank' in spot) || (spot.popularity_rank !== null
      && (!Number.isInteger(spot.popularity_rank) || spot.popularity_rank < 1)))
      errors.push(`${at}: popularity_rank must be a positive integer or null`);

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
  const ranks = data.spots.map((x) => x && x.popularity_rank).filter((x) => x != null);
  if (new Set(ranks).size !== ranks.length)
    errors.push('spots.json: popularity_rank values must be unique');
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
