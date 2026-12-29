'use strict';
/* Batch C: build-step gates. Bad data must fail the build; asset
 * stamps must never silently no-op; generated output must exist
 * after `npm run build` (pretest runs it). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(
  path.join(root, 'public', 'data', 'spots.json'), 'utf8'));
const { validateSpots } = require('../scripts/validate-data.js');
const clone = () => JSON.parse(JSON.stringify(data));

test('real spots.json passes validation', () => {
  assert.deepStrictEqual(validateSpots(data), []);
});

test('duplicate id fails validation', () => {
  const d = clone(); d.spots[1].id = d.spots[0].id;
  assert.ok(validateSpots(d).some((e) => e.includes('duplicate id')));
});

test('missing/zero/one-sided budget fails; explicit null pair is known-unknown', () => {
  let d = clone(); delete d.spots[0].budget_min_bdt;
  assert.ok(validateSpots(d).some((e) => e.includes('budget')));
  d = clone(); d.spots[0].budget_min_bdt = 0;
  assert.ok(validateSpots(d).some((e) => e.includes('positive')));
  d = clone(); d.spots[0].budget_max_bdt = null;
  assert.ok(validateSpots(d).some((e) => e.includes('both numbers or both null')));
  d = clone(); d.spots[0].budget_min_bdt = null; d.spots[0].budget_max_bdt = null;
  assert.deepStrictEqual(validateSpots(d), []);
});

test('unknown status and missing required field fail validation', () => {
  let d = clone(); d.spots[0].status = 'restricted';
  assert.ok(validateSpots(d).length > 0);
  d = clone(); delete d.spots[0].name_bn;
  assert.ok(validateSpots(d).some((e) => e.includes('name_bn')));
});

test('asset stamp counts: expected refs present, missing ref is detectable', () => {
  const { versionHtml, EXPECTED_REFS, PAGES } = require('../scripts/version-assets.js');
  const hashes = { '/js/app.js': 'aaaaaaaaaa', '/js/logic.js': 'bbbbbbbbbb',
    '/css/styles.css': 'cccccccccc', '/assets/logo-wide.svg': 'dddddddddd',
    '/assets/logo-wide-green.svg': 'ffffffffff',
    '/favicon.svg': 'eeeeeeeeee', '/js/header-icons.js': 'gggggggggg' };
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(root, 'public', page), 'utf8');
    versionHtml(html, hashes);
    for (const url of EXPECTED_REFS[page])
      assert.ok(versionHtml.lastCounts[url] >= 1, `${page} references ${url}`);
  }
  versionHtml('<html>no assets</html>', hashes);
  assert.strictEqual(versionHtml.lastCounts['/js/app.js'], 0);
});

test('sw stamp throws when markers are missing', () => {
  const { stampSw } = require('../scripts/version-assets.js');
  const hashes = { '/js/app.js': 'a', '/js/logic.js': 'b', '/css/styles.css': 'c',
    '/assets/logo-wide.svg': 'd', '/assets/logo-wide-green.svg': 'f', '/favicon.svg': 'e' };
  assert.throws(() => stampSw('const x = 1;', hashes), /markers missing/);
});

test('build generates every spot page + index + sitemap', () => {
  const spotDir = path.join(root, 'public', 'spot');
  const pages = fs.readdirSync(spotDir).filter((f) => f.endsWith('.html'));
  assert.strictEqual(pages.length, data.spots.length);
  for (const spot of data.spots)
    assert.ok(fs.existsSync(path.join(spotDir, `${spot.id}.html`)), spot.id);
  const index = JSON.parse(fs.readFileSync(
    path.join(root, 'public', 'data', 'spots-index.json'), 'utf8'));
  assert.strictEqual(index.count, data.spots.length);
  assert.ok(fs.existsSync(path.join(root, 'public', 'sitemap.xml')));
  assert.ok(fs.existsSync(path.join(root, 'public', 'robots.txt')));
  assert.ok(fs.existsSync(path.join(root, 'public', '404.html')));
});

test('package.json build is the full pipeline', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const step of ['validate-data', 'generate-logic-esm', 'prerender', 'version-assets'])
    assert.ok(pkg.scripts.build.includes(step), `build runs ${step}`);
});
