'use strict';
/* Node tests for search/filter/settle logic. Run: npm test
   (node --test tests/) — no dependencies. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../public/js/logic.js');

const spots = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'public', 'data', 'spots.json'), 'utf8')).spots;

/* ---------- C3: search ---------- */
test('search: সাজেক / সেন্টমার্টিন / রাঙামাটি / কক্সবাজার give small correct sets', () => {
  const sajek = L.searchSpots(spots, 'সাজেক');
  assert.deepEqual(sajek.map((s) => s.name_bn), ['সাজেক ভ্যালি']);

  const saintMartin = L.searchSpots(spots, 'সেন্টমার্টিন');
  // Island + Chhera Dwip (area_bn সেন্টমার্টিন) — both genuinely there.
  assert.deepEqual(saintMartin.map((x) => x.id),
    ['saint-martin-island-27', 'chhera-dwip-28']);

  const rangamati = L.searchSpots(spots, 'রাঙামাটি');
  assert.ok(rangamati.length >= 3 && rangamati.length <= 8,
    `রাঙামাটি -> ${rangamati.length}`);
  assert.ok(rangamati.every((s) =>
    L.normalizeSearchText(L.spotSearchFields(s).join(' ')).includes(L.normalizeSearchText('রাঙামাটি'))));

  const cox = L.searchSpots(spots, 'কক্সবাজার');
  assert.ok(cox.length >= 5 && cox.length <= 12, `কক্সবাজার -> ${cox.length}`);
  assert.ok(cox.every((s) =>
    L.normalizeSearchText(L.spotSearchFields(s).join(' ')).includes(L.normalizeSearchText('কক্সবাজার'))));
});

test('search: ঝর্ণা finds waterfalls via type/name', () => {
  const falls = L.searchSpots(spots, 'ঝর্ণা');
  assert.ok(falls.length > 0, 'ঝর্ণা must find waterfalls');
  assert.ok(falls.every((s) =>
    L.normalizeSearchText(L.spotSearchFields(s).join(' '))
      .includes(L.normalizeSearchText('ঝর্ণা'))));
});

test('search: region label mega-string is not searched', () => {
  // চট্টগ্রাম appears in the mega-string but only real Chattogram spots match.
  const hits = L.searchSpots(spots, 'চট্টগ্রাম');
  assert.ok(hits.length < 24, `চট্টগ্রাম -> ${hits.length}, mega-string leaked`);
});

/* ---------- filters / data rules ---------- */
const base = { q: '', region: 'সব', budget: 'সব', season: 'সব', openOnly: false, sort: 'budget' };

/* ---------- status enum: fail-closed (Batch A root fix) ----------
   Original bug: free-text status parsed 4 ways, unknown defaulted to
   OPEN — data edited to plain 'restricted' would promote a banned
   place as go-now in recommendations/prerender while cards said closed. */
test('status: enum counts in data are open 68 / closed 13 / caution 3', () => {
  const counts = { open: 0, closed: 0, caution: 0 };
  for (const s of spots) { L.validateSpotStatus(s); counts[s.status]++; }
  assert.deepEqual(counts, { open: 68, closed: 13, caution: 3 });
  assert.ok(spots.every((s) => !('status_dec_2026' in s)
    && !('status_display_bn' in s)), 'legacy fields removed');
});

test('status: restricted-alone / missing / mistyped is CLOSED, never open', () => {
  for (const bad of [{ status: 'restricted' }, { status: 'closed/restricted' },
    { status: 'open (verify before going)' }, { status: 'opem' },
    { status: '' }, {}, null, undefined]) {
    assert.equal(L.statusKind(bad), 'closed', JSON.stringify(bad));
    assert.equal(L.isClosed(bad), true);
    assert.equal(L.isOpen(bad), false);
  }
  assert.equal(L.statusKind({ status: 'open' }), 'open');
  assert.equal(L.statusKind({ status: 'caution' }), 'caution');
  // Recommendations/filter must not promote an unknown-status spot.
  const fake = { id: 'fake', name_bn: 'ভুয়া', name_en: 'Fake', district_bn: 'x',
    type_bn: 'x', status: 'restricted', budget_min_bdt: 100, budget_max_bdt: 200,
    best_months: [12], region_id: 'x' };
  const rec = L.recommend([fake, ...spots], 12);
  assert.ok(![...rec.nowBest, ...rec.cheapest].some((s) => s.id === 'fake'));
  const openOnly = L.filterGuideSpots([fake], { ...base, openOnly: true }, 12);
  assert.equal(openOnly.length, 0);
});

test('status: validation throws on unknown/missing (build error)', () => {
  assert.throws(() => L.validateSpotStatus({ id: 'x', status: 'restricted',
    status_checked_at: '2026-12' }), /status must be/);
  assert.throws(() => L.validateSpotStatus({ id: 'x',
    status_checked_at: '2026-12' }), /status must be/);
  assert.throws(() => L.validateSpotStatus({ id: 'x', status: 'open' }),
    /status_checked_at/);
  assert.equal(L.validateSpotStatus({ id: 'x', status: 'open',
    status_checked_at: '2026-12' }), 'open');
  assert.equal(L.statusCheckedLabelBn({ status_checked_at: '2026-12' }),
    'ডিসেম্বর ২০২৬');
  assert.equal(L.statusCheckedLabelBn({}), null);
});

test('shared logic: generated ESM copy for API has not drifted', () => {
  const { buildEsm, SRC, OUT } = require('../scripts/generate-logic-esm.js');
  const expected = buildEsm(fs.readFileSync(SRC, 'utf8'));
  assert.equal(fs.readFileSync(OUT, 'utf8'), expected,
    'run node scripts/generate-logic-esm.js');
});

test('imgUrl: comma-safe single implementation', () => {
  const u = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Foo,_Bar.jpg/960px-Foo,_Bar.jpg';
  assert.ok(!L.imgUrl(u, 330).includes(','));
  assert.match(L.imgUrl(u, 330), /330px-Foo%2C_Bar\.jpg$/);
  assert.ok(!L.imgSrcset(u, [330, 500]).split(', ').some((p) => !/ \d+w$/.test(p)));
});

test('শুধু খোলা = open only (caution and closed excluded)', () => {
  const list = L.filterGuideSpots(spots, { ...base, openOnly: true }, 12);
  assert.ok(list.length > 0);
  assert.ok(list.every((s) => L.statusKind(s) === 'open'));
});

test('budget filter: within-amount semantics, null excluded', () => {
  const within2k = L.filterGuideSpots(spots, { ...base, budget: '2000' }, 12);
  const within5k = L.filterGuideSpots(spots, { ...base, budget: '5000' }, 12);
  assert.ok(within2k.every((s) => s.budget_min_bdt != null && s.budget_min_bdt <= 2000));
  assert.ok(within5k.every((s) => s.budget_min_bdt != null && s.budget_min_bdt <= 5000));
  assert.ok(within5k.some((s) => s.id === 'sajek-valley-39'),
    'Sajek 5000-7500 inside 5000 budget');
  assert.ok(!within5k.some((s) => s.id === 'chhera-dwip-28'),
    'null budget excluded, never 0');
});

test('cheapest sort: null budget (Chhera Dwip) is last, never ৳0 first', () => {
  const list = L.filterGuideSpots(spots, base, 12);
  assert.ok(list[0].budget_min_bdt > 0);
  const chhera = list.findIndex((s) => s.id === 'chhera-dwip-28');
  assert.ok(chhera > 0);
  assert.ok(list.slice(chhera).every((s) => s.budget_min_bdt == null),
    'all null-budget spots sort after priced ones');
});

test('recommendations exclude closed AND caution spots (incl. Upper Sangu)', () => {
  for (let month = 1; month <= 12; month++) {
    const { nowBest, cheapest } = L.recommend(spots, month);
    for (const s of [...nowBest, ...cheapest])
      assert.equal(L.statusKind(s), 'open', `${s.id} month ${month}`);
  }
  const upper = spots.find((s) => s.id.startsWith('upper-sangu'));
  assert.equal(L.statusKind(upper), 'closed', 'Upper Sangu must be closed');
});

/* ---------- C4: settle-up ---------- */
const A = { id: 'a1', name: 'আরিফ' };
const B = { id: 'b2', name: 'বাবু' };
const C = { id: 'c3', name: 'চন্দন' };

test('settle: A pays 900 for 3 -> B and C each owe A 300', () => {
  const r = L.settleCalc([A, B, C],
    [{ amount: 900, paid_by: L.personRef(A.id) }], []);
  assert.equal(r.rows.find((x) => x.id === 'a1').balance, 600);
  assert.deepEqual(
    r.transfers.map((t) => [t.fromId, t.toId, t.amount]).sort(),
    [['b2', 'a1', 300], ['c3', 'a1', 300]]);
});

test('settle: legacy name paid_by still resolves', () => {
  const r = L.settleCalc([A, B, C], [{ amount: 900, paid_by: 'আরিফ' }], []);
  assert.equal(r.rows.find((x) => x.id === 'a1').balance, 600);
});

test('settle: shared (সবাই) expense creates no debt', () => {
  const r = L.settleCalc([A, B, C], [{ amount: 900, paid_by: 'সবাই' }], []);
  assert.equal(r.sharedTotal, 900);
  assert.ok(r.rows.every((x) => x.balance === 0));
  assert.deepEqual(r.transfers, []);
});

test('settle: blank paid_by is shared, not "everyone owes, no creditor"', () => {
  const r = L.settleCalc([A, B], [{ amount: 500, paid_by: '' }], []);
  assert.ok(r.rows.every((x) => x.balance === 0));
  assert.deepEqual(r.transfers, []);
});

test('settle: mixed personal + shared', () => {
  // A pays 600 alone, 300 shared. Total 900, share 300.
  // A credited 600 + 100 shared = 700 -> +400; B, C credited 100 -> -200 each.
  const r = L.settleCalc([A, B, C], [
    { amount: 600, paid_by: L.personRef(A.id) },
    { amount: 300, paid_by: 'সবাই' },
  ], []);
  assert.deepEqual(r.rows.map((x) => x.balance), [400, -200, -200]);
});

test('settle: recorded settlement is subtracted, not re-suggested', () => {
  const expenses = [{ amount: 900, paid_by: L.personRef(A.id) }];
  const before = L.settleCalc([A, B, C], expenses, []);
  assert.equal(before.transfers.length, 2);
  const after = L.settleCalc([A, B, C], expenses, [
    { from_name: L.personRef(B.id), to_name: L.personRef(A.id), amount: 300, done: 1 },
    { from_name: L.personRef(C.id), to_name: L.personRef(A.id), amount: 300, done: 1 },
  ]);
  assert.ok(after.rows.every((x) => x.balance === 0), 'recheck must be zero');
  assert.deepEqual(after.transfers, [], 'paid transfer must not be suggested again');
});

test('settle: legacy name settlement also subtracted', () => {
  const r = L.settleCalc([A, B],
    [{ amount: 1000, paid_by: 'আরিফ' }],
    [{ from_name: 'বাবু', to_name: 'আরিফ', amount: 500, done: 1 }]);
  assert.deepEqual(r.transfers, []);
});

test('settle: deleted person expense is shared, no phantom creditor', () => {
  // D paid 900 then was deleted; A, B, C remain.
  const r = L.settleCalc([A, B, C],
    [{ amount: 900, paid_by: L.personRef('deleted-id') }], []);
  assert.equal(r.unattributedTotal, 900);
  assert.ok(r.rows.every((x) => x.balance === 0));
  assert.deepEqual(r.transfers, []);
  // Deleted by legacy name too.
  const r2 = L.settleCalc([A, B], [{ amount: 400, paid_by: 'গেছে-গা' }], []);
  assert.equal(r2.unattributedTotal, 400);
  assert.deepEqual(r2.transfers, []);
});

test('settle: duplicate names keyed by id, | in name safe', () => {
  const p1 = { id: 'x1', name: 'রাকিব|ভাই' };
  const p2 = { id: 'x2', name: 'রাকিব|ভাই' };
  const r = L.settleCalc([p1, p2],
    [{ amount: 1000, paid_by: L.personRef(p1.id) }], []);
  assert.deepEqual(r.rows.map((x) => [x.id, x.balance]),
    [['x1', 500], ['x2', -500]]);
  assert.deepEqual(r.transfers,
    [{ fromId: 'x2', from: 'রাকিব|ভাই', toId: 'x1', to: 'রাকিব|ভাই', amount: 500 }]);
  // Legacy name row with duplicate names is ambiguous -> shared, not guessed.
  const amb = L.settleCalc([p1, p2], [{ amount: 1000, paid_by: 'রাকিব|ভাই' }], []);
  assert.equal(amb.unattributedTotal, 1000);
  assert.deepEqual(amb.transfers, []);
});

test('settle: balances always sum to zero, transfers settle them', () => {
  const people = [A, B, C, { id: 'd4', name: 'দীপ' }];
  const r = L.settleCalc(people, [
    { amount: 1000, paid_by: L.personRef(A.id) },
    { amount: 333, paid_by: L.personRef(B.id) },
    { amount: 777, paid_by: 'সবাই' },
    { amount: 1, paid_by: '' },
  ], [{ from_name: L.personRef(C.id), to_name: L.personRef(A.id), amount: 100, done: 1 }]);
  assert.equal(r.rows.reduce((s, x) => s + x.balance, 0), 0);
  const bal = new Map(r.rows.map((x) => [x.id, x.balance]));
  for (const t of r.transfers) {
    bal.set(t.fromId, bal.get(t.fromId) + t.amount);
    bal.set(t.toId, bal.get(t.toId) - t.amount);
  }
  assert.ok([...bal.values()].every((v) => v === 0));
});

test('settle: 1000/3 largest remainder — 333 + 334, no taka lost', () => {
  const r = L.settleCalc([A, B, C],
    [{ amount: 1000, paid_by: 'id:' + A.id }], []);
  assert.equal(r.rows.reduce((sum, row) => sum + row.balance, 0), 0);
  assert.deepEqual(r.transfers.map((t) => t.amount).sort((x, y) => x - y), [333, 334]);
  assert.equal(r.transfers.reduce((sum, t) => sum + t.amount, 0), 667);
});

/* ---------- Batch D: structured spot data ---------- */
test('structured data: basis fields, regions, popularity single source', () => {
  const data = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'public', 'data', 'spots.json'), 'utf8'));
  assert.equal(data.budget_checked_at, '2026-12');
  assert.equal(data.regions.length, 6);
  const regionIds = new Set(data.regions.map((r) => r.id));
  const ranks = spots.map((s) => s.popularity_rank).filter((x) => x != null);
  assert.equal(new Set(ranks).size, ranks.length, 'popularity_rank unique');
  for (const s of spots) {
    assert.ok(regionIds.has(s.region_id), s.id + ' region_id known');
    for (const legacy of ['district', 'type', 'region', 'region_group',
      'budget_basis_bn', 'prices_checked'])
      assert.ok(!(legacy in s), `${s.id} legacy ${legacy} removed`);
    // Card basis: city + duration + range, unknowns labelled.
    const sentence = L.budgetBasisSentence(s);
    assert.match(sentence, /জনপ্রতি আনুমানিক/);
    if (!s.from_city_bn) assert.match(sentence, /শুরুর শহর জানা নেই/);
    if (!s.duration_kind) assert.match(sentence, /সময়কাল জানা নেই/);
  }
  // Known prices unchanged by the migration (spot checks).
  const byId = (id) => spots.find((s) => s.id === id);
  assert.deepEqual([byId('sajek-valley-39').budget_min_bdt,
    byId('sajek-valley-39').budget_max_bdt], [5000, 7500]);
  assert.deepEqual([byId('cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20').budget_min_bdt,
    byId('cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20').budget_max_bdt], [3200, 4500]);
  assert.equal(byId('chhera-dwip-28').budget_min_bdt, null);
  // Region filter uses region_id; budget filter still includes Sajek.
  const bandarban = L.filterGuideSpots(spots, { ...base, region: 'bandarban' }, 12);
  assert.equal(bandarban.length, 20);
  const within5k = L.filterGuideSpots(spots, { ...base, budget: '5000' }, 12);
  assert.ok(within5k.some((s) => s.id === 'sajek-valley-39'));
});

test('structured data: validation rejects legacy/bad fields', () => {
  const { validateSpots } = require('../scripts/validate-data.js');
  const data = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'public', 'data', 'spots.json'), 'utf8'));
  assert.deepEqual(validateSpots(data), []);
  const clone = () => JSON.parse(JSON.stringify(data));
  let bad = clone(); bad.spots[0].budget_basis_bn = 'prose';
  assert.ok(validateSpots(bad).some((e) => e.includes('legacy field')));
  bad = clone(); bad.spots[0].duration_kind = 'weekend';
  assert.ok(validateSpots(bad).some((e) => e.includes('duration_kind')));
  bad = clone(); bad.spots[0].region_id = 'nowhere';
  assert.ok(validateSpots(bad).some((e) => e.includes('region_id')));
  bad = clone(); bad.spots[0].district_bn = 'Bandarban';
  assert.ok(validateSpots(bad).some((e) => e.includes('must be Bangla')));
  bad = clone(); bad.spots[1].popularity_rank = bad.spots[0].popularity_rank;
  assert.ok(validateSpots(bad).some((e) => e.includes('popularity_rank')));
  bad = clone(); delete bad.budget_checked_at;
  assert.ok(validateSpots(bad).some((e) => e.includes('budget_checked_at')));
});
