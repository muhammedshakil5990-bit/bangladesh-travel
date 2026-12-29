/* GENERATED from public/js/logic.js by scripts/generate-logic-esm.js
   — do not edit by hand. Edit logic.js, then regenerate. */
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
function statusCheckedLabelBn(spot) {
  const m = String((spot && spot.status_checked_at) || '').match(/^(\d{4})-(\d{2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return MONTHS_BN[+m[2] - 1] + ' ' + bnDigits(m[1]);
}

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
  const raw = spot?.aliases || spot?.search_aliases || [];
  if (Array.isArray(raw)) return raw.filter(Boolean).map(String);
  return String(raw).split(/[,;]/).map((x) => x.trim()).filter(Boolean);
}
function spotSearchFields(spot) {
  return [spot?.name_bn, spot?.name_en, spot?.district, spot?.type,
    ...spotAliases(spot)].filter(Boolean);
}
/* Token match: every typed word must appear in the spot's fields, so
   "Cox Bazar" matches "Cox's Bazar" and "saint martin" matches too.
   region_group is deliberately NOT searched (its mega-string made one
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
    for (const field of [spot?.name_bn, spot?.name_en, spot?.district,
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
/* Trip length, only from data: a dedicated field if the data worker adds
   one (duration_label/duration/nights/days), else parsed from the
   existing budget text ("২ দিন ১ রাত", "১ রাত", "হাফ-ডে"…). Null = the
   card/detail must say জানা নেই instead of inventing a length. */
function durationLabel(spot) {
  const direct = spot?.duration_label || spot?.trip_duration
    || spot?.duration || spot?.stay_duration;
  if (direct) return String(direct);
  const nights = spot?.nights ?? spot?.night_count;
  const days = spot?.days ?? spot?.day_count;
  if (nights != null || days != null) {
    const parts = [];
    if (days) parts.push(bnDigits(days) + ' দিন');
    if (nights) parts.push(bnDigits(nights) + ' রাত');
    return parts.length ? parts.join(' ') : 'একদিনের ট্রিপ';
  }
  const text = String(spot?.budget_basis_bn || spot?.est_budget_per_person_bdt || spot?.budget_note || '');
  let m = text.match(/([০-৯\d]+)\s*দিন\s*([০-৯\d]+)\s*রাত/);
  if (m) return `${m[1]} দিন ${m[2]} রাত`;
  /* "ঢাকা থেকে দিনের ট্রিপ … (ঢাকায় ১ রাতসহ আলাদা হিসাব)": the day
     trip is the headline budget when it is mentioned first. */
  const dayTripAt = text.search(/হাফ[- ]?ডে|একদিন|দিনের ট্রিপ/);
  const nightAt = text.search(/রাত/);
  if (dayTripAt !== -1 && (nightAt === -1 || dayTripAt < nightAt))
    return /হাফ[- ]?ডে/.test(text.slice(dayTripAt, dayTripAt + 8))
      ? 'হাফ-ডে' : 'একদিনের ট্রিপ';
  m = text.match(/([০-৯\d]+)\s*[–-]\s*([০-৯\d]+)\s*রাত/);
  if (m) return `${m[1]}–${m[2]} রাত`;
  m = text.match(/([০-৯\d]+)\s*রাত/);
  if (m) return `${m[1]} রাত`;
  m = text.match(/([০-৯\d]+)\s*[–-]\s*([০-৯\d]+)\s*দিন/);
  if (m) return `${m[1]}–${m[2]} দিন`;
  if (/হাফ[- ]?ডে/.test(text)) return 'হাফ-ডে';
  if (/একদিন|দিনের ট্রিপ|একই দিন/.test(text)) return 'একদিনের ট্রিপ';
  return null;
}
/* What the per-person budget is based on. City comes from a dedicated
   field if present, else from the existing budget/how-to-go text
   (detail pages are explicitly "চট্টগ্রাম থেকে"); add-on budgets
   ("রাজশাহী ট্রিপের সাথে যোগ করলে বাড়তি…") say so. When neither is in
   the data the card shows জানা নেই — no invented starting city. */
function budgetBasis(spot) {
  const fromField = spot?.budget_from_city || spot?.from_city
    || spot?.start_city || spot?.base_city;
  const text = String(spot?.est_budget_per_person_bdt || '');
  let city = null, note = null;
  if (fromField)
    city = /chattogram|চট্টগ্রাম/i.test(fromField) ? 'চট্টগ্রাম'
      : /dhaka|ঢাকা/i.test(fromField) ? 'ঢাকা' : String(fromField);
  else if (/ট্রিপের সাথে যোগ|যোগ করলে বাড়তি/.test(text)
    && !/^ঢাকা থেকে/.test(text.trim()))
    note = 'অন্য ট্রিপের সাথে যোগ করলে বাড়তি খরচ';
  else if (/^ঢাকা থেকে/.test(text.trim())) city = 'ঢাকা';
  else if (spot?.budget_basis_bn?.includes('চট্টগ্রাম থেকে')) city = 'চট্টগ্রাম';
  else if (spot?.how_to_go_from_chattogram || text) city = 'চট্টগ্রাম';
  return { city, note, duration: durationLabel(spot) };
}
function dhakaEstimate(spot) {
  const v = spot?.budget_from_dhaka || spot?.dhaka_estimate
    || spot?.from_dhaka || spot?.dhaka_budget;
  return v ? String(v) : null;
}
/* Default homepage order: headline destinations first (ordering only,
   no data change). Closed spots are never promoted as go-now: in the
   popular order they sit after every open/caution spot, popular closed
   ones first among themselves. */
const POPULAR_IDS = ['saint-martin-island-27',
  'cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20', 'kuakata-sea-beach-60',
  'jaflong-44', 'sundarbans-deep-cruise-kotka-kochikhali-hiron-point-65',
  'rangamati-hanging-bridge-36', 'kaptai-lake-35',
  'srimangal-sreemangal-tea-gardens-lawachara-48', 'tanguar-haor-51',
  'nilachal-1', 'meghla-parjatan-complex-4', 'alutila-cave-40',
  'risang-waterfall-41', 'himchari-21', 'inani-beach-22', 'marine-drive-24',
  'patenga-sea-beach-29', 'chandranath-hill-temple-33',
  'sitakunda-eco-park-suptadhara-sahasradhara-34', 'bholaganj-sada-pathor-54',
  'ratargul-swamp-forest-46', 'lalakhal-47', 'bichanakandi-bisnakandi-45',
  'sylhet-city-hazrat-shahjalal-mazar-malnichhara-tea-estate-53',
  'madhabkunda-waterfall-49', 'sonargaon-and-panam-city-58',
  'dhaka-lalbagh-fort-ahsan-manzil-old-dhaka-food-hatirjheel-na-57',
  'mainamati-shalban-vihara-and-museum-59',
  'sundarbans-day-trip-karamjal-harbaria-66',
  'sixty-dome-mosque-shat-gambuj-bagerhat-67', 'paharpur-somapura-mahavihara-73',
  'rajshahi-city-padma-river-bank-varendra-museum-75',
  'birishiri-susang-durgapur-netrokona-55', 'nikli-haor-64',
  'marayan-tong-miringcha-mirinja-range-16', 'alikadam-15',
  'shuvolong-waterfall-37', 'sajek-valley-39', 'nilgiri',
  'keokradong-8', 'nafakhum-waterfall-11', 'boga-lake-7'];
function popularRank(spot) {
  const i = POPULAR_IDS.indexOf(spot?.id);
  return i === -1 ? 999 : i;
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
    if (state.region && state.region !== 'সব' && s.region_group !== state.region)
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


/* ---------- settle-up (হিসাব মেলান) (C4) ----------
   People are keyed by id, never by name, so duplicate names and names
   containing '|' are safe. New expenses/settlements store the payer as
   "id:<person-id>" in the existing paid_by / from_name / to_name text
   columns; legacy rows store a plain name and are resolved only when
   exactly one current person has that name.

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
    const r = resolvePersonRef(e.paid_by, folks);
    if (r.kind === 'person') paid.set(r.id, paid.get(r.id) + amount);
    else if (r.kind === 'shared') sharedTotal += amount;
    else unattributedTotal += amount;
  }
  for (const s of settlements || []) {
    if (s.done !== undefined && !s.done) continue;   // only recorded as paid
    const amount = Number(s.amount) || 0;
    const from = resolvePersonRef(s.from_name, folks);
    const to = resolvePersonRef(s.to_name, folks);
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
  validateSpotStatus, statusLabelBn, statusCheckedLabelBn,
  BUDGET_OPTIONS, normalizeSearchText, spotAliases, spotSearchFields,
  spotMatchesSearch, searchSpots, editDistance, searchSuggestions,
  budgetWithin, durationLabel, budgetBasis, dhakaEstimate, POPULAR_IDS,
  popularRank, sortGuideSpots, filterGuideSpots, recommend,
  imgUrl, imgSrcset, photoKey,
  SHARED, personRef, resolvePersonRef, personRefLabel, settleCalc };
});

const TravelLogic = globalThis.TravelLogic;
export default TravelLogic;
export const { STATUS_VALUES, statusKind, isClosed, isCaution, isOpen,
  validateSpotStatus, statusLabelBn, statusCheckedLabelBn,
  BUDGET_OPTIONS, normalizeSearchText, spotAliases, spotSearchFields,
  spotMatchesSearch, searchSpots, editDistance, searchSuggestions,
  budgetWithin, durationLabel, budgetBasis, dhakaEstimate, POPULAR_IDS,
  popularRank, sortGuideSpots, filterGuideSpots, recommend,
  imgUrl, imgSrcset, photoKey,
  SHARED, personRef, resolvePersonRef, personRefLabel, settleCalc }
  = TravelLogic;
