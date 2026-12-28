'use strict';
/* Bangladesh Travel Guide + Trip Tracker — vanilla JS, hash routing.
   Guide data: /data/spots.json (researched Dec 2026, estimates labelled).
   Live: Open-Meteo weather, Frankfurter USD rate, Wikimedia gallery photos.
   Account + trips: /api/* (Cloudflare Pages Functions + D1). */

const $app = document.getElementById('app');
const $auth = document.getElementById('authArea');
/* Pure search/filter/settle logic (public/js/logic.js, Node-tested). */
const L = window.TravelLogic;
const MONTHS_BN = ['জানুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই','আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর'];
const CATEGORIES = [['টিকিট','🎫'],['হোটেল','🏨'],['খাবার','🍛'],['যাতায়াত','🚌'],['কেনাকাটা','🛍️'],['অন্যান্য','🧾']];
const DAY_NAMES = ['First Day','Second Day','Third Day','Fourth Day','Fifth Day','Sixth Day','Seventh Day'];

let spots = [], me = null, usdRate = null;
const PAGE_SIZE = 12;
const state = { q:'', region:'সব', budget:'সব', season:'সব', openOnly:false, sort:'budget', shown:PAGE_SIZE };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const taka = (n) => '৳' + Number(n || 0).toLocaleString('en-IN');
const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Dhaka' });

/* ---------- images: right-size Wikimedia thumbs per context ----------
   Only standard thumb widths work (250/330/500/960/1280); e.g. 400/800
   return HTTP 400, which is what broke the Sixty Dome Mosque card.
   Contexts: mini 250px, card 500px, gallery/detail 960px, hero srcset. */
function imgUrl(url, width) {
  if (!url) return '';
  // thumb.wikimedia.org/.../thumb/a/ab/File.jpg/960px-File.jpg -> swap width
  if (/^https:\/\/thumb\.wikimedia\.org\//.test(url))
    return url.replace(/\/\d+px-([^/?#]+)(?=[?#]|$)/, `/${width}px-$1`);
  // commons.wikimedia.org/wiki/Special:FilePath/File.jpg?width=960
  if (/^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\//.test(url))
    return /[?&]width=\d+/.test(url)
      ? url.replace(/([?&]width=)\d+/, `$1${width}`)
      : url + (url.includes('?') ? '&' : '?') + 'width=' + width;
  // upload.wikimedia.org/wikipedia/commons/a/ab/File.jpg (full-size original)
  // -> build the equivalent thumb URL instead of shipping the original.
  const up = url.match(/^https:\/\/upload\.wikimedia\.org\/(wikipedia\/[^/]+)\/([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+)$/);
  if (up && !/\.svg$/i.test(up[3]))
    return `https://thumb.wikimedia.org/${up[1]}/thumb/${up[2]}/${up[3]}/${width}px-${up[3]}`;
  return url; // non-Wikimedia photo: leave as-is
}
function imgSrcset(url, widths) {
  const parts = widths.map((w) => `${imgUrl(url, w)} ${w}w`);
  // Only useful if rewriting actually produced different URLs.
  return new Set(widths.map((w) => imgUrl(url, w))).size > 1 ? parts.join(', ') : '';
}
/* Identity of a photo ignoring thumb width, for gallery de-duplication. */
const photoKey = (url) => String(url || '')
  .replace(/\/\d+px-/, '/').replace(/([?&])width=\d+&?/, '$1').replace(/[?&]$/, '');

/* Broken image -> honest placeholder (never a fake/stock photo).
   Capture phase: error events on <img> do not bubble. */
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.failed) return;
  img.dataset.failed = '1';
  const ph = document.createElement(img.classList.contains('mini-img') ? 'span' : 'div');
  if (img.classList.contains('hero-img')) ph.className = 'hero-fallback';
  else if (img.classList.contains('mini-img')) { ph.className = 'mini-no-photo'; ph.textContent = '🧭'; }
  else { ph.className = 'no-photo'; ph.textContent = 'ছবি পাওয়া যায়নি'; }
  img.replaceWith(ph);
}, true);

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 2600);
}

/* H9: run an async handler with the triggering button disabled while
   pending (no double-tap duplicates) and a Bangla error toast on failure
   instead of a silent unhandled rejection. */
async function guard(btn, fn) {
  if (btn) { if (btn.disabled) return; btn.disabled = true; }
  try { return await fn(); }
  catch (ex) { toast(ex?.message || 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।'); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
}
/* Full-page Bangla error with a retry button (H9). */
function errorPage(msg, retry) {
  $app.innerHTML = `<div class="error">${esc(msg)}</div>
    <p><button class="btn btn-primary" id="retryBtn">আবার চেষ্টা করুন</button></p>`;
  document.getElementById('retryBtn').addEventListener('click', (e) => guard(e.currentTarget, retry));
}

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'content-type':'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'কিছু একটা সমস্যা হয়েছে।');
  return data;
}

/* ---------- live data with cache + honest fallback ---------- */
function cacheGet(key, maxAgeMs) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { at, value } = JSON.parse(raw);
    return (Date.now() - at < maxAgeMs) ? value : null;
  } catch { return null; }
}
function cacheSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), value })); } catch {}
}

async function loadUsdRate() {
  const cached = cacheGet('usd-bdt', 12 * 3600e3);
  if (cached) { usdRate = cached; return; }
  try {
    const r = await fetch('https://api.frankfurter.dev/v2/rate/USD/BDT');
    const d = await r.json();
    const rate = d.rate || d.rates?.BDT;
    if (rate) { usdRate = rate; cacheSet('usd-bdt', rate); }
  } catch { /* USD display simply hidden */ }
}

const WMO = {0:'পরিষ্কার আকাশ ☀️',1:'প্রায় পরিষ্কার 🌤️',2:'আংশিক মেঘলা ⛅',3:'মেঘলা ☁️',45:'কুয়াশা 🌫️',48:'কুয়াশা 🌫️',
  51:'হালকা গুঁড়ি বৃষ্টি 🌦️',53:'গুঁড়ি বৃষ্টি 🌦️',55:'গুঁড়ি বৃষ্টি 🌦️',61:'হালকা বৃষ্টি 🌧️',63:'বৃষ্টি 🌧️',65:'ভারী বৃষ্টি 🌧️',
  80:'বৃষ্টির ঝাপটা 🌦️',81:'বৃষ্টির ঝাপটা 🌧️',82:'ভারী ঝাপটা ⛈️',95:'বজ্রবৃষ্টি ⛈️',96:'বজ্রবৃষ্টি ⛈️',99:'বজ্রবৃষ্টি ⛈️'};

async function loadWeather(spot, el) {
  if (!spot.lat) { el.innerHTML = '<p class="muted">আবহাওয়া এখন পাওয়া যাচ্ছে না।</p>'; return; }
  const key = `wx-${spot.lat}-${spot.lng}`;
  let data = cacheGet(key, 3 * 3600e3);
  if (!data) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${spot.lat}&longitude=${spot.lng}` +
        '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code' +
        '&forecast_days=4&timezone=Asia%2FDhaka';
      const r = await fetch(url);
      const d = await r.json();
      if (!d.current) throw new Error('no data');
      data = d; cacheSet(key, d);
    } catch {
      el.innerHTML = '<p class="muted">আবহাওয়া এখন পাওয়া যাচ্ছে না। পরে আবার দেখুন।</p>';
      return;
    }
  }
  const days = data.daily.time.map((date, i) => {
    const label = i === 0 ? 'আজ' : new Date(date + 'T00:00').toLocaleDateString('bn-BD', { weekday:'short', day:'numeric', month:'short' });
    return `<div class="row"><div class="grow"><strong>${esc(label)}</strong>
      <span class="muted">${esc(WMO[data.daily.weather_code[i]] || '')}</span></div>
      <div class="num">${Math.round(data.daily.temperature_2m_min[i])}°–${Math.round(data.daily.temperature_2m_max[i])}°C
      <span class="muted small">বৃষ্টি ${data.daily.precipitation_probability_max[i] ?? '—'}%</span></div></div>`;
  }).join('');
  el.innerHTML = `<p style="margin:4px 0"><strong class="num">${Math.round(data.current.temperature_2m)}°C</strong>
    ${esc(WMO[data.current.weather_code] || '')} <span class="muted small">(live · Open-Meteo)</span></p>${days}`;
}

async function loadGallery(spot, el) {
  const photos = [];
  if (spot.photo_url) photos.push(imgUrl(spot.photo_url, 960));
  let idx = 0;
  const render = (loading = false) => {
    if (!photos.length) {
      el.innerHTML = `<div class="gallery"><div class="no-photo">${loading ? 'ছবি আসছে…' : 'ছবি এখনো নেই'}</div></div>`;
      return;
    }
    el.innerHTML = `<div class="gallery">
      <img src="${esc(photos[idx])}" alt="${esc(spot.name_bn)}" width="960" height="600"
        decoding="async" ${idx === 0 ? 'fetchpriority="high"' : 'loading="lazy"'}>
      ${photos.length > 1 ? `<button class="nav prev" aria-label="আগের ছবি">‹</button>
      <button class="nav next" aria-label="পরের ছবি">›</button>
      <span class="counter num">${idx + 1}/${photos.length}</span>` : ''}
    </div>
    ${photos.length > 1 ? `<div class="dots">${photos.map((_, i) =>
      `<button class="dot ${i === idx ? 'on' : ''}" data-i="${i}" aria-label="ছবি ${i + 1}"></button>`).join('')}</div>` : ''}`;
    el.querySelector('.prev')?.addEventListener('click', () => { idx = (idx - 1 + photos.length) % photos.length; render(); });
    el.querySelector('.next')?.addEventListener('click', () => { idx = (idx + 1) % photos.length; render(); });
    el.querySelectorAll('.dot').forEach((d) => d.addEventListener('click', () => { idx = Number(d.dataset.i); render(); }));
    let startX = null;
    const g = el.querySelector('.gallery');
    g.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive:true });
    g.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 40) { idx = (idx + (dx < 0 ? 1 : -1) + photos.length) % photos.length; render(); }
      startX = null;
    }, { passive:true });
  };
  /* Show the photo we already know right away; extras join when they arrive.
     (Previously the gallery waited on the Wikimedia API before showing
     anything, and an API error was cached as "no photos" for 7 days.) */
  render(true);

  const key = 'gal-' + spot.id;
  let extra = cacheGet(key, 7 * 86400e3);
  if (!Array.isArray(extra) || !extra.length) {
    /* Missing, expired, or a poisoned empty entry from the old code: refetch.
       Errors and empty results are never cached, so a busy Wikimedia API
       only affects this one visit. */
    try { localStorage.removeItem(key); } catch {}
    extra = [];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const q = encodeURIComponent(spot.name_en.replace(/\(.*?\)/g, '').trim() + ' Bangladesh');
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}` +
        '&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|mime&iiurlwidth=960&format=json&origin=*';
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) throw new Error('gallery HTTP ' + r.status);
      const d = await r.json();
      if (d.error) throw new Error(d.error.code || 'gallery API error');
      const pages = Object.values(d.query?.pages || {});
      extra = pages
        .filter((p) => p.imageinfo?.[0]?.mime?.startsWith('image/') && !/map|logo|icon|diagram/i.test(p.title))
        .map((p) => imgUrl(p.imageinfo[0].thumburl, 960))
        .filter(Boolean)
        .slice(0, 4);
      if (extra.length) cacheSet(key, extra);
    } catch { extra = []; } finally { clearTimeout(timer); }
  }
  const seen = new Set(photos.map(photoKey));
  let added = false;
  for (const raw of extra) {
    if (photos.length >= 4) break;
    const u = imgUrl(raw, 960);
    if (!seen.has(photoKey(u))) { photos.push(u); seen.add(photoKey(u)); added = true; }
  }
  if ((added || !photos.length) && el.isConnected) render();
}

/* ---------- guide ---------- */
/* H11: closed/caution badges are large, AA-contrast (see styles.css) and
   dated, so nobody mistakes a banned spot for an open one. */
function statusBadge(spot) {
  const kind = L.statusKind(spot);
  if (kind === 'closed')
    return '<span class="badge closed">⛔ বন্ধ / নিষেধাজ্ঞা · ডিসেম্বর ২০২৬ যাচাই</span>';
  if (kind === 'caution')
    return '<span class="badge caution">⚠️ সতর্ক — যাওয়ার আগে যাচাই করুন · ডিসেম্বর ২০২৬</span>';
  return '<span class="badge">খোলা</span>';
}
/* H12: every price is labelled an estimate with its check date; an
   unknown budget says so instead of showing ৳0. */
const PRICE_NOTE = 'আনুমানিক · ডিসে ২০২৬';
function budgetLabel(spot) {
  if (spot.budget_min_bdt == null) return 'বাজেট জানা নেই';
  return `জনপ্রতি শুরু ${taka(spot.budget_min_bdt)} থেকে`;
}
function budgetRangeLabel(spot) {
  if (spot.budget_min_bdt == null) return 'বাজেট জানা নেই';
  return `জনপ্রতি ${taka(spot.budget_min_bdt)}–${taka(spot.budget_max_bdt)}`;
}
function seasonBadge(spot) {
  const cur = new Date().getMonth() + 1;
  const nowGood = spot.best_months?.includes(cur);
  const label = spot.best_months?.length
    ? 'সেরা: ' + MONTHS_BN[spot.best_months[0] - 1] + (spot.best_months.length > 1 ? '–' + MONTHS_BN[spot.best_months[spot.best_months.length - 1] - 1] : '')
    : 'সেরা সময়: ' + esc(spot.best_season || '—');
  return `<span class="badge season">${esc(label)}</span>` + (nowGood ? '<span class="badge now">এখন ভালো সময়</span>' : '');
}
function spotCard(spot) {
  return `<button class="card spot-card" data-spot="${esc(spot.id)}">
    <div class="ph">${spot.photo_url
      ? `<img src="${esc(imgUrl(spot.photo_url, 500))}" alt="${esc(spot.name_bn)}"
           width="500" height="313" loading="lazy" decoding="async">`
      : '<div class="no-photo">ছবি এখনো নেই</div>'}</div>
    <div class="spot-body">
      <h3>${esc(spot.name_bn)}</h3>
      <div class="spot-sub">${esc(spot.district)} · ${esc(spot.type || '')}</div>
      <div class="budget num">${budgetRangeLabel(spot)}</div>
      ${spot.budget_min_bdt != null
        ? `<div class="muted small num">শুরু ${taka(spot.budget_min_bdt)} থেকে · ${PRICE_NOTE}</div>` : ''}
      <div class="badges">${statusBadge(spot)}${seasonBadge(spot)}</div>
    </div></button>`;
}

function filteredSpots() {
  return L.filterSpots(spots, state);
}

function chipRow(label, options, current, attr) {
  return `<div class="chips" role="group" aria-label="${esc(label)}">${options.map(([v, t]) =>
    `<button class="chip ${current === v ? 'on' : ''}" data-${attr}="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;
}


const bnNum = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);
function miniSpot(spot) {
  return `<button class="mini-spot" data-spot="${esc(spot.id)}">
    ${spot.photo_url ? `<img class="mini-img" src="${esc(imgUrl(spot.photo_url, 250))}" alt=""
      width="64" height="48" loading="lazy" decoding="async">` : '<span class="mini-no-photo">🧭</span>'}
    <span class="grow"><strong>${esc(spot.name_bn)}</strong>
    <span class="muted small">${esc(spot.district)}</span>
    ${L.statusKind(spot) !== 'open' ? statusBadge(spot) : ''}</span>
    <span class="mini-price"><span class="num mini-budget">${budgetLabel(spot)}</span>
    ${spot.budget_min_bdt != null ? `<span class="muted mini-price-note">${PRICE_NOTE}</span>` : ''}</span>
  </button>`;
}
function featureSection(num, title, text, bullets, preview, btnLabel, btnAttr) {
  return `<section class="feature">
    <div class="feature-text">
      <div class="feature-num num">${num}</div>
      <h2>${title}</h2><p>${text}</p>
      <ul>${bullets.map((b) => `<li>${b}</li>`).join('')}</ul>
      <button class="btn" ${btnAttr}>${btnLabel}</button>
    </div>
    <div class="feature-preview">${preview}</div>
  </section>`;
}

function renderHome() {
  const regions = ['সব', ...new Set(spots.map((s) => s.region_group))];
  const heroSpot = spots.find((s) => s.name_en.startsWith('Saint Martin')) || spots.find((s) => s.photo_url);
  const cur = new Date().getMonth() + 1;
  /* H11: recommendations never include closed spots. */
  const { nowBest, cheapest } = L.recommend(spots, cur);
  const guidePreview = ['Saint Martin', "Cox's Bazar", 'Rangamati']
    .map((n) => spots.find((s) => s.name_en.startsWith(n))).filter(Boolean);
  const bandarbanCount = spots.filter((s) => (s.region_group || '').includes('বান্দরবান')).length;
  const heroSrcset = heroSpot?.photo_url ? imgSrcset(heroSpot.photo_url, [500, 960, 1280]) : '';
  const filtersActive = state.q || state.region !== 'সব' || state.budget !== 'সব' ||
    state.season !== 'সব' || state.openOnly;

  /* H6: hero -> trust row -> spot grid (the main task) -> feature
     sections below the grid, not several screens before the first card. */
  $app.innerHTML = `
  <section class="hero">
    ${heroSpot?.photo_url
      ? `<img class="hero-img" src="${esc(imgUrl(heroSpot.photo_url, 960))}"
           ${heroSrcset ? `srcset="${esc(heroSrcset)}" sizes="100vw"` : ''}
           alt="বাংলাদেশের সুন্দর জায়গা" width="1280" height="800"
           fetchpriority="high" decoding="async">`
      : '<div class="hero-fallback"></div>'}
    <div class="hero-overlay">
      <h1>কম খরচে বাংলাদেশ ঘুরুন,<br>হিসাব থাকুক হাতে</h1>
      <p>কোথায় যাবেন, কত খরচ, কোন season-এ সেরা — সব এক জায়গায়।</p>
      <div class="hero-search">
        <input id="q" type="text" placeholder="জায়গার নাম লিখুন — যেমন: বান্দরবান, সেন্টমার্টিন, ঝর্ণা" value="${esc(state.q)}" aria-label="জায়গা খুঁজুন">
      </div>
      <p class="hero-count" id="heroCount" aria-live="polite"></p>
      <div class="hero-budgets" role="group" aria-label="বাজেট (জনপ্রতি শুরু দাম)">
        ${[['সব','সব বাজেট'],['কম','শুরু ৳২,০০০ পর্যন্ত'],['মাঝারি','শুরু ৳২–৫ হাজার'],['বেশি','শুরু ৳৫ হাজার+']]
          .map(([v,t]) => `<button class="hero-chip ${state.budget===v?'on':''}" data-hero-budget="${v}">${t}</button>`).join('')}
      </div>
    </div>
  </section>

  <section class="trust-row" aria-label="এক নজরে">
    <div><strong class="num">${bnNum(spots.length)}টি</strong><span>জায়গার গাইড</span></div>
    <div><strong class="num">${bnNum(bandarbanCount)}টি</strong><span>বান্দরবানের spot</span></div>
    <div><strong>Live</strong><span>আবহাওয়া প্রতিটা জায়গায়</span></div>
    <div><strong>Free</strong><span>account ও Trip Tracker</span></div>
  </section>

  <section id="guide">
    <div class="features-head"><h2>সব জায়গা</h2>
    <p class="muted">Filter দিয়ে নিজের মতো করে বেছে নিন। দাম আনুমানিক · ডিসে ২০২৬ যাচাই।</p></div>
    ${chipRow('অঞ্চল', regions.map((r) => [r, r === 'সব' ? 'সব অঞ্চল' : r]), state.region, 'region')}
    ${chipRow('season', [['সব','সব season'],['এখন','⭐ এখন যাওয়ার সেরা'],['শীত','শীত'],['বর্ষা','বর্ষা']], state.season, 'season')}
    <div class="chips">
      <button class="chip ${state.openOnly ? 'on' : ''}" id="openOnly"
        aria-pressed="${state.openOnly}">শুধু খোলা জায়গা</button>
      <button class="chip" id="sortToggle">সাজানো: ${state.sort === 'budget'
        ? 'কম খরচে আগে' : 'নাম অনুযায়ী (ক–হ)'} ⇅</button>
      ${filtersActive ? '<button class="chip chip-clear" id="clearFilters">✕ সব filter মুছুন</button>' : ''}
    </div>
    ${state.openOnly ? '<p class="muted small">“শুধু খোলা” চালু — সতর্ক ও বন্ধ জায়গা এই তালিকায় নেই।</p>' : ''}
    <p class="muted" id="count" aria-live="polite"></p>
    <div class="grid" id="grid"></div>
    <div class="more-wrap" id="moreWrap"></div>
  </section>

  <div class="features-head">
    <h2>ভ্রমণের সবকিছু, এক জায়গায়</h2>
    <p class="muted">জায়গা বাছাই থেকে খরচের হিসাব পর্যন্ত — সবই free।</p>
  </div>
  ${featureSection('০১ · জায়গার গাইড', 'কোথায় যাবেন, কত খরচ',
    'প্রতিটা জায়গার ছবি, যাওয়ার উপায়, জনপ্রতি বাজেট, কোথায় খাবেন আর এখন খোলা আছে কিনা — এক পাতায়।',
    ['ছবির gallery ও সেরা season', 'চট্টগ্রাম থেকে যাওয়ার উপায় ও খরচ', 'খোলা / বন্ধের হালনাগাদ চিহ্ন'],
    guidePreview.map(miniSpot).join(''), 'গাইড দেখুন', 'data-go-guide')}
  ${featureSection('০২ · Trip Tracker', 'নিজের account-এ পুরো হিসাব',
    'Account খুললেই নিজের Trip Tracker — বাজেট কত, খরচ কত, বাকি কত, সবসময় চোখের সামনে।',
    ['বাকি টাকা বড় করে, progress barসহ', 'কে কাকে কত দেবে — হিসাব মেলান', 'দিন অনুযায়ী plan ও booking তথ্য'],
    `<div class="tracker-preview">
       <span class="muted small">বাকি আছে</span>
       <div class="hero-num num">৳—</div>
       <div class="progress"><div style="width:35%"></div></div>
       <span class="muted small">আপনার trip বানালেই এখানে আসল হিসাব দেখাবে</span>
     </div>`,
    me ? 'আমার Trip দেখুন' : 'Free account খুলুন', 'data-go-tracker')}
  ${featureSection('০৩ · এখন যাওয়ার সেরা', `${MONTHS_BN[cur - 1]} মাসে কোথায় যাবেন`,
    'Season মিলিয়ে এখন যেসব জায়গা ঘোরার সেরা সময়, সেগুলো আগে — বন্ধ জায়গা বাদ দিয়ে।',
    ['মাস অনুযায়ী সেরা সময়ের হিসাব', 'Live আবহাওয়া দেখে সিদ্ধান্ত', 'ভিড় ও off-season-এর note'],
    nowBest.map(miniSpot).join('') || '<p class="muted">এই মাসের তালিকা আসছে।</p>',
    'এখনকার সেরা জায়গা দেখুন', 'data-go-now')}
  ${featureSection('০৪ · বাজেটে সেরা', 'কম টাকায় বেশি ঘোরা',
    'জনপ্রতি শুরুর খরচ অনুযায়ী সাজানো — কম বাজেটের জায়গা সবার আগে, বন্ধ জায়গা বাদ দিয়ে।',
    ['জনপ্রতি বাজেট range, আনুমানিক · ডিসে ২০২৬', 'হোটেলের live দাম দেখার button', 'খরচের ভাঙন: যাতায়াত, থাকা, খাওয়া'],
    cheapest.map(miniSpot).join(''), 'কম খরচের জায়গা দেখুন', 'data-go-cheap')}`;

  /* Paginated grid: first 12 cards, then "আরো দেখুন" adds 12 at a time,
     so the homepage no longer downloads every card photo up front.
     Any filter/search/sort change resets state.shown to PAGE_SIZE. */
  const draw = () => {
    const list = filteredSpots();
    const visible = list.slice(0, state.shown);
    document.getElementById('count').textContent = `${bnNum(list.length)}টি জায়গা পাওয়া গেছে`;
    const heroCount = document.getElementById('heroCount');
    if (heroCount) heroCount.textContent = state.q
      ? `“${state.q}” — ${bnNum(list.length)}টি জায়গা পাওয়া গেছে` : '';
    document.getElementById('grid').innerHTML = visible.length
      ? visible.map(spotCard).join('')
      : `<div class="empty">কোনো জায়গা পাওয়া যায়নি।<br>
         <button class="btn" id="emptyClear" style="margin-top:12px">সব filter মুছে সব জায়গা দেখুন</button></div>`;
    document.getElementById('emptyClear')?.addEventListener('click', clearAllFilters);
    document.querySelectorAll('#grid [data-spot]').forEach((c) =>
      c.addEventListener('click', () => { location.hash = '#/spot/' + c.dataset.spot; }));
    const remaining = list.length - visible.length;
    const moreWrap = document.getElementById('moreWrap');
    moreWrap.innerHTML = remaining > 0
      ? `<button class="btn" id="moreBtn">আরো দেখুন — আরো ${bnNum(remaining)}টি জায়গা</button>` : '';
    document.getElementById('moreBtn')?.addEventListener('click', () => {
      state.shown += PAGE_SIZE; draw();
      /* Keep keyboard/screen-reader users where they were. */
      (document.getElementById('moreBtn') ||
        document.querySelectorAll('#grid [data-spot]')[state.shown - PAGE_SIZE])?.focus({ preventScroll:true });
    });
  };
  const goGuide = () => document.getElementById('guide')?.scrollIntoView({ behavior:'smooth' });
  function clearAllFilters() {
    Object.assign(state, { q:'', region:'সব', budget:'সব', season:'সব',
      openOnly:false, sort:'budget', shown:PAGE_SIZE });
    renderHome(); goGuide();
  }
  draw();
  document.querySelectorAll('.feature-preview [data-spot]').forEach((c) =>
    c.addEventListener('click', () => { location.hash = '#/spot/' + c.dataset.spot; }));
  document.querySelector('[data-go-guide]')?.addEventListener('click', goGuide);
  document.querySelector('[data-go-tracker]')?.addEventListener('click', () => {
    location.hash = me ? '#/trips' : '#/signup';
  });
  document.querySelector('[data-go-now]')?.addEventListener('click', () => {
    state.season = 'এখন'; state.shown = PAGE_SIZE; renderHome(); goGuide();
  });
  document.querySelector('[data-go-cheap]')?.addEventListener('click', () => {
    state.budget = 'কম'; state.sort = 'budget'; state.shown = PAGE_SIZE; renderHome(); goGuide();
  });
  /* C3: live result count in the hero + debounced grid update; scroll to
     the grid once when typing starts (not on every keystroke, which would
     yank the input away mid-typing on mobile). */
  let searchTimer = null, scrolledForSearch = false;
  document.getElementById('q').addEventListener('input', (e) => {
    state.q = e.target.value.trim();
    state.shown = PAGE_SIZE;
    if (!state.q) scrolledForSearch = false;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      draw();
      if (state.q && !scrolledForSearch) { scrolledForSearch = true; goGuide(); }
    }, 250);
  });
  document.querySelectorAll('[data-hero-budget]').forEach((c) => c.addEventListener('click', () => {
    state.budget = c.dataset.heroBudget; state.shown = PAGE_SIZE; renderHome(); goGuide();
  }));
  document.querySelectorAll('[data-region]').forEach((c) => c.addEventListener('click', () => { state.region = c.dataset.region; state.shown = PAGE_SIZE; renderHome(); goGuide(); }));
  document.querySelectorAll('[data-season]').forEach((c) => c.addEventListener('click', () => { state.season = c.dataset.season; state.shown = PAGE_SIZE; renderHome(); goGuide(); }));
  document.getElementById('openOnly').addEventListener('click', () => { state.openOnly = !state.openOnly; state.shown = PAGE_SIZE; renderHome(); goGuide(); });
  document.getElementById('sortToggle').addEventListener('click', () => {
    state.sort = state.sort === 'budget' ? 'name' : 'budget'; state.shown = PAGE_SIZE; renderHome(); goGuide();
  });
  document.getElementById('clearFilters')?.addEventListener('click', clearAllFilters);
}

function renderSpot(id) {
  const spot = spots.find((s) => s.id === id);
  if (!spot) { $app.innerHTML = '<div class="empty">জায়গাটা পাওয়া যায়নি। <a href="#/">সব জায়গা দেখুন</a></div>'; return; }
  const cur = new Date().getMonth() + 1;
  const closed = L.isClosed(spot);
  const usd = (usdRate && spot.budget_min_bdt != null) ? ` <span class="muted small">(≈ $${Math.round(spot.budget_min_bdt / usdRate)}–$${Math.round(spot.budget_max_bdt / usdRate)})</span>` : '';
  const hotelQ = encodeURIComponent(spot.name_en.replace(/\(.*?\)/g, '').trim() + ' Bangladesh');
  $app.innerHTML = `
  <p><a href="#/">← সব জায়গা</a></p>
  <div id="gallery"></div>
  <h1 style="margin:10px 0 2px;color:var(--primary)">${esc(spot.name_bn)}</h1>
  <p class="muted" style="margin:0">${esc(spot.name_en)} · ${esc(spot.district)} · ${esc(spot.type || '')}</p>
  <div class="badges">${statusBadge(spot)}${seasonBadge(spot)}</div>
  ${spot.photo_credit ? `<p class="muted small">ছবি: ${esc(spot.photo_credit)}${spot.photo_license ? ' · ' + esc(spot.photo_license) : ''} (Wikimedia Commons)</p>` : ''}
  ${closed ? `<div class="closedbox" role="alert">⛔ <strong>এই জায়গা এখন বন্ধ / নিষেধাজ্ঞা আছে</strong>
    (ডিসেম্বর ২০২৬ যাচাই)। যাওয়ার চেষ্টা করবেন না — নিচের তথ্য নিষেধাজ্ঞা ওঠার পরের
    পরিকল্পনার জন্য। যাওয়ার আগে জেলা প্রশাসনের সর্বশেষ নোটিশ যাচাই করুন।</div>` : ''}
  <p>${esc(spot.why_famous || '')}</p>
  ${spot.condition ? `<div class="warnbox"><strong>এখনকার অবস্থা:</strong> ${esc(spot.condition)}</div>` : ''}

  <section class="section"><h2>🗓️ কখন যাবেন (সেরা season)</h2>
    <div class="months">${MONTHS_BN.map((m, i) =>
      `<span class="month ${spot.best_months?.includes(i + 1) ? 'best' : ''} ${cur === i + 1 ? 'current' : ''}">${m.slice(0, 4)}</span>`).join('')}</div>
    <p>${esc(spot.best_season || '')}</p>
    <p class="muted small">সবুজ মাস = সেরা সময়। ঘেরা মাস = এখনকার মাস।</p>
  </section>

  <section class="section"><h2>💰 বাজেট</h2>
    <p class="budget num" style="font-size:24px">${budgetRangeLabel(spot)}${usd}</p>
    ${spot.budget_min_bdt != null ? `<p class="muted small num">শুরু ${taka(spot.budget_min_bdt)} থেকে · ${PRICE_NOTE}</p>` : ''}
    <p>${esc(spot.est_budget_per_person_bdt || '')}</p>
    ${spot.entry_fee ? `<p><strong>Entry fee:</strong> ${esc(spot.entry_fee)}</p>` : ''}
    ${spot.boat_or_guide_fee ? `<p><strong>নৌকা/গাইড:</strong> ${esc(spot.boat_or_guide_fee)}</p>` : ''}
    <p class="muted small">Estimate — শেষ যাচাই: ডিসেম্বর ২০২৬।</p>
    <p><a class="btn" target="_blank" rel="noopener" href="https://www.booking.com/searchresults.html?ss=${hotelQ}">🏨 হোটেলের live দাম দেখুন</a></p>
  </section>

  <section class="section"><h2>🚌 কীভাবে যাবেন (চট্টগ্রাম থেকে)</h2><p>${esc(spot.how_to_go_from_chattogram || '')}</p></section>
  <section class="section"><h2>🌤️ আবহাওয়া (live)</h2><div id="weather"><p class="muted">আসছে…</p></div>
    <p class="muted small">📍 ${spot.coord_approx
      ? 'আনুমানিক অবস্থান (জেলা পর্যায়ে) — আবহাওয়া ও দূরত্ব আনুমানিক ধরে নিন।'
      : `অবস্থান যাচাই করা (${esc(spot.coord_source || 'Wikidata/OSM')})।`}</p></section>
  ${spot.stay_options ? `<section class="section"><h2>🛏️ কোথায় থাকবেন</h2><p>${esc(spot.stay_options)}</p></section>` : ''}
  ${spot.famous_food_nearby ? `<section class="section"><h2>🍛 কোথায় খাবেন / বিখ্যাত খাবার</h2><p>${esc(spot.famous_food_nearby)}</p></section>` : ''}
  ${(spot.sources || []).length ? `<section class="section"><h2>তথ্যের source</h2>
    ${spot.sources.map((u) => `<p class="small"><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></p>`).join('')}</section>` : ''}

  <button class="btn ${closed ? 'btn-danger' : 'btn-primary'} btn-big" id="makeTrip">${closed
    ? '⚠️ বন্ধ জায়গা — তবু ভবিষ্যতের জন্য trip বানাই'
    : '🧳 এই জায়গায় trip বানাই'}</button>`;
  loadGallery(spot, document.getElementById('gallery'));
  loadWeather(spot, document.getElementById('weather'));
  document.getElementById('makeTrip').addEventListener('click', () => {
    if (closed && !confirm(`⛔ ${spot.name_bn} এখন বন্ধ / নিষেধাজ্ঞা আছে (ডিসেম্বর ২০২৬ যাচাই)।\n` +
      'নিষেধাজ্ঞা ওঠার পরের পরিকল্পনার জন্য trip বানাবেন?')) return;
    sessionStorage.setItem('prefillTrip', JSON.stringify({
      name: spot.name_bn + ' trip', destination: spot.name_bn,
      budget: spot.budget_max_bdt ? spot.budget_max_bdt * 3 : 0,
    }));
    location.hash = me ? '#/trips/new' : '#/login';
    if (!me) toast('আগে login করুন, তারপর trip বানানো যাবে।');
  });
  window.scrollTo(0, 0);
}

/* ---------- auth ---------- */
function renderAuthArea() {
  $auth.innerHTML = me
    ? `<span class="topnav-link">👤 ${esc(me.name.split(' ')[0])}</span>
       <button class="btn btn-small" id="logoutBtn">Logout</button>`
    : `<a class="btn btn-small" href="#/login">Login</a>
       <a class="btn btn-small btn-primary" href="#/signup">Account খুলুন</a>`;
  document.getElementById('logoutBtn')?.addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      await api('/auth/logout', { method:'POST', body:{} }).catch(() => {});
      me = null; renderAuthArea(); toast('Logout হয়েছে।'); location.hash = '#/';
    }));
}

/* Password field with a show/hide eye toggle (44px touch target, Bangla
   aria-label, type=button so it never submits the form). */
const EYE_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/><line x1="3" y1="3" x2="21" y2="21"/></svg>';
function passwordField(id, label, autocomplete, hint = '', maxLength = false) {
  return `<div class="field"><label for="${id}">${label}</label>
    <div class="pw-wrap">
      <input id="${id}" type="password" required minlength="8" ${maxLength ? 'maxlength="128"' : ''}
        autocomplete="${autocomplete}">
      <button type="button" class="pw-toggle" data-pw-for="${id}"
        aria-label="Password দেখুন" aria-pressed="false">${EYE_SVG}</button>
    </div>${hint ? `<p class="muted small">${hint}</p>` : ''}</div>`;
}
function wirePasswordToggles() {
  document.querySelectorAll('.pw-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.pwFor);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF_SVG : EYE_SVG;
      btn.setAttribute('aria-label', show ? 'Password লুকান' : 'Password দেখুন');
      btn.setAttribute('aria-pressed', String(show));
      input.focus();
    });
  });
}

/* Messages the API redirects back with after Google login (?msg=...). */
const AUTH_MSGS = {
  'google-setup': ['Google login শীঘ্রই আসছে — setup এখনো বাকি। আপাতত email + password দিয়ে login করুন।', false],
  'google-migration': ['Google login-এর database update এখনো বাকি (setup শেষ হয়নি)। আপাতত email + password দিয়ে login করুন।', false],
  'google-link': ['এই email দিয়ে আগেই password account আছে। নিরাপত্তার জন্য আগে password দিয়ে login করুন, তারপর “আমার Trip” page থেকে Google account link করুন।', false],
  'google-linked': ['Google account link হয়ে গেছে ✅ এরপর থেকে Google দিয়েই login করতে পারবেন।', true],
  'google-cancelled': ['Google login বাতিল হয়েছে। আবার চেষ্টা করতে পারেন।', false],
  'google-failed': ['Google login হয়নি। আবার চেষ্টা করুন, অথবা email + password দিয়ে login করুন।', false],
  'google-email-unverified': ['আপনার Google email-টা verified নয়, তাই Google দিয়ে login করা যাচ্ছে না। Email + password দিয়ে login করুন।', false],
  'google-mismatch': ['আপনি যে account-এ login আছেন, Google-এর email তার সঙ্গে মিলছে না। একই email-এর Google account বেছে নিন, অথবা আগে logout করুন।', false],
  'google-conflict': ['এই Google account অন্য একটি account-এর সঙ্গে আগেই link করা আছে।', false],
};
function consumeAuthMsg() {
  const msg = new URLSearchParams(location.search).get('msg');
  if (!msg || !AUTH_MSGS[msg]) return null;
  history.replaceState(null, '', location.pathname + location.hash);
  const [text, ok] = AUTH_MSGS[msg];
  return { text, ok };
}

let authConfigPromise = null;
function authConfig() {
  if (!authConfigPromise)
    authConfigPromise = api('/auth/config')
      .catch(() => ({ google_configured: false, email_reset_configured: false }));
  return authConfigPromise;
}
const GOOGLE_G_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.3C3.3 21.3 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.7C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l3.9-2.9z"/><path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l3.9 2.9c.9-2.8 3.6-4.9 6.8-4.9z"/></svg>';
function googleButtonHtml(id, label = 'Google দিয়ে login করুন') {
  return `<button type="button" class="btn btn-big google-btn" id="${id}">${GOOGLE_G_SVG} ${label}</button>`;
}
function wireGoogleButton(id, showMsg) {
  document.getElementById(id)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const cfg = await authConfig();
      if (!cfg.google_configured) {
        showMsg(AUTH_MSGS['google-setup'][0]);
        btn.disabled = false;
        return;
      }
      location.href = '/api/auth/google';
    } catch {
      showMsg(AUTH_MSGS['google-failed'][0]);
      btn.disabled = false;
    }
  });
}

function renderAuth(mode) {
  const isSignup = mode === 'signup';
  const msg = consumeAuthMsg();
  $app.innerHTML = `<div class="auth-wrap"><section class="section">
    <h2>${isSignup ? 'Account খুলুন' : 'Login করুন'}</h2>
    <p class="muted">Account থাকলে নিজের Trip Tracker পাবেন — আপনার trip শুধু আপনিই দেখবেন।</p>
    <div id="authErr">${msg ? `<div class="${msg.ok ? 'notice' : 'error'}">${esc(msg.text)}</div>` : ''}</div>
    ${googleButtonHtml('googleBtn')}
    <div class="divider"><span>অথবা email দিয়ে</span></div>
    <form id="authForm">
      ${isSignup ? '<div class="field"><label for="name">নাম</label><input id="name" type="text" required autocomplete="name"></div>' : ''}
      <div class="field"><label for="email">Email</label><input id="email" type="email" required autocomplete="email"></div>
      ${passwordField('password', 'Password', isSignup ? 'new-password' : 'current-password',
        isSignup ? 'কমপক্ষে ৮ অক্ষর, শুধু সংখ্যা নয়।' : '', isSignup)}
      <button class="btn btn-primary btn-big" type="submit">${isSignup ? 'Account খুলুন' : 'Login'}</button>
    </form>
    ${isSignup ? '' : '<p style="text-align:center"><a href="#/forgot">Password ভুলে গেছেন?</a></p>'}
    <p class="muted" style="text-align:center">${isSignup
      ? 'আগেই account আছে? <a href="#/login">Login করুন</a>'
      : 'Account নেই? <a href="#/signup">Account খুলুন</a>'}</p>
  </section></div>`;
  wirePasswordToggles();
  wireGoogleButton('googleBtn', (text) => {
    document.getElementById('authErr').innerHTML = `<div class="error">${esc(text)}</div>`;
  });
  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('[type=submit]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    const body = { email: document.getElementById('email').value,
      password: document.getElementById('password').value };
    if (isSignup) body.name = document.getElementById('name').value;
    try {
      const data = await api('/auth/' + mode, { method:'POST', body });
      me = data.user; renderAuthArea();
      toast(isSignup ? 'Account হয়ে গেছে 🎉' : 'স্বাগতম!');
      location.hash = sessionStorage.getItem('prefillTrip') ? '#/trips/new' : '#/trips';
    } catch (ex) {
      document.getElementById('authErr').innerHTML = `<div class="error">${esc(ex.message)}</div>`;
    } finally { if (submitBtn.isConnected) submitBtn.disabled = false; }
  });
}

function renderForgot() {
  $app.innerHTML = `<div class="auth-wrap"><section class="section">
    <h2>Password ভুলে গেছেন?</h2>
    <p class="muted">আপনার account-এর email দিন — password বদলানোর link পাঠানো হবে।</p>
    <div id="authErr"></div>
    <form id="forgotForm">
      <div class="field"><label for="email">Email</label>
        <input id="email" type="email" required autocomplete="email"></div>
      <button class="btn btn-primary btn-big" type="submit">Link পাঠান</button>
    </form>
    <p class="muted" style="text-align:center"><a href="#/login">Login page-এ ফিরুন</a></p>
  </section></div>`;
  const show = (text, ok) => {
    document.getElementById('authErr').innerHTML =
      `<div class="${ok ? 'notice' : 'error'}">${esc(text)}</div>`;
  };
  authConfig().then((cfg) => {
    if (!cfg.email_reset_configured && document.getElementById('forgotForm'))
      show('দুঃখিত, email দিয়ে password বদলানোর ব্যবস্থা এখনো চালু হয়নি (setup বাকি)। '
        + 'Google দিয়ে login করা থাকলে সেভাবেই ঢুকুন।', false);
  });
  document.getElementById('forgotForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const data = await api('/auth/forgot', {
        method: 'POST', body: { email: document.getElementById('email').value },
      });
      show(data.message || 'Link পাঠানো হয়েছে।', true);
    } catch (ex) { show(ex.message, false); }
    finally { if (btn.isConnected) btn.disabled = false; }
  });
}

function renderReset(token) {
  if (!token) {
    $app.innerHTML = `<div class="auth-wrap"><section class="section">
      <h2>নতুন password দিন</h2>
      <div class="error">Link-টা ঠিকমতো আসেনি। Email-এর link-টা আবার খুলুন, অথবা নতুন link চান।</div>
      <p style="text-align:center"><a href="#/forgot">নতুন link চাই</a></p>
    </section></div>`;
    return;
  }
  $app.innerHTML = `<div class="auth-wrap"><section class="section">
    <h2>নতুন password দিন</h2>
    <div id="authErr"></div>
    <form id="resetForm">
      ${passwordField('password', 'নতুন password', 'new-password',
        'কমপক্ষে ৮ অক্ষর, শুধু সংখ্যা নয়।', true)}
      <button class="btn btn-primary btn-big" type="submit">Password বদলান</button>
    </form>
    <p class="muted" style="text-align:center"><a href="#/login">Login page-এ ফিরুন</a></p>
  </section></div>`;
  wirePasswordToggles();
  document.getElementById('resetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const data = await api('/auth/reset', {
        method: 'POST',
        body: { token, password: document.getElementById('password').value },
      });
      toast(data.message || 'Password বদলে গেছে।');
      location.hash = '#/login';
    } catch (ex) {
      document.getElementById('authErr').innerHTML = `<div class="error">${esc(ex.message)}</div>`;
      if (btn.isConnected) btn.disabled = false;
    }
  });
}

/* ---------- trips ---------- */
function tripStatus(t) {
  const today = todayISO();
  if (t.return_date && today > t.return_date) return '<span class="badge">শেষ</span>';
  if (t.start_date && today >= t.start_date) return '<span class="badge now">চলছে</span>';
  return '<span class="badge season">আসছে</span>';
}

async function renderTrips() {
  if (!me) { location.hash = '#/login'; return; }
  $app.innerHTML = '<p class="muted">আসছে…</p>';
  let trips;
  try { ({ trips } = await api('/trips')); }
  catch (ex) {
    errorPage('আপনার Trip আসেনি — ' + ex.message + ' Internet connection দেখুন।', renderTrips);
    return;
  }
  $app.innerHTML = `<h1 style="color:var(--primary)">আমার Trip</h1>
    ${trips.length ? `<div class="grid">${trips.map((t) => `
      <button class="card spot-card" data-trip="${esc(t.id)}"><div class="spot-body">
        <h3>${esc(t.name)}</h3>
        <div class="spot-sub">${esc(t.destination || '')} ${t.start_date ? '· ' + esc(t.start_date) : ''}
          ${t.return_date ? ' → ' + esc(t.return_date) : ''} · ${t.people_count} জন</div>
        <div class="budget num">বাকি ${taka(t.budget - t.spent)}</div>
        <div class="muted small num">বাজেট ${taka(t.budget)} · খরচ ${taka(t.spent)}</div>
        <div class="badges">${tripStatus(t)}</div>
      </div></button>`).join('')}</div>`
      : '<div class="empty">এখনো কোনো trip নেই।<br>নিচের button-এ প্রথম trip বানান, অথবা জায়গা খুঁজে সেখান থেকে বানান।</div>'}
    <p style="margin-top:20px"><a class="btn btn-primary btn-big" href="#/trips/new">➕ নতুন Trip বানাই</a></p>
    <p style="text-align:center"><a href="#/">🧭 জায়গা খুঁজুন</a></p>
    <section class="section">
      <h2>Account</h2>
      <div id="accountMsg"></div>
      ${me.has_google
        ? '<p class="muted">✅ Google account link করা আছে — Google দিয়েও login করতে পারবেন।</p>'
        : `<p class="muted">Google account link করলে password ছাড়াই login করতে পারবেন।</p>
           ${googleButtonHtml('googleLinkBtn', 'Google account link করুন')}`}
    </section>
    <section class="section danger-zone">
      <h2>Account মুছুন</h2>
      <p class="muted">Account মুছলে সব trip, খরচ আর plan চিরদিনের জন্য মুছে যাবে — ফেরত আনা যাবে না।</p>
      ${me.has_password === false
        ? `<div class="field"><label for="deleteConfirm">নিশ্চিত করতে আপনার email লিখুন</label>
             <input id="deleteConfirm" type="email" autocomplete="email" placeholder="${esc(me.email)}"></div>`
        : passwordField('deletePassword', 'নিশ্চিত করতে password দিন', 'current-password')}
      <button class="btn btn-danger" id="deleteAccountBtn">Account চিরদিনের জন্য মুছুন</button>
    </section>`;
  document.querySelectorAll('[data-trip]').forEach((c) =>
    c.addEventListener('click', () => { location.hash = '#/trip/' + c.dataset.trip; }));
  const msg = consumeAuthMsg();
  if (msg) {
    document.getElementById('accountMsg').innerHTML =
      `<div class="${msg.ok ? 'notice' : 'error'}">${esc(msg.text)}</div>`;
  }
  wirePasswordToggles();
  wireGoogleButton('googleLinkBtn', (text) => {
    document.getElementById('accountMsg').innerHTML = `<div class="error">${esc(text)}</div>`;
  });
  document.getElementById('deleteAccountBtn').addEventListener('click', (e) => {
    if (!confirm('সত্যিই account মুছে ফেলবেন? সব trip আর খরচ মুছে যাবে, ফেরত আনা যাবে না।')) return;
    guard(e.currentTarget, async () => {
      const body = me.has_password === false
        ? { confirm_email: document.getElementById('deleteConfirm').value }
        : { password: document.getElementById('deletePassword').value };
      await api('/auth/account', { method: 'DELETE', body });
      me = null; renderAuthArea();
      toast('Account মুছে ফেলা হয়েছে।');
      location.hash = '#/';
    });
  });
}

function renderNewTrip() {
  if (!me) { location.hash = '#/login'; return; }
  let prefill = {};
  try { prefill = JSON.parse(sessionStorage.getItem('prefillTrip') || '{}'); } catch {}
  sessionStorage.removeItem('prefillTrip');
  $app.innerHTML = `<div class="auth-wrap" style="max-width:560px"><section class="section">
    <h2>নতুন Trip</h2><div id="formErr"></div>
    <form id="tripForm">
      <div class="field"><label>Trip-এর নাম</label>
        <input id="tName" type="text" required value="${esc(prefill.name || '')}" placeholder="যেমন: বন্ধুদের সেন্টমার্টিন trip"></div>
      <div class="field"><label>কোথায় যাবেন</label>
        <input id="tDest" type="text" value="${esc(prefill.destination || '')}" placeholder="জায়গার নাম"></div>
      <div class="field"><label>যাওয়ার তারিখ</label><input id="tStart" type="date"></div>
      <div class="field"><label>ফেরার তারিখ (Return Journey)</label><input id="tReturn" type="date"></div>
      <div class="field"><label>মোট বাজেট (টাকা)</label>
        <input id="tBudget" type="number" min="0" inputmode="numeric" value="${esc(prefill.budget || '')}" placeholder="যেমন: 30000"></div>
      <div class="field"><label>কে কে যাবে (নাম, কমা দিয়ে আলাদা করুন)</label>
        <input id="tPeople" type="text" placeholder="যেমন: Shakil, Rakib, Jalil"></div>
      <button class="btn btn-primary btn-big" type="submit">Trip তৈরি করো</button>
    </form></section></div>`;
  document.getElementById('tripForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('[type=submit]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    try {
      const { trip } = await api('/trips', { method:'POST', body: {
        name: document.getElementById('tName').value,
        destination: document.getElementById('tDest').value,
        start_date: document.getElementById('tStart').value || null,
        return_date: document.getElementById('tReturn').value || null,
        budget: Number(document.getElementById('tBudget').value) || 0,
        people: document.getElementById('tPeople').value.split(',').map((s) => s.trim()).filter(Boolean),
      }});
      toast('Trip তৈরি হয়েছে 🎉');
      location.hash = '#/trip/' + trip.id;
    } catch (ex) {
      document.getElementById('formErr').innerHTML = `<div class="error">${esc(ex.message)}</div>`;
    } finally { if (submitBtn.isConnected) submitBtn.disabled = false; }
  });
}

/* ---------- one trip ---------- */
let tripData = null, tripTab = 'budget';

async function renderTrip(id) {
  if (!me) { location.hash = '#/login'; return; }
  $app.innerHTML = '<p class="muted">আসছে…</p>';
  try { tripData = await api('/trips/' + id); }
  catch (ex) {
    errorPage('Trip-এর তথ্য আসেনি — ' + ex.message, () => renderTrip(id));
    $app.insertAdjacentHTML('beforeend', '<p><a href="#/trips">← আমার Trip</a></p>');
    return;
  }
  drawTrip();
}

function tripMath() {
  const spent = tripData.expenses.reduce((s, e) => s + e.amount, 0);
  const budget = tripData.trip.budget || 0;
  const people = tripData.people;   // [{id, name}] — keyed by id, not name
  return { spent, budget, remaining: budget - spent, people,
    perPerson: people.length ? Math.round(spent / people.length) : 0 };
}

function drawTrip() {
  const t = tripData.trip, m = tripMath();
  const pct = m.budget ? Math.min(100, Math.round(m.spent / m.budget * 100)) : 0;
  const barClass = m.remaining < 0 ? 'over' : pct >= 80 ? 'warn' : '';
  let daily = '';
  if (t.return_date) {
    const daysLeft = Math.ceil((new Date(t.return_date) - new Date(todayISO())) / 864e5) + 1;
    if (daysLeft > 0 && m.remaining > 0)
      daily = `<p class="muted">দিনে আর খরচ করা যাবে প্রায় <strong class="num">${taka(Math.floor(m.remaining / daysLeft))}</strong> (${daysLeft} দিন বাকি)</p>`;
  }
  const tabs = [['budget','💰','বাজেট'],['plan','🗓️','প্ল্যান'],['expenses','🧾','খরচ'],['more','•••','আরো']];
  $app.innerHTML = `
  <p><a href="#/trips">← আমার Trip</a></p>
  <h1 style="margin:4px 0;color:var(--primary)">${esc(t.name)}</h1>
  <p class="muted" style="margin:0">${esc(t.destination || '')}
    ${t.start_date ? '· ' + esc(t.start_date) : ''}${t.return_date ? ' → ' + esc(t.return_date) : ''}</p>
  <div id="tabBody"></div>
  <nav class="tabs">${tabs.map(([k, ic, label]) =>
    `<button class="tab ${tripTab === k ? 'on' : ''}" data-tab="${k}"><span class="ic">${ic}</span>${label}</button>`).join('')}</nav>`;
  document.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => { tripTab = b.dataset.tab; drawTrip(); }));
  const body = document.getElementById('tabBody');
  if (tripTab === 'budget') drawBudgetTab(body, m, pct, barClass, daily);
  else if (tripTab === 'plan') drawPlanTab(body);
  else if (tripTab === 'expenses') drawExpensesTab(body, m);
  else drawMoreTab(body);
}

/* Duplicate names are allowed (people are keyed by id); show a number
   suffix only when two people share a name, so rows stay tellable apart. */
function displayName(person) {
  const same = tripData.people.filter((p) => p.name === person.name);
  if (same.length < 2) return person.name;
  return `${person.name} (${bnNum(same.findIndex((p) => String(p.id) === String(person.id)) + 1)})`;
}
const nameOf = (id, fallback) => {
  const p = tripData.people.find((x) => String(x.id) === String(id));
  return p ? displayName(p) : fallback;
};

function drawBudgetTab(body, m, pct, barClass, daily) {
  const byCat = {};
  for (const e of tripData.expenses) byCat[e.category] = (byCat[e.category] || 0) + e.amount;
  const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
    const ic = (CATEGORIES.find(([c]) => c === cat) || [,'🧾'])[1];
    const p = m.spent ? Math.round(amt / m.spent * 100) : 0;
    return `<div class="row"><div class="cat-ic">${ic}</div><div class="grow">${esc(cat)}
      <div class="progress" style="margin:4px 0"><div style="width:${p}%"></div></div></div>
      <div class="num"><strong>${taka(amt)}</strong> <span class="muted small">${p}%</span></div></div>`;
  }).join('');
  const settle = L.settleCalc(tripData.people, tripData.expenses, tripData.settlements);
  body.innerHTML = `
  <section class="section">
    <p class="muted" style="margin:0">বাকি আছে</p>
    <div class="hero-num num">${m.remaining < 0 ? '−' : ''}${taka(Math.abs(m.remaining))}</div>
    <div class="progress ${barClass}"><div style="width:${pct}%"></div></div>
    ${m.remaining < 0 ? `<p style="color:var(--bad);font-weight:600">বাজেট ছাড়িয়ে গেছে ${taka(-m.remaining)}</p>`
      : pct >= 80 ? `<p style="color:var(--warn);font-weight:600">বাজেটের কাছাকাছি — ${pct}% খরচ হয়েছে</p>` : ''}
    <p class="num">মোট বাজেট ${taka(m.budget)} · খরচ ${taka(m.spent)}${m.people.length ? ` · জনপ্রতি ${taka(m.perPerson)}` : ''}</p>
    ${daily}
    <button class="btn btn-small" id="editBudget">বাজেট বদলাই</button>
  </section>
  <section class="section"><h2>কোথায় খরচ হলো</h2>
    ${catRows || '<div class="empty">এখনো কোনো খরচ যোগ করা হয়নি।</div>'}</section>
  <section class="section"><h2>হিসাব মেলান</h2>
    ${settle.rows.length ? `
    <p class="muted small num">মোট খরচ ${taka(settle.total)} · জনপ্রতি ভাগ ${taka(settle.share)}</p>
    ${settle.sharedTotal ? `<p class="muted small">👥 সবাই মিলে দেওয়া খরচ ${taka(settle.sharedTotal)} —
      হিসাব মেলাতে সবার সমান ভাগ ধরা হয়েছে, তাই এতে কারো কাছে পাওনা তৈরি হয়নি।</p>` : ''}
    ${settle.unattributedTotal ? `<p class="muted small">⚠️ নাম মেলেনি / মুছে ফেলা সদস্যের খরচ
      ${taka(settle.unattributedTotal)} — সবাই মিলে দিয়েছে ধরা হয়েছে, কারো কাছে পাওনা তৈরি হয়নি।</p>` : ''}
    ${settle.rows.map((r) => `<div class="row">
      <div class="avatar">${esc(r.name[0] || '?')}</div>
      <div class="grow"><strong>${esc(nameOf(r.id, r.name))}</strong>
        <div class="muted small num">নিজে দিয়েছে ${taka(r.paid)}${r.settledOut ? ` · হিসাব মিলিয়ে দিয়েছে ${taka(r.settledOut)}` : ''}${r.settledIn ? ` · ফেরত পেয়েছে ${taka(r.settledIn)}` : ''}</div></div>
      <div class="num" style="font-weight:700;color:${r.balance > 0 ? 'var(--ok)' : r.balance < 0 ? 'var(--bad)' : 'var(--muted)'}">
        ${r.balance > 0 ? 'পাবে ' + taka(r.balance) : r.balance < 0 ? 'দেবে ' + taka(-r.balance) : 'মিলে গেছে ✅'}</div></div>`).join('')}
    ${settle.transfers.length ? '<h3>কে কাকে কত দেবে</h3>' + settle.transfers.map((tr) => `
        <div class="row"><div class="grow"><strong>${esc(nameOf(tr.fromId, tr.from))}</strong> →
        <strong>${esc(nameOf(tr.toId, tr.to))}</strong></div>
        <div class="num"><strong>${taka(tr.amount)}</strong></div>
        <button class="btn btn-small" data-settle-from="${esc(tr.fromId)}"
          data-settle-to="${esc(tr.toId)}" data-settle-amount="${tr.amount}">দেওয়া হয়েছে</button></div>`).join('')
        : '<p class="muted">হিসাব মিলে গেছে ✅ — আর কাউকে কিছু দিতে হবে না।</p>'}`
      : '<div class="empty">কমপক্ষে ২ জনের নাম যোগ করলে হিসাব মেলানো যাবে। (আরো tab)</div>'}
    ${tripData.settlements.length ? '<h3>আগে দেওয়া হয়েছে (হিসাব থেকে বাদ দেওয়া)</h3>' + tripData.settlements.map((s) =>
      `<div class="row"><div class="grow">${esc(L.personRefLabel(s.from_name, tripData.people))} →
       ${esc(L.personRefLabel(s.to_name, tripData.people))}</div>
       <div class="num">${taka(s.amount)} ✅</div></div>`).join('') : ''}
  </section>`;
  document.getElementById('editBudget').addEventListener('click', (e) => {
    const v = prompt('মোট বাজেট (টাকা):', m.budget);
    if (v === null) return;
    guard(e.currentTarget, async () => {
      await api(`/trips/${tripData.trip.id}`, { method:'PATCH', body:{ budget: Number(v) || 0 } });
      tripData.trip.budget = Number(v) || 0; drawTrip(); toast('বাজেট বদলানো হয়েছে।');
    });
  });
  body.querySelectorAll('[data-settle-from]').forEach((b) =>
    b.addEventListener('click', () => guard(b, async () => {
      await api(`/trips/${tripData.trip.id}/settlements`, { method:'POST', body:{
        from_name: L.personRef(b.dataset.settleFrom),
        to_name: L.personRef(b.dataset.settleTo),
        amount: Number(b.dataset.settleAmount), done: true } });
      toast('দেওয়া হয়েছে বলে save হলো ✅ — হিসাব থেকে বাদ দেওয়া হয়েছে।');
      await renderTrip(tripData.trip.id);
    })));
}

function drawExpensesTab(body, m) {
  const byDay = {};
  for (const e of tripData.expenses) (byDay[e.date] = byDay[e.date] || []).push(e);
  const days = Object.keys(byDay).sort().reverse();
  body.innerHTML = `
  <button class="btn btn-primary btn-big" id="addExpense" style="margin:16px 0">➕ খরচ যোগ করো</button>
  ${days.length ? days.map((day) => {
    const total = byDay[day].reduce((s, e) => s + e.amount, 0);
    return `<div class="day-head"><h3>${esc(day)}</h3><span class="num muted">মোট ${taka(total)}</span></div>
    <section class="section" style="margin:0 0 8px">${byDay[day].map((e) => {
      const ic = (CATEGORIES.find(([c]) => c === e.category) || [,'🧾'])[1];
      return `<div class="row"><div class="cat-ic">${ic}</div>
        <div class="grow"><strong>${esc(e.description || e.category)}</strong>
          <div class="muted small">${esc(e.category)} · দিয়েছে ${esc(L.personRefLabel(e.paid_by, tripData.people))}
          ${e.method === 'bkash' ? ' · bKash' : ''}</div>
          ${e.bkash_trxid ? `<div class="small">TrxID: <button class="chip" style="min-height:36px" data-copy="${esc(e.bkash_trxid)}">${esc(e.bkash_trxid)} 📋</button></div>` : ''}
        </div>
        <div class="num"><strong>${taka(e.amount)}</strong></div>
        <button class="btn btn-small btn-danger" data-del-exp="${esc(e.id)}"
          data-del-label="${esc(e.description || e.category)} (${taka(e.amount)})"
          aria-label="${esc(e.description || e.category)} খরচ মুছুন">🗑️</button></div>`;
    }).join('')}</section>`;
  }).join('') : '<div class="empty">এখনো কোনো খরচ যোগ করা হয়নি।</div>'}`;
  document.getElementById('addExpense').addEventListener('click', () => expenseSheet(m));
  body.querySelectorAll('[data-del-exp]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`“${b.dataset.delLabel}” খরচটা মুছে ফেলবেন? হিসাব আবার মিলিয়ে দেখানো হবে।`)) return;
    guard(b, async () => {
      await api(`/trips/${tripData.trip.id}/expenses/${b.dataset.delExp}`, { method:'DELETE' });
      toast('খরচ মুছে ফেলা হয়েছে।'); await renderTrip(tripData.trip.id);
    });
  }));
  body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(b.dataset.copy).catch(() => {});
    toast('TrxID copy হয়েছে 📋');
  }));
}

function expenseSheet(m) {
  const wrap = document.createElement('div');
  let category = 'খাবার', method = 'cash';
  /* Payer stored as "id:<person-id>" (or 'সবাই' = shared), never as a
     name — duplicate names and '|' in names stay safe. */
  let paidBy = m.people[0] ? L.personRef(m.people[0].id) : L.SHARED;
  wrap.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet"><div class="sheet-inner">
    <h2 style="color:var(--primary)">খরচ যোগ করো</h2>
    <div class="field"><label>কত টাকা?</label>
      <input id="exAmount" class="amount-input" type="number" min="1" inputmode="numeric" placeholder="৳"></div>
    <label>কীসের খরচ?</label>
    <div class="chips" id="exCats">${CATEGORIES.map(([c, ic]) =>
      `<button class="chip ${c === category ? 'on' : ''}" data-cat="${c}">${ic} ${c}</button>`).join('')}</div>
    <label>কে দিয়েছে?</label>
    <div class="chips" id="exWho">${m.people.map((p) =>
      `<button class="chip ${L.personRef(p.id) === paidBy ? 'on' : ''}" data-who="${esc(L.personRef(p.id))}">${esc(displayName(p))}</button>`).join('')}
      <button class="chip ${paidBy === L.SHARED ? 'on' : ''}" data-who="${L.SHARED}">সবাই মিলে</button></div>
    <p class="muted small">“সবাই মিলে” বাছলে খরচটা সবার সমান ভাগ ধরা হবে — হিসাব মেলাতে কারো পাওনা তৈরি হবে না।</p>
    <div class="field"><label>বিবরণ (ইচ্ছা হলে)</label><input id="exDesc" type="text" placeholder="যেমন: দুপুরের খাবার"></div>
    <div class="field"><label>তারিখ</label><input id="exDate" type="date" value="${todayISO()}"></div>
    <label>কীভাবে দিলেন?</label>
    <div class="chips" id="exMethod">${[['cash','নগদ'],['bkash','bKash'],['bank','ব্যাংক'],['card','কার্ড']].map(([v, t]) =>
      `<button class="chip ${v === method ? 'on' : ''}" data-method="${v}">${t}</button>`).join('')}</div>
    <div id="bkashFields" hidden>
      <div class="field"><label>bKash Transaction ID (TrxID)</label><input id="exTrx" type="text" placeholder="যেমন: 9HX7K2LMNP"></div>
      <p class="muted small">⚠️ bKash PIN/password এখানে রাখবেন না — শুধু Transaction ID রাখুন।</p>
    </div>
    <button class="btn btn-primary btn-big" id="exSave">খরচ যোগ করো</button>
    <button class="btn btn-big" id="exCancel" style="margin-top:8px">বাতিল</button>
  </div></div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector('.sheet-backdrop').addEventListener('click', close);
  wrap.querySelector('#exCancel').addEventListener('click', close);
  const pick = (sel, attr, set) => wrap.querySelectorAll(sel).forEach((b) => b.addEventListener('click', () => {
    wrap.querySelectorAll(sel).forEach((x) => x.classList.remove('on'));
    b.classList.add('on'); set(b.dataset[attr]);
  }));
  pick('[data-cat]', 'cat', (v) => { category = v; });
  pick('[data-who]', 'who', (v) => { paidBy = v; });
  pick('[data-method]', 'method', (v) => {
    method = v;
    wrap.querySelector('#bkashFields').hidden = v !== 'bkash';
  });
  wrap.querySelector('#exAmount').focus();
  wrap.querySelector('#exSave').addEventListener('click', (e) => {
    const amount = Number(wrap.querySelector('#exAmount').value);
    if (!amount || amount <= 0) { toast('টাকার পরিমাণ দিন।'); return; }
    guard(e.currentTarget, async () => {
      await api(`/trips/${tripData.trip.id}/expenses`, { method:'POST', body: {
        amount, category, paid_by: paidBy, method,
        description: wrap.querySelector('#exDesc').value,
        date: wrap.querySelector('#exDate').value || todayISO(),
        bkash_trxid: wrap.querySelector('#exTrx')?.value || null,
      }});
      close(); toast('খরচ যোগ হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  });
}

function drawPlanTab(body) {
  const days = [...new Set(tripData.plan.map((p) => p.day_label))];
  const baseDays = ['First Day','Second Day','Third Day'];
  const allDays = [...baseDays, ...days.filter((d) => !baseDays.includes(d) && d !== 'Return Journey'), 'Return Journey'];
  const ideas = tripData.places.filter((p) => !p.day_label);
  body.innerHTML = `
  ${allDays.map((day) => {
    const items = tripData.plan.filter((p) => p.day_label === day);
    const assigned = tripData.places.filter((p) => p.day_label === day);
    const isReturn = day === 'Return Journey';
    return `<section class="section" ${isReturn ? 'style="border-color:var(--warn)"' : ''}>
      <h2>${isReturn ? '🏠' : '🗓️'} ${esc(day)}${isReturn && tripData.trip.return_date ? ' · ' + esc(tripData.trip.return_date) : ''}</h2>
      ${items.length || assigned.length ? [...assigned.map((p) => `
        <div class="row"><div class="cat-ic">📍</div><div class="grow"><strong>${esc(p.name)}</strong>
        ${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</div></div>`),
        ...items.map((p) => `<div class="row"><div class="grow">
          ${p.time_text ? `<span class="muted num">${esc(p.time_text)}</span> ` : ''}<strong>${esc(p.title)}</strong>
          ${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</div>
          <button class="btn btn-small btn-danger" data-del-plan="${esc(p.id)}" data-del-label="${esc(p.title)}" aria-label="Plan ${esc(p.title)} মুছুন">🗑️</button></div>`)]
        .join('') : '<p class="muted">এখনো plan যোগ হয়নি।</p>'}
      <form class="inline-form" data-add-plan="${esc(day)}">
        <input type="text" name="time" placeholder="সময় (সকাল ৯টা)" style="flex:0 1 130px">
        <input type="text" name="title" required placeholder="কী করবেন? কোথায় যাবেন?">
        <button class="btn btn-small btn-primary" type="submit">যোগ করি</button>
      </form></section>`;
  }).join('')}
  <section class="section"><h2>💡 আইডিয়া — যেসব জায়গায় যেতে চাই</h2>
    ${ideas.length ? ideas.map((p) => `<div class="row"><div class="cat-ic">📍</div>
      <div class="grow"><strong>${esc(p.name)}</strong>${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</div>
      <select data-assign="${esc(p.id)}" style="width:auto;min-height:44px">
        <option value="">কোন দিনে?</option>
        ${allDays.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
      </select></div>`).join('') : '<p class="muted">আইডিয়া list খালি।</p>'}
    <form class="inline-form" id="addPlace">
      <input type="text" name="name" required placeholder="জায়গার নাম">
      <button class="btn btn-small btn-primary" type="submit">আইডিয়া যোগ করি</button>
    </form>
    <p class="muted small"><a href="#/">🧭 জায়গা খুঁজুন</a> থেকে পছন্দের জায়গা দেখে নিন।</p>
  </section>`;
  body.querySelectorAll('[data-add-plan]').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault();
    const day = f.dataset.addPlan;
    const idx = day === 'Return Journey' ? 999 : Math.max(1, DAY_NAMES.indexOf(day) + 1 || 4);
    guard(f.querySelector('[type=submit]'), async () => {
      await api(`/trips/${tripData.trip.id}/plan`, { method:'POST', body: {
        day_label: day, day_index: idx,
        time_text: f.time.value, title: f.title.value } });
      toast('Plan যোগ হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  }));
  body.querySelectorAll('[data-del-plan]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`Plan “${b.dataset.delLabel}” মুছে ফেলবেন?`)) return;
    guard(b, async () => {
      await api(`/trips/${tripData.trip.id}/plan/${b.dataset.delPlan}`, { method:'DELETE' });
      toast('Plan মুছে ফেলা হয়েছে।'); await renderTrip(tripData.trip.id);
    });
  }));
  document.getElementById('addPlace').addEventListener('submit', (e) => {
    e.preventDefault();
    guard(e.target.querySelector('[type=submit]'), async () => {
      await api(`/trips/${tripData.trip.id}/places`, { method:'POST',
        body:{ name: e.target.name.value } });
      toast('আইডিয়া যোগ হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  });
  body.querySelectorAll('[data-assign]').forEach((sel) => sel.addEventListener('change', () => {
    if (!sel.value) return;
    guard(sel, async () => {
      await api(`/trips/${tripData.trip.id}/places/${sel.dataset.assign}`,
        { method:'PATCH', body:{ day_label: sel.value } });
      toast(sel.value + '-তে বসানো হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  }));
}

function drawMoreTab(body) {
  const t = tripData.trip;
  const doneCount = tripData.checklist.filter((c) => c.done).length;
  body.innerHTML = `
  <section class="section"><h2>👥 কে কে যাবে</h2>
    ${tripData.people.length ? tripData.people.map((p) => `<div class="row">
      <div class="avatar">${esc(p.name[0] || '?')}</div><div class="grow"><strong>${esc(displayName(p))}</strong></div>
      <button class="btn btn-small btn-danger" data-del-person="${esc(p.id)}" data-del-label="${esc(displayName(p))}" aria-label="${esc(displayName(p))}-কে trip থেকে মুছুন">🗑️</button></div>`).join('')
      : '<p class="muted">এখনো কারো নাম যোগ হয়নি।</p>'}
    <form class="inline-form" id="addPerson"><input type="text" name="name" required placeholder="নাম লিখুন">
      <button class="btn btn-small btn-primary" type="submit">যোগ করি</button></form>
  </section>

  <section class="section"><h2>🎫 Booking</h2>
    ${tripData.bookings.length ? tripData.bookings.map((b) => {
      const due = Math.max(0, b.total - b.paid);
      return `<div class="row"><div class="cat-ic">${b.kind === 'হোটেল' ? '🏨' : b.kind === 'জাহাজ' ? '🚢' : '🎫'}</div>
        <div class="grow"><strong>${esc(b.kind)}${b.provider ? ' · ' + esc(b.provider) : ''}</strong>
          <div class="muted small">${esc(b.date || '')} · ${esc(b.status)}
          ${b.booking_ref ? ' · ID: ' + esc(b.booking_ref) : ''}${b.seat_room ? ' · ' + esc(b.seat_room) : ''}</div>
          ${b.phone ? `<div class="small"><a href="tel:${esc(b.phone)}">📞 ${esc(b.phone)}</a></div>` : ''}</div>
        <div class="num" style="text-align:right"><strong>${due ? 'বাকি ' + taka(due) : 'পরিশোধ ✅'}</strong>
          <div class="muted small">মোট ${taka(b.total)}</div></div>
        <button class="btn btn-small btn-danger" data-del-booking="${esc(b.id)}" data-del-label="${esc(b.kind)}${b.provider ? ' · ' + esc(b.provider) : ''}" aria-label="${esc(b.kind)} booking মুছুন">🗑️</button></div>`;
    }).join('') : '<p class="muted">এখনো booking যোগ হয়নি।</p>'}
    <form id="addBooking">
      <div class="inline-form">
        <select name="kind" style="flex:0 1 130px"><option>জাহাজ</option><option>হোটেল</option><option>বাস</option><option>ট্রেন</option><option>অন্যান্য</option></select>
        <input type="text" name="provider" placeholder="কোম্পানি/হোটেলের নাম">
        <input type="date" name="date" style="flex:0 1 170px">
      </div>
      <div class="inline-form">
        <input type="number" name="total" min="0" inputmode="numeric" placeholder="মোট টাকা">
        <input type="number" name="paid" min="0" inputmode="numeric" placeholder="দেওয়া হয়েছে">
        <select name="status" style="flex:0 1 170px"><option>বুক হয়নি</option><option>অগ্রিম দেওয়া</option><option>পুরো পেমেন্ট</option></select>
      </div>
      <div class="inline-form">
        <input type="text" name="booking_ref" placeholder="Booking ID">
        <input type="text" name="phone" placeholder="ফোন নম্বর">
        <button class="btn btn-small btn-primary" type="submit">Booking যোগ করি</button>
      </div>
    </form>
  </section>

  <section class="section"><h2>✅ Checklist ${tripData.checklist.length ? `<span class="muted small">(${tripData.checklist.length}টির মধ্যে ${doneCount}টি শেষ)</span>` : ''}</h2>
    ${tripData.checklist.length ? tripData.checklist.map((c) => `<div class="row">
      <input type="checkbox" class="check" data-check="${esc(c.id)}" ${c.done ? 'checked' : ''}>
      <div class="grow ${c.done ? 'done-text' : ''}">${esc(c.text)}</div>
      <button class="btn btn-small btn-danger" data-del-check="${esc(c.id)}" data-del-label="${esc(c.text)}" aria-label="Checklist ${esc(c.text)} মুছুন">🗑️</button></div>`).join('')
      : '<p class="muted">Checklist খালি।</p>'}
    <form class="inline-form" id="addCheck"><input type="text" name="text" required placeholder="যেমন: জাতীয় পরিচয়পত্র, চার্জার…">
      <button class="btn btn-small btn-primary" type="submit">যোগ করি</button></form>
  </section>

  <section class="section"><h2>📝 Notes</h2>
    <textarea id="tripNotes" placeholder="যেকোনো note লিখে রাখুন…">${esc(t.notes || '')}</textarea>
    <p><button class="btn btn-small btn-primary" id="saveNotes">Save করি</button></p>
  </section>

  <section class="section"><h2>Trip মুছে ফেলুন</h2>
    <button class="btn btn-danger" id="deleteTrip">🗑️ এই trip মুছে ফেলি</button>
  </section>`;

  const post = (btn, collection, bodyObj, msg) => guard(btn, async () => {
    await api(`/trips/${t.id}/${collection}`, { method:'POST', body: bodyObj });
    if (msg) toast(msg);
    await renderTrip(t.id);
  });
  document.getElementById('addPerson').addEventListener('submit', (e) => {
    e.preventDefault();
    post(e.target.querySelector('[type=submit]'), 'people',
      { name: e.target.name.value }, 'নাম যোগ হয়েছে ✓');
  });
  document.getElementById('addBooking').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    post(f.querySelector('[type=submit]'), 'bookings',
      { kind: f.kind.value, provider: f.provider.value, date: f.date.value || null,
        total: Number(f.total.value) || 0, paid: Number(f.paid.value) || 0, status: f.status.value,
        booking_ref: f.booking_ref.value, phone: f.phone.value }, 'Booking যোগ হয়েছে ✓');
  });
  document.getElementById('addCheck').addEventListener('submit', (e) => {
    e.preventDefault();
    post(e.target.querySelector('[type=submit]'), 'checklist', { text: e.target.text.value });
  });
  body.querySelectorAll('[data-check]').forEach((c) => c.addEventListener('change', () =>
    guard(c, async () => {
      await api(`/trips/${t.id}/checklist/${c.dataset.check}`,
        { method:'PATCH', body:{ done: c.checked } });
      await renderTrip(t.id);
    })));
  /* H10: every delete confirms first, naming the exact item. */
  const del = (attr, collection, confirmText, doneText) =>
    body.querySelectorAll(`[data-${attr}]`).forEach((b) =>
      b.addEventListener('click', () => {
        if (!confirm(confirmText(b.dataset.delLabel))) return;
        guard(b, async () => {
          await api(`/trips/${t.id}/${collection}/${b.dataset[attr.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]}`,
            { method:'DELETE' });
          toast(doneText); await renderTrip(t.id);
        });
      }));
  del('del-person', 'people',
    (name) => `“${name}”-কে এই trip থেকে মুছে ফেলবেন?\nতাঁর দেওয়া খরচ হিসাব মেলাতে “সবাই মিলে দিয়েছে” ধরা হবে।`,
    'নাম মুছে ফেলা হয়েছে।');
  del('del-booking', 'bookings',
    (label) => `“${label}” booking-টা মুছে ফেলবেন?`, 'Booking মুছে ফেলা হয়েছে।');
  del('del-check', 'checklist',
    (label) => `Checklist থেকে “${label}” মুছে ফেলবেন?`, 'Checklist থেকে মুছে ফেলা হয়েছে।');
  document.getElementById('saveNotes').addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      await api(`/trips/${t.id}`, { method:'PATCH',
        body:{ notes: document.getElementById('tripNotes').value } });
      toast('Notes save হয়েছে ✓');
    }));
  document.getElementById('deleteTrip').addEventListener('click', (e) => {
    if (!confirm(`সত্যিই “${t.name}” trip মুছে ফেলবেন? সব খরচ/plan মুছে যাবে, ফেরত আনা যাবে না।`)) return;
    guard(e.currentTarget, async () => {
      await api(`/trips/${t.id}`, { method:'DELETE' });
      toast('Trip মুছে ফেলা হয়েছে।'); location.hash = '#/trips';
    });
  });
}

/* ---------- router / boot ---------- */
async function route() {
  // Hash may carry a query, e.g. #/reset?token=... (kept in the hash so the
  // token is never sent to the server or written to access logs).
  const raw = (location.hash || '#/').replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const [page, arg] = pathPart.split('/');
  const query = new URLSearchParams(queryPart);
  try { await routeInner(page, arg, query); }
  catch (ex) {
    errorPage('পাতাটা আসেনি — ' + (ex?.message || 'কিছু একটা সমস্যা হয়েছে।'), route);
  }
}
async function routeInner(page, arg, query) {
  if (page === 'spot') renderSpot(arg);
  else if (page === 'login') renderAuth('login');
  else if (page === 'signup') renderAuth('signup');
  else if (page === 'forgot') renderForgot();
  else if (page === 'reset') renderReset(query.get('token'));
  else if (page === 'trips' && arg === 'new') renderNewTrip();
  else if (page === 'trips') renderTrips();
  else if (page === 'trip') renderTrip(arg);
  else renderHome();
}

(async function boot() {
  $app.innerHTML = '<p class="muted">আসছে…</p>';
  try {
    const [data, meData] = await Promise.all([
      fetch('/data/spots.json').then((r) => r.json()),
      api('/auth/me').catch(() => ({ user: null })),
    ]);
    spots = data.spots || [];
    me = meData.user;
  } catch {
    errorPage('Data আসেনি। Internet connection দেখে আবার চেষ্টা করুন।',
      async () => location.reload());
    return;
  }
  renderAuthArea();
  loadUsdRate();
  window.addEventListener('hashchange', route);
  route();
})();
