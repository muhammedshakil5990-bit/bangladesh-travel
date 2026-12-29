'use strict';
/* Batch 4 (audit C6/H13): the committed prerender output must stay in
   sync with spots.json — one static page per spot, a sitemap listing
   them all, and a card-only index for the home grid. If this fails after
   editing spots.json, run: npm run prerender */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const pub = path.join(__dirname, '..', 'public');
const spots = JSON.parse(fs.readFileSync(path.join(pub, 'data', 'spots.json'), 'utf8')).spots;

test('one prerendered page per spot, with own title/OG/canonical', () => {
  const files = fs.readdirSync(path.join(pub, 'spot')).filter((f) => f.endsWith('.html'));
  assert.strictEqual(files.length, spots.length);
  for (const spot of spots) {
    const html = fs.readFileSync(path.join(pub, 'spot', `${spot.id}.html`), 'utf8');
    // Title may use a shortened name (<=70 chars, audit-2) but must
    // start with the name's first part and carry the brand.
    const title = html.match(/<title>(.*?)<\/title>/)[1];
    assert.ok(title.startsWith(spot.name_bn.split(' (')[0].split(',')[0].split(' — ')[0]
      .replace(/'/g, '&#39;')), spot.id + ' title: ' + title);
    assert.ok(title.endsWith('| ছুটি প্ল্যান'), spot.id + ' title brand');
    assert.ok(html.includes('property="og:title"'), spot.id + ' og:title');
    assert.ok(html.includes(`rel="canonical" href="https://bangladesh-travel.pages.dev/spot/${spot.id}"`),
      spot.id + ' canonical');
    assert.ok(html.includes(`href="/#/spot/${spot.id}"`), spot.id + ' app link');
    assert.ok(html.includes('শেষ যাচাই: ডিসেম্বর ২০২৬'), spot.id + ' checked date');
    if (spot.status === 'closed')
      assert.ok(html.includes('বন্ধ / নিষেধাজ্ঞা'), spot.id + ' closed warning');
  }
});

test('sitemap lists home + about/terms/privacy + every spot page (clean URLs); robots points at it', () => {
  const sitemap = fs.readFileSync(path.join(pub, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.startsWith('<?xml'));
  assert.strictEqual((sitemap.match(/<url>/g) || []).length, spots.length + 4);
  assert.ok(sitemap.includes('/privacy</loc>'), 'privacy in sitemap');
  assert.ok(sitemap.includes('/about</loc>'), 'about in sitemap');
  assert.ok(sitemap.includes('/terms</loc>'), 'terms in sitemap');
  assert.ok(!sitemap.includes('.html</loc>'), 'no redirecting .html URLs in sitemap');
  for (const spot of spots)
    assert.ok(sitemap.includes(`/spot/${spot.id}</loc>`), spot.id + ' in sitemap');
  const robots = fs.readFileSync(path.join(pub, 'robots.txt'), 'utf8');
  assert.ok(robots.includes('Sitemap: https://bangladesh-travel.pages.dev/sitemap.xml'));
  assert.ok(robots.includes('Disallow: /api/'));
  const notFound = fs.readFileSync(path.join(pub, '404.html'), 'utf8');
  assert.ok(notFound.includes('পাতাটা পাওয়া যায়নি'));
  assert.ok(notFound.includes('href="/"'));
});

test('spots-index.json is card-only (no heavy detail fields)', () => {
  const index = JSON.parse(fs.readFileSync(path.join(pub, 'data', 'spots-index.json'), 'utf8'));
  assert.strictEqual(index.spots.length, spots.length);
  for (const card of index.spots) {
    assert.ok(card.id && card.name_bn && card.name_en, 'card identity fields');
    for (const heavy of ['why_famous', 'how_to_go_from_chattogram', 'sources',
      'famous_food_nearby', 'stay_options', 'condition', 'lat', 'lng'])
      assert.ok(!(heavy in card), `${card.id} must not carry ${heavy}`);
  }
  const full = fs.statSync(path.join(pub, 'data', 'spots.json')).size;
  const slim = fs.statSync(path.join(pub, 'data', 'spots-index.json')).size;
  assert.ok(slim < full / 3, `index ${slim} should be far smaller than full ${full}`);
});

test('audit-2 batch 3: title/description limits, geo only when verified, related links', () => {
  let geoPages = 0;
  for (const spot of spots) {
    const html = fs.readFileSync(path.join(pub, 'spot', `${spot.id}.html`), 'utf8');
    const title = html.match(/<title>(.*?)<\/title>/)[1];
    const desc = html.match(/name="description" content="(.*?)"/)[1];
    assert.ok(title.length <= 70, `${spot.id} title ${title.length}`);
    assert.ok(desc.length <= 160, `${spot.id} desc ${desc.length}`);
    assert.ok(!html.includes(`og:url" content="https://bangladesh-travel.pages.dev/spot/${spot.id}.html"`),
      spot.id + ' og:url clean');
    const hasGeo = html.includes('"geo"');
    assert.strictEqual(hasGeo, !spot.coord_approx, spot.id + ' geo matches coord_approx');
    if (hasGeo) geoPages += 1;
    assert.ok(html.includes('আশেপাশের জায়গা (দূরত্ব অনুযায়ী)'), spot.id + ' nearby links');
    if (!spot.entry_fee) assert.ok(html.includes('প্রবেশ ফি:</strong> তথ্য নেই'),
      spot.id + ' entry fee honest');
    assert.ok(!html.includes('utm_'), spot.id + ' no utm params');
    assert.ok(!html.includes('wght@400;600'), spot.id + ' font 600 dropped');
  }
  assert.strictEqual(geoPages, spots.filter((s) => !s.coord_approx).length);
});

test('audit-2 batch 3: homepage static fallback + noscript links, 404/privacy SEO', () => {
  const index = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  assert.ok(index.includes('<noscript>'), 'noscript fallback');
  for (const spot of spots)
    assert.ok(index.includes(`href="/spot/${spot.id}"`), spot.id + ' linked from home');
  assert.ok(!index.includes('wght@400;600'), 'home font 600 dropped');
  assert.ok(!index.includes('rel="preload" as="image"'), 'no unused hero preload on hash routes');
  assert.ok(fs.readFileSync(path.join(pub, 'js/app.js'), 'utf8').includes('1068px'), 'hero sizes capped at container');
  const notFound = fs.readFileSync(path.join(pub, '404.html'), 'utf8');
  assert.ok(!notFound.includes('rel="canonical"'), '404 has no canonical');
  assert.ok(notFound.includes('noindex'), '404 noindex');
  const privacy = fs.readFileSync(path.join(pub, 'privacy.html'), 'utf8');
  assert.ok(privacy.includes('property="og:title"'), 'privacy OG');
  assert.ok(privacy.includes('rel="canonical" href="https://bangladesh-travel.pages.dev/privacy"'));
  for (const fn of ['add/[username].js', 'join/[token].js']) {
    const src = fs.readFileSync(path.join(pub, '..', 'functions', fn), 'utf8');
    assert.ok(src.includes("x-robots-tag', 'noindex"), fn + ' noindex header');
  }
});

test('audit-2 batch 3: data honesty (coords, panchagarh, photo URLs, sources)', () => {
  for (const spot of spots) {
    if (spot.photo_url) {
      assert.ok(!spot.photo_url.includes('utm_'), spot.id + ' photo utm');
      assert.ok(/^[\x00-\x7F]*$/.test(spot.photo_url), spot.id + ' photo_url encoded');
      assert.ok(!/\/800px-/.test(spot.photo_url), spot.id + ' no 800px thumb');
      assert.ok(spot.photo_credit && spot.photo_license, spot.id + ' photo credit/license');
    } else {
      // No photo is only honest with an explicit note (DC Park, 2026-12-29).
      assert.ok(spot.photo_note_bn, spot.id + ' missing photo needs photo_note_bn');
    }
    for (const u of spot.sources)
      assert.ok(!u.startsWith('http://'), spot.id + ' source https: ' + u);
    if (spot.coord_approx) assert.ok(spot.coord_source, spot.id + ' approx labelled');
  }
  const panch = spots.find((s) => s.id.startsWith('panchagarh'));
  assert.deepStrictEqual(panch.best_months, [10, 11]);
});

test('worker B: aliases on every spot + in index; Bangla district/region; status display', () => {
  const index = JSON.parse(fs.readFileSync(path.join(pub, 'data', 'spots-index.json'), 'utf8'));
  const byId = Object.fromEntries(index.spots.map((c) => [c.id, c]));
  for (const spot of spots) {
    assert.ok(Array.isArray(spot.aliases) && spot.aliases.length >= 3,
      spot.id + ' aliases');
    assert.deepStrictEqual(byId[spot.id].aliases, spot.aliases, spot.id + ' index aliases');
    assert.ok(['open','caution','closed'].includes(spot.status), spot.id + ' status enum');
    assert.match(spot.status_checked_at, /^\d{4}-\d{2}$/, spot.id + ' status_checked_at');
    assert.ok(!('status_dec_2026' in spot) && !('status_display_bn' in spot),
      spot.id + ' legacy status fields removed');
    assert.ok(!('budget_basis_bn' in spot) && !('district' in spot)
      && !('region_group' in spot) && !('prices_checked' in spot),
      spot.id + ' legacy prose fields removed (Batch D)');
    assert.ok('from_city_bn' in spot && 'duration_kind' in spot
      && 'dhaka_estimate' in spot && 'popularity_rank' in spot,
      spot.id + ' structured budget fields present');
    assert.ok(!/[A-Za-z]{3,}/.test(spot.district_bn), spot.id + ' district_bn Bangla: ' + spot.district_bn);
    assert.ok(!/[A-Za-z]{3,}/.test(spot.area_bn), spot.id + ' area_bn Bangla: ' + spot.area_bn);
    assert.ok(!spot.district_bn.includes('রাঙ্গামাটি') && !spot.name_bn.includes('রাঙ্গামাটি'),
      spot.id + ' রাঙামাটি spelling');
    assert.ok(!spot.name_bn.includes('সেন্ট মার্টিন'), spot.id + ' সেন্টমার্টিন spelling');
  }
  const aliasText = (id) => spots.find((s) => s.id.startsWith(id)).aliases.join(' | ');
  assert.ok(aliasText('cox-s-bazar').includes('Coxs Bazar'), 'Coxs Bazar alias');
  assert.ok(aliasText('saint-martin').includes('St Martin'), 'St Martin alias');
  assert.ok(aliasText('sajek').includes('Sajek'), 'Sajek alias');
  assert.ok(aliasText('kuakata').includes('Kuakata'), 'Kuakata alias');
  assert.ok(aliasText('nilgiri').includes('Bandarban'), 'Bandarban district alias');
  assert.ok(aliasText('jaflong').includes('Sylhet'), 'Sylhet district alias');
  assert.strictEqual(spots.find((s) => s.id.startsWith('jaflong')).district_bn,
    'সিলেট (গোয়াইনঘাট)');
});

test('worker B: spot pages print/nav/nearby distance/budget basis/named sources', () => {
  for (const spot of spots) {
    const html = fs.readFileSync(path.join(pub, 'spot', `${spot.id}.html`), 'utf8');
    assert.ok(html.includes('window.print()'), spot.id + ' print button');
    assert.ok(html.includes('@media print'), spot.id + ' print CSS');
    assert.ok(html.includes('class="topnav"') && html.includes('href="/"'),
      spot.id + ' nav home');
    assert.ok(html.includes('আশেপাশের জায়গা (দূরত্ব অনুযায়ী)'), spot.id + ' nearby heading');
    assert.ok(/কিমি/.test(html), spot.id + ' nearby distance');
    assert.ok(html.includes('হিসাবের ভিত্তি:'), spot.id + ' budget basis');
    assert.ok(html.includes('তথ্যের সূত্র'), spot.id + ' sources');
    assert.ok(!html.includes('>https://'), spot.id + ' sources are named, not raw URLs');
    if (spot.status === 'closed') {
      assert.ok(!html.includes('কখন যাবেন (সেরা সময়)'), spot.id + ' closed: no good-time');
      assert.ok(!html.includes('কোথায় থাকবেন'), spot.id + ' closed: no hotel section');
      assert.ok(!html.includes('ট্রিপ বানান'), spot.id + ' closed: no create-trip CTA');
      assert.ok(html.includes('বন্ধ / নিষেধাজ্ঞা আছে'), spot.id + ' closed notice');
    }
  }
  const dc = fs.readFileSync(path.join(pub, 'spot', 'dc-park-chattogram-32.html'), 'utf8');
  assert.ok(dc.includes('ছবি এখনো নেই'), 'DC Park honest placeholder');
  assert.ok(!dc.includes('DC_Park_Flower_Fest'), 'DC Park unverified photo removed');
  const patenga = fs.readFileSync(path.join(pub, 'spot', 'patenga-sea-beach-29.html'), 'utf8');
  assert.ok(patenga.includes('Patenga_sea_beach_%2836%29'), 'Patenga beach photo');
  assert.ok(!patenga.includes('Patenga_Sea_Beach_Road'), 'Patenga road photo gone');
});

test('worker B: privacy Gemini/contact + about/terms pages', () => {
  const privacy = fs.readFileSync(path.join(pub, 'privacy.html'), 'utf8');
  assert.ok(privacy.includes('Gemini'), 'privacy discloses Gemini');
  assert.ok(!privacy.includes('Last updated'), 'privacy no English leftover');
  assert.ok(!privacy.includes('(Privacy Policy)'), 'privacy heading Bangla');
  assert.ok(privacy.includes('github.com/muhammedshakil5990-bit/bangladesh-travel/issues'),
    'privacy contact via GitHub issues');
  for (const page of ['about', 'terms']) {
    const html = fs.readFileSync(path.join(pub, `${page}.html`), 'utf8');
    assert.ok(html.includes(`rel="canonical" href="https://bangladesh-travel.pages.dev/${page}"`),
      page + ' canonical');
    assert.ok(html.includes('property="og:title"'), page + ' OG');
    assert.ok(html.includes('ডিসেম্বর ২০২৬'), page + ' checked date');
    assert.ok(!/mailto:/.test(html), page + ' no invented email');
  }
  const terms = fs.readFileSync(path.join(pub, 'terms.html'), 'utf8');
  assert.ok(terms.includes('Gemini'), 'terms mentions Gemini');
  assert.ok(terms.includes('/privacy'), 'terms links privacy');
});
