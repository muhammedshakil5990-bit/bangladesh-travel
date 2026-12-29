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
  ...new Function(block + `; return { sourceName, mapLinks, bookingUrl, bookingExampleDates, nearbySpots, chatLinkifyHtml };`)() };

test('search: Cox Bazar / aliases / Bangla variants match', () => {
  assert.ok(H.spotMatchesSearch(
    byId('cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20'), 'Cox Bazar'));
  assert.ok(H.spotMatchesSearch(byId('saint-martin-island-27'), 'saint martin'));
  assert.ok(H.spotMatchesSearch(byId('saint-martin-island-27'), 'সেন্ট মার্টিন'));
  assert.ok(H.spotMatchesSearch(byId('rangamati-hanging-bridge-36'), 'রাঙ্গামাটি'));
  assert.ok(H.spotMatchesSearch(
    { name_bn: 'x', name_en: 'y', district_bn: 'z', aliases: ['Foo Bar'] },
    'foo bar'));
  // Legacy speculative alias field must NOT be read (Batch D).
  assert.equal(H.spotMatchesSearch(
    { name_bn: 'x', name_en: 'y', district_bn: 'z', search_aliases: ['Baz'] },
    'baz'), false);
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

test('budget basis/duration from structured fields, missing labelled', () => {
  assert.equal(H.durationLabel(byId('sajek-valley-39')), '১ রাত');
  assert.equal(H.durationLabel(byId('cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20')), '২ রাত');
  assert.equal(H.budgetBasis(byId('saint-martin-island-27')).city, 'চট্টগ্রাম');
  assert.equal(H.budgetBasis(byId('padma-bridge-and-mawa-ghat-63')).city, 'ঢাকা');
  assert.equal(H.durationLabel(byId('padma-bridge-and-mawa-ghat-63')), 'একদিনের ট্রিপ');
  assert.equal(H.budgetBasis(byId('puthia-temple-complex-76')).city, null);
  assert.match(H.budgetBasisSentence(byId('sajek-valley-39')),
    /১ রাত ধরে · গ্রুপ ৩–৪ জন.*চট্টগ্রাম থেকে.*ঢাকা থেকে হিসাব এখনো যোগ হয়নি/);
  assert.match(H.budgetBasisSentence(byId('patenga-sea-beach-29')),
    /সময়কাল জানা নেই/);
  assert.equal(H.durationLabel({}), null);
  assert.equal(H.budgetBasis({}).city, null);
  assert.equal(H.dhakaEstimate(byId('sajek-valley-39')), null);
  assert.match(H.dhakaEstimate(byId('sonargaon-and-panam-city-58')), /৳৫০০–৳৮০০/);
  // Prose must never be parsed again: legacy fields are ignored.
  assert.equal(H.durationLabel({ budget_basis_bn: '২ দিন ১ রাত ধরে' }), null);
  assert.equal(H.budgetBasis({ budget_basis_bn: 'চট্টগ্রাম থেকে' }).city, null);
  assert.match(app, /শুরুর শহর জানা নেই/);
  assert.match(app, /সময়কাল জানা নেই/);
  assert.match(app, /ঢাকা থেকে হিসাব এখনো যোগ হয়নি/);
});

test('booking/map/source helpers: honest, no affiliate, named sources', () => {
  const today = new Date('2026-12-29T00:00:00Z');
  const url = H.bookingUrl(byId('saint-martin-island-27'), { today });
  assert.match(url, /booking\.com\/searchresults\.html\?ss=/);
  assert.doesNotMatch(url, /aid=|affiliate/);
  // Destination: island itself, never bare "Saint Martin" (Chattogram hotel).
  assert.match(decodeURIComponent(url.replace(/\+/g,' ')), /ss=Saint Martin's Island, Cox's Bazar, Bangladesh/);
  // Example dates prefilled so Booking shows prices, not a blank calendar.
  assert.match(url, /checkin=2027-01-12/);
  assert.match(url, /checkout=2027-01-14/);
  assert.match(url, /group_adults=2/);
  assert.match(url, /no_rooms=1/);
  assert.deepEqual(H.bookingExampleDates(today),
    { checkin: '2027-01-12', checkout: '2027-01-14' });
  const dated = H.bookingUrl(byId('saint-martin-island-27'),
    { checkin: '2027-01-10', checkout: '2027-01-12', adults: 3 });
  assert.match(dated, /checkin=2027-01-10/);
  assert.match(dated, /group_adults=3/);
  // Nearest hotel town mapping for remote/other spots.
  assert.match(decodeURIComponent(H.bookingUrl(
    byId('cox-s-bazar-sea-beach-laboni-sugandha-kolatoli-20'), { today }).replace(/\+/g, ' ')),
    /ss=Cox's Bazar, Bangladesh/);
  assert.match(decodeURIComponent(H.bookingUrl(
    byId('dhaka-lalbagh-fort-ahsan-manzil-old-dhaka-food-hatirjheel-na-57'), { today }).replace(/\+/g, ' ')),
    /ss=Dhaka, Bangladesh/);
  assert.match(decodeURIComponent(H.bookingUrl(byId('nilachal-1'), { today }).replace(/\+/g, ' ')),
    /ss=Bandarban, Bangladesh/);
  assert.ok(spots.every((s) => /, Bangladesh$/.test(s.booking_dest)
    && s.booking_dest_bn && typeof s.booking_nearby === 'boolean'));
  assert.match(app, /Booking\.com-এ হোটেল দেখুন/);
  assert.match(app, /তারিখ বদলে নিতে পারবেন, এটা খালি থাকার নিশ্চয়তা নয়/);
  assert.match(app, /কাছের শহর/);
  assert.match(app, /affiliate লিংক নয়, আমরা কমিশন পাই না/);
  const maps = H.mapLinks(byId('sajek-valley-39'));
  assert.match(maps.osm, /openstreetmap\.org/);
  assert.match(maps.google, /google\.com\/maps/);
  assert.equal(H.mapLinks({}), null);
  assert.equal(H.sourceName('https://en.wikipedia.org/wiki/Sajek'), 'উইকিপিডিয়া');
  assert.equal(H.checkedLabelBn('2026-12'), 'ডিসেম্বর ২০২৬');
  assert.equal(H.checkedLabelBn(''), null);
});

test('district/type are canonical Bangla in data (no translation dict)', () => {
  assert.ok(spots.every((x) => !/[A-Za-z]{3,}/.test(x.district_bn + x.type_bn + x.area_bn)));
  assert.doesNotMatch(app, /PLACE_BN|districtBn|typeBn/);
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

test('আমাদের টিম: Founder/Developer credit with photos on About, linked from footer', () => {
  const about = fs.readFileSync(path.join(ROOT, 'public/about.html'), 'utf8');
  const index = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.match(about, /id="team"/);
  assert.match(about, /আমাদের টিম/);
  assert.match(about, /মোহাম্মদ সোহেল/);
  assert.match(about, /মোহাম্মদ শাকিল/);
  assert.equal((about.match(/team-role">Founder</g) || []).length, 1);
  assert.equal((about.match(/team-role">Developer</g) || []).length, 1);
  assert.ok(about.indexOf('মোহাম্মদ শাকিল') < about.indexOf('মোহাম্মদ সোহেল'), 'Founder first');
  assert.match(about, /src="\/assets\/team\/mohammad-shakil\.webp" alt="মোহাম্মদ শাকিলের ছবি"/);
  assert.match(about, /src="\/assets\/team\/mohammad-sohel\.webp" alt="মোহাম্মদ সোহেলের ছবি"/);
  const photoData = fs.readFileSync(path.join(ROOT, 'functions/assets/team/_photos-data.js'), 'utf8');
  for (const photo of ['mohammad-shakil.webp', 'mohammad-sohel.webp']) {
    assert.ok(photoData.includes(`'${photo}':`), photo);
  }
  assert.match(index, /href="\/about#team">আমাদের টিম/);
  assert.match(css, /\.team-grid\{display:grid/);
});

test('mobile audit batch 1: bubble/tabs/chips/mini-spot/scroll/print CSS', () => {
  // Bubble above the trip tab bar; hidden while a sheet/panel is open.
  assert.match(css, /body:has\(\.tabs\) \.ai-bubble\{bottom:calc\(72px/);
  assert.match(css, /body:has\(\.sheet\) \.ai-bubble/);
  assert.match(css, /body:has\(\.ai-panel:not\(\[hidden\]\)\) \.ai-bubble/);
  // Update bar above the bubble (and above the raised trip bubble).
  assert.match(css, /\.update-bar\{bottom:calc\(84px/);
  assert.match(css, /body:has\(\.tabs\) \.update-bar\{bottom:calc\(144px/);
  // Longest region chip can shrink/wrap inside the panel at 320px.
  assert.match(css, /\.chips-wrap \.chip\{flex:0 1 auto;max-width:100%;white-space:normal/);
  // Mini-spot price stacks under the name on mobile (grid row 2).
  assert.match(css, /\.mini-spot\{grid-template-columns:56px minmax\(0,1fr\)\}/);
  assert.match(css, /\.mini-price\{grid-column:2/);
  assert.match(css, /\.mini-price-note\{white-space:normal\}/);
  // Tabs match the 12px mobile padding; footer clears bubble+tabs.
  assert.match(css, /\.tabs\{margin:24px -12px -32px\}/);
  assert.match(css, /body:has\(\.tabs\) \.footer-bottom-inner\{padding-bottom:calc\(148px/);
  // Jump targets clear the sticky topbar.
  assert.match(css, /#guide,\.guide,section\[id\],\.section\[id\]\{scroll-margin-top:84px\}/);
  // SPA print: chrome hidden, content sections kept together.
  const print = css.split('@media print{')[1];
  assert.ok(print, 'print CSS exists');
  for (const sel of ['.topbar', '.ai-bubble', '.ai-panel', '.tabs', '.btn'])
    assert.ok(print.includes(sel), 'print hides ' + sel);
  assert.match(print, /break-inside:avoid/);
});

test('mobile audit batch 1: AI panel keyboard + SPA nearby places', () => {
  assert.match(app, /window\.visualViewport\?\.addEventListener\('resize', fitAiPanel\)/);
  assert.match(app, /window\.innerHeight - vv\.offsetTop - vv\.height/);
  assert.match(app, /আশেপাশের জায়গা \(দূরত্ব অনুযায়ী\)/);
  assert.match(app, /দূরত্ব সোজা রেখায় \(রাস্তার দূরত্ব নয়\)/);
  // Same haversine list as the prerendered page: nearest first, 6 max,
  // approx flag when either end's coordinates are approximate.
  const near = H.nearbySpots(byId('nilgiri'), spots);
  assert.equal(near.length, 6);
  assert.equal(near[0].spot.id, 'rijuk-waterfall-19');
  assert.ok(near.every((n, i) => i === 0 || near[i - 1].km <= n.km));
  assert.ok(near.some((n) => n.approx), 'approx distances are flagged');
  assert.deepEqual(H.nearbySpots({}, spots), []);
  assert.ok(spots.every((s) => H.nearbySpots(s, spots).length === 6),
    'every spot page gets a nearby list');
});

test('mobile audit batch 2: row-crush classes in app.js', () => {
  // Semantic row classes the mobile two-line layout keys off.
  for (const cls of ['expense-row', 'member-row', 'friend-row',
    'invite-picker-row', 'invite-link-row', 'person-row', 'settle-row',
    'transfer-row', 'booking-row', 'category-row', 'idea-row',
    'trip-list', 'trip-card', 'trx-line', 'trx-chip', 'row-amount',
    'plan-time'])
    assert.ok(app.includes(cls), 'app.js uses ' + cls);
  // Plan time field: class, not an inline flex the CSS cannot override.
  assert.doesNotMatch(app, /planTime-[^>]*style="flex/);
});

test('mobile audit batch 2: two-line rows, chips, forms, strip CSS', () => {
  const mobile = css.split('mobile audit batch 2')[1].split('@media print')[0];
  assert.ok(mobile, 'batch 2 CSS block exists');
  assert.match(mobile, /@media\(max-width:640px\)\{/);
  // Name/description gets the top line; amount/actions wrap below,
  // indented under the text (44px icon/avatar + 10px gap).
  assert.match(mobile, /\.idea-row>\.grow\{flex:1 1 calc\(100% - 56px\)\}/);
  assert.match(mobile, /\.member-row>\.grow/);
  assert.ok(mobile.includes('.friend-row>.friend-actions,'));
  assert.match(mobile, /\.idea-row select\{margin-left:54px\}/);
  assert.match(mobile, /\.transfer-row>\.grow\{flex:1 1 100%\}/);
  assert.match(mobile, /\.invite-picker-row>\.grow\{flex:1 1 calc\(100% - 110px\);/);
  // Row buttons (icon-only deletes included) are 44px targets.
  assert.match(mobile, /\.row \.btn,\.friend-actions \.btn\{min-width:44px;min-height:44px\}/);
  // Long chips / TrxID / booking refs wrap instead of overflowing.
  assert.match(mobile, /\.role-chip\{display:inline-block;max-width:100%;white-space:normal;/);
  assert.match(mobile, /\.trx-chip\{[^}]*overflow-wrap:anywhere/);
  assert.match(mobile, /\.booking-row \.grow \.muted[^{]*\{overflow-wrap:anywhere\}/);
  // Trip list: one card per line, sub-line no longer ellipsised.
  assert.match(mobile, /\.trip-grid\{grid-template-columns:1fr\}/);
  assert.match(mobile, /\.trip-card \.spot-sub\{white-space:normal;/);
  // Inline forms stack deliberately; booking fields + date shrink.
  assert.match(mobile, /\.inline-form \.plan-time\{flex:1 1 100%;min-width:0;max-width:100%\}/);
  assert.match(mobile, /\.inline-form \.field-mini\.grow\{flex:1 1 100%;/);
  assert.match(mobile, /\.inline-form \.btn\{flex:1 1 100%;min-height:48px\}/);
  assert.match(mobile, /input\[type=date\]\{min-width:0;max-width:100%\}/);
  // Member strip invite button: deliberate full-width second line.
  assert.match(mobile, /\.member-strip>\.btn\{flex:1 1 100%;min-height:48px\}/);
  // Username scales to the phone instead of breaking mid-name.
  assert.match(mobile, /\.username-big\{font-size:clamp\(19px,6\.2vw,28px\)/);
  // Desktop plan-time width preserved outside the mobile block.
  assert.match(css, /\.inline-form \.plan-time\{flex:0 1 130px\}/);
});

test('footer redesign: brand anchor, link columns, trust, bottom bar everywhere', () => {
  const index = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  for (const page of ['index.html', 'about.html', 'privacy.html', 'terms.html']) {
    const html = fs.readFileSync(path.join(ROOT, 'public', page), 'utf8');
    assert.match(html, /class="footer"/, page);
    assert.match(html, /logo-wide-green\.svg\?v=[0-9a-f]{10}/, page + ' green logo versioned');
    assert.match(html, /৮৪টি জায়গার গাইড/, page);
    assert.match(html, /সরাসরি আবহাওয়া/, page);
    for (const h of ['ঘুরতে যান', 'ছুটি প্ল্যান', 'সাহায্য'])
      assert.ok(html.includes(`<h2>${h}</h2>`), page + ' col ' + h);
    assert.match(html, /© ২০২৬ ছুটি প্ল্যান/, page);
    assert.match(html, /বাংলাদেশে তৈরি/, page);
    assert.match(html, /href="\/about#team">আমাদের টিম/, page);
  }
  assert.match(index, /id="footerInstall"/);
  assert.match(index, /id="footerAi"/);
  assert.match(index, /id="footerTop"/);
  assert.match(app, /footerAi.*aiBubble|aiBubble.*footerAi/s);
  assert.match(css, /\.footer\{background:#007333/);
  assert.match(css, /\.footer-cols\{display:grid;grid-template-columns:repeat\(3,1fr\)/);
  assert.match(css, /\.footer-col a,\.footer-link-btn\{display:flex;align-items:center;min-height:44px/);
  // Bubble clearance moved to bottom bar inner.
  assert.match(css, /body:has\(\.tabs\) \.footer-bottom-inner\{padding-bottom:calc\(148px/);
  const pre = fs.readFileSync(path.join(ROOT, 'scripts/prerender.js'), 'utf8');
  assert.match(pre, /function footerHtml\(\)/);
  assert.equal((pre.match(/\$\{footerHtml\(\)\}/g) || []).length, 2);
});

test('mini-spot overlap fix: basis under name, price column price-only', () => {
  // Markup: basis small under name/district; right column is the short
  // range only — the long budgetBasisLine must not be in mini rows.
  const mini = app.match(/function miniSpot\(spot\) \{([\s\S]*?)\n\}/)[1];
  assert.match(mini, /mini-basis">\$\{esc\(budgetBasisText\(spot\)\)\}/);
  assert.match(mini, /mini-budget">\$\{budgetRangeLabel\(spot\)\}/);
  assert.doesNotMatch(mini, /budgetBasisLine/);
  // Grid with a shrinkable middle column; no 46vw basis column remains.
  assert.match(css, /\.mini-spot\{display:grid;grid-template-columns:64px minmax\(0,1fr\) auto/);
  assert.doesNotMatch(css, /\.mini-budget\{[^}]*46vw/);
  assert.match(css, /\.mini-spot strong\{overflow-wrap:break-word\}/);
  // Tablet half-width preview: price under name too.
  assert.match(css, /@media\(min-width:720px\) and \(max-width:899px\)\{\s*\.mini-spot\{grid-template-columns:64px minmax\(0,1fr\)\}/);
});

test('chat audit: sync polling, races, stable client_id, mark-read rules', () => {
  // Sync endpoint with ids cap + after cursor; graceful fallback.
  assert.match(app, /messages\/sync/);
  assert.match(app, /ids: st\.messages\.slice\(-200\)\.map/);
  assert.match(app, /after: last \? last\.id : null/);
  assert.match(app, /fall back to the/);
  // In-flight poll guard + per-state capture (no trip contamination).
  assert.match(app, /if \(st\.polling \|\| !st\.loaded/);
  assert.match(app, /const isCurrent = \(\) => chatState === st/);
  assert.match(app, /chatCache = new Map/);
  // Stable client_id per draft (lost response retry dedupes).
  assert.match(app, /st\.pendingClient\.text !== text/);
  assert.match(app, /client_id: st\.pendingClient\.id/);
  // Composer disabled until initial load; error has retry.
  assert.match(app, /\$\{st\.loaded \? '' : 'disabled'\}/);
  assert.match(app, /id="chatRetry"/);
  // Edit reset on redraw + cancel + draft preservation.
  assert.match(app, /st\.editingId = null;\s*st\.unreadAtOpen/);
  assert.match(app, /id="chatEditCancel"/);
  assert.match(app, /st\.savedDraft = input\.value/);
  assert.match(app, /if \(!st\.editingId\) st\.draft = input\.value/);
  // Typed-during-send is not erased.
  assert.match(app, /input\.value\.startsWith\(raw\)/);
  // Scroll-to-bottom marks read; markRead guards + rollback.
  assert.match(app, /if \(nearBottom\(\)\) \{ newBtn\.hidden = true; markRead\(\); \}/);
  assert.match(app, /!st\.loaded \|\| !isCurrent\(\) \|\| document\.hidden \|\| !nearBottom\(\)/);
  assert.match(app, /setTabBadge\(prevTripUnread\)/);
  // Solo invite works fullscreen (hash to members tab).
  assert.match(app, /location\.hash = `#\/trip\/\$\{tripId\}\?tab=more`/);
  // Navigation + badge sequence tokens; logout invalidates.
  assert.match(app, /const nav = \+\+navSeq/);
  assert.match(app, /const seq = \+\+unreadSeq/);
  assert.match(app, /unreadSeq\+\+; inboxSeq\+\+/);
  // Inbox live refresh, guarded.
  assert.match(app, /inboxTimer = setInterval\(\(\) => load\(false\), 8000\)/);
  assert.match(app, /function stopInboxPolling/);
  // visualViewport cleanup + pinch guard + no forced scroll.
  assert.match(app, /removeEventListener\('resize', st\.vvHandler\)/);
  assert.match(app, /\(vv\.scale \|\| 1\) <= 1\.01/);
  assert.match(app, /if \(kb && wasBottom\) scrollBottom\(\)/);
  // Whole composer area lifts via wrap padding.
  assert.match(app, /wrap\.style\.paddingBottom = kb \? kb \+ 'px' : ''/);
  assert.match(app, /class="chat-composer-area"/);
  // Cached messages shown on re-entry.
  assert.match(app, /if \(st\.messages\.length\)\s*renderMessages/);
  // Grouping cap + invalid timestamp + Dhaka timezone everywhere.
  assert.match(app, /groupRun < 9/);
  assert.match(app, /chatValidMs/);
  assert.match(app, /timeZone: 'Asia\/Dhaka'/);
  assert.doesNotMatch(app, /toDateString\(\) === today/);
  // Badge 99+ cap.
  assert.match(app, /badgeLabel = \(n\) => Number\(n\) > 99 \? '৯৯\+'/);
  // Broken avatar falls back to a same-size initial.
  assert.match(app, /data-avatar-name/);
  assert.match(app, /ava\.textContent = avatarInitial\(nm\)/);
});

test('chat audit: minimal UI — header/inbox/empty/tabs, flex layout CSS', () => {
  const index = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  // Header icon-only SVG chat/bell, no emoji, no labels.
  assert.match(app, /CHAT_SVG/); assert.match(app, /BELL_SVG/);
  assert.doesNotMatch(app, /bell-label">চ্যাট|bell-label">খবর/);
  assert.match(css, /\.bell-btn\{width:44px;height:44px/);
  assert.match(css, /@media\(max-width:640px\)\{\.auth-area\{min-width:96px\}\}/);
  assert.match(css, /\.mobile-menu \.bell-badge\{position:static;margin-left:auto\}/);
  // Menu + footer trust plain text in index.html.
  assert.doesNotMatch(index, /💬 চ্যাট|🔔 খবর|👤 প্রোফাইল/);
  assert.doesNotMatch(index, /🧭 ৮৪টি|🌦️ সরাসরি|🧳 ফ্রি ট্রিপ/);
  assert.match(css, /\.footer-trust li\{background:none;border:none/);
  // Inbox title plain, full-bleed rows, no card chrome.
  assert.match(app, /<h1 class="page-title">চ্যাট<\/h1>/);
  assert.doesNotMatch(app, /💬 চ্যাট/);
  assert.match(css, /\.chat-inbox\{[^}]*border:none;[^}]*margin:8px -16px 0\}/);
  // Empty state one line, no 👋/chips.
  assert.match(app, /এখনো কোনো কথা হয়নি। প্রথম message-টা লিখুন।/);
  assert.doesNotMatch(app, /chat-chips|data-chip/);
  // Flex layout, no magic chat heights, single safe-area.
  assert.match(css, /body\.chat-open main\{display:flex;flex-direction:column;\s*height:calc\(100dvh - var\(--topbar-h\)\)/);
  assert.doesNotMatch(css, /chat-wrap\{height:calc\(100dvh - (178|190|270|300)px\)/);
  assert.match(css, /body\.chat-fullscreen \.chat-composer-area\{\s*padding-bottom:env\(safe-area-inset-bottom\)\}/);
  // ভ্রমা clearance: inbox padding + lifted bubble on trip chat.
  assert.match(css, /body\.no-footer main\{padding-bottom:calc\(120px/);
  assert.match(css, /body\.chat-open \.ai-bubble\{bottom:calc\(148px/);
  // dir=auto on message text.
  assert.match(app, /class="chat-text" dir="auto"/);
});

test('chat linkify: safe URLs only, punctuation outside, XSS escaped', () => {
  assert.equal(H.chatLinkifyHtml('দেখুন https://example.com/a?b=1, ঠিক আছে'),
    'দেখুন <a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">https://example.com/a?b=1</a>, ঠিক আছে');
  assert.equal(H.chatLinkifyHtml('<script>alert(1)</script>'),
    '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.doesNotMatch(H.chatLinkifyHtml('javascript:alert(1)'), /<a /);
  assert.doesNotMatch(H.chatLinkifyHtml('https://x.com/"><svg>'), /<svg>/);
  assert.match(H.chatLinkifyHtml('(https://example.com/x)'),
    /href="https:\/\/example\.com\/x"/);
});

test('menu icons: same stroke set in topnav, mobile menu, static nav', () => {
  const index = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
  // Every menu destination carries a stroke SVG icon + label.
  for (const key of ['places', 'trips', 'friends', 'chats',
    'notifications', 'profile', 'login', 'signup']) {
    assert.match(index, new RegExp(`data-nav="${key}"[^>]*><svg class="nav-ico"`), key);
  }
  assert.doesNotMatch(index, /☰ মেনু/);
  assert.match(app, /function updateNavActive\(page\)/);
  assert.match(app, /aria-current/);
  const about = fs.readFileSync(path.join(ROOT, 'public/about.html'), 'utf8');
  assert.match(about, /static-nav[\s\S]*nav-ico/);
  const hdr = fs.readFileSync(path.join(ROOT, 'public/js/header-icons.js'), 'utf8');
  assert.doesNotMatch(hdr, /💬|🔔/);
  assert.match(hdr, /stroke="currentColor" stroke-width="2"/);
  assert.match(css, /\.topnav-link\.on[^{]*\{background:var\(--ok-bg\)/);
});
