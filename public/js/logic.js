'use strict';
/* Single shared pure logic for ছুটি প্ল্যান: browser app, prerender,
   API (generated ESM copy in functions/_shared/logic.js — regenerate
   with scripts/generate-logic-esm.js, drift-tested) and Node tests.
   No DOM, no fetch here.
   Browser: window.TravelLogic · Node: module.exports */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TravelLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

/* ---------- place status: ONE enum, fail-closed ----------
   Data carries status: 'open' | 'caution' | 'closed' (+ status_checked_at
   'YYYY-MM', restriction_note_bn). This is the ONLY place that interprets
   it. Anything else — missing, mistyped, legacy free text like
   'restricted' alone — is treated as CLOSED, never open: a data typo
   must not promote a banned place as "go now". Build/test validation
   (validateSpotStatus) throws on unknown values so bad data is caught
   before deploy; runtime stays fail-closed if it ever slips through. */
const STATUS_VALUES = ['open', 'caution', 'closed'];
function statusKind(spot) {
  const s = spot && spot.status;
  return STATUS_VALUES.includes(s) ? s : 'closed';
}
const isClosed = (spot) => statusKind(spot) === 'closed';
const isCaution = (spot) => statusKind(spot) === 'caution';
const isOpen = (spot) => statusKind(spot) === 'open';
function validateSpotStatus(spot) {
  if (!spot || !STATUS_VALUES.includes(spot.status))
    throw new Error(`spot ${spot && spot.id ? spot.id : '(no id)'}: status must be `
      + `one of ${STATUS_VALUES.join('|')}, got ${JSON.stringify(spot && spot.status)}`);
  if (!/^\d{4}-\d{2}$/.test(String(spot.status_checked_at || '')))
    throw new Error(`spot ${spot.id}: status_checked_at must be YYYY-MM, `
      + `got ${JSON.stringify(spot.status_checked_at)}`);
  return spot.status;
}
/* Bangla label derived from the enum — never stored in data. */
function statusLabelBn(spot) {
  const kind = statusKind(spot);
  if (kind === 'closed') return 'বন্ধ / নিষেধাজ্ঞা';
  if (kind === 'caution') return 'সতর্ক — যাওয়ার আগে যাচাই করুন';
  return 'খোলা (যাওয়ার আগে যাচাই করুন)';
}
const MONTHS_BN = ['জানুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই',
  'আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর'];
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const bnDigits = (s) => String(s).replace(/\d/g, (d) => BN_DIGITS[d]);
/* '2026-12' -> 'ডিসেম্বর ২০২৬'; anything else -> null (label জানা নেই). */
function checkedLabelBn(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return MONTHS_BN[+m[2] - 1] + ' ' + bnDigits(m[1]);
}
const statusCheckedLabelBn = (spot) => checkedLabelBn(spot && spot.status_checked_at);

/* ---------- search / filter / sort (the real implementation) ---------- */
const BUDGET_OPTIONS = [['সব','সব বাজেট'],['2000','৳২ হাজারের মধ্যে'],
  ['5000','৳৫ হাজারের মধ্যে'],['10000','৳১০ হাজারের মধ্যে']];
/* Search normalisation: case, spaces, apostrophes/punctuation, Bangla
   digits and common Bangla spelling variants (রাঙ্গামাটি/রাঙামাটি,
   ঝরনা/ঝর্ণা/জলপ্রপাত, য়/ড়/ঢ় composed vs decomposed) all fold together. */
function normalizeSearchText(s) {
  return String(s ?? '').toLowerCase()
    .replace(/[০-৯]/g, (d) => '0123456789'['০১২৩৪৫৬৭৮৯'.indexOf(d)])
    .replace(/\u09df/g, '\u09af\u09bc').replace(/\u09dc/g, '\u09a1\u09bc').replace(/\u09dd/g, '\u09a2\u09bc')
    .replace(/ঙ্গ/g, 'ঙ')
    .replace(/ঝরনা/g, 'ঝর্ণা').replace(/জলপ্রপাত/g, 'ঝর্ণা')
    .replace(/[\s\-_·,()\/'’‘`."“”]+/g, '');
}
function spotAliases(spot) {
  return Array.isArray(spot?.aliases)
    ? spot.aliases.filter(Boolean).map(String) : [];
}
function spotSearchFields(spot) {
  return [spot?.name_bn, spot?.name_en, spot?.district_bn, spot?.area_bn,
    spot?.type_bn, ...spotAliases(spot)].filter(Boolean);
}
/* Token match: every typed word must appear in the spot's fields, so
   "Cox Bazar" matches "Cox's Bazar" and "saint martin" matches too.
   region label is deliberately NOT searched (its mega-string made one
   query return 24 spots). */
function spotMatchesSearch(spot, q) {
  const tokens = String(q || '').trim().split(/\s+/)
    .map(normalizeSearchText).filter(Boolean);
  if (!tokens.length) return true;
  const hay = normalizeSearchText(spotSearchFields(spot).join(' '));
  return tokens.every((t) => hay.includes(t)
    || (t.length > 3 && t.endsWith('s') && hay.includes(t.slice(0, -1))));
}
const searchSpots = (spots, q) => (spots || []).filter((s) => spotMatchesSearch(s, q));
function editDistance(a, b) {
  const x = [...a], y = [...b];
  const dp = Array.from({ length: x.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= y.length; j++) dp[0][j] = j;
  for (let i = 1; i <= x.length; i++)
    for (let j = 1; j <= y.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return dp[x.length][y.length];
}
/* "Did you mean" for a no-result search: prefix/substring/edit-distance
   similarity against name/district/aliases, best first. */
function searchSuggestions(spots, q, limit = 3) {
  const needle = normalizeSearchText(q);
  if (needle.length < 2) return [];
  return (spots || []).map((spot) => {
    let best = 0;
    for (const field of [spot?.name_bn, spot?.name_en, spot?.district_bn,
      ...spotAliases(spot)]) {
      const f = normalizeSearchText(field);
      if (!f) continue;
      let score = 0;
      if (f.startsWith(needle) || needle.startsWith(f)) score = 0.92;
      else if (f.includes(needle) || needle.includes(f)) score = 0.82;
      else {
        const head = f.slice(0, Math.min(f.length, needle.length + 2));
        score = 1 - editDistance(needle, head)
          / Math.max(needle.length, head.length);
      }
      if (score > best) best = score;
    }
    return { spot, score: best };
  }).filter((x) => x.score >= 0.55)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit).map((x) => x.spot);
}
function budgetWithin(spot, amount) {
  if (amount == null || amount === '' || amount === 'সব') return true;
  const n = Number(amount);
  if (!Number.isFinite(n)) return true;
  return spot?.budget_min_bdt != null && spot.budget_min_bdt <= n;
}
/* ---------- structured budget basis (Batch D) ----------
   Data carries the basis as fields, never prose to parse:
   from_city_bn, duration_kind (half_day|day_trip|multi_day|overnight),
   duration_days_min/max, duration_nights_min/max, group_size_min/max,
   budget_note_bn, dhaka_estimate {min_bdt,max_bdt,note_bn} | null.
   Null = unknown: UI labels it জানা নেই, never guesses a city/length. */
const DURATION_KINDS = ['half_day', 'day_trip', 'multi_day', 'overnight'];
function rangeLabel(min, max, unit) {
  if (min == null) return null;
  return (max != null && max !== min
    ? bnDigits(min) + '–' + bnDigits(max) : bnDigits(min)) + ' ' + unit;
}
function durationLabel(spot) {
  if (!spot || !DURATION_KINDS.includes(spot.duration_kind)) return null;
  if (spot.duration_kind === 'half_day') return 'হাফ-ডে';
  if (spot.duration_kind === 'day_trip') return 'একদিনের ট্রিপ';
  const parts = [rangeLabel(spot.duration_days_min, spot.duration_days_max, 'দিন'),
    rangeLabel(spot.duration_nights_min, spot.duration_nights_max, 'রাত')]
    .filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}
function groupSizeLabel(spot) {
  const r = rangeLabel(spot?.group_size_min, spot?.group_size_max, 'জন');
  return r ? 'গ্রুপ ' + r : null;
}
function budgetBasis(spot) {
  return { city: spot?.from_city_bn || null,
    note: spot?.budget_note_bn || null,
    duration: durationLabel(spot), group: groupSizeLabel(spot) };
}
/* The basis sentence, rendered from fields (single source for card,
   detail, prerender and AI record). */
function budgetBasisSentence(spot) {
  const b = budgetBasis(spot);
  const parts = ['জনপ্রতি আনুমানিক'];
  parts.push(b.duration ? b.duration + ' ধরে' : 'সময়কাল জানা নেই');
  if (b.group) parts.push(b.group + ' ধরে খরচ ভাগ করা');
  parts.push(b.city ? 'মূল হিসাব ' + b.city + ' থেকে যাত্রা ধরে'
    : 'শুরুর শহর জানা নেই');
  if (b.note) parts.push(b.note);
  if (!spot?.dhaka_estimate && b.city !== 'ঢাকা')
    parts.push('ঢাকা থেকে হিসাব এখনো যোগ হয়নি');
  return parts.join(' · ');
}
function dhakaEstimate(spot) {
  const d = spot?.dhaka_estimate;
  if (!d || d.min_bdt == null) return null;
  const taka = (n) => '৳' + bnDigits(Number(n).toLocaleString('en-IN'));
  return taka(d.min_bdt) + '–' + taka(d.max_bdt)
    + (d.note_bn ? ' (' + d.note_bn + ')' : '');
}
/* Default homepage order: headline destinations first. The order is
   data (popularity_rank, 1 = most popular, null = unranked), not a
   code list. Closed spots sit after open/caution in popular order. */
function popularRank(spot) {
  return Number.isInteger(spot?.popularity_rank) ? spot.popularity_rank : 999;
}
function sortGuideSpots(list, sort) {
  const byBudget = (a, b) => {
    const am = a.budget_min_bdt, bm = b.budget_min_bdt;
    if (am == null && bm == null) return popularRank(a) - popularRank(b);
    if (am == null) return 1;   // unknown budget last, never "cheapest"
    if (bm == null) return -1;
    return am - bm || popularRank(a) - popularRank(b);
  };
  const tier = (s) => (isClosed(s) ? 2 : isCaution(s) ? 1 : 0);
  return [...list].sort((a, b) => {
    if (sort === 'budget') return byBudget(a, b);
    if (sort === 'name') return a.name_bn.localeCompare(b.name_bn, 'bn');
    return tier(a) - tier(b) || popularRank(a) - popularRank(b)
      || byBudget(a, b);
  });
}
function filterGuideSpots(spots, state, curMonth) {
  const cur = curMonth || (new Date().getMonth() + 1);
  const list = (spots || []).filter((s) => {
    if (state.region && state.region !== 'সব' && s.region_id !== state.region)
      return false;
    if (state.openOnly && (isClosed(s) || isCaution(s))) return false;
    if (!budgetWithin(s, state.budget)) return false;
    /* "এখন যাওয়ার সেরা" never promotes closed/caution spots. */
    if (state.season === 'এখন' && !(s.best_months?.includes(cur)
      && !isClosed(s) && !isCaution(s))) return false;
    if (state.season === 'শীত' && !s.best_months?.some((m) => [11, 12, 1, 2].includes(m)))
      return false;
    if (state.season === 'বর্ষা' && !s.best_months?.some((m) => [6, 7, 8, 9].includes(m)))
      return false;
    if (state.q && !spotMatchesSearch(s, state.q)) return false;
    return true;
  });
  return sortGuideSpots(list, state.sort);
}

/* Recommendations (এখন সেরা / বাজেটে সেরা): only fully open spots —
   closed AND caution spots never appear as a recommendation. */
function recommend(spots, curMonth, limit = 3) {
  const cur = curMonth || (new Date().getMonth() + 1);
  const eligible = (spots || []).filter((s) => isOpen(s));
  const byBudget = (a, b) => {
    const am = a.budget_min_bdt, bm = b.budget_min_bdt;
    if (am == null) return 1;
    if (bm == null) return -1;
    return am - bm;
  };
  return {
    nowBest: eligible.filter((s) => s.best_months?.includes(cur)).sort(byBudget).slice(0, limit),
    cheapest: eligible.filter((s) => s.budget_min_bdt != null).sort(byBudget).slice(0, limit),
  };
}

/* ---------- images: right-size Wikimedia thumbs per context ----------
   Only standard thumb widths work (250/330/500/960/1280); e.g. 400/800
   return HTTP 400, which is what broke the Sixty Dome Mosque card.
   Contexts: mini 250px, card 330/500px, gallery/detail 960px, hero srcset. */
function imgUrl(url, width) {
  if (!url) return '';
  /* A literal comma in a filename breaks srcset parsing (the candidate
     URL is truncated at the comma -> 404 -> broken card). */
  url = url.replace(/,/g, '%2C');
  // utm_* tracking params fragment the image cache; never ship them.
  url = url.replace(/([?&])utm_[^=&#]+=[^&#]*&?/g, '$1').replace(/[?&]$/, '');
  // thumb.wikimedia.org/.../thumb/a/ab/File.jpg/960px-File.jpg -> swap width
  if (/^https:\/\/thumb\.wikimedia\.org\//.test(url))
    return url.replace(/\/\d+px-([^/?#]+)(?=[?#]|$)/, `/${width}px-$1`);
  // commons.wikimedia.org/wiki/Special:FilePath/File.jpg?width=960
  if (/^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\//.test(url))
    return /[?&]width=\d+/.test(url)
      ? url.replace(/([?&]width=)\d+/, `$1${width}`)
      : url + (url.includes('?') ? '&' : '?') + 'width=' + width;
  // upload.wikimedia.org/wikipedia/commons/a/ab/File.jpg (full-size original)
  // -> build the equivalent thumb URL instead of shipping the original.
  const up = url.match(/^https:\/\/upload\.wikimedia\.org\/(wikipedia\/[^/]+)\/([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+)$/);
  if (up && !/\.svg$/i.test(up[3]))
    return `https://thumb.wikimedia.org/${up[1]}/thumb/${up[2]}/${up[3]}/${width}px-${up[3]}`;
  return url; // non-Wikimedia photo: leave as-is
}
function imgSrcset(url, widths) {
  const parts = widths.map((w) => `${imgUrl(url, w)} ${w}w`);
  // Only useful if rewriting actually produced different URLs.
  return new Set(widths.map((w) => imgUrl(url, w))).size > 1 ? parts.join(', ') : '';
}
/* Identity of a photo ignoring thumb width, for gallery de-duplication. */
const photoKey = (url) => String(url || '')
  .replace(/\/\d+px-/, '/').replace(/([?&])width=\d+&?/, '$1').replace(/[?&]$/, '');


/* ---------- settle-up (হিসাব মেলান) (C4, Batch E) ----------
   People are keyed by id, never by name, so duplicate names and names
   containing '|' are safe. Identity is the person-id FK
   (paid_by_person_id / from_person_id / to_person_id, migration 0007);
   the paid_by / from_name / to_name text is only a legacy mirror.
   Rows the migration could not link unambiguously (shared, deleted
   person, duplicate legacy name) keep a NULL FK and fall back to the
   legacy text resolution below — totals identical to before.

   Expense kinds:
     - a current person      -> credited to that person
     - "সবাই" / blank         -> shared: credited equally to everyone,
                                so it creates no debt (labelled in UI)
     - deleted/unknown person, or a legacy name shared by 2+ people
                              -> unattributed: also treated as shared
                                (nobody left to repay), labelled in UI
   Recorded settlements are subtracted from balances, so a transfer
   that was already paid is never suggested again. */
const SHARED = 'সবাই';
const personRef = (id) => 'id:' + id;

function resolvePersonRef(ref, people) {
  const v = String(ref ?? '').trim();
  if (!v || v === SHARED) return { kind: 'shared' };
  if (v.startsWith('id:')) {
    const id = v.slice(3);
    return people.some((p) => String(p.id) === id)
      ? { kind: 'person', id: String(id) }
      : { kind: 'unattributed' };            // deleted person
  }
  const matches = people.filter((p) => p.name === v);   // legacy name row
  if (matches.length === 1) return { kind: 'person', id: String(matches[0].id) };
  return { kind: 'unattributed' };           // deleted, or duplicate name
}

/* Display name for a stored paid_by / from_name / to_name value. */
function personRefLabel(ref, people) {
  const v = String(ref ?? '').trim();
  if (!v || v === SHARED) return 'সবাই মিলে';
  const r = resolvePersonRef(v, people);
  if (r.kind === 'person') return people.find((p) => String(p.id) === r.id).name;
  if (v.startsWith('id:')) return 'মুছে ফেলা সদস্য';
  return v;                                   // legacy name, kept as written
}

/* Identity-first resolution: FK wins; legacy text only when no FK. */
function resolveExpensePayer(expense, people) {
  if (expense?.paid_by_person_id)
    return people.some((p) => String(p.id) === String(expense.paid_by_person_id))
      ? { kind: 'person', id: String(expense.paid_by_person_id) }
      : { kind: 'unattributed' };
  return resolvePersonRef(expense?.paid_by, people);
}
function resolveSettlementSide(settlement, side, people) {
  const fk = side === 'from' ? settlement?.from_person_id : settlement?.to_person_id;
  if (fk)
    return people.some((p) => String(p.id) === String(fk))
      ? { kind: 'person', id: String(fk) } : { kind: 'unattributed' };
  return resolvePersonRef(side === 'from' ? settlement?.from_name : settlement?.to_name, people);
}
/* Display labels, name joined from the person row when linked. */
function expensePayerLabel(expense, people) {
  const r = resolveExpensePayer(expense, people);
  if (r.kind === 'person') return people.find((p) => String(p.id) === r.id).name;
  if (r.kind === 'shared') return 'সবাই মিলে';
  return personRefLabel(expense?.paid_by, people);
}
function settlementSideLabel(settlement, side, people) {
  const r = resolveSettlementSide(settlement, side, people);
  if (r.kind === 'person') return people.find((p) => String(p.id) === r.id).name;
  return personRefLabel(side === 'from' ? settlement?.from_name : settlement?.to_name, people);
}

function settleCalc(people, expenses, settlements) {
  const folks = (people || []).map((p) => ({ id: String(p.id), name: p.name }));
  const empty = { rows: [], transfers: [], sharedTotal: 0, unattributedTotal: 0,
    total: 0, share: 0 };
  if (folks.length < 2) return empty;

  const paid = new Map(folks.map((p) => [p.id, 0]));
  const settledOut = new Map(folks.map((p) => [p.id, 0]));
  const settledIn = new Map(folks.map((p) => [p.id, 0]));
  let sharedTotal = 0, unattributedTotal = 0, total = 0;

  for (const e of expenses || []) {
    const amount = Number(e.amount) || 0;
    total += amount;
    const r = resolveExpensePayer(e, folks);
    if (r.kind === 'person') paid.set(r.id, paid.get(r.id) + amount);
    else if (r.kind === 'shared') sharedTotal += amount;
    else unattributedTotal += amount;
  }
  for (const s of settlements || []) {
    if (s.done !== undefined && !s.done) continue;   // only recorded as paid
    const amount = Number(s.amount) || 0;
    const from = resolveSettlementSide(s, 'from', folks);
    const to = resolveSettlementSide(s, 'to', folks);
    if (from.kind !== 'person' || to.kind !== 'person' || from.id === to.id) continue;
    settledOut.set(from.id, settledOut.get(from.id) + amount);
    settledIn.set(to.id, settledIn.get(to.id) + amount);
  }

  /* Everyone shares the total equally. Shared/unattributed expenses are
     credited equally too (sharedPaid), which exactly cancels their
     share — they can never leave everyone owing with no creditor. */
  const n = folks.length;
  const share = total / n;
  const sharedPaid = (sharedTotal + unattributedTotal) / n;

  const rows = folks.map((p) => {
    const balance = paid.get(p.id) + sharedPaid - share
      + settledOut.get(p.id) - settledIn.get(p.id);
    return { id: p.id, name: p.name, paid: paid.get(p.id),
      sharedPaid: Math.round(sharedPaid),
      settledOut: settledOut.get(p.id), settledIn: settledIn.get(p.id),
      balanceExact: balance, balance: Math.floor(balance) };
  });
  /* Largest-remainder integerisation (audit-2): exact balances sum to
     zero, so the floored balances are short by a whole number of taka.
     Give ৳1 back to the largest fractional parts first (ties keep list
     order) — e.g. ৳1,000 paid by one of 3 settles as 333 + 334, not
     333 + 333 with ৳1 lost. */
  let remainder = -rows.reduce((sum, r) => sum + r.balance, 0);
  const byFraction = rows
    .map((r, i) => ({ r, i, frac: r.balanceExact - Math.floor(r.balanceExact) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { r } of byFraction) {
    if (remainder <= 0) break;
    r.balance += 1;
    remainder -= 1;
  }

  const debtors = rows.filter((r) => r.balance < 0)
    .map((r) => ({ id: r.id, name: r.name, owe: -r.balance }));
  const creditors = rows.filter((r) => r.balance > 0)
    .map((r) => ({ id: r.id, name: r.name, get: r.balance }));
  const transfers = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].owe, creditors[j].get);
    if (amount > 0) transfers.push({
      fromId: debtors[i].id, from: debtors[i].name,
      toId: creditors[j].id, to: creditors[j].name, amount });
    debtors[i].owe -= amount; creditors[j].get -= amount;
    if (!debtors[i].owe) i++;
    if (!creditors[j].get) j++;
  }
  return { rows, transfers, sharedTotal, unattributedTotal, total,
    share: Math.round(share) };
}


return { STATUS_VALUES, statusKind, isClosed, isCaution, isOpen,
  validateSpotStatus, statusLabelBn, statusCheckedLabelBn, checkedLabelBn,
  BUDGET_OPTIONS, normalizeSearchText, spotAliases, spotSearchFields,
  spotMatchesSearch, searchSpots, editDistance, searchSuggestions,
  budgetWithin, DURATION_KINDS, durationLabel, groupSizeLabel, budgetBasis,
  budgetBasisSentence, dhakaEstimate, popularRank, sortGuideSpots, filterGuideSpots, recommend,
  imgUrl, imgSrcset, photoKey,
  SHARED, personRef, resolvePersonRef, personRefLabel, resolveExpensePayer,
  resolveSettlementSide, expensePayerLabel, settlementSideLabel, settleCalc };
});
