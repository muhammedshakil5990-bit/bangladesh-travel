'use strict';
/* Batch 4 (audit C6 + H13): prerender static, indexable spot pages.
 *
 * The app itself is hash-routed (#/spot/<id>), which search engines and
 * social-share crawlers cannot index or preview. This script generates,
 * from public/data/spots.json (the single source of truth):
 *   public/spot/<id>.html       one static Bangla page per spot, with its
 *                                own title/description/OG tags, photo,
 *                                budget, season, how-to-go, food, status
 *                                warning and a link into the app
 *   public/data/spots-index.json card-only fields for the home grid, so
 *                                the homepage no longer ships the whole
 *                                329 KB spots.json (audit H13)
 *   public/robots.txt, public/sitemap.xml, public/404.html
 *
 * Generated files are committed: Cloudflare Pages serves public/ as-is,
 * there is no build step. Re-run after editing spots.json:
 *   node scripts/prerender.js        (or: npm run prerender)
 * Override the canonical origin if the domain changes:
 *   SITE_URL=https://example.com node scripts/prerender.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const SITE = (process.env.SITE_URL || 'https://bangladesh-travel.pages.dev').replace(/\/$/, '');
const CHECKED = 'শেষ যাচাই: ডিসেম্বর ২০২৬';

const data = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'spots.json'), 'utf8'));
const spots = data.spots || [];
if (!spots.length) throw new Error('spots.json has no spots');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bnNum = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);
const taka = (n) => '৳' + bnNum(Number(n || 0).toLocaleString('en-IN'));

/* Same Wikimedia width rewrite as public/js/app.js (standard widths only). */
function imgUrl(url, width) {
  if (!url) return '';
  // utm_* tracking params fragment the image cache; never ship them.
  url = url.replace(/([?&])utm_[^=&#]+=[^&#]*&?/g, '$1').replace(/[?&]$/, '');
  if (/^https:\/\/thumb\.wikimedia\.org\//.test(url))
    return url.replace(/\/\d+px-([^/?#]+)(?=[?#]|$)/, `/${width}px-$1`);
  if (/^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\//.test(url))
    return /[?&]width=\d+/.test(url)
      ? url.replace(/([?&]width=)\d+/, `$1${width}`)
      : url + (url.includes('?') ? '&' : '?') + 'width=' + width;
  const up = url.match(/^https:\/\/upload\.wikimedia\.org\/(wikipedia\/[^/]+)\/([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+)$/);
  if (up && !/\.svg$/i.test(up[3]))
    return `https://thumb.wikimedia.org/${up[1]}/thumb/${up[2]}/${up[3]}/${width}px-${up[3]}`;
  return url;
}

function statusKind(spot) {
  const s = String(spot.status_dec_2026 || '');
  if (s.startsWith('closed')) return 'closed';
  if (s.startsWith('caution')) return 'caution';
  return 'open';
}
function budgetRange(spot) {
  if (spot.budget_min_bdt == null) return 'বাজেট জানা নেই';
  return `জনপ্রতি ${taka(spot.budget_min_bdt)}–${taka(spot.budget_max_bdt)}`;
}
function description(spot) {
  // Meta description <=160 chars (audit-2): closed warning first, then the
  // hook, then budget. Trim at a word/sentence boundary, never mid-word.
  const parts = [];
  if (statusKind(spot) === 'closed') parts.push('⛔ এখন বন্ধ/নিষেধাজ্ঞা আছে।');
  else if (statusKind(spot) === 'caution') parts.push('⚠️ সতর্ক — যাওয়ার আগে যাচাই করুন।');
  parts.push((spot.why_famous || `${spot.name_bn} — ${spot.district}`).split('।')[0] + '।');
  if (spot.budget_min_bdt != null) parts.push(`বাজেট ${budgetRange(spot)} (আনুমানিক)।`);
  let text = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (text.length > 160) {
    text = text.slice(0, 159);
    const cut = Math.max(text.lastIndexOf('।'), text.lastIndexOf(' '));
    text = (cut > 80 ? text.slice(0, cut + (text[cut] === '।' ? 1 : 0)) : text).trimEnd() + '…';
  }
  return text;
}
function pageTitle(spot) {
  // Title <=70 chars where feasible: drop the parenthetical/comma tail of
  // long names first, then shorten the suffix, before truncating anything.
  const full = `${spot.name_bn} — বাজেট, সেরা সময়, কীভাবে যাবেন | ছুটি প্ল্যান`;
  if (full.length <= 70) return full;
  const shortName = spot.name_bn.split(' (')[0].split(' — ')[0].split(',')[0].trim();
  const mid = `${shortName} — বাজেট, সেরা সময়, কীভাবে যাবেন | ছুটি প্ল্যান`;
  if (mid.length <= 70) return mid;
  const bare = `${shortName} | ছুটি প্ল্যান`;
  return bare.length <= 70 ? bare : bare.slice(0, 69).trimEnd() + '…';
}

const CSS = `
:root{--bg:#FCF7EC;--surface:#fff;--ink:#17313F;--muted:#5B7180;--primary:#104565;
--accent:#007B70;--line:#E7DCC4;--bad:#B3261E;--bad-bg:#FDECEA;--warn-bg:#FFF3D6}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);
font-family:"Hind Siliguri",system-ui,sans-serif;font-size:17px;line-height:1.7}
main{max-width:760px;margin:0 auto;padding:16px 16px 48px}
a{color:var(--accent)}h1{color:var(--primary);margin:10px 0 2px;line-height:1.35}
h2{color:var(--primary);font-size:21px;margin:0 0 8px}
.muted{color:var(--muted)}.small{font-size:14px}
.photo{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:16px;background:#E9DFC8}
.section{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px;margin:16px 0}
.budget{font-weight:700;color:var(--accent);font-size:24px}
.badge{display:inline-block;font-size:14px;font-weight:700;padding:3px 12px;border-radius:999px;
background:#E3F4EC;color:#0B6E4F}.badge.closed{background:var(--bad);color:#fff;font-size:15px;padding:5px 14px}
.badge.caution{background:var(--warn-bg);color:#7A4D00;border:1px solid #E3C878}
.closedbox{background:var(--bad-bg);border:2px solid var(--bad);color:#7A1A15;border-radius:12px;padding:14px 16px;margin:14px 0}
.warnbox{background:var(--warn-bg);border-radius:12px;padding:12px 14px;margin:12px 0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:10px 22px;
border-radius:999px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}
.back{display:inline-flex;align-items:center;min-height:44px;font-weight:700}
.sources a{overflow-wrap:anywhere;word-break:break-word}
footer{max-width:760px;margin:0 auto;padding:16px;color:var(--muted);font-size:14px;border-top:1px solid var(--line)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}`;

function head({ title, desc, canonical, image, imageAlt }) {
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<meta property="og:type" content="article">
<meta property="og:site_name" content="ছুটি প্ল্যান">
<meta property="og:locale" content="bn_BD">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
${image ? `<meta property="og:image" content="${esc(image)}">
<meta property="og:image:alt" content="${esc(imageAlt || title)}">` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
${image ? `<meta name="twitter:image" content="${esc(image)}">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;700&amp;display=swap" rel="stylesheet">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#007B70">
<style>${CSS}</style>`;
}


function relatedSpots(spot) {
  // Internal links so spot pages are not sitemap-only orphans (audit-2):
  // same region group first, then same district; open spots before
  // caution/closed, closed ones labelled.
  const rank = (s) => statusKind(s) === 'open' ? 0 : statusKind(s) === 'caution' ? 1 : 2;
  return spots.filter((s) => s.id !== spot.id
      && (s.region_group === spot.region_group || s.district === spot.district))
    .sort((a, b) => rank(a) - rank(b)
      || (a.budget_min_bdt ?? 1e9) - (b.budget_min_bdt ?? 1e9))
    .slice(0, 6);
}

function spotPage(spot) {
  const kind = statusKind(spot);
  const canonical = `${SITE}/spot/${spot.id}`; // clean URL: .html 308-redirects here
  const appUrl = `/#/spot/${spot.id}`;
  const photo = spot.photo_url ? imgUrl(spot.photo_url, 960) : '';
  const title = pageTitle(spot);
  const badge = kind === 'closed'
    ? '<span class="badge closed">⛔ বন্ধ / নিষেধাজ্ঞা · ডিসেম্বর ২০২৬ যাচাই</span>'
    : kind === 'caution'
      ? '<span class="badge caution">⚠️ সতর্ক — যাওয়ার আগে যাচাই করুন · ডিসেম্বর ২০২৬</span>'
      : '<span class="badge">খোলা</span>';
  const section = (heading, body) => body
    ? `<section class="section"><h2>${heading}</h2>${body}</section>` : '';
  const p = (text) => text ? `<p>${esc(text)}</p>` : '';

  return `<!doctype html>
<html lang="bn">
<head>
${head({ title, desc: description(spot), canonical, image: photo,
  imageAlt: `${spot.name_bn} (${spot.district})` })}
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'TouristAttraction',
    name: spot.name_bn, alternateName: spot.name_en,
    description: description(spot), url: canonical,
    ...(photo ? { image: photo } : {}),
    address: { '@type': 'PostalAddress', addressLocality: spot.district, addressCountry: 'BD' },
    // Geo only for verified coordinates — approx/district-level coords
    // must not be published as exact structured data (audit-2).
    ...(!spot.coord_approx && spot.lat != null
      ? { geo: { '@type': 'GeoCoordinates', latitude: spot.lat, longitude: spot.lng } } : {}),
  }).replace(/</g, '\\u003c')}</script>
</head>
<body>
<main>
<p><a class="back" href="/">← সব জায়গা</a></p>
${photo ? `<img class="photo" src="${esc(photo)}" alt="${esc(spot.name_bn)} — ${esc(spot.type || spot.district)}" width="960" height="600" fetchpriority="high" decoding="async">` : ''}
<h1>${esc(spot.name_bn)}</h1>
<p class="muted" style="margin:0">${esc(spot.name_en)} · ${esc(spot.district)}${spot.type ? ' · ' + esc(spot.type) : ''}</p>
<p>${badge}</p>
${spot.coord_approx ? '<p class="muted small">📍 অবস্থান আনুমানিক (জেলা/এলাকা পর্যায়ে) — সঠিক অবস্থান যাচাই করা নয়; আবহাওয়া ও দূরত্ব আনুমানিক ধরে নিন।</p>' : ''}
${spot.photo_credit ? `<p class="muted small">ছবি: ${esc(spot.photo_credit)}${spot.photo_license ? ' · ' + esc(spot.photo_license) : ''} (Wikimedia Commons)</p>` : ''}
${kind === 'closed' ? `<div class="closedbox" role="alert">⛔ <strong>এই জায়গা এখন বন্ধ / নিষেধাজ্ঞা আছে</strong>
(${CHECKED})। যাওয়ার চেষ্টা করবেন না — নিচের তথ্য নিষেধাজ্ঞা ওঠার পরের পরিকল্পনার জন্য।
যাওয়ার আগে জেলা প্রশাসনের সর্বশেষ নোটিশ যাচাই করুন।</div>` : ''}
${p(spot.why_famous)}
${spot.condition ? `<div class="warnbox"><strong>এখনকার অবস্থা</strong> (${CHECKED}): ${esc(spot.condition)}</div>` : ''}
${section('🗓️ কখন যাবেন (সেরা সময়)', p(spot.best_season))}
${section('💰 বাজেট', `<p class="budget">${esc(budgetRange(spot))}</p>
${spot.budget_min_bdt != null ? `<p class="muted small">আনুমানিক · ${CHECKED}।</p>` : ''}
${p(spot.est_budget_per_person_bdt)}
<p><strong>প্রবেশ ফি:</strong> ${spot.entry_fee ? esc(spot.entry_fee)
  : 'তথ্য নেই — যাওয়ার আগে যাচাই করে নিন।'}</p>
${spot.boat_or_guide_fee ? `<p><strong>নৌকা/গাইড:</strong> ${esc(spot.boat_or_guide_fee)}</p>` : ''}`)}
${section('🚌 কীভাবে যাবেন (চট্টগ্রাম থেকে)', p(spot.how_to_go_from_chattogram))}
${section('🛏️ কোথায় থাকবেন', p(spot.stay_options))}
${section('🍛 কোথায় খাবেন / বিখ্যাত খাবার', p(spot.famous_food_nearby))}
${(spot.sources || []).length ? section('তথ্যের সূত্র',
  spot.sources.map((u) => `<p class="small sources"><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></p>`).join('')) : ''}
${relatedSpots(spot).length ? section('আশেপাশের আরও জায়গা',
  '<ul>' + relatedSpots(spot).map((r) =>
    `<li><a href="/spot/${esc(r.id)}">${esc(r.name_bn)}</a> <span class="muted small">(${esc(r.district)}${statusKind(r) === 'closed' ? ' · ⛔ বন্ধ' : statusKind(r) === 'caution' ? ' · ⚠️ সতর্ক' : ''})</span></li>`).join('') + '</ul>') : ''}
<p><a class="btn" href="${esc(appUrl)}">${kind === 'closed'
    ? 'অ্যাপে খুলুন — আবহাওয়া ও ভবিষ্যতের ট্রিপ পরিকল্পনা'
    : 'অ্যাপে খুলুন — আবহাওয়া দেখুন, ট্রিপ বানান'}</a></p>
<p class="muted small">এই পাতার তথ্য ${CHECKED}। দাম আনুমানিক — যাওয়ার আগে নিজে যাচাই করে নিন।</p>
</main>
<footer><p><a href="/">ছুটি প্ল্যান</a> — বাংলাদেশের ${bnNum(spots.length)}টি জায়গার গাইড।
দামগুলো আনুমানিক, ${CHECKED}।</p></footer>
</body>
</html>
`;
}

/* ---- spot pages (clean stale ones first) ---- */
const spotDir = path.join(PUBLIC, 'spot');
fs.mkdirSync(spotDir, { recursive: true });
for (const f of fs.readdirSync(spotDir))
  if (f.endsWith('.html')) fs.unlinkSync(path.join(spotDir, f));
let totalBytes = 0;
for (const spot of spots) {
  const html = spotPage(spot);
  fs.writeFileSync(path.join(spotDir, `${spot.id}.html`), html);
  totalBytes += Buffer.byteLength(html);
}

/* ---- card-only index for the home grid (H13) ---- */
const INDEX_FIELDS = ['id', 'name_bn', 'name_en', 'district', 'type', 'region_group',
  'budget_min_bdt', 'budget_max_bdt', 'status_dec_2026', 'best_months', 'best_season',
  'photo_url', 'photo_credit', 'photo_license'];
const index = {
  prepared: data.prepared || null,
  note: 'Card fields only; full detail in spots.json (loaded on a spot page). ' +
    'Generated by scripts/prerender.js — do not edit by hand.',
  count: spots.length,
  spots: spots.map((s) => Object.fromEntries(
    INDEX_FIELDS.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]))),
};
fs.writeFileSync(path.join(PUBLIC, 'data', 'spots-index.json'), JSON.stringify(index));

/* ---- robots.txt / sitemap.xml / 404.html ---- */
fs.writeFileSync(path.join(PUBLIC, 'robots.txt'),
`User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${SITE}/sitemap.xml
`);

const lastmod = /^\d{4}-\d{2}-\d{2}/.test(data.prepared || '')
  ? data.prepared.slice(0, 10) : '2026-12-28';
const urls = [{ loc: `${SITE}/`, lastmod },
  { loc: `${SITE}/privacy`, lastmod: '2026-12-28' },
  ...spots.map((s) => ({ loc: `${SITE}/spot/${s.id}`, lastmod }))];
fs.writeFileSync(path.join(PUBLIC, 'sitemap.xml'),
`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod></url>`).join('\n')}
</urlset>
`);

fs.writeFileSync(path.join(PUBLIC, '404.html'), `<!doctype html>
<html lang="bn">
<head>
${head({
  title: 'পাতাটা পাওয়া যায়নি | ছুটি প্ল্যান',
  desc: 'আপনি যে পাতাটা খুঁজছেন সেটা এখানে নেই। ছুটি প্ল্যান-এ বাংলাদেশের জায়গার গাইড দেখুন।',
  canonical: '', image: '', imageAlt: '',
})}
<meta name="robots" content="noindex">
</head>
<body>
<main>
<h1>পাতাটা পাওয়া যায়নি</h1>
<p>আপনি যে ঠিকানাটা খুলেছেন, সেই পাতাটা এখানে নেই — ঠিকানায় ভুল থাকতে পারে,
অথবা পাতাটা সরিয়ে ফেলা হয়েছে। নিচের যেকোনো একটা থেকে আবার শুরু করুন:</p>
<p><a class="btn" href="/">🧭 জায়গা খুঁজুন</a></p>
<p><a class="btn" href="/trips">🧳 আমার ট্রিপ</a>
<a class="btn" href="/friends">👥 বন্ধুরা</a>
<a class="btn" href="/login">লগইন</a></p>
<p class="muted small">দামগুলো আনুমানিক — ${CHECKED}।</p>
</main>
</body>
</html>
`);


/* ---- homepage static fallback (audit-2 SEO) ----
 * Without JS the homepage was an empty shell: no crawlable text and no
 * links to spot pages. Prerender fills two marker-delimited blocks in
 * index.html: a visible intro inside #app (replaced by renderHome once
 * JS runs, so it doubles as the pre-JS loading content) and a <noscript>
 * list of every spot. Markers keep this in sync with spots.json. */
{
  const indexFile = path.join(PUBLIC, 'index.html');
  let indexHtml = fs.readFileSync(indexFile, 'utf8');
  const popularNames = ['Saint Martin', "Cox's Bazar", 'Sajek', 'Jaflong',
    'Sundarbans', 'Kuakata', 'Nilgiri', 'Rangamati', 'Srimangal', 'Tanguar'];
  const popular = popularNames
    .map((n) => spots.find((sp) => sp.name_en.startsWith(n))).filter(Boolean);
  const linkList = (list) => '<ul>' + list.map((sp) =>
    `<li><a href="/spot/${esc(sp.id)}">${esc(sp.name_bn)}</a> (${esc(sp.district)})</li>`).join('') + '</ul>';
  const intro = `<section class="section"><h1>ছুটি প্ল্যান — কম খরচে বাংলাদেশ ঘুরুন</h1>`
    + `<p>বাংলাদেশের ${bnNum(spots.length)}টি জায়গার গাইড: ছবি, জনপ্রতি বাজেট, সেরা সময়, `
    + `এখন খোলা আছে কিনা আর সরাসরি আবহাওয়া। বন্ধুদের নিয়ে ট্রিপ বানিয়ে খরচের হিসাবও রাখা যায় — ফ্রি।</p>`
    + `<h2>জনপ্রিয় জায়গা</h2>${linkList(popular)}`
    + `<p class="muted small">দামগুলো আনুমানিক — ${CHECKED}।</p></section>`;
  const noscript = `<noscript><section class="section"><h2>সব জায়গা</h2>${linkList(spots)}</section></noscript>`;
  const fill = (html, name, content) => {
    const re = new RegExp(`(<!-- static-${name}:start -->)[\\s\\S]*?(<!-- static-${name}:end -->)`);
    if (!re.test(html)) throw new Error(`index.html missing static-${name} markers`);
    return html.replace(re, `$1${content}$2`);
  };
  indexHtml = fill(indexHtml, 'home', intro);
  indexHtml = fill(indexHtml, 'noscript', noscript);
  fs.writeFileSync(indexFile, indexHtml);
}

console.log(`prerender: ${spots.length} spot pages (${(totalBytes / 1024).toFixed(0)} KiB total), ` +
  `spots-index.json ${(fs.statSync(path.join(PUBLIC, 'data', 'spots-index.json')).size / 1024).toFixed(1)} KiB, ` +
  `sitemap ${urls.length} URLs, robots.txt, 404.html (site: ${SITE})`);
