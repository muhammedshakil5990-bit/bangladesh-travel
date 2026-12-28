'use strict';
/* Pure logic shared by the browser app and the Node tests
   (tests/logic.test.js). No DOM, no fetch here.
   Browser: window.TravelLogic · Node: module.exports */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TravelLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {

  /* ---------- status ---------- */
  function statusKind(spot) {
    const s = String((spot && spot.status_dec_2026) || '');
    if (s.startsWith('closed')) return 'closed';
    if (s.startsWith('caution')) return 'caution';
    return 'open';
  }
  const isClosed = (spot) => statusKind(spot) === 'closed';

  /* ---------- search (C3) ----------
     Search name_bn / name_en / district / type ONLY. The old code also
     searched region_group, whose mega-string value
     "কক্সবাজার, সেন্টমার্টিন, চট্টগ্রাম, রাঙামাটি, সাজেক" made each of
     those queries return all 24 spots in the group. */
  function normalizeSearch(s) {
    return String(s ?? '')
      .toLowerCase()
      .replace(/[\s\-_·,()/'’]+/g, '')   // সেন্টমার্টিন == সেন্ট মার্টিন
      .replace(/ঙ্গ/g, 'ঙ')               // রাঙামাটি == রাঙ্গামাটি
      .replace(/ঝরনা/g, 'ঝর্ণা')
      .replace(/জলপ্রপাত/g, 'ঝর্ণা');      // waterfall synonym
  }
  function spotMatchesQuery(spot, q) {
    const needle = normalizeSearch(q);
    if (!needle) return true;
    const hay = normalizeSearch(
      [spot.name_bn, spot.name_en, spot.district, spot.type].filter(Boolean).join(' '));
    return hay.includes(needle);
  }
  const searchSpots = (spots, q) => spots.filter((s) => spotMatchesQuery(s, q));

  /* ---------- filtering / sorting ----------
     Budget chips filter on budget_min_bdt ("শুরু ৳X থেকে" = starts at),
     boundaries do not overlap, and a spot with unknown (null) budget is
     never treated as ৳0: it is excluded from budget filters and sorts
     last in cheapest-first order.
     "শুধু খোলা" means open only — caution and closed are both excluded
     (caution spots stay visible, labelled, when the filter is off). */
  function filterSpots(spots, state, curMonth) {
    const cur = curMonth || (new Date().getMonth() + 1);
    const list = spots.filter((s) => {
      if (state.region && state.region !== 'সব' && s.region_group !== state.region) return false;
      if (state.openOnly && statusKind(s) !== 'open') return false;
      const min = s.budget_min_bdt;
      if (state.budget === 'কম' && !(min != null && min <= 2000)) return false;
      if (state.budget === 'মাঝারি' && !(min != null && min > 2000 && min <= 5000)) return false;
      if (state.budget === 'বেশি' && !(min != null && min > 5000)) return false;
      if (state.season === 'এখন' && !(s.best_months?.includes(cur) && !isClosed(s))) return false;
      if (state.season === 'শীত' && !s.best_months?.some((m) => [11, 12, 1, 2].includes(m))) return false;
      if (state.season === 'বর্ষা' && !s.best_months?.some((m) => [6, 7, 8, 9].includes(m))) return false;
      if (state.q && !spotMatchesQuery(s, state.q)) return false;
      return true;
    });
    list.sort((a, b) => {
      if (state.sort === 'budget') {
        const am = a.budget_min_bdt, bm = b.budget_min_bdt;
        if (am == null && bm == null) return a.name_bn.localeCompare(b.name_bn, 'bn');
        if (am == null) return 1;    // unknown budget last, never "cheapest"
        if (bm == null) return -1;
        return am - bm || a.name_bn.localeCompare(b.name_bn, 'bn');
      }
      return a.name_bn.localeCompare(b.name_bn, 'bn');
    });
    return list;
  }

  /* Recommendations (এখন সেরা / বাজেটে সেরা): only fully open spots —
     closed AND caution spots never appear as a recommendation. */
  function recommend(spots, curMonth, limit = 3) {
    const cur = curMonth || (new Date().getMonth() + 1);
    const eligible = spots.filter((s) => statusKind(s) === 'open');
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

  return { statusKind, isClosed, normalizeSearch, spotMatchesQuery, searchSpots,
    filterSpots, recommend, SHARED, personRef, resolvePersonRef,
    personRefLabel, settleCalc };
});
