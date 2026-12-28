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
  assert.equal(saintMartin.length, 1);
  assert.match(saintMartin[0].name_en, /Saint Martin/);

  const rangamati = L.searchSpots(spots, 'রাঙামাটি');
  assert.ok(rangamati.length >= 3 && rangamati.length <= 8,
    `রাঙামাটি -> ${rangamati.length}`);
  assert.ok(rangamati.every((s) =>
    L.normalizeSearch(s.district + s.name_bn).includes(L.normalizeSearch('রাঙামাটি'))));

  const cox = L.searchSpots(spots, 'কক্সবাজার');
  assert.ok(cox.length >= 5 && cox.length <= 12, `কক্সবাজার -> ${cox.length}`);
  assert.ok(cox.every((s) =>
    L.normalizeSearch(s.district + s.name_bn).includes(L.normalizeSearch('কক্সবাজার'))));
});

test('search: ঝর্ণা finds waterfalls via type/name', () => {
  const falls = L.searchSpots(spots, 'ঝর্ণা');
  assert.ok(falls.length > 0, 'ঝর্ণা must find waterfalls');
  assert.ok(falls.every((s) =>
    L.normalizeSearch([s.name_bn, s.name_en, s.district, s.type].join(' '))
      .includes(L.normalizeSearch('ঝর্ণা'))));
});

test('search: region_group mega-string is not searched', () => {
  // চট্টগ্রাম appears in the mega-string but only real Chattogram spots match.
  const hits = L.searchSpots(spots, 'চট্টগ্রাম');
  assert.ok(hits.length < 24, `চট্টগ্রাম -> ${hits.length}, mega-string leaked`);
});

/* ---------- filters / data rules ---------- */
const base = { q: '', region: 'সব', budget: 'সব', season: 'সব', openOnly: false, sort: 'budget' };

test('শুধু খোলা = open only (caution and closed excluded)', () => {
  const list = L.filterSpots(spots, { ...base, openOnly: true }, 12);
  assert.ok(list.length > 0);
  assert.ok(list.every((s) => L.statusKind(s) === 'open'));
});

test('budget filter uses budget_min, boundaries do not overlap, null excluded', () => {
  const cheap = L.filterSpots(spots, { ...base, budget: 'কম' }, 12);
  const mid = L.filterSpots(spots, { ...base, budget: 'মাঝারি' }, 12);
  const high = L.filterSpots(spots, { ...base, budget: 'বেশি' }, 12);
  assert.ok(cheap.every((s) => s.budget_min_bdt != null && s.budget_min_bdt <= 2000));
  assert.ok(mid.every((s) => s.budget_min_bdt > 2000 && s.budget_min_bdt <= 5000));
  assert.ok(high.every((s) => s.budget_min_bdt > 5000));
  const ids = new Set([...cheap, ...mid, ...high].map((s) => s.id));
  assert.equal(ids.size, cheap.length + mid.length + high.length, 'no overlap');
  assert.ok(!ids.has('chhera-dwip-28'), 'null budget in no budget bucket');
});

test('cheapest sort: null budget (Chhera Dwip) is last, never ৳0 first', () => {
  const list = L.filterSpots(spots, base, 12);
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
