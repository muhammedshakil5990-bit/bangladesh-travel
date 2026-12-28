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
    assert.ok(html.includes(`<title>${spot.name_bn.replace(/'/g, '&#39;')}`), spot.id + ' title');
    assert.ok(html.includes('property="og:title"'), spot.id + ' og:title');
    assert.ok(html.includes(`rel="canonical" href="https://bangladesh-travel.pages.dev/spot/${spot.id}.html"`),
      spot.id + ' canonical');
    assert.ok(html.includes(`href="/#/spot/${spot.id}"`), spot.id + ' app link');
    assert.ok(html.includes('শেষ যাচাই: ডিসেম্বর ২০২৬'), spot.id + ' checked date');
    if (String(spot.status_dec_2026).startsWith('closed'))
      assert.ok(html.includes('বন্ধ / নিষেধাজ্ঞা'), spot.id + ' closed warning');
  }
});

test('sitemap lists home + every spot page; robots points at it', () => {
  const sitemap = fs.readFileSync(path.join(pub, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.startsWith('<?xml'));
  assert.strictEqual((sitemap.match(/<url>/g) || []).length, spots.length + 1);
  for (const spot of spots)
    assert.ok(sitemap.includes(`/spot/${spot.id}.html</loc>`), spot.id + ' in sitemap');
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
