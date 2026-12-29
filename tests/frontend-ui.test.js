'use strict';
/* Worker A frontend UI: pure helpers extracted from public/js/app.js
   (between the pure-helpers markers) + source-level UI guarantees. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public/css/styles.css'), 'utf8');
const spots = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'public/data/spots.json'), 'utf8')).spots;
const byId = (id) => spots.find((s) => s.id === id);

/* Search/filter/status/img helpers live in shared logic.js (the real
   implementation the app uses); remaining display helpers are extracted
   from app.js between the pure-helpers markers. */
const L = require('../public/js/logic.js');
const block = app.match(
  /\/\* pure-helpers:start[\s\S]*?\*\/([\s\S]*?)\/\* pure-helpers:end/)[1];
const H = { ...L, isClosedSpot: L.isClosed,
  ...new Function(block + `; return { districtBn, typeBn, sourceName,
  mapLinks, bookingUrl, lastVerifiedLabel, fieldText };`)() };

test('search: Cox Bazar / aliases / Bangla variants match', () => {
  assert.ok(H.spotMatchesSearch(
    byId('cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20'), 'Cox Bazar'));
  assert.ok(H.spotMatchesSearch(byId('saint-martin-island-27'), 'saint martin'));
  assert.ok(H.spotMatchesSearch(byId('saint-martin-island-27'), 'সেন্ট মার্টিন'));
  assert.ok(H.spotMatchesSearch(byId('rangamati-hanging-bridge-36'), 'রাঙ্গামাটি'));
  assert.ok(H.spotMatchesSearch(
    { name_bn: 'x', name_en: 'y', district: 'z', aliases: ['Foo Bar'] },
    'foo bar'));
  assert.ok(H.spotMatchesSearch(
    { name_bn: 'x', name_en: 'y', district: 'z', search_aliases: ['Baz'] },
    'baz'));
  assert.equal(H.normalizeSearchText("Cox's  Bazar"), 'coxsbazar');
});

test('search: no-result suggestions are close and clickable names', () => {
  const sug = H.searchSuggestions(spots, 'saint martn');
  assert.ok(sug.length >= 1);
  assert.equal(sug[0].id, 'saint-martin-island-27');
  assert.equal(H.searchSuggestions(spots, 'সাজেকক')[0].id, 'sajek-valley-39');
  assert.match(app, /data-suggest/);
  assert.match(app, /আপনি কি এগুলোর কোনোটা খুঁজছিলেন/);
});

test('budget filter: within-amount semantics (Sajek at 5000)', () => {
  assert.equal(H.budgetWithin(byId('sajek-valley-39'), '5000'), true);
  assert.equal(H.budgetWithin(byId('sajek-valley-39'), '2000'), false);
  assert.equal(H.budgetWithin(byId('chhera-dwip-28'), '10000'), false);
  assert.equal(H.budgetWithin(byId('chhera-dwip-28'), 'সব'), true);
  assert.deepEqual(H.BUDGET_OPTIONS.map((o) => o[1]),
    ['সব বাজেট', '৳২ হাজারের মধ্যে', '৳৫ হাজারের মধ্যে', '৳১০ হাজারের মধ্যে']);
  const within5k = H.filterGuideSpots(spots,
    { q: '', region: 'সব', budget: '5000', season: 'সব',
      openOnly: false, sort: 'budget' }, 12);
  assert.ok(within5k.some((s) => s.id === 'sajek-valley-39'));
  assert.ok(within5k.every((s) => s.budget_min_bdt <= 5000));
});

test('closed/restricted: detected, never promoted, no go-now season', () => {
  assert.equal(H.isClosedSpot(byId('sajek-valley-39')), true);
  assert.equal(H.isClosedSpot(byId('saint-martin-island-27')), false);
  const popular = H.filterGuideSpots(spots,
    { q: '', region: 'সব', budget: 'সব', season: 'সব',
      openOnly: false, sort: 'popular' }, 12);
  assert.equal(popular[0].id, 'saint-martin-island-27');
  const firstClosed = popular.findIndex((s) => H.isClosedSpot(s));
  assert.ok(popular.slice(firstClosed).every((s) => H.isClosedSpot(s)),
    'closed spots sit after every open/caution spot in popular order');
  const nowBest = H.filterGuideSpots(spots,
    { q: '', region: 'সব', budget: 'সব', season: 'এখন',
      openOnly: false, sort: 'popular' }, 12);
  assert.ok(nowBest.every((s) => !H.isClosedSpot(s)));
  assert.match(app, /খোলা থাকলে সেরা/);
  assert.match(app, /ট্রিপ বানানো যাচ্ছে না — জায়গাটা এখন বন্ধ/);
  assert.match(app, /হোটেল দেখা যাচ্ছে না — জায়গাটা এখন বন্ধ/);
});

test('budget basis/duration derived from data, missing labelled', () => {
  assert.equal(H.durationLabel(byId('sajek-valley-39')), '১ রাত');
  assert.equal(H.budgetBasis(byId('saint-martin-island-27')).city, 'চট্টগ্রাম');
  assert.equal(H.durationLabel({}), null);
  assert.equal(H.budgetBasis({}).city, null);
  assert.equal(H.dhakaEstimate(byId('sajek-valley-39')), null);
  assert.match(app, /শুরুর শহর জানা নেই/);
  assert.match(app, /সময়কাল জানা নেই/);
  assert.match(app, /ঢাকা থেকে হিসাব এখনো যোগ হয়নি/);
});

test('booking/map/source helpers: honest, no affiliate, named sources', () => {
  const url = H.bookingUrl(byId('saint-martin-island-27'));
  assert.match(url, /booking\.com\/searchresults\.html\?ss=/);
  assert.doesNotMatch(url, /aid=|affiliate/);
  const dated = H.bookingUrl(byId('saint-martin-island-27'),
    { checkin: '2027-01-10', checkout: '2027-01-12', adults: 3 });
  assert.match(dated, /checkin=2027-01-10/);
  assert.match(dated, /group_adults=3/);
  assert.match(app, /Booking\.com-এ হোটেল দেখুন/);
  assert.match(app, /affiliate লিংক নয়, আমরা কমিশন পাই না/);
  const maps = H.mapLinks(byId('sajek-valley-39'));
  assert.match(maps.osm, /openstreetmap\.org/);
  assert.match(maps.google, /google\.com\/maps/);
  assert.equal(H.mapLinks({}), null);
  assert.equal(H.sourceName('https://en.wikipedia.org/wiki/Sajek'), 'উইকিপিডিয়া');
  assert.equal(H.fieldText('jana nei'), null);
  assert.equal(H.lastVerifiedLabel(byId('sajek-valley-39')), 'ডিসেম্বর ২০২৬');
});

test('district/type display in Bangla', () => {
  assert.equal(H.districtBn('Sylhet (Gowainghat)'), 'সিলেট (গোয়াইনঘাট)');
  assert.equal(H.districtBn('বান্দরবান (Bandarban)'), 'বান্দরবান');
  assert.equal(H.typeBn('পাহাড় / viewpoint'), 'পাহাড় / ভিউপয়েন্ট');
});

test('login return: intended trip destination stored for email+Google', () => {
  assert.match(app, /sessionStorage\.setItem\('pendingPath', '#\/trips\/new'\)/);
  assert.match(app, /function startTripFromSpot/);
  assert.match(app, /এই জায়গায় ট্রিপ বানান/);
  // Logged-out welcome card must not mention the bell/খবর.
  const loggedOut = app.split('if (!me) return `<section class="onboarding"')[1]
    .split('</section>`;')[0];
  assert.doesNotMatch(loggedOut, /খবর|🔔/);
});

test('cards are real links; gallery dot/loading CSS fixed', () => {
  assert.match(app, /<a class="card spot-card"[^>]*href="#\/spot\//);
  assert.match(app, /<a class="mini-spot"[^>]*href="#\/spot\//);
  assert.match(css, /\.dot\.on\{background:none\}/);
  assert.match(app, /gallery-loading/);
  assert.match(app, /ছবি আসছে…/);
  assert.match(css, /\.chips-wrap\{flex-wrap:wrap/);
});

test('no replacement chars / broken অপশন in app.js or index.html', () => {
  const index = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.ok(!app.includes('\uFFFD'));
  assert.ok(!index.includes('\uFFFD'));
  assert.match(app, /আমার ট্রিপ দেখুন/);
  assert.doesNotMatch(app, /Password, bKash PIN, phone number/);
  assert.match(app, /পাসওয়ার্ড, bKash PIN, ফোন নম্বর এখানে লিখবেন না/);
  assert.match(app, /ট্রিপ কীভাবে বানাব\? \(লগইন লাগবে\?\)/);
});
