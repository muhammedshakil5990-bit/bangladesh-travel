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
    if (String(spot.status_dec_2026).startsWith('closed'))
      assert.ok(html.includes('বন্ধ / নিষেধাজ্ঞা'), spot.id + ' closed warning');
  }
});

test('sitemap lists home + privacy + every spot page (clean URLs); robots points at it', () => {
  const sitemap = fs.readFileSync(path.join(pub, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.startsWith('<?xml'));
  assert.strictEqual((sitemap.match(/<url>/g) || []).length, spots.length + 2);
  assert.ok(sitemap.includes('/privacy</loc>'), 'privacy in sitemap');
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
    assert.ok(html.includes('আশেপাশের আরও জায়গা'), spot.id + ' related links');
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
  assert.ok(index.includes('Saint_Martin_%286%29.jpg/960px-'), 'hero preload');
  assert.ok(index.includes('1068px'), 'hero sizes capped at container');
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
    assert.ok(!spot.photo_url.includes('utm_'), spot.id + ' photo utm');
    assert.ok(/^[\x00-\x7F]*$/.test(spot.photo_url), spot.id + ' photo_url encoded');
    assert.ok(!/\/800px-/.test(spot.photo_url), spot.id + ' no 800px thumb');
    for (const u of spot.sources)
      assert.ok(!u.startsWith('http://'), spot.id + ' source https: ' + u);
    if (spot.coord_approx) assert.ok(spot.coord_source, spot.id + ' approx labelled');
  }
  const panch = spots.find((s) => s.id.startsWith('panchagarh'));
  assert.deepStrictEqual(panch.best_months, [10, 11]);
});
