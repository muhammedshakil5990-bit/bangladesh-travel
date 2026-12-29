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
 * Batch C: Cloudflare Pages runs `npm run build` on every deploy, which
 * regenerates all of this from spots.json — generated output is not
 * hand-maintained. Locally: npm run build (or npm run prerender).
 * Override the canonical origin if the domain changes:
 *   SITE_URL=https://example.com node scripts/prerender.js
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const SITE = (process.env.SITE_URL || 'https://bangladesh-travel.pages.dev').replace(/\/$/, '');

const L = require('../public/js/logic.js');
const data = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'spots.json'), 'utf8'));
/* Validate BEFORE deleting/writing any output: bad data (duplicate ids,
 * broken budget, unknown status, missing fields) fails the build and
 * the previous deploy keeps serving. */
const spots = require('./validate-data.js').assertValidSpots(data);
/* Budget check date lives once in data (budget_checked_at). */
const CHECKED = 'শেষ যাচাই: '
  + (L.checkedLabelBn(data.budget_checked_at) || 'জানা নেই');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bnNum = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);
const taka = (n) => '৳' + bnNum(Number(n || 0).toLocaleString('en-IN'));

const { imgUrl, statusKind } = L;
/* Brand assets are content-hash versioned like JS/CSS so a new logo
   can never be masked by a stale cached copy. */
const assetV = (rel) => crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(PUBLIC, rel))).digest('hex').slice(0, 10);
const FAVICON_URL = `/favicon.svg?v=${assetV('favicon.svg')}`;
const LOGO_WIDE_URL = `/assets/logo-wide.svg?v=${assetV('assets/logo-wide.svg')}`;
const LOGO_GREEN_URL = `/assets/logo-wide-green.svg?v=${assetV('assets/logo-wide-green.svg')}`;
const HEADER_ICONS_URL = `/js/header-icons.js?v=${assetV('js/header-icons.js')}`;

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
  parts.push((spot.why_famous || `${spot.name_bn} — ${spot.district_bn}`).split('।')[0] + '।');
  // Closed places get no budget promotion in search snippets either.
  if (statusKind(spot) !== 'closed' && spot.budget_min_bdt != null)
    parts.push(`বাজেট ${budgetRange(spot)} (আনুমানিক)।`);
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
  // Closed places: no "সেরা সময়" (good-time) promotion in the title.
  const suffix = statusKind(spot) === 'closed'
    ? 'বন্ধ/নিষেধাজ্ঞা ও তথ্য' : 'বাজেট, সেরা সময়, কীভাবে যাবেন';
  const full = `${spot.name_bn} — ${suffix} | ছুটি প্ল্যান`;
  if (full.length <= 70) return full;
  const shortName = spot.name_bn.split(' (')[0].split(' — ')[0].split(',')[0].trim();
  const mid = `${shortName} — ${suffix} | ছুটি প্ল্যান`;
  if (mid.length <= 70) return mid;
  const bare = `${shortName} | ছুটি প্ল্যান`;
  return bare.length <= 70 ? bare : bare.slice(0, 69).trimEnd() + '…';
}

const CSS = `
:root{--bg:#FCF7EC;--surface:#fff;--ink:#17313F;--muted:#5B7180;--primary:#0A4D2E;
--accent:#007333;--line:#E7DCC4;--bad:#B3261E;--bad-bg:#FDECEA;--warn-bg:#FFF3D6}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);
font-family:"Hind Siliguri",system-ui,sans-serif;font-size:17px;line-height:1.7}
main{max-width:760px;margin:0 auto;padding:16px 16px 48px}
a{color:var(--accent)}h1{color:var(--primary);margin:10px 0 2px;line-height:1.35;
font-size:clamp(26px,7vw,34px);overflow-wrap:anywhere}
h2{color:var(--primary);font-size:21px;margin:0 0 8px}
.muted{color:var(--muted)}.small{font-size:14px}
.photo{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:16px;background:#E9DFC8}
.section{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:16px;margin:16px 0}
.budget{font-weight:700;color:var(--accent);font-size:24px}
.badge{display:inline-block;font-size:14px;font-weight:700;padding:3px 12px;border-radius:999px;
background:#E3F4EC;color:#0B6E4F;max-width:100%;line-height:1.4;overflow-wrap:break-word}.badge.closed{background:var(--bad);color:#fff;font-size:15px;padding:5px 14px}
.badge.caution{background:var(--warn-bg);color:#7A4D00;border:1px solid #E3C878}
.closedbox{background:var(--bad-bg);border:2px solid var(--bad);color:#7A1A15;border-radius:12px;padding:14px 16px;margin:14px 0}
.warnbox{background:var(--warn-bg);border-radius:12px;padding:12px 14px;margin:12px 0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:10px 22px;
border-radius:999px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none}
.back{display:inline-flex;align-items:center;min-height:44px;font-weight:700}
.sources a{overflow-wrap:anywhere;word-break:break-word}
/* 44px tap targets: source/nearby/footer/inline links (batch 3 M7) */
.sources a,.nearby a,footer a,main p a:not(.btn){display:inline-flex;
align-items:center;min-height:44px;padding:2px 2px;vertical-align:middle}
.btn-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
footer{max-width:760px;margin:0 auto;padding:16px 16px max(16px,env(safe-area-inset-bottom));color:var(--muted);font-size:14px;border-top:1px solid var(--line)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.topnav{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;max-width:760px;
margin:0 auto;padding:8px max(16px,env(safe-area-inset-right)) 0 max(16px,env(safe-area-inset-left))}
.topnav .brand{font-weight:700;color:var(--primary);text-decoration:none;font-size:19px}
.topnav a{min-height:44px;display:inline-flex;align-items:center;gap:6px;color:var(--primary);font-weight:700}
.nav-ico{flex:0 0 auto}
.print-btn{display:inline-flex;align-items:center;gap:6px}
@media(max-width:640px){.static-nav-label{display:none}.topnav a,.print-btn{padding:8px 6px}}
.print-btn{font:inherit;font-weight:700;min-height:48px;padding:8px 20px;border-radius:999px;
border:2px solid var(--accent);background:var(--surface);color:var(--accent);cursor:pointer}
.no-photo{display:flex;align-items:center;justify-content:center;aspect-ratio:16/10;
border-radius:16px;background:#E9DFC8;color:var(--muted);font-weight:700}

/* Footer redesign (2026-12-29): same brand-green footer as SPA.
   #007333 matches logo-wide-green.svg bg; white 6.0:1, #E6F2E9 5.2:1. */
.footer{background:#007333;color:#fff;margin-top:48px;border-top:4px solid #FF8200;font-size:16px}
.footer-inner{max-width:1100px;margin:0 auto;padding:36px 16px 8px}
.footer-main{display:grid;grid-template-columns:minmax(240px,1.2fr) 2fr;gap:32px}
.footer-logo-link{display:inline-flex;min-height:44px;align-items:center}
.footer-logo{width:190px;height:87px;object-fit:cover}
.footer-tagline{margin:4px 0 14px;font-size:17px;font-weight:700;line-height:1.5}
.footer-trust{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.footer-trust li{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:4px 12px;font-size:14px;font-weight:700;line-height:1.5}
.footer-cols{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
.footer-col h2{margin:6px 0 10px;font-size:16px;color:#fff;padding-bottom:8px;border-bottom:2px solid rgba(255,255,255,.35)}
.footer-col ul{list-style:none;margin:0;padding:0}
.footer-col a{display:flex;align-items:center;min-height:44px;padding:4px 2px;color:#E6F2E9;font-size:16px;line-height:1.45;text-decoration:none}
.footer-col a:hover{color:#fff;text-decoration:underline}
.footer-note{margin:28px 0 20px;padding-top:16px;border-top:1px solid rgba(255,255,255,.35);color:#E6F2E9;font-size:14px;line-height:1.6}
.footer-bottom{background:#0A4D2E}
.footer-bottom-inner{max-width:1100px;margin:0 auto;display:flex;flex-wrap:wrap;align-items:center;gap:6px 20px;padding:10px 16px calc(10px + env(safe-area-inset-bottom));font-size:14px;color:#E6F2E9}
.footer-made{font-weight:700;color:#fff}
.footer-top{margin-left:auto;display:inline-flex;align-items:center;min-height:44px;padding:4px 14px;border:1px solid rgba(255,255,255,.5);border-radius:999px;color:#fff;font-weight:700;text-decoration:none}
.footer a:focus-visible{outline:3px solid #FF8200;outline-offset:2px}
@media(max-width:760px){.footer-main{grid-template-columns:1fr;gap:24px}.footer-inner{padding:28px 16px 4px}}
@media(max-width:640px){.footer-cols{grid-template-columns:1fr 1fr;gap:8px 20px}.footer-col:last-child{grid-column:1/-1}.footer-col:last-child ul{display:flex;flex-wrap:wrap;gap:0 20px}.footer-logo{width:170px;height:78px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
@media print{
body{background:#fff;font-size:13pt}
.topnav,.print-btn,.btn,.no-print,.footer{display:none!important}
main{max-width:none;padding:0}
.section{border:none;border-top:1px solid #ccc;border-radius:0;padding:10px 0;margin:10px 0;
break-inside:auto}
h2{break-after:avoid}
.photo{height:auto;max-height:240px;object-fit:contain;background:#fff}
a{color:#000;text-decoration:none}
@page{margin:14mm}
}`;


/* Shared footer (2026-12-29 redesign) — same markup as SPA/static
   pages: brand anchor, grouped links, trust line, legal bottom bar. */
function footerHtml() {
  return `<footer class="footer">
  <div class="footer-inner">
    <div class="footer-main">
      <div class="footer-brand">
        <a class="footer-logo-link" href="/" aria-label="ছুটি প্ল্যান — হোম"><img class="footer-logo" src="${LOGO_GREEN_URL}" alt="ছুটি প্ল্যান" width="190" height="87" loading="lazy"></a>
        <p class="footer-tagline">কম খরচে বাংলাদেশ ঘুরুন, হিসাব থাকুক হাতে।</p>
        <ul class="footer-trust">
          <li>🧭 ${bnNum(spots.length)}টি জায়গার গাইড</li>
          <li>🌦️ সরাসরি আবহাওয়া</li>
          <li>🧳 ফ্রি ট্রিপ ট্র্যাকার</li>
        </ul>
      </div>
      <nav class="footer-cols" aria-label="ফুটার">
        <div class="footer-col"><h2>ঘুরতে যান</h2><ul>
          <li><a href="/">জায়গা খুঁজুন</a></li>
          <li><a href="/trips">আমার ট্রিপ</a></li>
          <li><a href="/friends">বন্ধুরা</a></li>
          <li><a href="/login">অ্যাকাউন্ট খুলুন (ফ্রি)</a></li>
        </ul></div>
        <div class="footer-col"><h2>ছুটি প্ল্যান</h2><ul>
          <li><a href="/about">আমাদের সম্পর্কে</a></li>
          <li><a href="/about#team">আমাদের টিম</a></li>
          <li><a href="/terms">শর্তাবলি</a></li>
          <li><a href="/privacy">গোপনীয়তা নীতি</a></li>
        </ul></div>
        <div class="footer-col"><h2>সাহায্য</h2><ul>
          <li><a href="/">💬 ভ্রমা-কে জিজ্ঞেস করুন</a></li>
          <li><a href="https://github.com/muhammedshakil5990-bit/bangladesh-travel/issues" target="_blank" rel="noopener">যোগাযোগ</a></li>
          <li><a href="https://github.com/muhammedshakil5990-bit/bangladesh-travel/issues" target="_blank" rel="noopener">ভুল তথ্য জানান</a></li>
        </ul></div>
      </nav>
    </div>
    <p class="footer-note">দামগুলো আনুমানিক — ${CHECKED}। যাওয়ার আগে নিজে যাচাই করে নিন। আবহাওয়া: Open-Meteo (সরাসরি)।</p>
  </div>
  <div class="footer-bottom"><div class="footer-bottom-inner">
    <span>© ২০২৬ ছুটি প্ল্যান</span>
    <span class="footer-made">🇧🇩 বাংলাদেশে তৈরি</span>
    <a class="footer-top" href="#top">↑ উপরে যান</a>
  </div></div>
</footer>`;
}

function head({ title, desc, canonical, image, imageAlt }) {
  return `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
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
<link rel="icon" type="image/svg+xml" href="${FAVICON_URL}">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#007333">
<style>${CSS}</style>`;
}


function haversineKm(a, b) {
  const R = 6371, rad = (d) => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function nearbySpots(spot) {
  // Distance-based internal links (straight-line haversine from the
  // stored coordinates; labelled আনুমানিক when either end is approx).
  if (spot.lat == null || spot.lng == null) return [];
  return spots.filter((s) => s.id !== spot.id && s.lat != null && s.lng != null)
    .map((s) => ({ spot: s, km: haversineKm(spot, s),
      approx: !!(spot.coord_approx || s.coord_approx) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, 6);
}
const SOURCE_NAMES = {
  'smartroutebd.com': 'SmartRouteBD', 'telltrips.com': 'TellTrips',
  'ghorafera.com': 'Ghorafera', 'insidebangla.com': 'Inside Bangla',
  'sathiservice.com': 'Sathi Service', 'en.wikipedia.org': 'Wikipedia (ইংরেজি)',
  'www.dristi360.com': 'Dristi 360', 'www.newagebd.net': 'New Age',
  'ghurifiri.bd': 'GhuriFiri', 'outdoorawaits.com': 'Outdoor Awaits',
  'www.bssnews.net': 'বাসস (BSS)', 'unseenbangladesh.com': 'Unseen Bangladesh',
  'coxsbazarlife.com': "Cox's Bazar Life", 'www.thedailystar.net': 'The Daily Star',
  'www.bangladeshtraveller.com': 'Bangladesh Traveller', 'banglatrips.com': 'Bangla Trips',
  'ghurodesh.com': 'Ghurodesh', 'deshiz.com': 'Deshiz', 'evendo.com': 'Evendo',
  'www.tbsnews.net': 'The Business Standard', 'archroam.com': 'ArchRoam',
  'infoinbd.com': 'InfoInBD', 'beautyofbd.com': 'Beauty of BD',
  'marksaviation.com.bd': 'Marks Aviation', 'www.explorebd.info': 'ExploreBD',
  'beautifulbangladesh.gov.bd': 'Beautiful Bangladesh (সরকারি)',
  'www.tripzic.com': 'TripZic', 'visitsylhet.bd': 'Visit Sylhet',
  'tourconnector.com': 'Tour Connector', 'bdnews24.com': 'bdnews24',
  'en.prothomalo.com': 'Prothom Alo (ইংরেজি)', 'evergreenbdtours.com': 'Evergreen BD Tours',
  'thetravelerbd.com': 'The Traveler BD', 'blog.gobangladesh.com.bd': 'Go Bangladesh ব্লগ',
  'www.tealtrail.com': 'Teal Trail', 'luxurybangladesh.com': 'Luxury Bangladesh',
  'www.impt.bd': 'IMPT', 'tripcuro.com': 'TripCuro', 'kushtiainfo.com': 'Kushtia Info',
  'unseenbd.com': 'Unseen BD', 'findbangladesh.com': 'Find Bangladesh',
};
function sourceLabel(url) {
  try {
    const host = new URL(url).hostname;
    return SOURCE_NAMES[host] ? `${SOURCE_NAMES[host]} (${host})` : host;
  } catch { return url; }
}

function spotPage(spot) {
  const kind = statusKind(spot);
  const canonical = `${SITE}/spot/${spot.id}`; // clean URL: .html 308-redirects here
  const appUrl = `/#/spot/${spot.id}`;
  const photo = spot.photo_url ? imgUrl(spot.photo_url, 960) : '';
  const title = pageTitle(spot);
  const badge = kind === 'closed'
    ? `<span class="badge closed">⛔ ${esc(L.statusLabelBn(spot))} · ${esc(L.statusCheckedLabelBn(spot) || 'শেষ যাচাই জানা নেই')} যাচাই</span>`
    : kind === 'caution'
      ? `<span class="badge caution">⚠️ ${esc(L.statusLabelBn(spot))} · ${esc(L.statusCheckedLabelBn(spot) || 'শেষ যাচাই জানা নেই')}</span>`
      : '<span class="badge">খোলা</span>';
  const section = (heading, body) => body
    ? `<section class="section"><h2>${heading}</h2>${body}</section>` : '';
  const p = (text) => text ? `<p>${esc(text)}</p>` : '';

  return `<!doctype html>
<html lang="bn">
<head>
${head({ title, desc: description(spot), canonical, image: photo,
  imageAlt: `${spot.name_bn} (${spot.district_bn})` })}
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'TouristAttraction',
    name: spot.name_bn, alternateName: spot.name_en,
    description: description(spot), url: canonical,
    ...(photo ? { image: photo } : {}),
    address: { '@type': 'PostalAddress', addressLocality: spot.district_bn, addressCountry: 'BD' },
    // Geo only for verified coordinates — approx/district-level coords
    // must not be published as exact structured data (audit-2).
    ...(!spot.coord_approx && spot.lat != null
      ? { geo: { '@type': 'GeoCoordinates', latitude: spot.lat, longitude: spot.lng } } : {}),
  }).replace(/</g, '\\u003c')}</script>
</head>
<body id="top">
<header><nav class="topnav" aria-label="প্রধান">
<a class="brand" href="/" aria-label="ছুটি প্ল্যান — হোম"><img src="${LOGO_WIDE_URL}" alt="ছুটি প্ল্যান" width="118" height="54" style="display:block;object-fit:cover"></a>
<a href="/" aria-label="সব জায়গা (গাইড)" title="সব জায়গা (গাইড)"><svg class="nav-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg><span class="static-nav-label">সব জায়গা (গাইড)</span></a>
<a href="/about" aria-label="আমাদের সম্পর্কে" title="আমাদের সম্পর্কে"><svg class="nav-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg><span class="static-nav-label">আমাদের সম্পর্কে</span></a>
<button class="print-btn" type="button" onclick="window.print()"><svg class="nav-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg><span class="static-nav-label">ছাপুন / PDF</span></button>
</nav></header>
<main>
${photo ? `<img class="photo" src="${esc(photo)}" alt="${esc(spot.name_bn)} — ${esc(spot.type_bn || spot.district_bn)}" width="960" height="600" fetchpriority="high" decoding="async">`
  : `<div class="no-photo" role="img" aria-label="${esc(spot.name_bn)} — ছবি এখনো নেই">🧭 ছবি এখনো নেই</div>`}
<h1>${esc(spot.name_bn)}</h1>
<p class="muted" style="margin:0">${esc(spot.name_en)} · ${esc(spot.district_bn)}${spot.type_bn ? ' · ' + esc(spot.type_bn) : ''}</p>
<p>${badge}</p>
${spot.coord_approx ? '<p class="muted small">📍 অবস্থান আনুমানিক (জেলা/এলাকা পর্যায়ে) — সঠিক অবস্থান যাচাই করা নয়; আবহাওয়া ও দূরত্ব আনুমানিক ধরে নিন।</p>' : ''}
${spot.photo_credit ? `<p class="muted small">ছবি: ${esc(spot.photo_credit)}${spot.photo_license ? ' · ' + esc(spot.photo_license) : ''} (Wikimedia Commons)</p>` : ''}
${!photo && spot.photo_note_bn ? `<p class="muted small">${esc(spot.photo_note_bn)}</p>` : ''}
${kind === 'closed' ? `<div class="closedbox" role="alert">⛔ <strong>এই জায়গা এখন বন্ধ / নিষেধাজ্ঞা আছে</strong>
(${CHECKED})। যাওয়ার চেষ্টা করবেন না — নিচের তথ্য নিষেধাজ্ঞা ওঠার পরের পরিকল্পনার জন্য।
যাওয়ার আগে জেলা প্রশাসনের সর্বশেষ নোটিশ যাচাই করুন।</div>` : ''}
${p(spot.why_famous)}
${spot.condition ? `<div class="warnbox"><strong>এখনকার অবস্থা</strong> (${CHECKED}): ${esc(spot.condition)}</div>` : ''}
${kind === 'closed' ? '' : section('🗓️ কখন যাবেন (সেরা সময়)', p(spot.best_season))}
${section(kind === 'closed' ? '💰 বাজেট (নিষেধাজ্ঞা ওঠার পরের হিসাব)' : '💰 বাজেট',
  `<p class="budget">${esc(budgetRange(spot))}</p>
<p class="muted small">হিসাবের ভিত্তি: ${esc(L.budgetBasisSentence(spot))}।</p>
${L.dhakaEstimate(spot) ? `<p class="muted small">ঢাকা থেকে হিসাব: জনপ্রতি ${esc(L.dhakaEstimate(spot))}।</p>` : ''}
${spot.budget_min_bdt != null ? `<p class="muted small">আনুমানিক · ${CHECKED}।</p>` : ''}
${p(spot.est_budget_per_person_bdt)}
<p><strong>প্রবেশ ফি:</strong> ${spot.entry_fee ? esc(spot.entry_fee)
  : 'তথ্য নেই — যাওয়ার আগে যাচাই করে নিন।'}</p>
${spot.boat_or_guide_fee ? `<p><strong>নৌকা/গাইড:</strong> ${esc(spot.boat_or_guide_fee)}</p>` : ''}`)}
${section('🚌 কীভাবে যাবেন (চট্টগ্রাম থেকে)', p(spot.how_to_go_from_chattogram))}
${kind === 'closed' ? '' : section('🛏️ কোথায় থাকবেন', p(spot.stay_options))}
${section('🍛 কোথায় খাবেন / বিখ্যাত খাবার', p(spot.famous_food_nearby))}
${(spot.sources || []).length ? section('তথ্যের সূত্র',
  '<ul class="sources">' + spot.sources.map((u) =>
    `<li class="small"><a href="${esc(u)}" target="_blank" rel="noopener">${esc(sourceLabel(u))}</a></li>`).join('') + '</ul>') : ''}
${nearbySpots(spot).length ? section('আশেপাশের জায়গা (দূরত্ব অনুযায়ী)',
  '<ul class="nearby">' + nearbySpots(spot).map(({ spot: r, km, approx }) =>
    `<li><a href="/spot/${esc(r.id)}">${esc(r.name_bn)}</a> <span class="muted small">(${esc(r.district_bn)} · ${approx ? 'আনুমানিক ' : ''}${bnNum(km < 10 ? km.toFixed(1) : String(Math.round(km)))} কিমি${statusKind(r) === 'closed' ? ' · ⛔ বন্ধ' : statusKind(r) === 'caution' ? ' · ⚠️ সতর্ক' : ''})</span></li>`).join('') + '</ul>'
  + '<p class="muted small">দূরত্ব সোজা রেখায় (রাস্তার দূরত্ব নয়)।</p>') : ''}
<p><a class="btn" href="${esc(appUrl)}">${kind === 'closed'
    ? 'অ্যাপে খুলুন — অবস্থা ও আবহাওয়া দেখুন'
    : 'অ্যাপে খুলুন — আবহাওয়া দেখুন, ট্রিপ বানান'}</a></p>
<p class="muted small">এই পাতার তথ্য ${CHECKED}। দাম আনুমানিক — যাওয়ার আগে নিজে যাচাই করে নিন।</p>
</main>
${footerHtml()}
<script src="${HEADER_ICONS_URL}" defer></script>
</body>
</html>
`;
}

/* ---- spot pages ----
 * Render every page in memory first; only then replace the directory,
 * so a render error cannot leave a half-deleted output. */
const renderedPages = spots.map((spot) => ({ id: spot.id, html: spotPage(spot) }));
const spotDir = path.join(PUBLIC, 'spot');
fs.mkdirSync(spotDir, { recursive: true });
for (const f of fs.readdirSync(spotDir))
  if (f.endsWith('.html')) fs.unlinkSync(path.join(spotDir, f));
let totalBytes = 0;
for (const { id, html } of renderedPages) {
  fs.writeFileSync(path.join(spotDir, `${id}.html`), html);
  totalBytes += Buffer.byteLength(html);
}

/* ---- card-only index for the home grid (H13) ---- */
const INDEX_FIELDS = ['id', 'name_bn', 'name_en', 'district_bn', 'area_bn',
  'region_id', 'type_bn', 'popularity_rank',
  'budget_min_bdt', 'budget_max_bdt', 'from_city_bn', 'duration_kind',
  'duration_days_min', 'duration_days_max', 'duration_nights_min',
  'duration_nights_max', 'group_size_min', 'group_size_max',
  'budget_note_bn', 'dhaka_estimate',
  'status', 'status_checked_at', 'restriction_note_bn',
  'best_months', 'best_season', 'aliases',
  'photo_url', 'photo_credit', 'photo_license', 'photo_note_bn'];
const index = {
  prepared: data.prepared || null,
  budget_checked_at: data.budget_checked_at || null,
  regions: data.regions || [],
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
  { loc: `${SITE}/about`, lastmod: '2026-12-29' },
  { loc: `${SITE}/terms`, lastmod: '2026-12-29' },
  { loc: `${SITE}/privacy`, lastmod: '2026-12-29' },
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
<body id="top">
<header><nav class="topnav" aria-label="প্রধান">
<a class="brand" href="/" aria-label="ছুটি প্ল্যান — হোম"><img src="${LOGO_WIDE_URL}" alt="ছুটি প্ল্যান" width="118" height="54" style="display:block;object-fit:cover"></a>
<a href="/" aria-label="সব জায়গা (গাইড)" title="সব জায়গা (গাইড)"><svg class="nav-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg><span class="static-nav-label">সব জায়গা (গাইড)</span></a>
<a href="/about" aria-label="আমাদের সম্পর্কে" title="আমাদের সম্পর্কে"><svg class="nav-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg><span class="static-nav-label">আমাদের সম্পর্কে</span></a>
</nav></header>
<main>
<h1>পাতাটা পাওয়া যায়নি</h1>
<p>আপনি যে ঠিকানাটা খুলেছেন, সেই পাতাটা এখানে নেই — ঠিকানায় ভুল থাকতে পারে,
অথবা পাতাটা সরিয়ে ফেলা হয়েছে। নিচের যেকোনো একটা থেকে আবার শুরু করুন:</p>
<p class="btn-row"><a class="btn" href="/">🧭 জায়গা খুঁজুন</a>
<a class="btn" href="/trips">🧳 আমার ট্রিপ</a>
<a class="btn" href="/friends">👥 বন্ধুরা</a>
<a class="btn" href="/login">লগইন</a></p>
<p class="muted small">দামগুলো আনুমানিক — ${CHECKED}।</p>
</main>
${footerHtml()}
<script src="${HEADER_ICONS_URL}" defer></script>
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
  /* Popularity is data (popularity_rank) — one source, shared with the
     app's default order. Closed spots are never promoted here. */
  const popular = [...spots].filter((sp) => !L.isClosed(sp))
    .sort((a, b) => L.popularRank(a) - L.popularRank(b)).slice(0, 10);
  const linkList = (list) => '<ul>' + list.map((sp) =>
    `<li><a href="/spot/${esc(sp.id)}">${esc(sp.name_bn)}</a> (${esc(sp.district_bn)})</li>`).join('') + '</ul>';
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
