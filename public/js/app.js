'use strict';
/* ছুটি প্ল্যান — Bangladesh travel guide + Trip Tracker — vanilla JS, hash routing.
   Guide data: home loads /data/spots-index.json (card fields only, audit
   H13); a spot page lazily loads the full /data/spots.json (cached).
   Both are generated/kept in sync by scripts/prerender.js.
   Researched Dec 2026, estimates labelled.
   Live: Open-Meteo weather, Frankfurter USD rate, Wikimedia gallery photos.
   Account + trips: /api/* (Cloudflare Pages Functions + D1). */

const $app = document.getElementById('app');
const $auth = document.getElementById('authArea');
/* Pure search/filter/settle logic (public/js/logic.js, Node-tested). */
const L = window.TravelLogic;
/* Shared pure logic lives in logic.js only (status/search/filter/img):
   the app must not re-implement it — divergent copies are how a closed
   place once read as open in one view and closed in another. */
const { BUDGET_OPTIONS, filterGuideSpots, searchSuggestions,
  durationLabel, budgetBasis, dhakaEstimate,
  imgUrl, imgSrcset, photoKey } = L;
const MONTHS_BN = ['জানুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই','আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর'];
const CATEGORIES = [['টিকিট','🎫'],['হোটেল','🏨'],['খাবার','🍛'],['যাতায়াত','🚌'],['কেনাকাটা','🛍️'],['অন্যান্য','🧾']];
const DAY_NAMES = ['First Day','Second Day','Third Day','Fourth Day','Fifth Day','Sixth Day','Seventh Day'];
const DAY_LABELS_BN = { 'First Day':'প্রথম দিন', 'Second Day':'দ্বিতীয় দিন',
  'Third Day':'তৃতীয় দিন', 'Fourth Day':'চতুর্থ দিন', 'Fifth Day':'পঞ্চম দিন',
  'Sixth Day':'ষষ্ঠ দিন', 'Seventh Day':'সপ্তম দিন', 'Return Journey':'ফেরার যাত্রা' };
const dayLabelBn = (day) => DAY_LABELS_BN[day] || day;

let spots = [], spotsMeta = {}, me = null, usdRate = null;
/* Navigation + badge sequence tokens: a slow earlier request must
   never overwrite a newer page or resurrect stale badge counts. */
let navSeq = 0, unreadSeq = 0, inboxTimer = null, inboxSeq = 0;
let authCheckFailed = false; // /auth/me failed: unknown, not logged-out
let fullSpotsPromise = null, fullSpotsLoaded = false;
const PAGE_SIZE = 12;
const state = { q:'', region:'সব', budget:'সব', season:'সব', openOnly:false, sort:'popular', shown:PAGE_SIZE };

/* pure-helpers:start — no DOM/fetch here; tests/frontend-ui.test.js
   extracts this block and unit-tests it directly. */
function sourceName(url) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return 'তথ্যের সূত্র'; }
  if (/wikipedia\.org$/.test(host)) return 'উইকিপিডিয়া';
  if (/wikimedia\.org$/.test(host)) return 'Wikimedia Commons';
  if (/\.gov\.bd$/.test(host)) return 'সরকারি ওয়েবসাইট (' + host + ')';
  return host;
}
function mapLinks(spot) {
  if (spot?.lat == null || spot?.lng == null) return null;
  const lat = Number(spot.lat), lng = Number(spot.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    osm: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=13/${lat}/${lng}`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
  };
}
/* Booking.com search. Destination is the structured booking_dest
   (nearest hotel town for remote spots — the spot name alone resolves
   wrong, e.g. "Saint Martin" -> a Chattogram hotel). Without dates
   Booking shows a calendar and no prices, which looks blank/broken,
   so example dates are prefilled at click time (today+14, 2 nights,
   2 guests); the UI labels them example/changeable, never as
   availability. No affiliate id. */
function bookingExampleDates(today = new Date()) {
  const iso = (d) => d.toISOString().slice(0, 10);
  const checkin = new Date(today); checkin.setDate(checkin.getDate() + 14);
  const checkout = new Date(checkin); checkout.setDate(checkout.getDate() + 2);
  return { checkin: iso(checkin), checkout: iso(checkout) };
}
function bookingUrl(spot, opts = {}) {
  const dest = String(spot?.booking_dest
    || ((spot?.name_en || spot?.name_bn || '').replace(/\(.*?\)/g, '').trim()
      + ' Bangladesh')).trim();
  const params = new URLSearchParams({ ss: dest });
  const dateOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const ex = bookingExampleDates(opts.today);
  params.set('checkin', dateOk(opts.checkin) ? opts.checkin : ex.checkin);
  params.set('checkout', dateOk(opts.checkout) ? opts.checkout : ex.checkout);
  const adults = Number(opts.adults);
  params.set('group_adults',
    String(Number.isInteger(adults) && adults >= 1 && adults <= 30 ? adults : 2));
  const rooms = Number(opts.rooms);
  params.set('no_rooms',
    String(Number.isInteger(rooms) && rooms >= 1 && rooms <= 30 ? rooms : 1));
  return 'https://www.booking.com/searchresults.html?' + params.toString();
}
/* Nearby places for the SPA spot page: same straight-line haversine
   list as scripts/prerender.js, so both pages agree. Distance is
   labelled আনুমানিক when either end's coordinates are approximate. */
function nearbySpots(spot, allSpots) {
  if (spot?.lat == null || spot?.lng == null) return [];
  const rad = (d) => d * Math.PI / 180;
  const km = (a, b) => {
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
      + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat))
      * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  };
  return (allSpots || [])
    .filter((s) => s.id !== spot.id && s.lat != null && s.lng != null)
    .map((s) => ({ spot: s, km: km(spot, s),
      approx: !!(spot.coord_approx || s.coord_approx) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, 6);
}
/* Chat body -> safe HTML: escape everything, linkify only
   http(s) URLs (trailing sentence punctuation stays outside). */
function chatLinkifyHtml(body) {
  const e = (x) => String(x ?? '').replace(/[&<>"']/g,
    (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const text = String(body ?? '');
  const re = /https?:\/\/[^\s<]+/g;
  let out = '', last = 0, m;
  while ((m = re.exec(text))) {
    let url = m[0];
    const trail = url.match(/[.,!?;:]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    while (url.endsWith(')') && !url.includes('(')) url = url.slice(0, -1);
    if (!url) continue;
    out += e(text.slice(last, m.index));
    out += `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(url)}</a>`;
    last = m.index + url.length;
    re.lastIndex = last;
  }
  return out + e(text.slice(last));
}
/* pure-helpers:end */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* User-facing numbers/dates in Bangla numerals (inputs keep Latin digits). */
const bnNum = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);
const badgeLabel = (n) => Number(n) > 99 ? '৯৯+' : bnNum(Math.max(0, Number(n) || 0));
const taka = (n) => '৳' + bnNum(Number(n || 0).toLocaleString('en-IN'));
const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Dhaka' });
/* '2027-01-10' -> '১০ জানুয়ারি ২০২৭' (never show raw ISO dates). */
function bnDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00');
  return Number.isNaN(d) ? String(iso)
    : bnNum(d.getDate()) + ' ' + MONTHS_BN[d.getMonth()] + ' ' + bnNum(d.getFullYear());
}
/* First grapheme cluster, so Bangla conjuncts/vowel signs stay intact
   in avatar initials (name[0] alone breaks e.g. 'ক্ষ' or 'শা'). */
function avatarInitial(name) {
  const text = String(name || '?').trim() || '?';
  try {
    const seg = new Intl.Segmenter('bn', { granularity: 'grapheme' });
    return seg.segment(text)[Symbol.iterator]().next().value.segment;
  } catch { return [...text][0] || '?'; }
}
/* Avatar: photo when the user uploaded one, else initial letter on a
   stable colour picked from the name (same person = same colour
   everywhere). alt is empty: the name is always written beside it. */
const AVATAR_COLORS = ['#104565', '#007B70', '#7A4D00', '#8C3B2E',
  '#4A5D23', '#5B4A8A', '#96506B', '#2E6B8C'];
function avatarColor(name) {
  let h = 0;
  for (const ch of String(name || '?')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
function avatarHtml(user, cls = '') {
  const name = user?.name || '?';
  if (user?.avatar_url)
    return `<span class="avatar avatar-photo ${cls}" aria-hidden="true" data-avatar-name="${esc(name)}"><img src="${esc(user.avatar_url)}" alt="" loading="lazy" width="96" height="96"></span>`;
  return `<span class="avatar ${cls}" aria-hidden="true" style="background:${avatarColor(name)}">${esc(avatarInitial(name))}</span>`;
}
const reducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/* Every outbound fetch gets a timeout: a hung weather/gallery/USD request
   must fall back honestly instead of spinning forever. */
async function fetchWithTimeout(url, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}

/* Broken image -> honest placeholder (never a fake/stock photo).
   Capture phase: error events on <img> do not bubble. */
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.failed) return;
  /* One retry without srcset: if the chosen candidate failed (bad
     width, truncated URL), the plain src may still load. */
  if (!img.dataset.retried && img.hasAttribute('srcset')) {
    img.dataset.retried = '1';
    img.removeAttribute('srcset'); img.removeAttribute('sizes');
    img.src = img.getAttribute('src');
    return;
  }
  img.dataset.failed = '1';
  const ava = img.closest?.('.avatar');
  if (ava) { /* broken profile photo: same-size initial, row intact */
    const nm = ava.dataset.avatarName || '?';
    ava.classList.remove('avatar-photo');
    ava.style.background = avatarColor(nm);
    ava.textContent = avatarInitial(nm);
    return;
  }
  const ph = document.createElement(img.classList.contains('mini-img') ? 'span' : 'div');
  if (img.classList.contains('hero-img')) ph.className = 'hero-fallback';
  else if (img.classList.contains('mini-img')) { ph.className = 'mini-no-photo'; ph.innerHTML = '<span aria-hidden="true">🧭</span>'; }
  else { ph.className = 'no-photo'; ph.textContent = 'ছবি পাওয়া যায়নি'; }
  img.replaceWith(ph);
}, true);

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 2600);
}

/* Copy with honest feedback (audit-2): success toast ONLY when the copy
   really happened; otherwise show the text so it can be copied by hand. */
async function copyText(text, successMsg) {
  const copied = await navigator.clipboard?.writeText(text)
    .then(() => true).catch(() => false);
  toast(copied ? successMsg : 'কপি হয়নি — নিজে কপি করুন: ' + text);
  return copied;
}

/* আইডি নাম rules, mirrored from the API so the Bangla error
   shows inline instead of the browser's native English popup. */
function usernameErrorBn(raw) {
  const value = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
  if (!value) return 'আইডি নাম লিখুন।';
  if (!/^[a-z][a-z0-9_]{2,19}$/.test(value))
    return 'আইডি নাম ৩–২০ অক্ষরের হবে: ইংরেজি অক্ষর দিয়ে শুরু, তারপর শুধু ইংরেজি অক্ষর, সংখ্যা বা _ চলবে। বাংলা অক্ষর চলবে না।';
  if (value.includes('__')) return 'আইডি নামে পরপর দুটো _ দেওয়া যাবে না।';
  return null;
}
const USERNAME_HINT = 'নাম থেকে আলাদা একটা পরিচয় — যেমন @shakil99। একই আইডি নাম '
  + 'দুজন নিতে পারবে না। শুধু ইংরেজি অক্ষর ও সংখ্যা চলবে (_-ও চলবে)। '
  + 'না রাখলেও চলবে — পরে প্রোফাইল থেকে রাখা যাবে।';

/* Onboarding hint: first visit only, dismissible, stored (audit-2). */
function onboardingCardHtml() {
  try {
    if (localStorage.getItem('onboardingHintDismissed')) return '';
  } catch { return ''; }
  /* Logged out: no bell/খবর mention (there is no খবর to see yet) and the
     buttons say what will really happen — account first, then trips. */
  if (!me) return `<section class="onboarding" id="onboardingCard">
    <button class="dismiss-btn" id="onboardingDismiss" aria-label="এই বার্তা বন্ধ করুন">✕</button>
    <h2>ছুটি প্ল্যান-এ স্বাগতম</h2>
    <p>জায়গা খুঁজুন, বাজেট আর সেরা সময় দেখুন। ট্রিপ বানিয়ে বন্ধুদের
    সঙ্গে খরচের হিসাব রাখতে ফ্রি অ্যাকাউন্ট খুলুন।</p>
    <a class="btn btn-small btn-primary" href="#/signup">ফ্রি অ্যাকাউন্ট খুলুন</a>
    <a class="btn btn-small" href="#/login">লগইন করুন</a>
  </section>`;
  return `<section class="onboarding" id="onboardingCard">
    <button class="dismiss-btn" id="onboardingDismiss" aria-label="এই বার্তা বন্ধ করুন">✕</button>
    <h2>ছুটি প্ল্যান-এ স্বাগতম</h2>
    <p>জায়গা খুঁজুন, ট্রিপ বানান, তারপর বন্ধুদের যোগ করুন — একসাথে খরচের
    হিসাব রাখা যাবে। অ্যাকাউন্ট সম্পূর্ণ ফ্রি। বন্ধুর অনুরোধ বা ট্রিপে ডাক
    এলে উপরে <strong>খবর</strong>-এ দেখা যাবে।</p>
    <a class="btn btn-small btn-primary" href="#/friends">বন্ধুরা দেখুন</a>
    <a class="btn btn-small" href="#/trips">আমার ট্রিপ</a>
  </section>`;
}
function wireOnboardingCard() {
  document.getElementById('onboardingDismiss')?.addEventListener('click', () => {
    try { localStorage.setItem('onboardingHintDismissed', '1'); } catch {}
    document.getElementById('onboardingCard')?.remove();
  });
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
  $app.innerHTML = `<h1 class="page-title">কিছু একটা সমস্যা হয়েছে</h1>
    <div class="error" role="alert">${esc(msg)}</div>
    <p><button class="btn btn-primary" id="retryBtn">আবার চেষ্টা করুন</button></p>`;
  document.getElementById('retryBtn').addEventListener('click', (e) => guard(e.currentTarget, retry));
}

/* Idempotency (audit-2): a create that 500s may already have written, so
   retrying it plainly duplicated trips/expenses. Creates carry a
   client-generated Idempotency-Key; the server dedupes on it and replays
   the original response. The key lives on the form/button element, so
   auto-retries AND a manual re-submit after an error reuse it — it is
   cleared on success or when the user edits the form (new intent). */
function newIdemKey() {
  try { return crypto.randomUUID(); }
  catch {
    return 'k-' + Date.now().toString(36) + '-'
      + Math.random().toString(36).slice(2, 12);
  }
}
function idemKeyFor(el) {
  if (!el) return newIdemKey();
  if (!el.dataset.idemKey) {
    el.dataset.idemKey = newIdemKey();
    const form = el.closest?.('form');
    form?.addEventListener('input', () => { delete el.dataset.idemKey; },
      { once: true });
  }
  return el.dataset.idemKey;
}
const clearIdemKey = (el) => { if (el) delete el.dataset.idemKey; };

async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  /* Safe retries only: GETs retry once on network error/5xx; creates
     retry with the SAME idempotency key (server dedupes/replays, and a
     409 idempotency-in-progress means the twin request is still running).
     Anything else is attempted exactly once. */
  const maxAttempts = method === 'GET' ? 2 : (opts.idempotencyKey ? 3 : 1);
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1)
      await new Promise((r) => setTimeout(r, attempt === 2 ? 400 : 1200));
    let res;
    // Per-attempt timeout (re-audit): a hung request must fail with an
    // honest Bangla message so guard() re-enables the button, instead
    // of leaving it disabled forever. AI chat passes a longer timeout
    // (server Gemini budget is 25s).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 15000);
    try {
      res = await fetch('/api' + path, {
        method,
        signal: ctrl.signal,
        headers: {
          ...(opts.body ? { 'content-type':'application/json' } : {}),
          ...(opts.idempotencyKey
            ? { 'idempotency-key': opts.idempotencyKey } : {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch (ex) {
      lastError = new Error(ex?.name === 'AbortError'
        ? 'সার্ভার উত্তর দিতে দেরি করছে। একটু পরে আবার চেষ্টা করুন।'
        : 'ইন্টারনেট সংযোগে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
      lastError.cause = ex;
      continue; // network error/timeout: retry if attempts remain
    } finally { clearTimeout(timer); }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    const error = new Error(data.error || 'কিছু একটা সমস্যা হয়েছে।');
    error.status = res.status;
    error.code = data.code || null;
    lastError = error;
    const retryable = res.status >= 500
      || data.code === 'idempotency-in-progress';
    if (!retryable) throw error;
  }
  throw lastError;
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
    const r = await fetchWithTimeout('https://api.frankfurter.dev/v2/rate/USD/BDT', 6000);
    const d = await r.json();
    const rate = d.rate || d.rates?.BDT;
    if (rate) { usdRate = rate; cacheSet('usd-bdt', rate); }
  } catch { /* USD display simply hidden */ }
}

/* Complete WMO weather-code table (Open-Meteo), Bangla labels. */
const WMO = {0:'পরিষ্কার আকাশ ☀️',1:'প্রায় পরিষ্কার 🌤️',2:'আংশিক মেঘলা ⛅',3:'মেঘলা ☁️',
  45:'কুয়াশা 🌫️',48:'জমাট কুয়াশা 🌫️',
  51:'হালকা গুঁড়ি বৃষ্টি 🌦️',53:'গুঁড়ি বৃষ্টি 🌦️',55:'ঘন গুঁড়ি বৃষ্টি 🌦️',
  56:'হালকা জমাট গুঁড়ি বৃষ্টি 🌦️',57:'জমাট গুঁড়ি বৃষ্টি 🌦️',
  61:'হালকা বৃষ্টি 🌧️',63:'বৃষ্টি 🌧️',65:'ভারী বৃষ্টি 🌧️',
  66:'হালকা জমাট বৃষ্টি 🌧️',67:'জমাট বৃষ্টি 🌧️',
  71:'হালকা তুষার 🌨️',73:'তুষার 🌨️',75:'ভারী তুষার 🌨️',77:'তুষারকণা 🌨️',
  80:'বৃষ্টির ঝাপটা 🌦️',81:'বৃষ্টির ঝাপটা 🌧️',82:'ভারী ঝাপটা ⛈️',
  85:'তুষারের ঝাপটা 🌨️',86:'ভারী তুষারের ঝাপটা 🌨️',
  95:'বজ্রবৃষ্টি ⛈️',96:'শিলাসহ বজ্রবৃষ্টি ⛈️',99:'শিলাসহ ভারী বজ্রবৃষ্টি ⛈️'};
const wmoLabel = (code) => WMO[code] || 'আবহাওয়া';

async function loadWeather(spot, el) {
  if (!spot.lat) { el.innerHTML = '<p class="muted">আবহাওয়া এখন পাওয়া যাচ্ছে না।</p>'; return; }
  const key = `wx-${spot.lat}-${spot.lng}`;
  let data = cacheGet(key, 3 * 3600e3);
  if (!data) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${spot.lat}&longitude=${spot.lng}` +
        '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code' +
        '&forecast_days=4&timezone=Asia%2FDhaka';
      const r = await fetchWithTimeout(url, 8000);
      const d = await r.json();
      if (!d.current) throw new Error('no data');
      data = d; cacheSet(key, d);
    } catch {
      el.innerHTML = '<p class="muted">আবহাওয়া এখন পাওয়া যাচ্ছে না। পরে আবার দেখুন।</p>';
      return;
    }
  }
  const days = data.daily.time.map((date, i) => {
    const d = new Date(date + 'T00:00');
    const label = i === 0 ? 'আজ'
      : d.toLocaleDateString('bn-BD', { weekday:'long' }) + ', ' + bnDate(date);
    const rain = data.daily.precipitation_probability_max[i];
    return `<div class="row weather-row"><div class="grow"><strong>${esc(label)}</strong>
      <span class="muted">${esc(wmoLabel(data.daily.weather_code[i]))}</span></div>
      <div class="num">${bnNum(Math.round(data.daily.temperature_2m_min[i]))}°–${bnNum(Math.round(data.daily.temperature_2m_max[i]))}°C
      <span class="muted small">বৃষ্টির সম্ভাবনা ${rain == null ? '—' : bnNum(rain) + '%'}</span></div></div>`;
  }).join('');
  /* Source + when this reading was taken (Open-Meteo current.time,
     Asia/Dhaka) so "সরাসরি" is checkable, cache or not. */
  const takenAt = data.current.time
    ? new Date(data.current.time).toLocaleString('bn-BD',
        { timeZone:'Asia/Dhaka', day:'numeric', month:'long',
          hour:'numeric', minute:'2-digit' })
    : '';
  el.innerHTML = `<p style="margin:4px 0"><strong class="num">${bnNum(Math.round(data.current.temperature_2m))}°C</strong>
    ${esc(wmoLabel(data.current.weather_code))}</p>${days}
    <p class="muted small">সূত্র: Open-Meteo (সরাসরি)${takenAt
      ? ' · হালনাগাদ: ' + esc(bnNum(takenAt)) : ''}</p>`;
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
    /* One image = no arrows/dots/counter at all. While the photo loads a
       skeleton + spinner + Bangla text shows instead of a blank box. */
    el.innerHTML = `<div class="gallery is-loading" role="group"
        aria-label="${esc(spot.name_bn)}-এর ছবি">
      <span class="gallery-loading" role="status">
        <span class="spinner" aria-hidden="true"></span> ছবি আসছে…</span>
      <img src="${esc(photos[idx])}" alt="${esc(spot.name_bn)}-এর ছবি ${bnNum(idx + 1)}/${bnNum(photos.length)}" width="960" height="600"
        decoding="async" ${idx === 0 ? 'fetchpriority="high"' : 'loading="lazy"'}>
      ${photos.length > 1 ? `<button class="nav prev" aria-label="আগের ছবি দেখুন"><span aria-hidden="true">‹</span><span class="sr-only">আগের ছবি</span></button>
      <button class="nav next" aria-label="পরের ছবি দেখুন"><span aria-hidden="true">›</span><span class="sr-only">পরের ছবি</span></button>
      <span class="counter num">ছবি ${bnNum(idx + 1)}/${bnNum(photos.length)}</span>` : ''}
    </div>
    ${photos.length > 1 ? `<div class="dots" role="group" aria-label="ছবি বেছে নিন">${photos.map((_, i) =>
      `<button class="dot ${i === idx ? 'on' : ''}" data-i="${i}"
        aria-label="${bnNum(i + 1)} নম্বর ছবি দেখুন" ${i === idx ? 'aria-current="true"' : ''}></button>`).join('')}</div>` : ''}`;
    /* Re-rendering must not drop keyboard focus to <body>: put it back on
       the control the user just used. */
    const galleryImg = el.querySelector('.gallery img');
    const doneLoading = () => el.querySelector('.gallery')
      ?.classList.remove('is-loading');
    if (galleryImg?.complete && galleryImg.naturalWidth) doneLoading();
    else {
      galleryImg?.addEventListener('load', doneLoading, { once: true });
      galleryImg?.addEventListener('error', doneLoading, { once: true });
    }
    const keepFocus = (selector) => el.querySelector(selector)?.focus({ preventScroll: true });
    el.querySelector('.prev')?.addEventListener('click', () => { idx = (idx - 1 + photos.length) % photos.length; render(); keepFocus('.prev'); });
    el.querySelector('.next')?.addEventListener('click', () => { idx = (idx + 1) % photos.length; render(); keepFocus('.next'); });
    el.querySelectorAll('.dot').forEach((d) => d.addEventListener('click', () => {
      idx = Number(d.dataset.i); render(); keepFocus(`.dot[data-i="${idx}"]`);
    }));
    let startX = null, startY = null;
    const g = el.querySelector('.gallery');
    g.addEventListener('touchstart', (e) => {
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
    }, { passive:true });
    g.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      /* Mostly-horizontal swipes only: a diagonal page scroll must
         not change the photo (batch 3 Low). */
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        idx = (idx + (dx < 0 ? 1 : -1) + photos.length) % photos.length;
        render();
      }
      startX = null; startY = null;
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
    try {
      const q = encodeURIComponent(spot.name_en.replace(/\(.*?\)/g, '').trim() + ' Bangladesh');
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}` +
        '&gsrnamespace=6&gsrlimit=12&prop=imageinfo&iiprop=url|mime&iiurlwidth=960&format=json&origin=*';
      const r = await fetchWithTimeout(url, 8000);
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
    } catch { extra = []; }
  }
  const seen = new Set(photos.map(photoKey));
  let added = false;
  for (const raw of extra) {
    if (photos.length >= 4) break;
    const u = imgUrl(raw, 960);
    if (!seen.has(photoKey(u))) { photos.push(u); seen.add(photoKey(u)); added = true; }
  }
  if ((added || !photos.length) && el.isConnected) render();
  // Preload only the second photo (the likely next swipe), not the set.
  if (photos[1]) { const pre = new Image(); pre.src = photos[1]; }
}

/* ---------- guide ---------- */
/* H11: closed/caution badges are large, AA-contrast (see styles.css) and
   dated, so nobody mistakes a banned spot for an open one. */
function statusBadge(spot) {
  const kind = L.statusKind(spot);
  const checked = L.statusCheckedLabelBn(spot);
  const checkedNote = checked ? ` · শেষ যাচাই: ${checked}` : ' · শেষ যাচাই জানা নেই';
  if (kind === 'closed')
    return `<span class="badge closed"><span aria-hidden="true">⛔</span> ${esc(L.statusLabelBn(spot))}${checkedNote}</span>`;
  if (kind === 'caution')
    return `<span class="badge caution"><span aria-hidden="true">⚠️</span> ${esc(L.statusLabelBn(spot))}${checkedNote}</span>`;
  return '<span class="badge">খোলা</span>';
}
/* H12: every price is labelled an estimate with its check date; an
   unknown budget says so instead of showing ৳0. */
/* Budget check date lives once in data (budget_checked_at), carried in
   spotsMeta from spots-index/spots.json — never hardcoded here. */
const priceNote = () => 'আনুমানিক · শেষ যাচাই: '
  + (L.checkedLabelBn(spotsMeta.budget_checked_at) || 'জানা নেই');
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
  /* Closed/restricted (and caution) spots never get an "এখন ভালো সময়"
     badge — that would read as "go now". */
  const nowGood = spot.best_months?.includes(cur)
    && !L.isClosed(spot) && !L.isCaution(spot);
  const seasonPrefix = L.isClosed(spot) ? 'খোলা থাকলে সেরা: ' : 'সেরা: ';
  const label = spot.best_months?.length
    ? seasonPrefix + MONTHS_BN[spot.best_months[0] - 1] + (spot.best_months.length > 1 ? '–' + MONTHS_BN[spot.best_months[spot.best_months.length - 1] - 1] : '')
    : (L.isClosed(spot) ? 'খোলা থাকলে সেরা সময়: ' : 'সেরা সময়: ')
      + (spot.best_season || '—');
  return `<span class="badge season">${esc(label)}</span>` + (nowGood ? '<span class="badge now">এখন ভালো সময়</span>' : '');
}
/* Starting city + trip length + per-person range together; missing
   basis/duration is labelled জানা নেই, never invented. */
/* Basis without the price (starting city/note + duration) — mini rows
   show this small under the name and the price alone on the right, so a
   long basis note can never crush or overlap the name column. */
function budgetBasisText(spot) {
  const basis = budgetBasis(spot);
  const from = basis.city ? basis.city + ' থেকে'
    : (basis.note || 'শুরুর শহর জানা নেই');
  const length = basis.duration || 'সময়কাল জানা নেই';
  return `${from} · ${length}`;
}
function budgetBasisLine(spot) {
  if (spot.budget_min_bdt == null)
    return 'বাজেট জানা নেই' + (L.isClosed(spot) ? ' — বন্ধ থাকায় হিসাব ধরা হয়নি' : '');
  return `${budgetBasisText(spot)} · জনপ্রতি ${taka(spot.budget_min_bdt)}–${taka(spot.budget_max_bdt)}`;
}
function spotCard(spot, idx = 99) {
  /* Real link: new tab / copy link / long-press all work. */
  return `<a class="card spot-card" data-spot="${esc(spot.id)}"
    href="#/spot/${esc(spot.id)}"
    aria-label="${esc(spot.name_bn)} — বিস্তারিত দেখুন">
    <div class="ph">${spot.photo_url
      ? `<img src="${esc(imgUrl(spot.photo_url, 330))}"
           ${imgSrcset(spot.photo_url, [330, 500, 960])
             ? `srcset="${esc(imgSrcset(spot.photo_url, [330, 500, 960]))}"
                sizes="(max-width: 640px) calc(50vw - 21px), (max-width: 900px) 45vw, 260px"` : ''}
           alt="${esc(spot.name_bn)} — ${esc(spot.type_bn || spot.district_bn)}"
           width="500" height="313" ${idx < 4 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`
      : '<div class="no-photo">ছবি এখনো নেই</div>'}</div>
    <div class="spot-body">
      <h3>${esc(spot.name_bn)}</h3>
      <div class="spot-sub">${esc(spot.district_bn)} · ${esc(spot.type_bn)}</div>
      <div class="budget num">${budgetBasisLine(spot)}</div>
      ${spot.budget_min_bdt != null
        ? `<div class="muted small num">${priceNote()}</div>` : ''}
      <div class="badges">${statusBadge(spot)}${seasonBadge(spot)}</div>
    </div></a>`;
}

function filteredSpots() {
  return filterGuideSpots(spots, state);
}

function chipRow(label, options, current, attr, wrap = false, shortLabel = '') {
  return `<div class="filter-group">
    <span class="filter-label" aria-hidden="true">${esc(shortLabel || label)}</span>
    <div class="chips ${wrap ? 'chips-wrap' : ''}" role="group" aria-label="${esc(label)}">${options.map(([v, t]) =>
    `<button class="chip ${current === v ? 'on' : ''}" data-${attr}="${esc(v)}"
      aria-pressed="${current === v}">${esc(t)}</button>`).join('')}</div></div>`;
}


function miniSpot(spot) {
  return `<a class="mini-spot" data-spot="${esc(spot.id)}" href="#/spot/${esc(spot.id)}">
    ${spot.photo_url ? `<img class="mini-img" src="${esc(imgUrl(spot.photo_url, 250))}" alt=""
      width="64" height="48" loading="lazy" decoding="async">` : '<span class="mini-no-photo" aria-hidden="true">🧭</span>'}
    <span class="grow"><strong>${esc(spot.name_bn)}</strong>
    <span class="muted small">${esc(spot.district_bn)}</span>
    ${spot.budget_min_bdt != null
      ? `<span class="muted small mini-basis">${esc(budgetBasisText(spot))}</span>`
      : (L.isClosed(spot) ? '<span class="muted small mini-basis">বন্ধ থাকায় হিসাব ধরা হয়নি</span>' : '')}
    ${L.isClosed(spot) || L.isCaution(spot) ? statusBadge(spot) : ''}</span>
    <span class="mini-price"><span class="num mini-budget">${budgetRangeLabel(spot)}</span>
    ${spot.budget_min_bdt != null ? `<span class="muted mini-price-note">${priceNote()}</span>` : ''}</span>
  </a>`;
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
  const regions = [['সব', 'সব অঞ্চল'],
    ...(spotsMeta.regions || []).map((r) => [r.id, r.label_bn])];
  const byPopularity = [...spots].filter((x) => !L.isClosed(x))
    .sort((a, b) => L.popularRank(a) - L.popularRank(b));
  const heroSpot = byPopularity[0] || spots.find((s) => s.photo_url);
  const cur = new Date().getMonth() + 1;
  /* H11: recommendations never include closed spots. */
  const { nowBest, cheapest } = L.recommend(spots, cur);
  const guidePreview = byPopularity.slice(0, 3);
  const bandarbanCount = spots.filter((s) => s.region_id === 'bandarban').length;
  const heroSrcset = heroSpot?.photo_url ? imgSrcset(heroSpot.photo_url, [500, 960, 1280]) : '';
  const filtersActive = state.q || state.region !== 'সব' || state.budget !== 'সব' ||
    state.season !== 'সব' || state.openOnly;

  /* H6: hero -> trust row -> spot grid (the main task) -> feature
     sections below the grid, not several screens before the first card. */
  $app.innerHTML = `
  <section class="hero">
    ${heroSpot?.photo_url
      ? `<img class="hero-img" src="${esc(imgUrl(heroSpot.photo_url, 960))}"
           ${heroSrcset ? `srcset="${esc(heroSrcset)}" sizes="(max-width: 719px) 100vw, (max-width: 1132px) calc(100vw - 32px), 1068px"` : ''}
           alt="${esc(heroSpot.name_bn)} — ${esc(heroSpot.district_bn)}" width="1280" height="800"
           fetchpriority="high" decoding="async">`
      : '<div class="hero-fallback"></div>'}
    ${heroSpot?.photo_url ? `<p class="hero-caption">ছবি: ${esc(heroSpot.name_bn)}${heroSpot.photo_credit
      ? ' · ' + esc(heroSpot.photo_credit) + (heroSpot.photo_license ? ' · ' + esc(heroSpot.photo_license) : '') + ' (Wikimedia Commons)' : ''}</p>` : ''}
    <div class="hero-overlay">
      <h1>কম খরচে বাংলাদেশ ঘুরুন,<br>হিসাব থাকুক হাতে</h1>
      <p>ছুটি প্ল্যান-এ কোথায় যাবেন, কত খরচ, কোন সময়ে সেরা — সব এক জায়গায়।</p>
      <div class="hero-search">
        <label class="sr-only" for="q">জায়গা খুঁজুন</label>
        <input id="q" type="search" placeholder="${window.matchMedia?.('(max-width: 640px)').matches
          ? 'জায়গার নাম — সেন্টমার্টিন' : 'জায়গার নাম লিখুন — যেমন: সেন্টমার্টিন'}" value="${esc(state.q)}">
      </div>
      <p class="hero-count" id="heroCount"></p>
      <div class="hero-budgets" role="group" aria-label="বাজেট — জনপ্রতি খরচ এই টাকার মধ্যে শুরু হলে দেখাবে">
        ${BUDGET_OPTIONS
          .map(([v,t]) => `<button class="hero-chip ${state.budget===v?'on':''}" data-hero-budget="${v}" aria-pressed="${state.budget===v}">${t}</button>`).join('')}
      </div>
    </div>
  </section>

  <section class="trust-row" aria-label="এক নজরে">
    <div><strong class="num">${bnNum(spots.length)}টি</strong><span>জায়গার গাইড</span></div>
    <div><strong class="num">${bnNum(bandarbanCount)}টি</strong><span>বান্দরবানের জায়গা</span></div>
    <div><strong>সরাসরি</strong><span>আবহাওয়া প্রতিটা জায়গায়</span></div>
    <div><strong>ফ্রি</strong><span>অ্যাকাউন্ট ও ট্রিপের হিসাব</span></div>
  </section>

  <div id="installBannerWrap"></div>

  ${onboardingCardHtml()}


  <section id="guide" class="guide">
    <div class="guide-head">
      <div>
        <h2>সব জায়গা</h2>
        <p class="muted">নিজের মতো করে বেছে নিন · দাম আনুমানিক, শেষ যাচাই ডিসেম্বর ২০২৬</p>
      </div>
      <p class="guide-count num" id="count" aria-live="polite"></p>
    </div>
    <div class="filter-panel">
      <div class="guide-search">
        <span aria-hidden="true">🔍</span>
        <label class="sr-only" for="qGuide">জায়গা খুঁজুন — বাংলা বা English নামে</label>
        <input id="qGuide" type="search" placeholder="খুঁজুন — সেন্টমার্টিন / Cox Bazar"
          value="${esc(state.q)}" autocomplete="off">
        <button class="guide-search-clear" id="qClear" aria-label="খোঁজা মুছুন" ${state.q ? '' : 'hidden'}>✕</button>
      </div>
      ${chipRow('অঞ্চল', regions, state.region, 'region', true, 'অঞ্চল')}
      ${chipRow('বাজেট — জনপ্রতি খরচ এই টাকার মধ্যে শুরু হলে দেখাবে', BUDGET_OPTIONS, state.budget, 'budget', false, 'বাজেট')}
      ${chipRow('সময়', [['সব','সব সময়'],['এখন','এখন যাওয়ার সেরা'],['শীত','শীত'],['বর্ষা','বর্ষা']], state.season, 'season', false, 'সময়')}
      <div class="guide-toolbar">
        <button class="chip ${state.openOnly ? 'on' : ''}" id="openOnly"
          aria-pressed="${state.openOnly}">শুধু খোলা জায়গা</button>
        <label class="sort-wrap"><span>সাজানো</span>
          <select id="sortSelect" aria-label="সাজানোর ধরন">
            <option value="popular" ${state.sort === 'popular' ? 'selected' : ''}>জনপ্রিয় আগে</option>
            <option value="budget" ${state.sort === 'budget' ? 'selected' : ''}>কম খরচে আগে</option>
            <option value="name" ${state.sort === 'name' ? 'selected' : ''}>নাম অনুযায়ী (ক–হ)</option>
          </select></label>
        ${filtersActive ? '<button class="chip chip-clear" id="clearFilters">✕ সব ছাঁকনি মুছুন</button>' : ''}
      </div>
      ${(() => { const notes = [
        state.budget !== 'সব' ? 'বাজেট: জনপ্রতি শুরুর খরচ বেছে নেওয়া টাকার মধ্যে হলেই দেখাবে।' : '',
        state.sort === 'budget' ? 'কম খরচে সাজানোতে একদিনের ও রাত থাকার ট্রিপ একসাথে — কার্ডে শহর ও সময়কাল দেখে তুলনা করুন।' : '',
        state.sort === 'popular' ? 'জনপ্রিয় আগে — বন্ধ জায়গা সবার শেষে।' : '',
        state.openOnly ? 'শুধু খোলা চালু — সতর্ক ও বন্ধ জায়গা বাদ।' : '',
      ].filter(Boolean); return notes.length ? `<p class="guide-note">${notes.join(' ')}</p>` : ''; })()}
    </div>
    <div class="grid" id="grid"></div>
    <div class="more-wrap" id="moreWrap"></div>
  </section>

<section class="steps" aria-label="কীভাবে কাজ করে">
    <div class="step"><div class="step-num" aria-hidden="true">১</div>
      <div><h3>জায়গা খুঁজুন</h3>
      <p>৮৪টি জায়গার ছবি, বাজেট আর সেরা সময় দেখে পছন্দ করুন।</p>
      <button class="btn btn-small" data-step-guide>জায়গা দেখুন</button></div></div>
    <div class="step"><div class="step-num" aria-hidden="true">২</div>
      <div><h3>ট্রিপ বানান</h3>
      <p>ফ্রি অ্যাকাউন্টে নিজের ট্রিপ বানিয়ে বাজেট আর খরচের হিসাব রাখুন।</p>
      <a class="btn btn-small" href="${me ? '#/trips/new' : '#/signup'}">ট্রিপ বানান</a></div></div>
    <div class="step"><div class="step-num" aria-hidden="true">৩</div>
      <div><h3>বন্ধুদের যোগ করুন</h3>
      <p>বন্ধুকে ট্রিপে ডাকুন — সবাই একসাথে খরচ যোগ আর হিসাব মেলাতে পারবেন।</p>
      <a class="btn btn-small" href="#/friends">বন্ধুরা</a></div></div>
  </section>

  <div class="features-head">
    <h2>ভ্রমণের সবকিছু, এক জায়গায়</h2>
    <p class="muted">জায়গা বাছাই থেকে খরচের হিসাব পর্যন্ত — সবই ফ্রি।</p>
  </div>
  ${featureSection('০১ · জায়গার গাইড', 'কোথায় যাবেন, কত খরচ',
    'প্রতিটা জায়গার ছবি, যাওয়ার উপায়, জনপ্রতি বাজেট, কোথায় খাবেন আর এখন খোলা আছে কিনা — এক পাতায়।',
    ['ছবি ও সেরা সময়', 'চট্টগ্রাম থেকে যাওয়ার উপায় ও খরচ', 'খোলা / বন্ধের হালনাগাদ চিহ্ন (শেষ যাচাই: ডিসেম্বর ২০২৬)'],
    guidePreview.map(miniSpot).join(''), 'গাইড দেখুন', 'data-go-guide')}
  ${featureSection('০২ · ট্রিপের হিসাব', 'নিজের অ্যাকাউন্টে পুরো হিসাব',
    'অ্যাকাউন্ট খুললেই নিজের ট্রিপের হিসাব — বাজেট কত, খরচ কত, বাকি কত, সবসময় চোখের সামনে।',
    ['বাকি টাকা বড় করে, অগ্রগতির দাগসহ', 'বন্ধুদের ডেকে একসাথে হিসাব রাখুন', 'কে কাকে কত দেবে — হিসাব মেলান'],
    `<div class="tracker-preview">
       <span class="muted small">এখানে আপনার নিজের হিসাব দেখাবে</span>
       <p style="margin:8px 0">ট্রিপ বানিয়ে খরচ যোগ করলেই বাকি টাকা, মোট খরচ আর
       কে কাকে কত দেবে — সব এখানে আসল সংখ্যায় দেখাবে।</p>
       <span class="muted small">আগে থেকে কোনো বানানো সংখ্যা দেখানো হয় না।</span>
     </div>`,
    me ? 'আমার ট্রিপ দেখুন' : 'ফ্রি অ্যাকাউন্ট খুলুন', 'data-go-tracker')}
  ${featureSection('০৩ · এখন যাওয়ার সেরা', `${MONTHS_BN[cur - 1]} মাসে কোথায় যাবেন`,
    'সময় মিলিয়ে এখন যেসব জায়গা ঘোরার সেরা সময়, সেগুলো আগে — বন্ধ জায়গা বাদ দিয়ে।',
    ['মাস অনুযায়ী সেরা সময়ের হিসাব', 'সরাসরি আবহাওয়া দেখে সিদ্ধান্ত', 'ভিড় ও কম মৌসুমের কথা'],
    nowBest.map(miniSpot).join('') || '<p class="muted">এই মাসের তালিকা আসছে।</p>',
    'এখনকার সেরা জায়গা দেখুন', 'data-go-now')}
  ${featureSection('০৪ · বাজেটে সেরা', 'কম টাকায় বেশি ঘোরা',
    'জনপ্রতি শুরুর খরচ অনুযায়ী সাজানো — কম বাজেটের জায়গা সবার আগে, বন্ধ জায়গা বাদ দিয়ে।',
    ['জনপ্রতি বাজেটের সীমা, আনুমানিক · শেষ যাচাই: ডিসেম্বর ২০২৬', 'Booking.com-এ হোটেল দেখার বোতাম (বাইরের সাইট)', 'খরচের ভাঙন: যাতায়াত, থাকা, খাওয়া'],
    cheapest.map(miniSpot).join(''), 'কম খরচের জায়গা দেখুন', 'data-go-cheap')}`;

  /* Paginated grid: first 12 cards, then "আরো দেখুন" adds 12 at a time,
     so the homepage no longer downloads every card photo up front.
     Any filter/search/sort change resets state.shown to PAGE_SIZE. */
  const draw = () => {
    const list = filteredSpots();
    const visible = list.slice(0, state.shown);
    document.getElementById('count').textContent = `${bnNum(list.length)}টি জায়গা`;
    const heroCount = document.getElementById('heroCount');
    if (heroCount) heroCount.textContent = state.q
      ? `“${state.q}” — ${bnNum(list.length)}টি জায়গা পাওয়া গেছে` : '';
    const suggestions = !visible.length && state.q
      ? searchSuggestions(spots, state.q) : [];
    document.getElementById('grid').innerHTML = visible.length
      ? visible.map((s, i) => spotCard(s, i)).join('')
      : `<div class="empty guide-empty"><div class="guide-empty-icon" aria-hidden="true">🧭</div>
         <strong>কোনো জায়গা পাওয়া যায়নি</strong>
         <p class="muted">নামটা অন্যভাবে লিখে দেখুন, অথবা ছাঁকনি মুছে সব জায়গা দেখুন।</p>
         ${suggestions.length ? `<p>আপনি কি এগুলোর কোনোটা খুঁজছিলেন?</p>
           <div class="chips chips-wrap" style="justify-content:center">
           ${suggestions.map((s) => `<button class="chip" data-suggest="${esc(s.name_bn)}">${esc(s.name_bn)}</button>`).join('')}
           </div>` : ''}
         <button class="btn" id="emptyClear" style="margin-top:12px">সব ছাঁকনি মুছে সব জায়গা দেখুন</button></div>`;
    document.getElementById('emptyClear')?.addEventListener('click', clearAllFilters);
    document.querySelectorAll('[data-suggest]').forEach((c) =>
      c.addEventListener('click', () => {
        state.q = c.dataset.suggest; state.shown = PAGE_SIZE;
        for (const id of ['q', 'qGuide']) {
          const input = document.getElementById(id);
          if (input) input.value = state.q;
        }
        draw();
      }));
    /* Spot cards are real <a href="#/spot/…"> links — no click handler. */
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
  const goGuide = () => document.getElementById('guide')
    ?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
  /* A filter click re-renders the whole home page; without this, keyboard
     focus falls to <body> and the scroll position jumps. Restore both,
     putting focus back on the equivalent control. */
  function refilter(focusSelector) {
    const y = window.scrollY;
    renderHome();
    window.scrollTo(0, y);
    if (focusSelector)
      document.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  function clearAllFilters() {
    Object.assign(state, { q:'', region:'সব', budget:'সব', season:'সব',
      openOnly:false, sort:'popular', shown:PAGE_SIZE });
    refilter('#q');
  }
  draw();
  /* A selected chip far along a scrolling row must be visible after
     the re-render (the row's scroll position resets otherwise).
     Scroll the row only, never the page. */
  document.querySelectorAll('.filter-group .chip.on').forEach((chip) => {
    const row = chip.parentElement;
    if (row.scrollWidth > row.clientWidth)
      row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.clientWidth) / 2;
  });
  /* Feature-preview mini spots are real links too. */
  document.querySelector('[data-go-guide]')?.addEventListener('click', goGuide);
  document.querySelector('[data-step-guide]')?.addEventListener('click', goGuide);
  wireOnboardingCard();
  refreshInstallUi();
  document.querySelector('[data-go-tracker]')?.addEventListener('click', () => {
    location.hash = me ? '#/trips' : '#/signup';
  });
  document.querySelector('[data-go-now]')?.addEventListener('click', () => {
    state.season = 'এখন'; state.shown = PAGE_SIZE; renderHome(); goGuide();
    document.querySelector('[data-season="এখন"]')?.focus({ preventScroll: true });
  });
  document.querySelector('[data-go-cheap]')?.addEventListener('click', () => {
    state.budget = '2000'; state.sort = 'budget'; state.shown = PAGE_SIZE; renderHome(); goGuide();
    document.querySelector('[data-budget="2000"]')?.focus({ preventScroll: true });
  });
  /* C3: live result count in the hero + debounced grid update; scroll to
     the grid once when typing starts (not on every keystroke, which would
     yank the input away mid-typing on mobile). */
  let searchTimer = null, scrolledForSearch = false;
  const onSearchInput = (fromGuide) => (e) => {
    state.q = e.target.value.trim();
    state.shown = PAGE_SIZE;
    if (!state.q) scrolledForSearch = false;
    /* Keep hero + guide search boxes showing the same text. */
    const other = document.getElementById(fromGuide ? 'q' : 'qGuide');
    if (other && other.value !== e.target.value) other.value = e.target.value;
    /* Clear (✕) appears while typing, not only after a re-render. */
    const qClear = document.getElementById('qClear');
    if (qClear) qClear.hidden = !e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      draw();
      if (state.q && !scrolledForSearch && !fromGuide) { scrolledForSearch = true; goGuide(); }
    }, 250);
  };
  document.getElementById('q').addEventListener('input', onSearchInput(false));
  document.getElementById('qGuide')?.addEventListener('input', onSearchInput(true));
  document.getElementById('qClear')?.addEventListener('click', () => {
    state.q = ''; state.shown = PAGE_SIZE; refilter('#qGuide');
  });
  document.querySelectorAll('[data-hero-budget]').forEach((c) => c.addEventListener('click', () => {
    state.budget = c.dataset.heroBudget; state.shown = PAGE_SIZE;
    renderHome(); goGuide();
    document.querySelector(`[data-hero-budget="${CSS.escape(c.dataset.heroBudget)}"]`)
      ?.focus({ preventScroll: true });
  }));
  document.querySelectorAll('[data-budget]').forEach((c) => c.addEventListener('click', () => {
    state.budget = c.dataset.budget; state.shown = PAGE_SIZE;
    refilter(`[data-budget="${CSS.escape(c.dataset.budget)}"]`);
  }));
  document.querySelectorAll('[data-region]').forEach((c) => c.addEventListener('click', () => {
    state.region = c.dataset.region; state.shown = PAGE_SIZE;
    refilter(`[data-region="${CSS.escape(c.dataset.region)}"]`);
  }));
  document.querySelectorAll('[data-season]').forEach((c) => c.addEventListener('click', () => {
    state.season = c.dataset.season; state.shown = PAGE_SIZE;
    refilter(`[data-season="${CSS.escape(c.dataset.season)}"]`);
  }));
  document.getElementById('openOnly').addEventListener('click', () => {
    state.openOnly = !state.openOnly; state.shown = PAGE_SIZE; refilter('#openOnly');
  });
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    state.sort = e.target.value;
    state.shown = PAGE_SIZE;
    refilter('#sortSelect');
  });
  document.getElementById('clearFilters')?.addEventListener('click', clearAllFilters);
}

/* Full spot detail is loaded lazily (home only needs the card index);
   the promise is cached so repeat spot visits are instant. */
function loadFullSpots() {
  if (fullSpotsLoaded) return Promise.resolve(spots);
  if (!fullSpotsPromise) {
    fullSpotsPromise = fetchWithTimeout('/data/spots.json', 10000)
      .then((r) => { if (!r.ok) throw new Error('spots.json HTTP ' + r.status); return r.json(); })
      .then((data) => { spots = data.spots || spots; spotsMeta = data; fullSpotsLoaded = true; return spots; })
      .catch((ex) => { fullSpotsPromise = null; throw ex; });
  }
  return fullSpotsPromise;
}

/* Start trip creation for a place. Logged out: remember the intended
   destination (prefill + pendingPath) and go to login — pendingPath
   survives the Google redirect, and boot/email-login both honour it,
   so after login the user lands in this place's trip-creation flow. */
function startTripFromSpot({ name, budgetMax }) {
  sessionStorage.setItem('prefillTrip', JSON.stringify({
    name: name + ' ট্রিপ', destination: name,
    budget: budgetMax ? budgetMax * 3 : 0, at: Date.now(),
  }));
  if (!me) {
    sessionStorage.setItem('pendingPath', '#/trips/new');
    sessionStorage.setItem('loginBanner',
      'ট্রিপ বানাতে আগে লগইন করুন। অ্যাকাউন্ট ফ্রি — লগইন হলেই '
      + name + '-এর ট্রিপ বানাতে পারবেন।');
    location.hash = '#/login';
  } else location.hash = '#/trips/new';
}

async function renderSpot(id) {
  /* Skeleton first: the detail fields (how to go, food, weather coords)
     are not in the home card index. */
  if (!fullSpotsLoaded) {
    $app.innerHTML = `<p><a class="back-link" href="#/">← সব জায়গা</a></p>
      <div class="skeleton skeleton-photo" aria-hidden="true"></div>
      <p class="muted" role="status">জায়গার তথ্য আসছে…</p>
      <div class="skeleton skeleton-line" aria-hidden="true"></div>
      <div class="skeleton skeleton-line" aria-hidden="true"></div>`;
    try { await loadFullSpots(); }
    catch {
      errorPage('জায়গার তথ্য আসেনি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।',
        () => renderSpot(id));
      return;
    }
    /* The user may have navigated away while this loaded. */
    if (location.hash !== '#/spot/' + id) return;
  }
  const spot = spots.find((s) => s.id === id);
  if (!spot) {
    $app.innerHTML = `<h1 class="page-title">জায়গাটা পাওয়া যায়নি</h1>
      <div class="empty">এই ঠিকানায় কোনো জায়গা নেই।<br>
      <a class="btn" style="margin-top:12px" href="#/">সব জায়গা দেখুন</a></div>`;
    return;
  }
  const cur = new Date().getMonth() + 1;
  const closed = L.isClosed(spot);
  const shareUrl = location.origin + '/spot/' + spot.id; // clean URL, no 308 hop
  const basis = budgetBasis(spot);
  const dhaka = dhakaEstimate(spot);
  const maps = mapLinks(spot);
  const verified = L.checkedLabelBn(spotsMeta.budget_checked_at) || 'জানা নেই';
  const hours = spot.opening_hours_bn || null;
  const entryFee = spot.entry_fee || null;
  const emergency = spot.emergency_info_bn || null;
  const condition = spot.condition || null;
  $app.innerHTML = `
  <p><a class="back-link" href="#/">← সব জায়গা</a></p>
  <div id="gallery"></div>
  <h1 class="spot-title" style="margin:10px 0 2px;color:var(--primary)">${esc(spot.name_bn)}</h1>
  <p class="muted" style="margin:0">${esc(spot.district_bn)} · ${esc(spot.type_bn)}</p>
  <div class="badges">${statusBadge(spot)}${seasonBadge(spot)}</div>
  ${spot.photo_credit ? `<p class="muted small">ছবি: ${esc(spot.photo_credit)}${spot.photo_license ? ' · ' + esc(spot.photo_license) : ''} (Wikimedia Commons)</p>` : ''}
  <p class="spot-actions"><button class="btn btn-small" id="shareSpot"><span aria-hidden="true">🔗</span> শেয়ার করার লিংক কপি করুন</button>
     <a class="btn btn-small" href="/spot/${esc(spot.id)}">ছাপার মতো পাতা</a></p>
  ${closed ? `<div class="closedbox" role="alert"><span aria-hidden="true">⛔</span> <strong>এই জায়গা এখন বন্ধ / নিষেধাজ্ঞা আছে</strong>
    (শেষ যাচাই: ${esc(verified)})। যাওয়ার চেষ্টা করবেন না — নিচের তথ্য নিষেধাজ্ঞা ওঠার পরের
    পরিকল্পনার জন্য। যাওয়ার আগে জেলা প্রশাসনের সর্বশেষ নোটিশ যাচাই করুন।
    ${(spot.restriction_note_bn || condition) ? `<p style="margin:8px 0 0"><strong>নিষেধাজ্ঞার বিবরণ:</strong> ${esc(spot.restriction_note_bn || condition)}</p>` : ''}</div>` : ''}
  <p>${esc(spot.why_famous || '')}</p>
  ${!closed && condition ? `<div class="warnbox"><strong>এখনকার অবস্থা ও নিরাপত্তা</strong> (শেষ যাচাই: ${esc(verified)}): ${esc(condition)}</div>` : ''}

  <section class="section"><h2><span aria-hidden="true">🗓️</span> ${closed ? 'খোলা থাকলে কখন যাবেন' : 'কখন যাবেন (সেরা সময়)'}</h2>
    <div class="months ${closed ? 'months-closed' : ''}">${MONTHS_BN.map((m, i) =>
      `<span class="month ${spot.best_months?.includes(i + 1) ? 'best' : ''} ${cur === i + 1 ? 'current' : ''}">${m}</span>`).join('')}</div>
    <p>${esc(spot.best_season || '')}</p>
    <p class="muted small">${closed
      ? 'এই মাসগুলো খোলা থাকার সময়ের হিসাব — এখন বন্ধ, তাই এখন যাওয়ার পরামর্শ নয়।'
      : 'সবুজ মাস = সেরা সময়। ঘেরা মাস = এখনকার মাস।'}</p>
  </section>

  <section class="section"><h2><span aria-hidden="true">💰</span> বাজেট</h2>
    <p class="budget num" style="font-size:24px">${budgetRangeLabel(spot)}<span id="usdNote"></span></p>
    <p class="num"><strong>হিসাবের ভিত্তি:</strong> ${esc(L.budgetBasisSentence(spot))}</p>
    <p>${esc(spot.est_budget_per_person_bdt || '')}</p>
    <p class="muted small">যাতায়াতের হিসাব ${basis.city
      ? esc(basis.city) + ' থেকে ধরা' : 'কোন শহর থেকে ধরা তা জানা নেই'}।
      ${dhaka ? 'ঢাকা থেকে হিসাব: জনপ্রতি ' + esc(dhaka) + '।'
        : (basis.city === 'ঢাকা' ? 'মূল হিসাবটাই ঢাকা থেকে ধরা।'
          : 'ঢাকা থেকে হিসাব এখনো যোগ হয়নি।')}</p>
    <p class="muted small">আনুমানিক — শেষ যাচাই: ${esc(verified)}।</p>
    ${closed
      ? `<p><button class="btn" disabled aria-disabled="true"><span aria-hidden="true">🏨</span> হোটেল দেখা যাচ্ছে না — জায়গাটা এখন বন্ধ</button></p>
         <p class="muted small">নিষেধাজ্ঞা উঠলে এখান থেকে হোটেল দেখা যাবে। এখন বুকিং দেবেন না।</p>`
      : `<p><a class="btn" target="_blank" rel="noopener" href="${esc(bookingUrl(spot))}"><span aria-hidden="true">🏨</span> Booking.com-এ হোটেল দেখুন</a></p>
         <p class="muted small">বাইরের সাইটে (Booking.com) খুলবে — ${spot.booking_nearby
           ? 'এই জায়গার কাছের শহর ' + esc(spot.booking_dest_bn || '') + '-এর হোটেল দেখাবে, '
           : esc(spot.booking_dest_bn || '') + '-এর হোটেল দেখাবে, '}
         উদাহরণ হিসেবে ১৪ দিন পরের তারিখে ২ রাত, ২ জন অতিথি বসানো আছে —
         তারিখ বদলে নিতে পারবেন, এটা খালি থাকার নিশ্চয়তা নয়।
         Booking.com-এ সব জায়গার হোটেল নাও থাকতে পারে।
         এটা affiliate লিংক নয়, আমরা কমিশন পাই না।</p>`}
  </section>

  <section class="section"><h2><span aria-hidden="true">ℹ️</span> দরকারি তথ্য</h2>
    <p><strong>খোলার সময়:</strong> ${hours ? esc(hours) : 'জানা নেই'}</p>
    <p><strong>প্রবেশ ফি:</strong> ${entryFee ? esc(entryFee) : 'জানা নেই — যাওয়ার আগে যাচাই করে নিন।'}</p>
    ${spot.boat_or_guide_fee ? `<p><strong>নৌকা/গাইড:</strong> ${esc(spot.boat_or_guide_fee)}</p>` : ''}
    <p><strong>জরুরি / নিরাপত্তা:</strong> ${emergency ? esc(emergency)
      : 'আলাদা জরুরি তথ্য জানা নেই' + (condition && !closed
        ? ' — উপরের “এখনকার অবস্থা ও নিরাপত্তা” দেখুন।' : '।')}</p>
    <p><strong>শেষ যাচাই:</strong> ${esc(verified)}</p>
  </section>

  <section class="section"><h2><span aria-hidden="true">🚌</span> কীভাবে যাবেন (চট্টগ্রাম থেকে)</h2><p>${esc(spot.how_to_go_from_chattogram || 'জানা নেই')}</p></section>
  <section class="section"><h2><span aria-hidden="true">🌤️</span> আবহাওয়া (সরাসরি)</h2><div id="weather"><p class="muted" role="status">আবহাওয়া আসছে…</p>
    <div class="skeleton skeleton-line" aria-hidden="true"></div>
    <div class="skeleton skeleton-line" aria-hidden="true"></div>
    <div class="skeleton skeleton-line" aria-hidden="true"></div></div>
    <p class="muted small"><span aria-hidden="true">📍</span> ${spot.coord_approx
      ? 'আনুমানিক অবস্থান (জেলা পর্যায়ে) — আবহাওয়া ও মানচিত্রের পিন আনুমানিক ধরে নিন।'
      : `অবস্থান যাচাই করা (${esc(spot.coord_source || 'Wikidata/OSM')})।`}</p>
    ${maps ? `<p class="map-actions"><a class="btn btn-small" target="_blank" rel="noopener" href="${esc(maps.osm)}">মানচিত্রে দেখুন (OpenStreetMap)</a>
      <a class="btn btn-small" target="_blank" rel="noopener" href="${esc(maps.google)}">Google Maps-এ দেখুন</a></p>
      <p class="muted small num">অবস্থান: ${bnNum(spot.lat)}, ${bnNum(spot.lng)}${spot.coord_approx ? ' (আনুমানিক)' : ''}</p>`
      : '<p class="muted small">মানচিত্রের অবস্থান জানা নেই।</p>'}
  </section>
  ${spot.stay_options ? `<section class="section"><h2><span aria-hidden="true">🛏️</span> কোথায় থাকবেন</h2><p>${esc(spot.stay_options)}</p></section>` : ''}
  ${spot.famous_food_nearby ? `<section class="section"><h2><span aria-hidden="true">🍛</span> কোথায় খাবেন / বিখ্যাত খাবার</h2><p>${esc(spot.famous_food_nearby)}</p></section>` : ''}
  ${(spot.sources || []).length ? `<section class="section"><h2>তথ্যের সূত্র</h2>
    <ul class="source-list">${spot.sources.map((u) =>
      `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(sourceName(u))}</a></li>`).join('')}</ul></section>` : ''}
  ${nearbySpots(spot, spots).length ? `<section class="section"><h2><span aria-hidden="true">🧭</span> আশেপাশের জায়গা (দূরত্ব অনুযায়ী)</h2>
    <ul class="nearby-list">${nearbySpots(spot, spots).map(({ spot: r, km, approx }) =>
      `<li><a href="#/spot/${esc(r.id)}">${esc(r.name_bn)}</a> <span class="muted small">(${esc(r.district_bn)} · ${approx ? 'আনুমানিক ' : ''}${bnNum(km < 10 ? km.toFixed(1) : String(Math.round(km)))} কিমি${L.isClosed(r) ? ' · ⛔ বন্ধ' : L.isCaution(r) ? ' · ⚠️ সতর্ক' : ''})</span></li>`).join('')}</ul>
    <p class="muted small">দূরত্ব সোজা রেখায় (রাস্তার দূরত্ব নয়)।</p></section>` : ''}

  ${closed
    ? `<button class="btn btn-big" disabled aria-disabled="true"><span aria-hidden="true">⛔</span> ট্রিপ বানানো যাচ্ছে না — জায়গাটা এখন বন্ধ</button>
       <p class="muted small" style="text-align:center">নিষেধাজ্ঞা উঠলে এই জায়গায় ট্রিপ বানানো যাবে। ততদিন অন্য খোলা জায়গা বেছে নিন।</p>`
    : `<button class="btn btn-primary btn-big" id="makeTrip"><span aria-hidden="true">🧳</span> এই জায়গায় ট্রিপ বানান</button>
       ${me ? '' : '<p class="muted small" style="text-align:center">লগইন না থাকলে আগে লগইন পাতায় নিয়ে যাব — লগইন হলেই এই জায়গার ট্রিপ বানাতে পারবেন।</p>'}`}`;
  loadGallery(spot, document.getElementById('gallery'));
  loadWeather(spot, document.getElementById('weather'));
  /* USD rate is only shown here, so it is only fetched here (not on home). */
  if (spot.budget_min_bdt != null) {
    loadUsdRate().then(() => {
      const el = document.getElementById('usdNote');
      if (el && usdRate)
        el.innerHTML = ` <span class="muted small">(≈ $${bnNum(Math.round(spot.budget_min_bdt / usdRate))}–$${bnNum(Math.round(spot.budget_max_bdt / usdRate))})</span>`;
    });
  }
  document.getElementById('shareSpot').addEventListener('click', async (e) => {
    /* Static page URL: it has its own title/photo preview when shared. */
    try {
      if (navigator.share) { await navigator.share({ title: spot.name_bn + ' | ছুটি প্ল্যান', url: shareUrl }); return; }
      throw new Error('no share');
    } catch (ex) {
      if (ex?.name === 'AbortError') return;
      const copied = await navigator.clipboard?.writeText(shareUrl)
        .then(() => true).catch(() => false);
      toast(copied ? 'লিংক কপি হয়েছে 🔗' : shareUrl);
    }
  });
  document.getElementById('makeTrip')?.addEventListener('click', () => {
    startTripFromSpot({ name: spot.name_bn, budgetMax: spot.budget_max_bdt });
  });
}

/* A trip prefill is only honoured briefly after it was created on a spot
   page; an old one must not hijack a later, unrelated login. */
function freshPrefill() {
  try {
    const raw = sessionStorage.getItem('prefillTrip');
    if (!raw) return null;
    const prefill = JSON.parse(raw);
    if (!prefill.at || Date.now() - prefill.at > 30 * 60e3) {
      sessionStorage.removeItem('prefillTrip');
      return null;
    }
    return prefill;
  } catch { sessionStorage.removeItem('prefillTrip'); return null; }
}

/* ---------- auth ---------- */
const CHAT_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/></svg>';
const TAB_ICONS = {
  budget: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15v3M12 10v8M17 6v12"/></svg>',
  expenses: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/></svg>',
  plan: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
};
const BELL_SVG = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
function renderAuthArea() {
  $auth.innerHTML = me
    ? `<a class="bell-btn hdr-chat-btn" href="#/chats" aria-label="চ্যাট দেখুন">
         ${CHAT_SVG}
         <span class="bell-badge" id="chatBadge" ${chatUnreadCount ? '' : 'hidden'}>${badgeLabel(chatUnreadCount)}</span></a>
       <a class="bell-btn" href="#/notifications" aria-label="খবর দেখুন">
         ${BELL_SVG}
         <span class="bell-badge" id="bellBadge" ${unreadCount ? '' : 'hidden'}>${badgeLabel(unreadCount)}</span></a>
       <a class="topnav-link auth-name" href="#/profile">${avatarHtml(me, 'avatar-sm')} ${esc(me.name.split(' ')[0])}</a>`
    : `<a class="btn btn-small" href="#/login"><svg class="nav-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg><span>লগইন</span></a>
       <a class="btn btn-small btn-primary auth-signup" href="#/signup"><svg class="nav-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg><span>অ্যাকাউন্ট খুলুন</span></a>`;
  /* Mobile menu mirrors login state: profile/logout reachable on mobile. */
  const show = (id, on) => {
    const el = document.getElementById(id);
    if (el) el.hidden = !on;
  };
  show('menuChats', Boolean(me));
  show('menuProfile', Boolean(me));
  show('menuLogout', Boolean(me));
  show('menuLogin', !me);
  show('menuSignup', !me);
  if (me) startUnreadPolling();
  else { /* logout: invalidate in-flight badge/chat/inbox work */
    unreadSeq++; inboxSeq++; clearInterval(unreadTimer);
    clearInterval(inboxTimer); inboxTimer = null;
    stopChatPolling(); chatCache.clear(); chatState = null;
    unreadCount = 0; chatUnreadCount = 0;
    updateBellBadge(); updateChatBadge(); }
}
function updateMenuBadge() {
  const badge = document.getElementById('menuBadge');
  if (!badge) return;
  const total = (Number(unreadCount) || 0) + (Number(chatUnreadCount) || 0);
  badge.textContent = badgeLabel(total);
  badge.hidden = !total;
  document.getElementById('menuBtn')?.setAttribute('aria-label',
    total ? `মেনু, ${bnNum(total)}টা না-পড়া` : 'মেনু');
}
function updateChatBadge() {
  for (const id of ['chatBadge', 'menuChatBadge']) {
    const badge = document.getElementById(id);
    if (badge) {
      badge.textContent = badgeLabel(chatUnreadCount);
      badge.hidden = !chatUnreadCount;
      badge.closest('a')?.setAttribute('aria-label', chatUnreadCount
        ? `চ্যাট দেখুন, ${bnNum(chatUnreadCount)}টা না-পড়া message` : 'চ্যাট দেখুন');
    }
  }
  updateMenuBadge();
}
function updateBellBadge() {
  const badge = document.getElementById('bellBadge');
  if (badge) {
    badge.textContent = badgeLabel(unreadCount);
    badge.hidden = !unreadCount;
    badge.closest('a')?.setAttribute('aria-label', unreadCount
      ? `খবর দেখুন, ${bnNum(unreadCount)}টা নতুন খবর` : 'খবর দেখুন');
  }
  updateMenuBadge();
}
/* Mobile menu: toggle, close on navigation/Esc/outside tap, logout. */
function wireMobileMenu() {
  const btn = document.getElementById('menuBtn');
  const menu = document.getElementById('mobileMenu');
  if (!btn || !menu || btn.dataset.wired) return;
  btn.dataset.wired = '1';
  const setOpen = (open) => {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(menu.hidden);
  });
  menu.addEventListener('click', () => setOpen(false));
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !menu.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) { setOpen(false); btn.focus(); }
  });
  document.getElementById('menuLogout')?.addEventListener('click', async () => {
    let logoutOk = true;
    try { await api('/auth/logout', { method: 'POST', body: {} }); }
    catch { logoutOk = false; }
    me = null; unreadCount = 0; chatUnreadCount = 0; clearInterval(unreadTimer);
    sessionStorage.removeItem('prefillTrip');
    renderAuthArea();
    toast(logoutOk ? 'লগআউট হয়েছে।'
      : 'লগআউট নিশ্চিত হয়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন।');
    location.hash = '#/';
  });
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
        aria-label="পাসওয়ার্ড দেখুন" aria-pressed="false">${EYE_SVG}</button>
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
      btn.setAttribute('aria-label', show ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন');
      btn.setAttribute('aria-pressed', String(show));
      input.focus();
    });
  });
}

/* Messages the API redirects back with after Google login (?msg=...). */
const AUTH_MSGS = {
  'google-setup': ['Google লগইন শীঘ্রই আসছে — সেটআপ এখনো বাকি। আপাতত ইমেইল + পাসওয়ার্ড দিয়ে লগইন করুন।', false],
  'google-link': ['এই ইমেইল দিয়ে আগেই পাসওয়ার্ড অ্যাকাউন্ট আছে। নিরাপত্তার জন্য আগে পাসওয়ার্ড দিয়ে লগইন করুন, তারপর প্রোফাইলের সেটিংস থেকে Google অ্যাকাউন্ট যুক্ত করুন।', false],
  'google-linked': ['Google অ্যাকাউন্ট যুক্ত হয়ে গেছে ✅ এরপর থেকে Google দিয়েই লগইন করতে পারবেন।', true],
  'google-cancelled': ['Google লগইন বাতিল হয়েছে। আবার চেষ্টা করতে পারেন।', false],
  'google-failed': ['Google লগইন হয়নি। আবার চেষ্টা করুন, অথবা ইমেইল + পাসওয়ার্ড দিয়ে লগইন করুন।', false],
  'google-email-unverified': ['আপনার Google ইমেইলটা যাচাই করা নয়, তাই Google দিয়ে লগইন করা যাচ্ছে না। ইমেইল + পাসওয়ার্ড দিয়ে লগইন করুন।', false],
  'google-mismatch': ['আপনি যে অ্যাকাউন্টে লগইন আছেন, Google-এর ইমেইল তার সঙ্গে মিলছে না। একই ইমেইলের Google অ্যাকাউন্ট বেছে নিন, অথবা আগে লগআউট করুন।', false],
  'google-conflict': ['এই Google অ্যাকাউন্ট অন্য একটি অ্যাকাউন্টের সঙ্গে আগেই যুক্ত করা আছে।', false],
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
  if (!authConfigPromise) {
    // A failed lookup is NOT cached as "setup বাকি" (Batch E).
    authConfigPromise = api('/auth/config').catch((e) => {
      authConfigPromise = null;
      throw e;
    });
  }
  return authConfigPromise;
}
const GOOGLE_G_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.3C3.3 21.3 7.3 24 12 24z"/><path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.7C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l3.9-2.9z"/><path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l3.9 2.9c.9-2.8 3.6-4.9 6.8-4.9z"/></svg>';
function googleButtonHtml(id, label = 'Google দিয়ে লগইন করুন') {
  return `<button type="button" class="btn btn-big google-btn" id="${id}">${GOOGLE_G_SVG} ${label}</button>`;
}
function wireGoogleButton(id, showMsg) {
  document.getElementById(id)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const cfg = await authConfig().catch(() => null);
      if (!cfg) {
        showMsg('ইন্টারনেট সংযোগে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
        btn.disabled = false;
        return;
      }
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

/* Logged-out tap on বন্ধুরা/ট্রিপ/খবর/প্রোফাইল: explain in Bangla why
   login is needed and return there after login — email AND Google
   (pendingPath survives the Google redirect; boot honours it). */
const LOGIN_BANNERS = {
  friends: 'বন্ধুদের সঙ্গে একসাথে ট্রিপের হিসাব রাখতে আগে লগইন করুন। '
    + 'অ্যাকাউন্ট সম্পূর্ণ ফ্রি — লগইন হলেই বন্ধুরা পাতায় নিয়ে যাব।',
  trips: 'নিজের ট্রিপের হিসাব দেখতে আগে লগইন করুন। অ্যাকাউন্ট ফ্রি — '
    + 'লগইন হলেই আমার ট্রিপ পাতায় নিয়ে যাব।',
  trip: 'এই ট্রিপটা দেখতে আগে লগইন করুন। লগইন হলেই এখানে ফিরে আসবেন।',
  notifications: 'খবর দেখতে আগে লগইন করুন। বন্ধুর অনুরোধ আর ট্রিপে '
    + 'ডাক এখানেই আসে। লগইন হলেই খবর পাতায় নিয়ে যাব।',
  profile: 'প্রোফাইল দেখতে আগে লগইন করুন। লগইন হলেই প্রোফাইলে নিয়ে যাব।',
  chats: 'ট্রিপের চ্যাট দেখতে আগে লগইন করুন। লগইন হলেই চ্যাটে নিয়ে যাব।',
};
function requireLogin(page, arg) {
  sessionStorage.setItem('pendingPath',
    '#/' + page + (arg ? '/' + arg : ''));
  sessionStorage.setItem('loginBanner', LOGIN_BANNERS[page] || LOGIN_BANNERS.trips);
  location.hash = '#/login';
}

function renderAuth(mode) {
  const isSignup = mode === 'signup';
  const msg = consumeAuthMsg();
  const banner = sessionStorage.getItem('loginBanner');
  $app.innerHTML = `<div class="auth-wrap"><section class="section">
    <h1 class="page-title" style="font-size:24px">${isSignup ? 'ছুটি প্ল্যান-এ অ্যাকাউন্ট খুলুন' : 'ছুটি প্ল্যান-এ লগইন করুন'}</h1>
    ${banner ? `<div class="notice" role="status">${esc(banner)}</div>` : ''}
    <p class="muted">অ্যাকাউন্ট থাকলে নিজের ট্রিপের হিসাব পাবেন — আপনার ট্রিপ শুধু আপনিই দেখবেন। অ্যাকাউন্ট ফ্রি।</p>
    <div id="authErr">${msg ? `<div class="${msg.ok ? 'notice' : 'error'}" role="${msg.ok ? 'status' : 'alert'}">${esc(msg.text)}</div>` : ''}</div>
    ${googleButtonHtml('googleBtn')}
    <div class="divider"><span>অথবা ইমেইল দিয়ে</span></div>
    <form id="authForm">
      ${isSignup ? '<div class="field"><label for="name">নাম</label><input id="name" type="text" required autocomplete="name"></div>' : ''}
      ${isSignup ? `<div class="field"><label for="username">আইডি নাম — ইচ্ছা হলে</label>
        <input id="username" type="text" autocomplete="username" placeholder="যেমন: shakil99"
          aria-describedby="usernameHint usernameErr">
        <p class="muted small" id="usernameHint">${USERNAME_HINT}</p>
        <p class="field-error" id="usernameErr" role="alert" hidden></p></div>` : ''}
      <div class="field"><label for="email">ইমেইল</label><input id="email" type="email" required autocomplete="email"></div>
      ${passwordField('password', 'পাসওয়ার্ড', isSignup ? 'new-password' : 'current-password',
        isSignup ? 'কমপক্ষে ৮ অক্ষর, শুধু সংখ্যা নয়।' : '', isSignup)}
      <button class="btn btn-primary btn-big" type="submit">${isSignup ? 'অ্যাকাউন্ট খুলুন' : 'লগইন'}</button>
    </form>
    ${isSignup ? '' : '<p style="text-align:center"><a href="#/forgot">পাসওয়ার্ড ভুলে গেছেন?</a></p>'}
    <p class="muted" style="text-align:center">${isSignup
      ? 'আগেই অ্যাকাউন্ট আছে? <a href="#/login">লগইন করুন</a>'
      : 'অ্যাকাউন্ট নেই? <a href="#/signup">অ্যাকাউন্ট খুলুন</a>'}</p>
  </section></div>`;
  wirePasswordToggles();
  const unInput = document.getElementById('username');
  if (unInput) {
    let t = null;
    const errEl = document.getElementById('usernameErr');
    const showUnError = (text) => {
      if (errEl) { errEl.textContent = text || ''; errEl.hidden = !text; }
      unInput.setAttribute('aria-invalid', text ? 'true' : 'false');
    };
    unInput.addEventListener('input', () => {
      clearTimeout(t);
      const value = unInput.value.trim().replace(/^@+/, '').toLowerCase();
      if (!value) { showUnError(''); return; }
      const localErr = usernameErrorBn(value);
      if (localErr) { showUnError(localErr); return; }
      showUnError('');
      t = setTimeout(async () => {
        try {
          const data = await api('/username/check?u=' + encodeURIComponent(value));
          if (document.getElementById('username') !== unInput) return;
          showUnError(data.available ? ''
            : (data.error || `❌ @${data.username} আইডি নাম আগেই কেউ নিয়েছে। অন্য একটা বাছুন।`));
          const hint = document.getElementById('usernameHint');
          if (hint && data.available)
            hint.textContent = `✅ @${data.username} আইডি নাম পাওয়া যাচ্ছে`;
        } catch { /* inline hint only; submit still validates */ }
      }, 400);
    });
  }
  wireGoogleButton('googleBtn', (text) => {
    document.getElementById('authErr').innerHTML = `<div class="error" role="alert">${esc(text)}</div>`;
  });
  document.getElementById('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('[type=submit]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    const body = { email: document.getElementById('email').value,
      password: document.getElementById('password').value };
    if (isSignup) {
      body.name = document.getElementById('name').value;
      const un = document.getElementById('username').value.trim();
      if (un) {
        const unErr = usernameErrorBn(un);
        if (unErr) {
          const errEl = document.getElementById('usernameErr');
          if (errEl) { errEl.textContent = unErr; errEl.hidden = false; }
          document.getElementById('username').setAttribute('aria-invalid', 'true');
          document.getElementById('username').focus();
          submitBtn.disabled = false;
          return;
        }
        body.username = un;
      }
    }
    try {
      const data = await api('/auth/' + mode, { method:'POST', body });
      me = data.user; renderAuthArea();
      sessionStorage.removeItem('loginBanner');
      toast(isSignup ? 'অ্যাকাউন্ট হয়ে গেছে 🎉' : 'স্বাগতম!');
      const pending = sessionStorage.getItem('pendingPath');
      if (pending && /^#\/[a-z]/.test(pending)) {
        sessionStorage.removeItem('pendingPath'); location.hash = pending;
      }
      else location.hash = freshPrefill() ? '#/trips/new' : '#/trips';
    } catch (ex) {
      document.getElementById('authErr').innerHTML = `<div class="error" role="alert">${esc(ex.message)}</div>`;
    } finally { if (submitBtn.isConnected) submitBtn.disabled = false; }
  });
}

function renderForgot() {
  $app.innerHTML = `<div class="auth-wrap"><section class="section">
    <h1 class="page-title" style="font-size:24px">পাসওয়ার্ড ভুলে গেছেন?</h1>
    <p class="muted">আপনার অ্যাকাউন্টের ইমেইল দিন — পাসওয়ার্ড বদলানোর লিংক পাঠানো হবে।</p>
    <div id="authErr"></div>
    <form id="forgotForm">
      <div class="field"><label for="email">ইমেইল</label>
        <input id="email" type="email" required autocomplete="email"></div>
      <button class="btn btn-primary btn-big" type="submit">লিংক পাঠান</button>
    </form>
    <p class="muted" style="text-align:center"><a href="#/login">লগইন পাতায় ফিরুন</a></p>
  </section></div>`;
  const show = (text, ok) => {
    document.getElementById('authErr').innerHTML =
      `<div class="${ok ? 'notice' : 'error'}" role="${ok ? 'status' : 'alert'}">${esc(text)}</div>`;
  };
  authConfig().then((cfg) => {
    if (!cfg.email_reset_configured && document.getElementById('forgotForm'))
      show('দুঃখিত, ইমেইল দিয়ে পাসওয়ার্ড বদলানোর ব্যবস্থা এখনো চালু হয়নি (সেটআপ বাকি)। '
        + 'Google দিয়ে লগইন করা থাকলে সেভাবেই ঢুকুন।', false);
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
      show(data.message || 'লিংক পাঠানো হয়েছে।', true);
    } catch (ex) { show(ex.message, false); }
    finally { if (btn.isConnected) btn.disabled = false; }
  });
}

function renderReset(token) {
  if (!token) {
    $app.innerHTML = `<div class="auth-wrap"><section class="section">
      <h1 class="page-title" style="font-size:24px">নতুন পাসওয়ার্ড দিন</h1>
      <div class="error" role="alert">লিংকটা ঠিকমতো আসেনি। ইমেইলের লিংকটা আবার খুলুন, অথবা নতুন লিংক চান।</div>
      <p style="text-align:center"><a href="#/forgot">নতুন লিংক চাই</a></p>
    </section></div>`;
    return;
  }
  $app.innerHTML = `<div class="auth-wrap"><section class="section">
    <h1 class="page-title" style="font-size:24px">নতুন পাসওয়ার্ড দিন</h1>
    <div id="authErr"></div>
    <form id="resetForm">
      ${passwordField('password', 'নতুন পাসওয়ার্ড', 'new-password',
        'কমপক্ষে ৮ অক্ষর, শুধু সংখ্যা নয়।', true)}
      <button class="btn btn-primary btn-big" type="submit">পাসওয়ার্ড বদলান</button>
    </form>
    <p class="muted" style="text-align:center"><a href="#/login">লগইন পাতায় ফিরুন</a></p>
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
      toast(data.message || 'পাসওয়ার্ড বদলে গেছে।');
      location.hash = '#/login';
    } catch (ex) {
      document.getElementById('authErr').innerHTML = `<div class="error" role="alert">${esc(ex.message)}</div>`;
      if (btn.isConnected) btn.disabled = false;
    }
  });
}

/* Loading placeholder with honest text (not bare 'আসছে…'). */
const skeletonHtml = (label) => `<p class="muted" role="status">${esc(label)}</p>
  <div class="skeleton skeleton-line" aria-hidden="true"></div>
  <div class="skeleton skeleton-line" aria-hidden="true"></div>
  <div class="skeleton skeleton-line" aria-hidden="true"></div>`;

/* ---------- trips ---------- */
function tripStatus(t) {
  const today = todayISO();
  if (t.return_date && today > t.return_date) return '<span class="badge">শেষ</span>';
  if (t.start_date && today >= t.start_date) return '<span class="badge now">চলছে</span>';
  return '<span class="badge season">আসছে</span>';
}

/* Days until start (Asia/Dhaka today), or null when undated/past. */
function tripCountdown(t) {
  const today = todayISO();
  if (t.return_date && today > t.return_date) return null;
  if (t.start_date && today >= t.start_date) return 'চলছে';
  if (!t.start_date) return null;
  const days = Math.round(
    (new Date(t.start_date + 'T00:00') - new Date(today + 'T00:00')) / 864e5);
  return days > 0 ? `আর ${bnNum(days)} দিন` : 'চলছে';
}
const tripFinished = (t) => Boolean(t.return_date && todayISO() > t.return_date);
/* Overlapping member avatars (max 4 + "+N"); solo trips show nothing. */
function avatarStackHtml(members, total) {
  const list = (members || []).filter(Boolean);
  if (list.length <= 1 && !(total > 1)) return '';
  if (!list.length)
    return `<span class="role-chip">${bnNum(total)} জন</span>`;
  const shown = list.slice(0, 4);
  const extra = Math.max(0, (total || list.length) - shown.length);
  return `<span class="avatar-stack" aria-label="${bnNum(total || list.length)} জন সদস্য">${
    shown.map((m) => `<span title="${esc(m.name)}">${avatarHtml(m, 'avatar-sm')}</span>`).join('')
  }${extra ? `<span class="avatar avatar-sm avatar-more">+${bnNum(extra)}</span>` : ''}</span>`;
}
function tripCardHtml(t, hero = false) {
  const remaining = (t.budget || 0) - (t.spent || 0);
  const pct = t.budget ? Math.min(100, Math.round((t.spent || 0) / t.budget * 100)) : 0;
  const barClass = remaining < 0 ? 'over' : pct >= 80 ? 'warn' : '';
  const countdown = tripCountdown(t);
  const dates = [t.destination,
    t.start_date ? bnDate(t.start_date) + (t.return_date ? ' → ' + bnDate(t.return_date) : '') : '']
    .filter(Boolean).join(' · ');
  return `<a class="card trip-card ${hero ? 'trip-hero' : ''} ${tripFinished(t) ? 'trip-done' : ''}"
    data-trip="${esc(t.id)}" href="#/trip/${esc(t.id)}"><div class="spot-body">
    <div class="trip-card-head"><h3>${esc(t.name)}</h3>
      ${countdown ? `<span class="badge ${countdown === 'চলছে' ? 'now' : 'season'} countdown-chip">${countdown}</span>`
        : tripFinished(t) ? '<span class="badge">শেষ</span>' : ''}</div>
    ${dates ? `<div class="spot-sub">${esc(dates)}</div>` : ''}
    ${t.budget || t.spent ? `<div class="trip-budget-line">
      <div class="progress ${barClass}" aria-hidden="true"><div style="width:${pct}%"></div></div>
      ${remaining < 0
        ? `<span class="over-budget num">বাজেটের বেশি ${taka(-remaining)}</span>`
        : `<span class="num">বাকি <strong>${taka(remaining)}</strong></span>`}
      ${hero ? `<span class="muted small num">বাজেট ${taka(t.budget)} · খরচ ${taka(t.spent)}</span>` : ''}
    </div>` : '<div class="muted small">বাজেট বসানো হয়নি</div>'}
    <div class="trip-card-foot">
      ${avatarStackHtml(t.members, t.member_count)}
      ${t.my_role === 'member'
        ? `<span class="role-chip">বন্ধুর ট্রিপ — মালিক: ${esc(t.owner_name || 'বন্ধু')}</span>` : ''}
      ${t.last_message ? `<span class="trip-last-msg" dir="auto">${esc(t.last_message)}</span>` : ''}
      ${t.chat_unread ? `<span class="chat-badge num" aria-label="${bnNum(t.chat_unread)}টা না-পড়া message">${badgeLabel(t.chat_unread)}</span>` : ''}
    </div>
  </div></a>`;
}

async function renderTrips() {
  if (!me) { location.hash = '#/login'; return; }
  const nav = navSeq;
  $app.innerHTML = `<h1 class="page-title">আমার ট্রিপ</h1>` + skeletonHtml('আপনার ট্রিপ আসছে…');
  let trips;
  try { ({ trips } = await api('/trips')); }
  catch (ex) {
    if (nav === navSeq)
      errorPage('আপনার ট্রিপ আসেনি — ' + ex.message + ' ইন্টারনেট সংযোগ দেখুন।', renderTrips);
    return;
  }
  if (nav !== navSeq) return;
  /* Upcoming first (ongoing, then nearest start; undated last),
     finished trips muted below. Promo cards sit under the trips. */
  const upcoming = trips.filter((t) => !tripFinished(t)).sort((a, b) => {
    const rank = (t) => tripCountdown(t) === 'চলছে' ? 0 : t.start_date ? 1 : 2;
    return rank(a) - rank(b)
      || String(a.start_date || '9999').localeCompare(String(b.start_date || '9999'));
  });
  const finished = trips.filter(tripFinished)
    .sort((a, b) => String(b.return_date).localeCompare(String(a.return_date)));
  $app.innerHTML = `
    <div class="page-head"><h1 class="page-title">আমার ট্রিপ</h1>
      <a class="btn btn-primary" href="#/trips/new"><span aria-hidden="true">➕</span> নতুন ট্রিপ</a></div>
    <div id="accountMsg"></div>
    ${trips.length ? `
      ${upcoming.length ? `<h2 class="list-head">চলমান ও আসন্ন</h2>
        ${tripCardHtml(upcoming[0], true)}
        ${upcoming.length > 1 ? `<div class="trip-list">${upcoming.slice(1).map((t) => tripCardHtml(t)).join('')}</div>` : ''}` : ''}
      ${finished.length ? `<h2 class="list-head muted-head">শেষ হয়ে গেছে</h2>
        <div class="trip-list">${finished.map((t) => tripCardHtml(t)).join('')}</div>` : ''}`
      : `<div class="empty empty-state"><div class="empty-icon" aria-hidden="true">🧳</div>
          <h2>এখনো কোনো ট্রিপ নেই</h2>
          <p>প্রথম ট্রিপ বানিয়ে বাজেট আর খরচের হিসাব রাখুন।</p>
          <a class="btn btn-primary" href="#/trips/new"><span aria-hidden="true">➕</span> নতুন ট্রিপ বানান</a></div>`}
    <div class="promo-below">
      ${onboardingCardHtml()}
      ${me.username ? '' : usernameCardHtml('trips')}
    </div>`;
  wireOnboardingCard();
  wireUsernameCard(renderTrips);
  const msg = consumeAuthMsg();
  if (msg) {
    document.getElementById('accountMsg').innerHTML =
      `<div class="${msg.ok ? 'notice' : 'error'}" role="${msg.ok ? 'status' : 'alert'}">${esc(msg.text)}</div>`;
  }
}

function renderNewTrip() {
  if (!me) { location.hash = '#/login'; return; }
  const prefill = freshPrefill() || {};
  sessionStorage.removeItem('prefillTrip');
  $app.innerHTML = `<div class="auth-wrap intake-wrap"><section class="section">
    <p><a class="back-link" href="#/trips">← আমার ট্রিপ</a></p>
    <h1 class="page-title intake-title">নতুন ট্রিপ</h1><div id="formErr"></div>
    <form id="tripForm">
      <div class="field"><label for="tName">ট্রিপের নাম</label>
        <input id="tName" type="text" required value="${esc(prefill.name || '')}" placeholder="যেমন: বন্ধুদের সেন্টমার্টিন ট্রিপ"></div>
      <div class="field"><label for="tDest">কোথায় যাবেন</label>
        <input id="tDest" type="text" value="${esc(prefill.destination || '')}" placeholder="জায়গার নাম"></div>
      <div class="date-pair">
        <div class="field"><label for="tStart">যাওয়ার তারিখ</label><input id="tStart" type="date"></div>
        <div class="field"><label for="tReturn">ফেরার তারিখ</label>
          <input id="tReturn" type="date" aria-describedby="tReturnErr">
          <p class="field-error" id="tReturnErr" role="alert" hidden></p></div>
      </div>
      <div class="field"><label for="tBudget">মোট বাজেট (টাকা)</label>
        <input id="tBudget" type="number" min="0" inputmode="numeric" value="${esc(prefill.budget || '')}" placeholder="যেমন: 30000"></div>
      <div class="field"><label for="tPeople">হিসাবের জন্য নাম (এরা অ্যাপে ঢুকতে পারবে না)</label>
        <input id="tPeople" type="text" placeholder="যেমন: Shakil, Rakib, Jalil">
        <p class="muted small">শুধু খরচ ভাগের জন্য, কমা দিয়ে আলাদা করুন। বন্ধুকে অ্যাপে
        যোগ দিতে ট্রিপ বানানোর পর ‘সদস্য’ ট্যাব থেকে ডাকুন।</p></div>
      <button class="btn btn-primary btn-big" type="submit">ট্রিপ তৈরি করুন</button>
    </form></section></div>`;
  const dateError = () => {
    const start = document.getElementById('tStart').value;
    const ret = document.getElementById('tReturn');
    const errEl = document.getElementById('tReturnErr');
    const bad = Boolean(start && ret.value && ret.value < start);
    errEl.textContent = bad ? 'ফেরার তারিখ যাওয়ার তারিখের আগে হতে পারে না।' : '';
    errEl.hidden = !bad;
    ret.setAttribute('aria-invalid', bad ? 'true' : 'false');
    return bad;
  };
  document.getElementById('tStart').addEventListener('change', dateError);
  document.getElementById('tReturn').addEventListener('change', dateError);
  document.getElementById('tripForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (dateError()) { document.getElementById('tReturn').focus(); return; }
    const submitBtn = e.target.querySelector('[type=submit]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true;
    try {
      const { trip } = await api('/trips', { method:'POST',
        idempotencyKey: idemKeyFor(e.target), body: {
        name: document.getElementById('tName').value,
        destination: document.getElementById('tDest').value,
        start_date: document.getElementById('tStart').value || null,
        return_date: document.getElementById('tReturn').value || null,
        budget: Number(document.getElementById('tBudget').value) || 0,
        people: document.getElementById('tPeople').value.split(',').map((s) => s.trim()).filter(Boolean),
      }});
      clearIdemKey(e.target);
      toast('ট্রিপ তৈরি হয়েছে 🎉');
      location.hash = '#/trip/' + trip.id;
    } catch (ex) {
      document.getElementById('formErr').innerHTML = `<div class="error" role="alert">${esc(ex.message)}</div>`;
    } finally { if (submitBtn.isConnected) submitBtn.disabled = false; }
  });
}

/* ---------- one trip ---------- */
let tripData = null, tripTab = 'budget', currentTripId = null;

async function renderTrip(id, tab) {
  if (!me) { location.hash = '#/login'; return; }
  const nav = navSeq;
  /* Different trip -> summary tab; same-trip re-render keeps the tab.
     A ?tab= deep link (e.g. message খবর) wins when valid. */
  if (String(id) !== String(currentTripId)) { tripTab = 'budget'; currentTripId = id; }
  if (tab === 'chat') { location.hash = '#/chats/' + id; return; } /* old deep link → header chat */
  if (['budget', 'expenses', 'plan', 'more'].includes(tab)) tripTab = tab;
  if (!tripData || String(tripData.trip.id) !== String(id))
    $app.innerHTML = skeletonHtml('ট্রিপের তথ্য আসছে…');
  let data;
  try { data = await api('/trips/' + id); }
  catch (ex) {
    if (nav !== navSeq) return; /* a newer page already won */
    document.body.classList.remove('chat-open', 'chat-fullscreen');
    errorPage('ট্রিপের তথ্য আসেনি — ' + ex.message, () => renderTrip(id));
    $app.insertAdjacentHTML('beforeend', '<p><a class="back-link" href="#/trips">← আমার ট্রিপ</a></p>');
    return;
  }
  if (nav !== navSeq) return;
  tripData = data;
  drawTrip();
}

const isTripOwner = () => tripData?.trip?.my_role === 'owner';
function tripMath() {
  const spent = tripData.expenses.reduce((s, e) => s + e.amount, 0);
  const budget = tripData.trip.budget || 0;
  const people = tripData.people;   // [{id, name}] — keyed by id, not name
  return { spent, budget, remaining: budget - spent, people,
    perPerson: people.length ? Math.round(spent / people.length) : 0 };
}

function drawTrip() {
  stopChatPolling();
  document.body.classList.remove('chat-fullscreen');
  document.body.classList.remove('chat-open');
  const t = tripData.trip, m = tripMath();
  const pct = m.budget ? Math.min(100, Math.round(m.spent / m.budget * 100)) : 0;
  const barClass = m.remaining < 0 ? 'over' : pct >= 80 ? 'warn' : '';
  let daily = '';
  if (t.return_date) {
    const daysLeft = Math.ceil((new Date(t.return_date) - new Date(todayISO())) / 864e5) + 1;
    if (daysLeft > 0 && m.remaining > 0)
      daily = `<p class="muted">দিনে আর খরচ করা যাবে প্রায় <strong class="num">${taka(Math.floor(m.remaining / daysLeft))}</strong> (${bnNum(daysLeft)} দিন বাকি)</p>`;
  }
  /* Tab values are stable hooks; only labels/order changed (redesign). */
  const tabs = [['budget','সারাংশ'],['expenses','খরচ'],['plan','প্ল্যান'],['more','সদস্য']]; /* chat lives in header */
  const members = tripData.members || [];
  const destDates = [t.destination,
    t.start_date ? bnDate(t.start_date) + (t.return_date ? ' → ' + bnDate(t.return_date) : '') : '']
    .filter(Boolean).join(' · ');
  $app.innerHTML = `
  <p><a class="back-link" href="#/trips">← আমার ট্রিপ</a></p>
  <div class="trip-head">
    <div class="grow"><h1 class="trip-title">${esc(t.name)}</h1>
    ${destDates ? `<p class="muted trip-sub">${esc(destDates)}</p>` : ''}</div>
    ${members.length > 1 ? `<button type="button" class="avatar-stack-btn" id="membersJump"
      aria-label="সদস্য দেখুন — ${bnNum(members.length)} জন">${avatarStackHtml(members, members.length)}</button>` : ''}
  </div>
  <div id="tabBody" role="tabpanel" aria-label="${esc(tabs.find(([k]) => k === tripTab)[1])}"></div>
  <nav class="tabs" role="tablist" aria-label="ট্রিপের অংশ">${tabs.map(([k, label]) =>
    `<button class="tab ${tripTab === k ? 'on' : ''}" role="tab" data-tab="${k}"
      aria-selected="${tripTab === k}" aria-pressed="${tripTab === k}"
      aria-label="${label}" title="${label}">${TAB_ICONS[k]}</button>`).join('')}</nav>`;
  const goTab = (tab, focusTab = true) => {
    tripTab = tab;
    const y = window.scrollY;
    drawTrip(); window.scrollTo(0, y);
    if (focusTab) document.querySelector(`[data-tab="${tripTab}"]`)?.focus({ preventScroll: true });
  };
  document.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => goTab(b.dataset.tab)));
  document.getElementById('membersJump')?.addEventListener('click', () => goTab('more'));
  /* Invite jump (summary solo row / chat solo hint) → সদস্য tab. */
  const body = document.getElementById('tabBody');
  if (tripTab === 'budget') drawBudgetTab(body, m, pct, barClass, daily);
  else if (tripTab === 'plan') drawPlanTab(body);
  else if (tripTab === 'expenses') drawExpensesTab(body, m);
  else drawMoreTab(body);
  document.getElementById('inviteJump')?.addEventListener('click', () => {
    goTab('more', false);
    const section = document.getElementById('membersSection');
    section?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
    section?.querySelector('h2')?.setAttribute('tabindex', '-1');
    section?.querySelector('h2')?.focus({ preventScroll: true });
  });
  document.getElementById('jumpSettle')?.addEventListener('click', () => {
    goTab('budget', false);
    const section = document.getElementById('settleSection');
    section?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
    section?.querySelector('h2')?.setAttribute('tabindex', '-1');
    section?.querySelector('h2')?.focus({ preventScroll: true });
  });
}

/* Duplicate names are allowed (people are keyed by id); show a number
   suffix only when two people share a name, so rows stay tellable apart. */
function displayName(person) {
  const same = tripData.people.filter((p) => p.name === person.name);
  const base = same.length < 2 ? person.name
    : `${person.name} (${bnNum(same.findIndex((p) => String(p.id) === String(person.id)) + 1)})`;
  return person.left_at ? `${base} (ছেড়ে গেছে)` : base;
}
const nameOf = (id, fallback) => {
  const p = tripData.people.find((x) => String(x.id) === String(id));
  return p ? displayName(p) : fallback;
};


/* ---------- trip group chat (phone-first, minimal) ----------
   Plain bubbles, composer in normal flex flow (keyboard lift pads
   the whole composer area), polling via /messages/sync so edits,
   deletes and read ticks update live. Every async op captures its
   own state object + tripId and rechecks before touching the DOM,
   so a slow request can never contaminate another trip/page. */
let chatState = null;
const chatCache = new Map(); /* tripId -> state (cached on re-entry) */
function stopChatPolling() {
  const st = chatState;
  if (!st) return;
  st.active = false;
  if (st.timer) { clearInterval(st.timer); st.timer = null; }
  if (st.vvHandler && window.visualViewport) {
    window.visualViewport.removeEventListener('resize', st.vvHandler);
    window.visualViewport.removeEventListener('scroll', st.vvHandler);
    st.vvHandler = null;
  }
}
/* All chat times in Asia/Dhaka, whatever the device timezone is. */
const chatValidMs = (ms) => Number.isFinite(Number(ms)) && Number(ms) > 0;
const chatClock = (ms) => chatValidMs(ms) ? new Date(Number(ms))
  .toLocaleTimeString('bn-BD', { timeZone: 'Asia/Dhaka',
    hour: 'numeric', minute: '2-digit' }) : '';
const dhakaDay = (ms) => chatValidMs(ms) ? new Date(Number(ms))
  .toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }) : null;
function chatDayLabel(day) {
  if (!day) return '';
  if (day === dhakaDay(Date.now())) return 'আজ';
  if (day === dhakaDay(Date.now() - 864e5)) return 'গতকাল';
  return bnDate(day);
}
function drawChatTab(body, opts = {}) {
  const tripId = tripData.trip.id;
  const members = tripData.members || [];
  const memberCount = members.length;
  let st = chatCache.get(String(tripId));
  if (!st) {
    st = { tripId, messages: [], hasMore: false, loaded: false,
      loading: false, loadError: null, timer: null, active: false,
      editingId: null, sending: false, polling: false, draft: '',
      savedDraft: '', pendingClient: null, dividerBeforeId: null,
      lastMarkedId: null, markInFlight: false, signature: '',
      vvHandler: null, unreadAtOpen: tripData.chat_unread || 0 };
    chatCache.set(String(tripId), st);
  }
  /* Edit state never survives a redraw (a fresh message must not
     PATCH an old one); the unsent draft does survive. */
  st.editingId = null;
  st.unreadAtOpen = tripData.chat_unread || 0;
  if (chatState && chatState !== st) stopChatPolling();
  chatState = st;
  body.innerHTML = `
  <section class="chat-wrap" aria-label="ট্রিপের চ্যাট">
    ${memberCount <= 1 ? `<div class="invite-row chat-solo">
      <span>বন্ধু যোগ করলে এখানে কথা হবে।</span>
      ${isTripOwner() ? '<button type="button" class="btn btn-small btn-primary" id="inviteJump">বন্ধুকে যোগ করুন</button>' : ''}
    </div>` : ''}
    <div class="chat-list" id="chatList" role="log" aria-live="off"
      aria-label="message-এর তালিকা"></div>
    <p class="sr-only" id="chatLive" aria-live="polite"></p>
    <div class="chat-composer-area" id="chatComposerArea">
      <button type="button" class="btn btn-small chat-new-btn" id="chatNewBtn" hidden>↓ নতুন message</button>
      <div class="chat-edit-bar" id="chatEditBar" hidden>
        <span class="grow" id="chatHint">message বদলাচ্ছেন</span>
        <button type="button" class="btn btn-small" id="chatEditCancel">বাতিল করুন</button>
      </div>
      <p class="chat-send-err" id="chatSendErr" role="alert" hidden></p>
      <form class="chat-form" id="chatForm">
        <label class="sr-only" for="chatInput">message লিখুন</label>
        <textarea id="chatInput" rows="1" maxlength="2000" enterkeyhint="send"
          placeholder="message লিখুন…" autocomplete="off" dir="auto"
          ${st.loaded ? '' : 'disabled'}>${esc(st.draft)}</textarea>
        <button type="submit" class="chat-send" id="chatSendBtn"
          aria-label="message পাঠান" ${st.loaded ? '' : 'disabled'}>➤</button>
      </form>
    </div>
  </section>`;
  const wrap = body.querySelector('.chat-wrap');
  const list = document.getElementById('chatList');
  const input = document.getElementById('chatInput');
  const form = document.getElementById('chatForm');
  const sendBtn = document.getElementById('chatSendBtn');
  const newBtn = document.getElementById('chatNewBtn');
  const editBar = document.getElementById('chatEditBar');
  const sendErr = document.getElementById('chatSendErr');
  const live = document.getElementById('chatLive');
  const isCurrent = () => chatState === st && st.active && list.isConnected;
  document.getElementById('inviteJump')?.addEventListener('click', () => {
    if (opts.onInvite) opts.onInvite();
    else location.hash = `#/trip/${tripId}?tab=more`;
  });
  const nearBottom = () =>
    list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  const scrollBottom = () => { list.scrollTop = list.scrollHeight; };
  const autoResize = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(120, Math.max(46, input.scrollHeight)) + 'px';
  };
  autoResize();
  /* Keyboard: pad the whole wrap (list shrinks, composer + hint +
     new-message button all lift together). Pinch-zoom (scale > 1)
     is not a keyboard. No forced scroll: only follow if the user
     was already at the bottom. */
  const liftForKeyboard = () => {
    const vv = window.visualViewport;
    if (!vv || !wrap.isConnected) return;
    const wasBottom = nearBottom();
    let kb = 0;
    if (document.activeElement === input && (vv.scale || 1) <= 1.01)
      kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    if (kb <= 60) kb = 0;
    wrap.style.paddingBottom = kb ? kb + 'px' : '';
    if (kb && wasBottom) scrollBottom();
  };
  if (st.vvHandler && window.visualViewport) {
    window.visualViewport.removeEventListener('resize', st.vvHandler);
    window.visualViewport.removeEventListener('scroll', st.vvHandler);
  }
  st.vvHandler = liftForKeyboard;
  window.visualViewport?.addEventListener('resize', liftForKeyboard);
  window.visualViewport?.addEventListener('scroll', liftForKeyboard);
  input.addEventListener('focus', () => setTimeout(liftForKeyboard, 60));
  input.addEventListener('blur', () => setTimeout(liftForKeyboard, 60));

  function ticksHtml(m) {
    if (!m.mine || m.deleted) return '';
    const read = Number(m.read_count) || 0;
    const others = Math.max(0, memberCount - 1);
    const label = !read ? 'পাঠানো হয়েছে'
      : others && read >= others ? 'সবাই পড়েছেন'
      : `${bnNum(read)} জন পড়েছেন`;
    const partial = read && others && read < others;
    return `<span class="chat-ticks ${read ? 'read' : ''}" title="${esc(label)}"
      aria-label="${esc(label)}">${read ? '✓✓' : '✓'}${partial ? `<span class="chat-read-n">${bnNum(read)}</span>` : ''}</span>`;
  }
  function bubbleHtml(m, grouped) {
    const who = { name: m.sender_name, avatar_url: m.avatar_url };
    const canEdit = m.mine && !m.deleted && chatValidMs(m.created_at)
      && Date.now() - Number(m.created_at) < 15 * 60e3;
    const menu = m.mine && !m.deleted ? `<details class="chat-menu">
        <summary aria-label="নিজের message-এর অপশন">⋯</summary>
        <div class="chat-menu-items">
          ${canEdit ? `<button type="button" class="chat-act" data-edit="${esc(m.id)}">বদলান</button>` : ''}
          <button type="button" class="chat-act chat-act-del" data-del="${esc(m.id)}">মুছুন</button>
        </div></details>` : '';
    return `<div class="chat-row ${m.mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}" data-msg="${esc(m.id)}">
      ${m.mine ? menu : (grouped ? '<span class="avatar avatar-sm avatar-gap" aria-hidden="true"></span>'
        : avatarHtml(who, 'avatar-sm'))}
      <div class="chat-bubble ${m.deleted ? 'deleted' : ''}">
        ${m.mine || grouped ? '' : `<div class="chat-name">${esc(m.sender_name)}${m.sender_left ? ' <span class="muted">(ছেড়ে গেছে)</span>' : ''}</div>`}
        <div class="chat-text" dir="auto">${m.deleted ? 'এই message-টা মোছা হয়েছে' : chatLinkifyHtml(m.body)}</div>
        <div class="chat-meta num">${esc(chatClock(m.created_at))}${m.edited_at && !m.deleted ? ' · বদলানো' : ''} ${ticksHtml(m)}</div>
      </div></div>`;
  }
  function messagesSignature() {
    return st.hasMore + '|' + st.dividerBeforeId + '|' + memberCount + '|'
      + st.messages.map((m) => [m.id, m.body, m.deleted, m.edited_at,
        m.read_count].join(':')).join('|');
  }
  function renderMessages(mode) {
    if (!list.isConnected) return;
    const sig = messagesSignature();
    if (mode === 'keep' && sig === st.signature
        && list.children.length) return; /* nothing changed: keep DOM,
        selection and focus exactly as they are */
    st.signature = sig;
    const wasBottom = nearBottom();
    const prevH = list.scrollHeight, prevTop = list.scrollTop;
    let groupRun = 0;
    list.innerHTML = (st.hasMore
      ? '<p class="chat-older"><button type="button" class="btn btn-small" id="chatOlder">↑ আগের কথা দেখুন</button></p>' : '')
      + (st.messages.length
        ? st.messages.map((m, i) => {
            const prevMsg = i ? st.messages[i - 1] : null;
            const day = dhakaDay(m.created_at);
            const prevDay = prevMsg ? dhakaDay(prevMsg.created_at) : null;
            let out = '';
            if (day && day !== prevDay)
              out += `<div class="chat-date-sep"><span>${esc(chatDayLabel(day))}</span></div>`;
            if (st.dividerBeforeId && String(m.id) === String(st.dividerBeforeId))
              out += '<div class="chat-unread-sep"><span>না-পড়া message</span></div>';
            let grouped = Boolean(prevMsg) && day && day === prevDay
              && prevMsg.sender_id === m.sender_id
              && chatValidMs(m.created_at) && chatValidMs(prevMsg.created_at)
              && Number(m.created_at) - Number(prevMsg.created_at) < 5 * 60e3
              && groupRun < 9; /* break long runs: name/avatar again */
            groupRun = grouped ? groupRun + 1 : 0;
            if (day !== prevDay) { grouped = false; groupRun = 0; }
            return out + bubbleHtml(m, grouped);
          }).join('')
        : '<p class="chat-empty">এখনো কোনো কথা হয়নি। প্রথম message-টা লিখুন।</p>');
    document.getElementById('chatOlder')?.addEventListener('click', loadOlder);
    list.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => startEdit(b.dataset.edit)));
    list.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', () => deleteMessage(b.dataset.del, b)));
    if (mode === 'older') list.scrollTop = list.scrollHeight - prevH + prevTop;
    else if (mode === 'bottom' || wasBottom) { scrollBottom(); newBtn.hidden = true; }
    else if (mode === 'divider') {
      const sep = list.querySelector('.chat-unread-sep');
      if (sep) { list.scrollTop = Math.max(0, sep.offsetTop - 8); newBtn.hidden = nearBottom(); }
      else { scrollBottom(); newBtn.hidden = true; }
    } else if (mode === 'keep') list.scrollTop = prevTop;
  }
  function mergeMessages(incoming) {
    const byId = new Map(st.messages.map((m) => [String(m.id), m]));
    let changed = false;
    for (const m of incoming || []) {
      if (!m || m.id == null) continue;
      const old = byId.get(String(m.id));
      if (!old || JSON.stringify(old) !== JSON.stringify(m)) changed = true;
      byId.set(String(m.id), m);
    }
    st.messages = [...byId.values()].sort((a, b) =>
      (Number(a.created_at) || 0) - (Number(b.created_at) || 0)
      || String(a.id).localeCompare(String(b.id)));
    return changed;
  }
  function setTabBadge(n) {
    if (tripData && String(tripData.trip.id) === String(tripId)) tripData.chat_unread = n;
  }
  async function markRead() {
    /* Only when loaded, visible and actually at the bottom. */
    if (!st.loaded || !isCurrent() || document.hidden || !nearBottom()
        || st.markInFlight) return;
    const latest = st.messages[st.messages.length - 1];
    const latestId = latest ? String(latest.id) : '';
    if (latestId && st.lastMarkedId === latestId
        && !(tripData?.chat_unread)) return;
    const prevTripUnread = (tripData
      && String(tripData.trip.id) === String(tripId))
      ? (tripData.chat_unread || 0) : 0;
    const prevGlobal = chatUnreadCount;
    st.markInFlight = true;
    setTabBadge(0);
    if (prevTripUnread) {
      chatUnreadCount = Math.max(0, chatUnreadCount - prevTripUnread);
      updateChatBadge();
    }
    try {
      await api(`/trips/${tripId}/messages/read`, { method: 'POST', body: {} });
      st.lastMarkedId = latestId;
      st.unreadAtOpen = 0;
      refreshUnread();
    } catch {
      /* Roll the optimistic badges back; next bottom-scroll retries. */
      setTabBadge(prevTripUnread);
      chatUnreadCount = prevGlobal; updateChatBadge();
    } finally { st.markInFlight = false; }
  }
  async function loadOlder() {
    const first = st.messages[0];
    if (!first || st.loadingOlder) return;
    st.loadingOlder = true;
    const btn = document.getElementById('chatOlder');
    if (btn) { btn.disabled = true; btn.textContent = 'আগের কথা আসছে…'; }
    try {
      const data = await api(`/trips/${tripId}/messages?before=${encodeURIComponent(first.id)}`);
      mergeMessages(data.messages);
      st.hasMore = Boolean(data.has_more);
      if (isCurrent()) renderMessages('older');
    } catch (ex) { if (isCurrent()) toast(ex.message); }
    finally {
      st.loadingOlder = false;
      if (btn?.isConnected) { btn.disabled = false; btn.textContent = '↑ আগের কথা দেখুন'; }
    }
  }
  async function poll() {
    if (st.polling || !st.loaded || document.hidden || !navigator.onLine
        || !isCurrent()) return;
    st.polling = true;
    const beforeIds = new Set(st.messages.map((m) => String(m.id)));
    const wasBottom = nearBottom();
    try {
      const last = st.messages[st.messages.length - 1];
      let data;
      try {
        data = await api(`/trips/${tripId}/messages/sync`, {
          method: 'POST',
          body: { ids: st.messages.slice(-200).map((m) => m.id),
            after: last ? last.id : null },
        });
      } catch {
        /* Sync unavailable (older backend / blip): fall back to the
           plain after-cursor fetch; if that fails too, keep what we
           have and retry on the next poll. */
        data = await api(`/trips/${tripId}/messages`
          + (last ? `?after=${encodeURIComponent(last.id)}` : ''));
      }
      if (!isCurrent()) { mergeMessages(data.messages); return; }
      const changed = mergeMessages(data.messages);
      const fresh = (data.messages || []).filter(
        (m) => m && !beforeIds.has(String(m.id)) && !m.mine);
      if (changed) {
        renderMessages(wasBottom ? 'bottom' : 'keep');
        if (!wasBottom && fresh.length) newBtn.hidden = false;
        if (fresh.length && live)
          live.textContent = `${bnNum(fresh.length)}টা নতুন message এসেছে`;
      }
      const readElsewhere = Number(data.my_last_read_at) || 0;
      const latestOther = [...st.messages].reverse().find((m) => !m.mine);
      if (readElsewhere && latestOther
          && readElsewhere >= Number(latestOther.created_at)
          && tripData?.chat_unread) { setTabBadge(0); refreshUnread(); }
      if (wasBottom) markRead();
    } catch { /* slow network: next poll retries quietly */ }
    finally { st.polling = false; }
  }
  async function loadInitial() {
    if (st.loading) return;
    st.loading = true;
    if (!st.loaded && !st.messages.length)
      list.innerHTML = '<p class="muted chat-loading">কথা আসছে…</p>';
    else if (st.messages.length) renderMessages('force');
    try {
      const data = await api(`/trips/${tripId}/messages`);
      const hadCache = st.messages.length > 0;
      mergeMessages(data.messages);
      if (!hadCache) st.hasMore = Boolean(data.has_more);
      else st.hasMore = st.hasMore || Boolean(data.has_more);
      /* Unread divider anchors to the first unread message at open
         (first-ever readers: my_last_read_at 0 = everything unread). */
      const lastReadAt = Number(data.my_last_read_at) || 0;
      const firstUnread = st.messages.find(
        (m) => !m.mine && Number(m.created_at) > lastReadAt);
      st.dividerBeforeId = firstUnread ? firstUnread.id : null;
      st.loaded = true;
      st.loadError = null;
      if (!isCurrent()) return;
      input.disabled = false; sendBtn.disabled = false;
      renderMessages(st.dividerBeforeId ? 'divider' : 'bottom');
      if (!st.dividerBeforeId) markRead();
      else if (nearBottom()) markRead();
    } catch (ex) {
      st.loadError = ex.message;
      if (isCurrent() && !st.loaded) {
        list.innerHTML = `<div class="error" role="alert">কথা আসেনি — ${esc(ex.message)}</div>
          <p class="chat-retry"><button type="button" class="btn btn-primary" id="chatRetry">আবার চেষ্টা করুন</button></p>`;
        document.getElementById('chatRetry')
          ?.addEventListener('click', loadInitial);
      } else if (isCurrent()) toast('নতুন কথা আসেনি — আগের কথাই দেখাচ্ছে।');
    } finally { st.loading = false; }
  }
  function startEdit(id) {
    const m = st.messages.find((x) => String(x.id) === String(id));
    if (!m || m.deleted) return;
    if (!st.editingId) st.savedDraft = input.value;
    st.editingId = m.id;
    input.value = m.body || '';
    editBar.hidden = false;
    sendErr.hidden = true;
    list.querySelectorAll('.chat-menu[open]')
      .forEach((d) => d.removeAttribute('open'));
    autoResize(); input.focus();
  }
  function cancelEdit() {
    st.editingId = null;
    input.value = st.savedDraft || '';
    st.draft = input.value;
    editBar.hidden = true;
    autoResize(); input.focus();
  }
  document.getElementById('chatEditCancel')
    ?.addEventListener('click', cancelEdit);
  async function deleteMessage(id, btn) {
    if (!confirm('এই message-টা মুছবেন?')) return;
    if (btn) btn.disabled = true;
    try {
      const { message } = await api(
        `/trips/${tripId}/messages/${encodeURIComponent(id)}`,
        { method: 'DELETE' });
      mergeMessages([message]);
      if (String(st.editingId) === String(id)) cancelEdit();
      if (isCurrent()) renderMessages('keep');
    } catch (ex) { if (isCurrent()) toast(ex.message); }
    finally { if (btn?.isConnected) btn.disabled = false; }
  }
  /* Close ⋯ menus on outside tap / Esc; only one open at a time. */
  list.addEventListener('click', (e) => {
    if (!e.target.closest('.chat-menu'))
      list.querySelectorAll('.chat-menu[open]')
        .forEach((d) => d.removeAttribute('open'));
  });
  list.addEventListener('toggle', (e) => {
    if (e.target.open) list.querySelectorAll('.chat-menu[open]')
      .forEach((d) => { if (d !== e.target) d.removeAttribute('open'); });
  }, true);
  list.addEventListener('keydown', (e) => {
    if (e.key === 'Escape')
      list.querySelectorAll('.chat-menu[open]')
        .forEach((d) => d.removeAttribute('open'));
  });

  if (st.timer) { clearInterval(st.timer); st.timer = null; }
  st.active = true;
  chatState = st;
  if (st.messages.length)
    renderMessages(st.dividerBeforeId ? 'divider' : 'bottom');
  loadInitial();
  st.timer = setInterval(poll, 4000);
  newBtn.addEventListener('click', () => {
    newBtn.hidden = true; scrollBottom(); markRead();
  });
  list.addEventListener('scroll', () => {
    if (nearBottom()) { newBtn.hidden = true; markRead(); }
  }, { passive: true });
  input.addEventListener('input', () => {
    autoResize();
    if (!st.editingId) st.draft = input.value;
    sendErr.hidden = true;
  });
  /* Phone: Enter sends (enterkeyhint=send); Shift+Enter = new line. */
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault(); form.requestSubmit();
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = input.value;
    const text = raw.trim();
    if (!text || st.sending || !st.loaded) return;
    st.sending = true;
    sendBtn.disabled = true;
    sendErr.hidden = true;
    const editingId = st.editingId;
    try {
      let message;
      if (editingId) {
        ({ message } = await api(
          `/trips/${tripId}/messages/${encodeURIComponent(editingId)}`,
          { method: 'PATCH', body: { body: text } }));
      } else {
        /* Stable client_id per draft: a lost response + retry sends
           the SAME id, so the server dedupes instead of duplicating. */
        if (!st.pendingClient || st.pendingClient.text !== text)
          st.pendingClient = { text, id: 'c' + Date.now().toString(36)
            + Math.random().toString(36).slice(2, 10) };
        ({ message } = await api(`/trips/${tripId}/messages`,
          { method: 'POST',
            body: { body: text, client_id: st.pendingClient.id } }));
        st.pendingClient = null;
      }
      mergeMessages([message]);
      if (editingId && String(st.editingId) === String(editingId)) {
        st.editingId = null; editBar.hidden = true;
      }
      /* Clear only what was sent; text typed during the slow send
         stays as the next draft. */
      if (input.isConnected) {
        if (input.value === raw) input.value = editingId ? (st.savedDraft || '') : '';
        else if (input.value.startsWith(raw))
          input.value = input.value.slice(raw.length).replace(/^\s+/, '');
        st.draft = st.editingId ? st.draft : input.value;
        autoResize();
      }
      if (isCurrent()) { renderMessages('bottom'); markRead(); input.focus(); }
    } catch (ex) {
      if (isCurrent()) {
        sendErr.textContent = editingId
          ? 'বদলানো যায়নি — ' + ex.message
          : 'পাঠানো যায়নি — ' + ex.message
            + ' আবার পাঠান চাপুন, একই message দুবার যাবে না।';
        sendErr.hidden = false;
      }
    } finally {
      st.sending = false;
      if (sendBtn.isConnected) sendBtn.disabled = !st.loaded;
    }
  });
}


/* ---------- chat inbox + full-screen chat ----------
   One full-bleed row per trip, newest conversation first; the
   inbox refreshes itself while open. Full-screen chat reuses
   drawChatTab (no footer / ভ্রমা bubble there). */
function stopInboxPolling() {
  inboxSeq++;
  if (inboxTimer) { clearInterval(inboxTimer); inboxTimer = null; }
}
const inboxRowTime = (ms) => {
  if (!chatValidMs(ms)) return '';
  const day = dhakaDay(ms);
  if (day === dhakaDay(Date.now())) return chatClock(ms);
  if (day === dhakaDay(Date.now() - 864e5)) return 'গতকাল';
  return bnDate(day);
};
async function renderChats() {
  if (!me) { location.hash = '#/login'; return; }
  const nav = navSeq;
  document.body.classList.remove('chat-open', 'chat-fullscreen');
  stopChatPolling();
  $app.innerHTML = '<h1 class="page-title">চ্যাট</h1>'
    + skeletonHtml('চ্যাট আসছে…');
  let signature = '';
  let inFlight = false;
  const draw = (trips) => {
    trips.sort((a, b) => (Number(b.last_message_at) || 0)
        - (Number(a.last_message_at) || 0)
      || String(a.start_date || '9999').localeCompare(String(b.start_date || '9999')));
    const sig = JSON.stringify(trips.map((t) => [t.id, t.name,
      t.last_message, t.last_message_at, t.chat_unread, t.member_count,
      t.destination, (t.members || []).map((m) => m.name + m.avatar_url)]));
    chatUnreadCount = trips.reduce(
      (sum, t) => sum + (Number(t.chat_unread) || 0), 0);
    updateChatBadge();
    if (sig === signature && document.getElementById('chatInbox')) return;
    signature = sig;
    const y = window.scrollY;
    const focusedHref = document.activeElement?.closest?.('.chat-inbox-row')
      ?.getAttribute('href');
    $app.innerHTML = `<h1 class="page-title">চ্যাট</h1>
    ${trips.length ? `<div class="chat-inbox" id="chatInbox">${trips.map((t) => `
      <a class="chat-inbox-row ${t.chat_unread ? 'unread' : ''}" href="#/chats/${esc(t.id)}"
         aria-label="${esc(t.name)} ট্রিপের চ্যাট, ${bnNum(t.member_count || 0)} জন সদস্য${t.chat_unread ? `, ${bnNum(t.chat_unread)}টা না-পড়া message` : ''}">
        <span class="chat-inbox-ava">${(t.members || []).length > 1
          ? avatarStackHtml(t.members, t.member_count)
          : avatarHtml((t.members || [])[0] || { name: t.name })}</span>
        <span class="chat-inbox-main">
          <span class="chat-inbox-top"><strong>${esc(t.name)}</strong>
            <span class="chat-inbox-time num">${esc(inboxRowTime(t.last_message_at))}</span></span>
          <span class="chat-inbox-sub">
            <span class="chat-inbox-last" dir="auto">${t.last_message ? esc(t.last_message)
              : (t.member_count > 1 ? 'এখনো কথা হয়নি — প্রথম message লিখুন'
                 : 'বন্ধু যোগ করলে এখানে কথা হবে')}</span>
            ${t.chat_unread ? `<span class="chat-badge num" aria-hidden="true">${badgeLabel(t.chat_unread)}</span>` : ''}
          </span>
        </span>
      </a>`).join('')}</div>`
    : `<div class="empty">এখনো কোনো ট্রিপ নেই। ট্রিপ বানিয়ে বন্ধুকে যোগ করলেই
         এখানে চ্যাট আসবে।<br>
         <a class="btn btn-primary" style="margin-top:12px" href="#/trips/new">নতুন ট্রিপ বানান</a></div>`}`;
    window.scrollTo(0, y);
    if (focusedHref)
      $app.querySelector(`a[href="${focusedHref}"]`)
        ?.focus({ preventScroll: true });
  };
  const load = async (first) => {
    if (inFlight || document.hidden || !navigator.onLine) return;
    inFlight = true;
    const seq = inboxSeq;
    try {
      const trips = (await api('/trips')).trips || [];
      if (nav !== navSeq || seq !== inboxSeq) return;
      draw(trips);
    } catch (ex) {
      if (first && nav === navSeq && seq === inboxSeq)
        errorPage('চ্যাট আসেনি — ' + ex.message, renderChats);
      /* later polls fail quietly; rows stay, next poll retries */
    } finally { inFlight = false; }
  };
  stopInboxPolling();
  await load(true);
  if (nav !== navSeq) return;
  inboxTimer = setInterval(() => load(false), 8000);
}

async function renderChatFull(id) {
  if (!me) { location.hash = '#/login'; return; }
  const nav = navSeq;
  stopInboxPolling();
  document.body.classList.add('chat-open', 'chat-fullscreen');
  $app.innerHTML = skeletonHtml('চ্যাট আসছে…');
  let data;
  try { data = await api('/trips/' + id); }
  catch (ex) {
    if (nav !== navSeq) return;
    document.body.classList.remove('chat-open', 'chat-fullscreen');
    stopChatPolling();
    errorPage('চ্যাট আসেনি — ' + ex.message, () => renderChatFull(id));
    $app.insertAdjacentHTML('beforeend',
      '<p><a class="back-link" href="#/chats">← সব চ্যাট</a></p>');
    return;
  }
  if (nav !== navSeq) return;
  tripData = data;
  currentTripId = id;
  const t = tripData.trip, members = tripData.members || [];
  $app.innerHTML = `
  <div class="chat-full-head">
    <a class="chat-back" href="#/chats" aria-label="সব চ্যাটে ফিরুন">←</a>
    ${members.length > 1 ? avatarStackHtml(members, members.length)
      : avatarHtml(members[0] || { name: t.name })}
    <div class="grow chat-full-title"><h1>${esc(t.name)}</h1>
      <p class="muted small">${bnNum(members.length)} জন সদস্য${members.length
        ? ' · ' + esc(members.map((m) => m.name.split(' ')[0]).join(', ')) : ''}</p></div>
    <a class="btn btn-small" href="#/trip/${esc(t.id)}">ট্রিপ দেখুন</a>
  </div>
  <div id="tabBody"></div>`;
  drawChatTab(document.getElementById('tabBody'));
}


function drawBudgetTab(body, m, pct, barClass, daily) {
  const byCat = {};
  for (const e of tripData.expenses) byCat[e.category] = (byCat[e.category] || 0) + e.amount;
  const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
    const ic = (CATEGORIES.find(([c]) => c === cat) || [,'🧾'])[1];
    const p = m.spent ? Math.round(amt / m.spent * 100) : 0;
    return `<div class="row category-row"><div class="cat-ic" aria-hidden="true">${ic}</div><div class="grow">${esc(cat)}</div>
      <div class="num row-amount"><strong>${taka(amt)}</strong> <span class="muted small">${bnNum(p)}%</span></div></div>`;
  }).join('');
  const settle = L.settleCalc(tripData.people, tripData.expenses, tripData.settlements);
  const truncatedNote = tripData.truncated
    && Object.values(tripData.truncated).some(Boolean)
    ? '<p class="muted small">⚠️ এই ট্রিপে তথ্য অনেক বেশি — সবটা একবারে দেখানো যাচ্ছে না, হিসাব অসম্পূর্ণ হতে পারে।</p>'
    : '';
  const soloOwner = isTripOwner() && (tripData.members || []).length <= 1
    && !(tripData.pending_invites || []).length;
  body.innerHTML = `
  ${truncatedNote}
  ${soloOwner ? `<div class="invite-row"><span><strong>এখনো শুধু আপনি আছেন।</strong>
    <span class="muted">বন্ধুকে যোগ করলে একসাথে হিসাব রাখা যাবে।</span></span>
    <button class="btn btn-small btn-primary" id="inviteJump">বন্ধুকে যোগ করুন</button></div>` : ''}
  <section class="section budget-hero">
    <p class="muted budget-hero-label">বাকি আছে</p>
    <div class="hero-num num">${m.remaining < 0 ? '−' : ''}${taka(Math.abs(m.remaining))}</div>
    <div class="progress ${barClass}"><div style="width:${pct}%"></div></div>
    ${m.remaining < 0 ? `<p class="over-budget">বাজেটের বেশি ${taka(-m.remaining)}</p>`
      : pct >= 80 ? `<p class="budget-warn">বাজেটের কাছাকাছি — ${bnNum(pct)}% খরচ হয়েছে</p>` : ''}
    <p class="num">মোট বাজেট ${taka(m.budget)} · খরচ ${taka(m.spent)}${m.people.length ? ` · জনপ্রতি ${taka(m.perPerson)}` : ''}</p>
    ${daily}
    <button class="btn btn-primary btn-big" id="summaryAddExpense"><span aria-hidden="true">➕</span> খরচ যোগ করুন</button>
    ${isTripOwner() ? '<button class="btn btn-small" id="editBudget" aria-expanded="false">বাজেট বদলান</button>' : '<p class="muted small">বাজেট শুধু ট্রিপের মালিক বদলাতে পারবেন।</p>'}
    <form id="budgetForm" hidden>
      <div class="field"><label for="budgetInput">মোট বাজেট (টাকা)</label>
        <input id="budgetInput" type="number" min="0" inputmode="numeric" value="${m.budget}"></div>
      <button class="btn btn-small btn-primary" type="submit">বাজেট সংরক্ষণ করুন</button>
      <button class="btn btn-small" type="button" id="budgetCancel">বাতিল</button>
    </form>
  </section>
  <section class="section"><h2>কোথায় খরচ হলো</h2>
    ${catRows || '<div class="empty">এখনো কোনো খরচ যোগ করা হয়নি।</div>'}</section>
  <section class="section" id="settleSection"><h2>হিসাব মেলান</h2>
    ${settle.rows.length ? `
    <p class="muted small num">মোট খরচ ${taka(settle.total)} · জনপ্রতি ভাগ ${taka(settle.share)}</p>
    ${settle.sharedTotal ? `<p class="muted small">👥 সবাই মিলে দেওয়া খরচ ${taka(settle.sharedTotal)} —
      হিসাব মেলাতে সবার সমান ভাগ ধরা হয়েছে, তাই এতে কারো কাছে পাওনা তৈরি হয়নি।</p>` : ''}
    ${settle.unattributedTotal ? `<p class="muted small">⚠️ নাম মেলেনি / মুছে ফেলা সদস্যের খরচ
      ${taka(settle.unattributedTotal)} — সবাই মিলে দিয়েছে ধরা হয়েছে, কারো কাছে পাওনা তৈরি হয়নি।</p>` : ''}
    ${settle.rows.map((r) => `<div class="row settle-row">
      ${avatarHtml((tripData.members || []).find((m) => m.user_id
        && (tripData.people || []).find((pp) => pp.id === r.id)?.user_id === m.user_id)
        || { name: r.name })}
      <div class="grow"><strong>${esc(nameOf(r.id, r.name))}</strong>
        <div class="muted small num">নিজে দিয়েছে ${taka(r.paid)}${r.settledOut ? ` · হিসাব মিলিয়ে দিয়েছে ${taka(r.settledOut)}` : ''}${r.settledIn ? ` · ফেরত পেয়েছে ${taka(r.settledIn)}` : ''}</div></div>
      <div class="num row-amount settle-balance ${r.balance > 0 ? 'pos' : r.balance < 0 ? 'neg' : ''}">
        ${r.balance > 0 ? 'পাবে ' + taka(r.balance) : r.balance < 0 ? 'দেবে ' + taka(-r.balance) : 'মিলে গেছে ✅'}</div></div>`).join('')}
    ${settle.transfers.length ? '<h3>কে কাকে কত দেবে</h3>' + settle.transfers.map((tr) => `
        <div class="row transfer-row"><div class="grow"><strong>${esc(nameOf(tr.fromId, tr.from))}</strong> →
        <strong>${esc(nameOf(tr.toId, tr.to))}</strong></div>
        <div class="num row-amount"><strong>${taka(tr.amount)}</strong></div>
        <button class="btn btn-small" data-settle-from="${esc(tr.fromId)}"
          data-settle-to="${esc(tr.toId)}" data-settle-amount="${tr.amount}">দেওয়া হয়েছে</button></div>`).join('')
        : '<p class="muted">হিসাব মিলে গেছে ✅ — আর কাউকে কিছু দিতে হবে না।</p>'}`
      : '<div class="empty">কমপক্ষে ২ জনের হিসাবের নাম যোগ করলে হিসাব মেলানো যাবে। (সদস্য ট্যাব)</div>'}
    ${tripData.settlements.length ? '<h3>আগে দেওয়া হয়েছে (হিসাব থেকে বাদ দেওয়া)</h3>' + tripData.settlements.map((s) =>
      `<div class="row transfer-row"><div class="grow">${esc(nameOf(s.from_person_id, L.settlementSideLabel(s, 'from', tripData.people)))} →
       ${esc(nameOf(s.to_person_id, L.settlementSideLabel(s, 'to', tripData.people)))}${s.identity_unresolved ? ' <span class="muted small">(পুরনো হিসাব — নাম মেলেনি)</span>' : ''}</div>
       <div class="num row-amount">${taka(s.amount)} ✅</div></div>`).join('') : ''}
  </section>`;
  /* Inline budget edit (no native prompt): labelled field, Esc cancels. */
  const budgetForm = document.getElementById('budgetForm');
  const editBudgetBtn = document.getElementById('editBudget');
  if (!editBudgetBtn) { /* member: no budget editing */ }
  else editBudgetBtn.addEventListener('click', () => {
    budgetForm.hidden = false;
    editBudgetBtn.setAttribute('aria-expanded', 'true');
    const input = document.getElementById('budgetInput');
    input.focus(); input.select();
  });
  const closeBudgetForm = () => {
    budgetForm.hidden = true;
    editBudgetBtn.setAttribute('aria-expanded', 'false');
    editBudgetBtn.focus();
  };
  document.getElementById('budgetCancel')?.addEventListener('click', closeBudgetForm);
  budgetForm?.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBudgetForm(); });
  budgetForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = Number(document.getElementById('budgetInput').value);
    if (!Number.isFinite(value) || value < 0) { toast('ঠিকমতো বাজেটের পরিমাণ দিন।'); return; }
    guard(e.target.querySelector('[type=submit]'), async () => {
      await api(`/trips/${tripData.trip.id}`, { method:'PATCH', body:{ budget: value } });
      tripData.trip.budget = value; drawTrip(); toast('বাজেট বদলানো হয়েছে।');
      document.getElementById('editBudget')?.focus({ preventScroll: true });
    });
  });
  body.querySelectorAll('[data-settle-from]').forEach((b) =>
    b.addEventListener('click', () => guard(b, async () => {
      await api(`/trips/${tripData.trip.id}/settlements`, { method:'POST',
        idempotencyKey: idemKeyFor(b), body:{
        from_person_id: b.dataset.settleFrom,
        to_person_id: b.dataset.settleTo,
        amount: Number(b.dataset.settleAmount), done: true } });
      clearIdemKey(b);
      toast('দেওয়া হয়েছে বলে রাখা হলো ✅ — হিসাব থেকে বাদ দেওয়া হয়েছে।');
      await renderTrip(tripData.trip.id);
    })));
  document.getElementById('summaryAddExpense').addEventListener('click', (e) =>
    expenseSheet(m, null, e.currentTarget));
}

function drawExpensesTab(body, m) {
  const byDay = {};
  for (const e of tripData.expenses) (byDay[e.date] = byDay[e.date] || []).push(e);
  const days = Object.keys(byDay).sort().reverse();
  body.innerHTML = `
  <div class="segmented" role="group" aria-label="খরচের অংশ">
    <span class="segmented-on" aria-current="page">খরচের তালিকা</span>
    <button type="button" id="jumpSettle">হিসাব মেলান</button></div>
  <button class="btn btn-primary btn-big add-expense-btn" id="addExpense"><span aria-hidden="true">➕</span> খরচ যোগ করুন</button>
  ${days.length ? days.map((day) => {
    const total = byDay[day].reduce((s, e) => s + e.amount, 0);
    return `<div class="day-head"><h3>${esc(bnDate(day))}</h3><span class="num muted">মোট ${taka(total)}</span></div>
    <section class="section day-section">${byDay[day].map((e) => {
      const ic = (CATEGORIES.find(([c]) => c === e.category) || [,'🧾'])[1];
      const label = e.description || e.category;
      return `<div class="row expense-row"><div class="cat-ic" aria-hidden="true">${ic}</div>
        <div class="grow"><strong>${esc(label)}</strong>
          <div class="muted small">${esc(e.category)} · দিয়েছেন ${esc(nameOf(e.paid_by_person_id, L.expensePayerLabel(e, tripData.people)))}${e.paid_by_unresolved ? ' (পুরনো হিসাব — নাম মেলেনি)' : ''}
          ${e.method === 'bkash' ? ' · bKash' : ''}</div>
          ${e.bkash_trxid ? `<div class="small trx-line">TrxID: <button class="chip trx-chip" data-copy="${esc(e.bkash_trxid)}"
            aria-label="TrxID ${esc(e.bkash_trxid)} কপি করুন">${esc(e.bkash_trxid)} <span aria-hidden="true">📋</span></button></div>` : ''}
        </div>
        <div class="num row-amount"><strong>${taka(e.amount)}</strong></div>
        ${isTripOwner() || e.added_by_user_id === me.id || e.paid_by_user_id === me.id ? `
        <button class="btn btn-small" data-edit-exp="${esc(e.id)}"
          aria-label="${esc(label)} খরচ বদলান">বদলান</button>
        <button class="btn btn-small btn-danger" data-del-exp="${esc(e.id)}"
          data-del-label="${esc(label)} (${taka(e.amount)})"
          aria-label="${esc(label)} খরচ মুছুন"><span aria-hidden="true">🗑️</span></button>` : ''}</div>`;
    }).join('')}</section>`;
  }).join('') : `<div class="empty empty-state"><div class="empty-icon" aria-hidden="true">🧾</div>
      <h2>এখনো কোনো খরচ যোগ করা হয়নি</h2>
      <p>প্রথম খরচটা যোগ করলেই হিসাব শুরু হবে।</p>
      <button class="btn btn-primary" id="emptyAddExpense"><span aria-hidden="true">➕</span> খরচ যোগ করুন</button></div>`}`;
  document.getElementById('addExpense').addEventListener('click', (e) =>
    expenseSheet(m, null, e.currentTarget));
  body.querySelectorAll('[data-edit-exp]').forEach((b) => b.addEventListener('click', () => {
    const expense = tripData.expenses.find((x) => String(x.id) === b.dataset.editExp);
    if (expense) expenseSheet(m, expense, b);
  }));
  body.querySelectorAll('[data-del-exp]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`“${b.dataset.delLabel}” খরচটা মুছে ফেলবেন? হিসাব আবার মিলিয়ে দেখানো হবে।`)) return;
    guard(b, async () => {
      await api(`/trips/${tripData.trip.id}/expenses/${b.dataset.delExp}`, { method:'DELETE' });
      toast('খরচ মুছে ফেলা হয়েছে।'); await renderTrip(tripData.trip.id);
    });
  }));
  body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () =>
    copyText(b.dataset.copy, 'TrxID কপি হয়েছে 📋')));
  document.getElementById('emptyAddExpense')?.addEventListener('click', (e) =>
    expenseSheet(m, null, e.currentTarget));
}

/* Add/edit expense sheet: a real modal dialog — labelled fields, Esc to
   close, focus trapped inside, focus returned to the opener on close. */
function expenseSheet(m, existing = null, opener = null) {
  const wrap = document.createElement('div');
  let category = existing?.category || 'খাবার';
  let method = existing?.method || 'cash';
  /* Payer identity is the person id (Batch E FK); the chip value is
     "id:<person-id>" (or 'সবাই' = shared), never a name. Legacy rows
     resolve through the FK first, then unambiguous legacy text. */
  let paidBy = existing
    ? (() => {
        const r = L.resolveExpensePayer(existing, tripData.people);
        return r.kind === 'person' ? L.personRef(r.id) : L.SHARED;
      })()
    : (() => {
        const mine = m.people.find((p) => p.user_id === me.id);
        return mine ? L.personRef(mine.id)
          : (m.people[0] ? L.personRef(m.people[0].id) : L.SHARED);
      })();
  const chip = (attr, value, text, on) =>
    `<button type="button" class="chip ${on ? 'on' : ''}" data-${attr}="${esc(value)}"
      aria-pressed="${on}">${text}</button>`;
  wrap.innerHTML = `<div class="sheet-backdrop"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="exTitle">
  <div class="sheet-inner">
    <h2 id="exTitle" style="color:var(--primary)">${existing ? 'খরচ বদলান' : 'খরচ যোগ করুন'}</h2>
    <div class="field"><label for="exAmount">কত টাকা?</label>
      <input id="exAmount" class="amount-input" type="number" min="1" inputmode="numeric"
        placeholder="৳" value="${existing ? esc(existing.amount) : ''}"></div>
    <span class="field-label" id="exCatsLabel">কীসের খরচ?</span>
    <div class="chips" id="exCats" role="group" aria-labelledby="exCatsLabel">${CATEGORIES.map(([c, ic]) =>
      chip('cat', c, `<span aria-hidden="true">${ic}</span> ${c}`, c === category)).join('')}</div>
    <span class="field-label" id="exWhoLabel">কে দিয়েছেন?</span>
    <div class="chips" id="exWho" role="group" aria-labelledby="exWhoLabel">${m.people.map((p) =>
      chip('who', L.personRef(p.id), esc(displayName(p)), L.personRef(p.id) === paidBy)).join('')}
      ${chip('who', L.SHARED, 'সবাই মিলে', paidBy === L.SHARED)}</div>
    <p class="muted small">“সবাই মিলে” বাছলে খরচটা সবার সমান ভাগ ধরা হবে — হিসাব মেলাতে কারো পাওনা তৈরি হবে না।</p>
    <div class="field"><label for="exDesc">বিবরণ (ইচ্ছা হলে)</label>
      <input id="exDesc" type="text" placeholder="যেমন: দুপুরের খাবার"
        value="${existing ? esc(existing.description || '') : ''}"></div>
    <div class="field"><label for="exDate">তারিখ</label>
      <input id="exDate" type="date" value="${existing ? esc(existing.date) : todayISO()}"></div>
    <span class="field-label" id="exMethodLabel">কীভাবে দিলেন?</span>
    <div class="chips" id="exMethod" role="group" aria-labelledby="exMethodLabel">${[['cash','নগদ'],['bkash','bKash'],['bank','ব্যাংক'],['card','কার্ড']]
      .map(([v, t]) => chip('method', v, t, v === method)).join('')}</div>
    <div id="bkashFields" ${method === 'bkash' ? '' : 'hidden'}>
      <div class="field"><label for="exTrx">bKash লেনদেনের নম্বর (TrxID)</label>
        <input id="exTrx" type="text" placeholder="যেমন: 9HX7K2LMNP"
          value="${existing ? esc(existing.bkash_trxid || '') : ''}"></div>
      <p class="muted small">⚠️ bKash PIN/পাসওয়ার্ড এখানে রাখবেন না — শুধু TrxID রাখুন।</p>
    </div>
    <button class="btn btn-primary btn-big" id="exSave">${existing ? 'বদল সংরক্ষণ করুন' : 'খরচ যোগ করুন'}</button>
    <button class="btn btn-big" id="exCancel" style="margin-top:8px">বাতিল</button>
  </div></div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('sheet-open'); // scroll-lock (M15)
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    document.body.classList.remove('sheet-open');
    wrap.remove();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    /* Keep Tab inside the dialog. */
    const focusable = [...wrap.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), select, textarea, a[href]')]
      .filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey, true);
  wrap.querySelector('.sheet-backdrop').addEventListener('click', close);
  wrap.querySelector('#exCancel').addEventListener('click', close);
  const pick = (sel, attr, set) => wrap.querySelectorAll(sel).forEach((b) => b.addEventListener('click', () => {
    clearIdemKey(wrap.querySelector('#exSave')); // changed intent, new key
    wrap.querySelectorAll(sel).forEach((x) => {
      x.classList.remove('on'); x.setAttribute('aria-pressed', 'false');
    });
    b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); set(b.dataset[attr]);
  }));
  pick('[data-cat]', 'cat', (v) => { category = v; });
  pick('[data-who]', 'who', (v) => { paidBy = v; });
  pick('[data-method]', 'method', (v) => {
    method = v;
    wrap.querySelector('#bkashFields').hidden = v !== 'bkash';
  });
  wrap.addEventListener('input', () =>
    clearIdemKey(wrap.querySelector('#exSave')), { once: true });
  /* Preselected chips (category/payer/method) start visible inside
     their scrolling rows, not off-screen to the right (M15). */
  wrap.querySelectorAll('.chip.on').forEach((chip) => {
    const row = chip.parentElement;
    if (row.scrollWidth > row.clientWidth)
      row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.clientWidth) / 2;
  });
  wrap.querySelector('#exAmount').focus({ preventScroll: true });
  wrap.querySelector('#exSave').addEventListener('click', (e) => {
    const amount = Number(wrap.querySelector('#exAmount').value);
    if (!amount || amount <= 0) { toast('টাকার পরিমাণ দিন।'); return; }
    guard(e.currentTarget, async () => {
      const body = {
        amount, category, method,
        paid_by_person_id: paidBy === L.SHARED ? null : paidBy.slice(3),
        description: wrap.querySelector('#exDesc').value,
        date: wrap.querySelector('#exDate').value || todayISO(),
        bkash_trxid: method === 'bkash' ? (wrap.querySelector('#exTrx')?.value || null) : null,
      };
      if (existing)
        await api(`/trips/${tripData.trip.id}/expenses/${existing.id}`,
          { method:'PATCH', body });
      else
        await api(`/trips/${tripData.trip.id}/expenses`,
          { method:'POST', body, idempotencyKey: idemKeyFor(e.currentTarget) });
      clearIdemKey(e.currentTarget);
      close();
      toast(existing ? 'খরচ বদলানো হয়েছে ✓' : 'খরচ যোগ হয়েছে ✓');
      await renderTrip(tripData.trip.id);
    });
  });
}

function drawPlanTab(body) {
  const t = tripData.trip;
  const doneCount = tripData.checklist.filter((c) => c.done).length;
  const days = [...new Set(tripData.plan.map((p) => p.day_label))];
  const baseDays = ['First Day','Second Day','Third Day'];
  const allDays = [...baseDays, ...days.filter((d) => !baseDays.includes(d) && d !== 'Return Journey'), 'Return Journey'];
  const ideas = tripData.places.filter((p) => !p.day_label);
  body.innerHTML = `
  ${allDays.map((day, dayIdx) => {
    const items = tripData.plan.filter((p) => p.day_label === day);
    const assigned = tripData.places.filter((p) => p.day_label === day);
    const isReturn = day === 'Return Journey';
    return `<section class="section ${isReturn ? 'return-section' : ''}">
      <h2><span aria-hidden="true">${isReturn ? '🏠' : '🗓️'}</span> ${esc(dayLabelBn(day))}${isReturn && tripData.trip.return_date ? ' · ' + esc(bnDate(tripData.trip.return_date)) : ''}</h2>
      ${items.length || assigned.length ? [...assigned.map((p) => `
        <div class="row"><div class="cat-ic" aria-hidden="true">📍</div><div class="grow"><strong>${esc(p.name)}</strong>
        ${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</div></div>`),
        ...items.map((p) => `<div class="row"><div class="grow">
          ${p.time_text ? `<span class="muted num">${esc(p.time_text)}</span> ` : ''}<strong>${esc(p.title)}</strong>
          ${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</div>
          <button class="btn btn-small btn-danger" data-del-plan="${esc(p.id)}" data-del-label="${esc(p.title)}" aria-label="পরিকল্পনা ${esc(p.title)} মুছুন"><span aria-hidden="true">🗑️</span></button></div>`)]
        .join('') : '<p class="muted empty-day">এই দিনে এখনো কিছু ঠিক হয়নি।</p>'}
      <details class="add-toggle"><summary>+ যোগ করুন</summary>
      <form class="inline-form" data-add-plan="${esc(day)}">
        <label class="sr-only" for="planTime-${dayIdx}">${esc(dayLabelBn(day))} — সময়</label>
        <input id="planTime-${dayIdx}" class="plan-time" type="text" name="time" placeholder="সময় (সকাল ৯টা)">
        <label class="sr-only" for="planTitle-${dayIdx}">${esc(dayLabelBn(day))} — কী করবেন</label>
        <input id="planTitle-${dayIdx}" type="text" name="title" required placeholder="কী করবেন? কোথায় যাবেন?">
        <button class="btn btn-small btn-primary" type="submit">যোগ করুন</button>
      </form></details></section>`;
  }).join('')}
  <section class="section"><h2>💡 আইডিয়া — যেসব জায়গায় যেতে চাই</h2>
    ${ideas.length ? ideas.map((p) => `<div class="row idea-row"><div class="cat-ic" aria-hidden="true">📍</div>
      <div class="grow"><strong>${esc(p.name)}</strong>${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</div>
      <label class="sr-only" for="assign-${esc(p.id)}">${esc(p.name)} কোন দিনে রাখবেন</label>
      <select id="assign-${esc(p.id)}" data-assign="${esc(p.id)}" class="assign-select">
        <option value="">কোন দিনে?</option>
        ${allDays.map((d) => `<option value="${esc(d)}">${esc(dayLabelBn(d))}</option>`).join('')}
      </select></div>`).join('') : '<p class="muted">আইডিয়ার তালিকা খালি।</p>'}
    <form class="inline-form" id="addPlace">
      <label class="sr-only" for="placeName">জায়গার নাম</label>
      <input id="placeName" type="text" name="name" required placeholder="জায়গার নাম">
      <button class="btn btn-small btn-primary" type="submit">আইডিয়া যোগ করুন</button>
    </form>
    <p class="muted small"><a class="back-link" href="#/"><span aria-hidden="true">🧭</span> জায়গা খুঁজুন</a> থেকে পছন্দের জায়গা দেখে নিন।</p>
  </section>
  <section class="section"><h2><span aria-hidden="true">🎫</span> বুকিং</h2>
    ${tripData.bookings.length ? tripData.bookings.map((b) => {
      const due = Math.max(0, b.total - b.paid);
      return `<div class="row booking-row"><div class="cat-ic" aria-hidden="true">${b.kind === 'হোটেল' ? '🏨' : b.kind === 'জাহাজ' ? '🚢' : '🎫'}</div>
        <div class="grow"><strong>${esc(b.kind)}${b.provider ? ' · ' + esc(b.provider) : ''}</strong>
          <div class="muted small">${b.date ? esc(bnDate(b.date)) + ' · ' : ''}${esc(b.status)}
          ${b.booking_ref ? ' · বুকিং নম্বর: ' + esc(b.booking_ref) : ''}${b.seat_room ? ' · ' + esc(b.seat_room) : ''}</div>
          ${b.phone ? `<div class="small"><a class="back-link" href="tel:${esc(b.phone)}">📞 ${esc(bnNum(b.phone))}</a></div>` : ''}</div>
        <div class="num row-amount booking-amount"><strong>${due ? 'বাকি ' + taka(due) : 'পরিশোধ ✅'}</strong>
          <div class="muted small">মোট ${taka(b.total)}</div></div>
        ${isTripOwner() ? `<button class="btn btn-small btn-danger" data-del-booking="${esc(b.id)}" data-del-label="${esc(b.kind)}${b.provider ? ' · ' + esc(b.provider) : ''}" aria-label="${esc(b.kind)} বুকিং মুছুন"><span aria-hidden="true">🗑️</span></button>` : ''}</div>`;
    }).join('') : '<p class="muted">এখনো বুকিং যোগ হয়নি।</p>'}
    ${isTripOwner() ? `<details class="add-toggle"><summary>+ বুকিং যোগ করুন</summary><form id="addBooking">
      <div class="inline-form">
        <span class="field-mini"><label for="bkKind">কীসের বুকিং</label>
          <select id="bkKind" name="kind"><option>জাহাজ</option><option>হোটেল</option><option>বাস</option><option>ট্রেন</option><option>অন্যান্য</option></select></span>
        <span class="field-mini grow"><label for="bkProvider">কোম্পানি/হোটেলের নাম</label>
          <input id="bkProvider" type="text" name="provider" placeholder="নাম লিখুন"></span>
        <span class="field-mini"><label for="bkDate">তারিখ</label>
          <input id="bkDate" type="date" name="date"></span>
      </div>
      <div class="inline-form">
        <span class="field-mini"><label for="bkTotal">মোট টাকা</label>
          <input id="bkTotal" type="number" name="total" min="0" inputmode="numeric" placeholder="০"></span>
        <span class="field-mini"><label for="bkPaid">দেওয়া হয়েছে (টাকা)</label>
          <input id="bkPaid" type="number" name="paid" min="0" inputmode="numeric" placeholder="০"></span>
        <span class="field-mini"><label for="bkStatus">অবস্থা</label>
          <select id="bkStatus" name="status"><option>বুক হয়নি</option><option>অগ্রিম দেওয়া</option><option>পুরো পেমেন্ট</option></select></span>
      </div>
      <div class="inline-form">
        <span class="field-mini grow"><label for="bkRef">বুকিং নম্বর</label>
          <input id="bkRef" type="text" name="booking_ref" placeholder="থাকলে লিখুন"></span>
        <span class="field-mini grow"><label for="bkPhone">ফোন নম্বর</label>
          <input id="bkPhone" type="tel" name="phone" placeholder="থাকলে লিখুন"></span>
      </div>
      <p><button class="btn btn-small btn-primary" type="submit">বুকিং যোগ করুন</button></p>
    </form></details>` : '<p class="muted small">বুকিং তথ্য দেখতে পারবেন, বদলাতে পারবেন শুধু মালিক।</p>'}
  </section>

  <section class="section"><h2><span aria-hidden="true">✅</span> চেকলিস্ট ${tripData.checklist.length ? `<span class="muted small">(${bnNum(tripData.checklist.length)}টির মধ্যে ${bnNum(doneCount)}টি শেষ)</span>` : ''}</h2>
    ${tripData.checklist.length ? tripData.checklist.map((c) => `<div class="row">
      <input type="checkbox" class="check" id="check-${esc(c.id)}" data-check="${esc(c.id)}" ${c.done ? 'checked' : ''}>
      <label class="grow check-label ${c.done ? 'done-text' : ''}" for="check-${esc(c.id)}">${esc(c.text)}</label>
      <button class="btn btn-small btn-danger" data-del-check="${esc(c.id)}" data-del-label="${esc(c.text)}" aria-label="চেকলিস্ট থেকে ${esc(c.text)} মুছুন"><span aria-hidden="true">🗑️</span></button></div>`).join('')
      : '<p class="muted">চেকলিস্ট খালি।</p>'}
    <form class="inline-form" id="addCheck">
      <label class="sr-only" for="checkText">চেকলিস্টে নতুন জিনিস</label>
      <input id="checkText" type="text" name="text" required placeholder="যেমন: জাতীয় পরিচয়পত্র, চার্জার…">
      <button class="btn btn-small btn-primary" type="submit">যোগ করুন</button></form>
  </section>

  <section class="section"><h2><span aria-hidden="true">📝</span> নোট</h2>
    <label class="sr-only" for="tripNotes">ট্রিপের নোট</label>
    <textarea id="tripNotes" placeholder="যেকোনো নোট লিখে রাখুন…">${esc(t.notes || '')}</textarea>
    <p><button class="btn btn-small btn-primary" id="saveNotes">নোট সংরক্ষণ করুন</button></p>
  </section>`;
  body.querySelectorAll('[data-add-plan]').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault();
    const day = f.dataset.addPlan;
    const idx = day === 'Return Journey' ? 999 : Math.max(1, DAY_NAMES.indexOf(day) + 1 || 4);
    guard(f.querySelector('[type=submit]'), async () => {
      await api(`/trips/${tripData.trip.id}/plan`, { method:'POST',
        idempotencyKey: idemKeyFor(f), body: {
        day_label: day, day_index: idx,
        time_text: f.time.value, title: f.title.value } });
      clearIdemKey(f);
      toast('পরিকল্পনা যোগ হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  }));
  body.querySelectorAll('[data-del-plan]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm(`পরিকল্পনা “${b.dataset.delLabel}” মুছে ফেলবেন?`)) return;
    guard(b, async () => {
      await api(`/trips/${tripData.trip.id}/plan/${b.dataset.delPlan}`, { method:'DELETE' });
      toast('পরিকল্পনা মুছে ফেলা হয়েছে।'); await renderTrip(tripData.trip.id);
    });
  }));
  document.getElementById('addPlace').addEventListener('submit', (e) => {
    e.preventDefault();
    guard(e.target.querySelector('[type=submit]'), async () => {
      await api(`/trips/${tripData.trip.id}/places`, { method:'POST',
        idempotencyKey: idemKeyFor(e.target),
        body:{ name: e.target.name.value } });
      clearIdemKey(e.target);
      toast('আইডিয়া যোগ হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  });
  body.querySelectorAll('[data-assign]').forEach((sel) => sel.addEventListener('change', () => {
    if (!sel.value) return;
    guard(sel, async () => {
      await api(`/trips/${tripData.trip.id}/places/${sel.dataset.assign}`,
        { method:'PATCH', body:{ day_label: sel.value } });
      toast(dayLabelBn(sel.value) + '-তে বসানো হয়েছে ✓'); await renderTrip(tripData.trip.id);
    });
  }));
  const post = (btn, collection, bodyObj, msg) => guard(btn, async () => {
    await api(`/trips/${t.id}/${collection}`, { method:'POST', body: bodyObj,
      idempotencyKey: idemKeyFor(btn) });
    clearIdemKey(btn);
    if (msg) toast(msg);
    await renderTrip(t.id);
  });
  document.getElementById('addBooking')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    post(f.querySelector('[type=submit]'), 'bookings',
      { kind: f.kind.value, provider: f.provider.value, date: f.date.value || null,
        total: Number(f.total.value) || 0, paid: Number(f.paid.value) || 0, status: f.status.value,
        booking_ref: f.booking_ref.value, phone: f.phone.value }, 'বুকিং যোগ হয়েছে ✓');
  });
  document.getElementById('addCheck').addEventListener('submit', (e) => {
    e.preventDefault();
    post(e.target.querySelector('[type=submit]'), 'checklist', { text: e.target.text.value });
  });
  body.querySelectorAll('[data-check]').forEach((c) => c.addEventListener('change', () =>
    guard(c, async () => {
      await api(`/trips/${t.id}/checklist/${c.dataset.check}`,
        { method:'PATCH', body:{ done: c.checked } });
      const y = window.scrollY;
      await renderTrip(t.id);
      window.scrollTo(0, y);
      document.querySelector(`[data-check="${CSS.escape(c.dataset.check)}"]`)
        ?.focus({ preventScroll: true });
    })));
  const delMoved = (attr, collection, confirmText, doneText) =>
    body.querySelectorAll(`[data-${attr}]`).forEach((b) =>
      b.addEventListener('click', () => {
        if (!confirm(confirmText(b.dataset.delLabel))) return;
        guard(b, async () => {
          await api(`/trips/${t.id}/${collection}/${b.dataset[attr.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]}`,
            { method:'DELETE' });
          toast(doneText); await renderTrip(t.id);
        });
      }));
  delMoved('del-booking', 'bookings',
    (label) => `“${label}” বুকিংটা মুছে ফেলবেন?`, 'বুকিং মুছে ফেলা হয়েছে।');
  delMoved('del-check', 'checklist',
    (label) => `চেকলিস্ট থেকে “${label}” মুছে ফেলবেন?`, 'চেকলিস্ট থেকে মুছে ফেলা হয়েছে।');
  document.getElementById('saveNotes').addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      await api(`/trips/${t.id}`, { method:'PATCH',
        body:{ notes: document.getElementById('tripNotes').value } });
      toast('নোট সংরক্ষণ হয়েছে ✓');
    }));
}

function drawMoreTab(body) {
  const t = tripData.trip;
  body.innerHTML = `
  <section class="section" id="membersSection"><h2><span aria-hidden="true">👥</span> ট্রিপের সদস্য</h2>
    <p class="muted small">সদস্যরা অ্যাপে ঢুকে এই ট্রিপ দেখতে ও খরচ যোগ করতে পারবেন।
    বন্ধুকে ডাকলে তার 🔔 খবর-এ ডাক যাবে — সে ‘যোগ দিন’ চাপলেই সদস্য হবে।</p>
    ${(tripData.members || []).map((m) => `<div class="row member-row">
      ${avatarHtml(m)}
      <div class="grow"><strong>${esc(m.name)}</strong>${m.user_id === me.id ? ' (আপনি)' : ''}
        ${m.username ? `<div class="muted small">@${esc(m.username)}</div>` : ''}</div>
      <span class="role-chip ${m.role === 'owner' ? 'owner' : ''}">${m.role === 'owner' ? 'মালিক' : 'সদস্য'}</span>
      ${isTripOwner() && m.role !== 'owner'
        ? `<button class="btn btn-small btn-danger" data-remove-member="${esc(m.user_id)}" data-del-label="${esc(m.name)}">বাদ দিন</button>` : ''}
    </div>`).join('') || '<p class="muted">এখনো শুধু আপনি আছেন। বন্ধুকে যোগ করলে একসাথে হিসাব রাখা যাবে।</p>'}
    ${(tripData.pending_invites || []).map((i) => `<div class="row member-row">
      ${avatarHtml(i)}
      <div class="grow"><strong>${esc(i.name)}</strong>
        ${i.username ? `<div class="muted small">@${esc(i.username)}</div>` : ''}</div>
      <span class="role-chip">ডাকা হয়েছে — উত্তরের অপেক্ষায়</span></div>`).join('')}
    ${isTripOwner() ? `
    <div id="invitePicker"><p class="muted small">বন্ধুদের তালিকা আসছে…</p></div>
    <h3>লিংক দিয়ে ডাকুন</h3>
    <p class="muted small">লিংক পাঠালে বন্ধু এই ট্রিপে যোগ দিতে পারবে। যোগ দিতে
    ফ্রি অ্যাকাউন্টে লগইন লাগবে (অ্যাকাউন্ট না থাকলে ফ্রিতে খুলতে হবে)।
    লিংক ৭ দিন চলবে, সর্বোচ্চ ১০ জন যোগ দিতে পারবে। যোগ দেওয়ার আগে
    বাজেট বা খরচ দেখা যাবে না।</p>
    <div id="inviteLinkArea">
      ${(tripData.invite_links || []).length
        ? `<p class="muted small">চালু ডাকার লিংক: ${bnNum(tripData.invite_links.length)}টা
             (যোগ দিয়েছে ${bnNum(tripData.invite_links.reduce((s2, l) => s2 + l.join_count, 0))} জন)</p>
           ${tripData.invite_links.map((l) => `<div class="row invite-link-row"><div class="grow muted small">
             মেয়াদ ${esc(bnDate(String(l.expires_at).slice(0, 10)))} পর্যন্ত · ${bnNum(l.join_count)}/${bnNum(l.max_joins)} জন যোগ দিয়েছে</div>
             <button class="btn btn-small btn-danger" data-revoke-link="${esc(l.id)}">বাতিল করুন</button></div>`).join('')}`
        : ''}
      <button class="btn btn-small btn-primary" id="makeInviteLink">ডাকার লিংক বানান</button>
      <div id="inviteLinkOut"></div>
    </div>` : `
    <p class="muted small">আপনি এই ট্রিপের সদস্য। খরচ যোগ, প্ল্যান বদল আর হিসাব দেখতে পারবেন; বাজেট/বুকিং বদল আর বন্ধু ডাকা শুধু মালিক পারবেন।</p>
`}
  </section>

  <section class="section"><h2><span aria-hidden="true">🧑‍🤝‍🧑</span> হিসাবের নাম</h2>
    <p class="muted small"><strong>সদস্য নয়</strong> — এরা অ্যাপে ঢুকতে পারবে না, শুধু খরচ ভাগের হিসাবের জন্য।</p>
    <p class="muted small">এখানে নাম লিখলেই কেউ ডাক পাবে না — অ্যাপে যোগ দিতে
    উপরের সদস্য অংশ থেকে বন্ধুকে ডাকুন।</p>
    ${tripData.people.length ? tripData.people.map((p) => `<div class="row person-row">
      ${avatarHtml((tripData.members || []).find((m) => m.user_id && m.user_id === p.user_id) || { name: p.name })}
      <div class="grow"><strong>${esc(displayName(p))}</strong>
        <div class="muted small">${p.user_id ? 'সদস্য — অ্যাপে ঢুকতে পারবেন' : 'শুধু হিসাবের নাম — অ্যাপে ঢুকতে পারবে না'}</div></div>
      ${isTripOwner() && !p.user_id ? `<button class="btn btn-small btn-danger" data-del-person="${esc(p.id)}" data-del-label="${esc(displayName(p))}" aria-label="${esc(displayName(p))}-কে ট্রিপ থেকে মুছুন"><span aria-hidden="true">🗑️</span></button>` : ''}</div>`).join('')
      : '<p class="muted">এখনো কারো হিসাবের নাম যোগ হয়নি।</p>'}
    <form class="inline-form" id="addPerson">
      <label class="sr-only" for="personName">হিসাবের জন্য নতুন নাম</label>
      <input id="personName" type="text" name="name" required placeholder="হিসাবের জন্য নাম লিখুন">
      <button class="btn btn-small btn-primary" type="submit">নাম যোগ করুন</button></form>
  </section>

  <section class="section danger-zone"><h2>সাবধান</h2>
  ${isTripOwner() ? `
    ${(tripData.members || []).length > 1
      ? `<p class="muted">⚠️ এই ট্রিপে ${bnNum(tripData.members.length)} জন সদস্য আছে। মুছলে সবার কাছ থেকে ট্রিপ মুছে যাবে, সবাই 🔔 খবর পাবে।</p>` : ''}
    <button class="btn btn-danger" id="deleteTrip"><span aria-hidden="true">🗑️</span> এই ট্রিপ মুছে ফেলুন</button>`
    : `<p class="muted small">ট্রিপ ছেড়ে গেলে আর দেখতে পারবেন না; আপনার যোগ করা খরচ হিসাবের জন্য থেকে যাবে।</p>
    <button class="btn btn-danger" id="leaveTrip">এই ট্রিপ ছেড়ে যান</button>`}
  </section>`;

  const post = (btn, collection, bodyObj, msg) => guard(btn, async () => {
    await api(`/trips/${t.id}/${collection}`, { method:'POST', body: bodyObj,
      idempotencyKey: idemKeyFor(btn) });
    clearIdemKey(btn);
    if (msg) toast(msg);
    await renderTrip(t.id);
  });
  document.getElementById('addPerson').addEventListener('submit', (e) => {
    e.preventDefault();
    post(e.target.querySelector('[type=submit]'), 'people',
      { name: e.target.name.value }, 'নাম যোগ হয়েছে ✓');
  });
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
    (name) => `“${name}”-কে এই ট্রিপ থেকে মুছে ফেলবেন?\nতাঁর দেওয়া খরচ হিসাব মেলাতে “সবাই মিলে দিয়েছে” ধরা হবে।`,
    'নাম মুছে ফেলা হয়েছে।');
  document.getElementById('deleteTrip')?.addEventListener('click', (e) => {
    const memberCount = (tripData.members || []).length;
    if (!confirm(memberCount > 1
      ? `সত্যিই “${t.name}” ট্রিপ মুছে ফেলবেন? ${bnNum(memberCount)} জন সদস্যের সবার কাছ থেকে মুছে যাবে, সবাই 🔔 খবর পাবে। ফেরত আনা যাবে না।`
      : `সত্যিই “${t.name}” ট্রিপ মুছে ফেলবেন? সব খরচ/পরিকল্পনা মুছে যাবে, ফেরত আনা যাবে না।`)) return;
    guard(e.currentTarget, async () => {
      await api(`/trips/${t.id}`, { method:'DELETE' });
      toast('ট্রিপ মুছে ফেলা হয়েছে।'); location.hash = '#/trips';
    });
  });

  /* Members: invite picker (owner), invite link, remove, leave. */
  body.querySelectorAll('[data-remove-member]').forEach((b) =>
    b.addEventListener('click', () => {
      if (!confirm(`“${b.dataset.delLabel}”-কে এই ট্রিপ থেকে বাদ দেবেন? তাঁর যোগ করা খরচ হিসাবের জন্য থেকে যাবে।`)) return;
      guard(b, async () => {
        await api(`/trips/${t.id}/members/${b.dataset.removeMember}`, { method: 'DELETE' });
        toast('সদস্য বাদ দেওয়া হয়েছে।'); await renderTrip(t.id);
      });
    }));
  document.getElementById('leaveTrip')?.addEventListener('click', (e) => {
    if (!confirm('এই ট্রিপ ছেড়ে যাবেন? আপনার যোগ করা খরচ হিসাবের জন্য থেকে যাবে, কিন্তু ট্রিপ আর দেখতে পারবেন না।')) return;
    guard(e.currentTarget, async () => {
      await api(`/trips/${t.id}/leave`, { method: 'POST', body: {} });
      toast('ট্রিপ ছেড়ে গেছেন।'); location.hash = '#/trips';
    });
  });
  document.getElementById('makeInviteLink')?.addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      const data = await api(`/trips/${t.id}/invite-link`, { method: 'POST', body: {} });
      const out = document.getElementById('inviteLinkOut');
      out.innerHTML = `<div class="field"><label for="inviteLinkInput">ডাকার লিংক (৭ দিন চলবে — যোগ দিতে ফ্রি অ্যাকাউন্টে লগইন লাগবে)</label>
        <input id="inviteLinkInput" type="text" readonly value="${esc(data.url)}"></div>
        <div class="share-row">
          <button class="btn" id="copyInviteLink">📋 লিংক কপি করুন</button>
          <a class="btn btn-primary" target="_blank" rel="noopener"
            href="https://wa.me/?text=${encodeURIComponent(`ছুটি প্ল্যান-এ আমাদের “${t.name}” ট্রিপে যোগ দাও 👉 ${data.url} (যোগ দিতে ফ্রি অ্যাকাউন্টে লগইন লাগবে)`)}">WhatsApp-এ পাঠান</a>
        </div>`;
      document.getElementById('copyInviteLink').addEventListener('click', () =>
        copyText(data.url, 'ডাকার লিংক কপি হয়েছে 📋'));
    }));
  body.querySelectorAll('[data-revoke-link]').forEach((b) =>
    b.addEventListener('click', () => {
      if (!confirm('এই ডাকার লিংক বাতিল করবেন? যাদের কাছে লিংক আছে তারা আর যোগ দিতে পারবে না।')) return;
      guard(b, async () => {
        await api(`/trips/${t.id}/invite-link/${b.dataset.revokeLink}`, { method: 'DELETE' });
        toast('ডাকার লিংক বাতিল হয়েছে।'); await renderTrip(t.id);
      });
    }));
  const picker = document.getElementById('invitePicker');
  if (picker && isTripOwner()) {
    api('/friends').then((data) => {
      if (!picker.isConnected) return;
      const memberIds = new Set((tripData.members || []).map((m) => m.user_id));
      const pendingIds = new Set((tripData.pending_invites || []).map((i) => i.invitee_id));
      const candidates = data.friends.filter((f) => !memberIds.has(f.user.id));
      if (!data.friends.length) {
        picker.innerHTML = '<p class="muted">বন্ধুকে ডাকতে আগে <a href="#/friends">বন্ধু যোগ করুন</a>, অথবা নিচের ডাকার লিংক পাঠান।</p>';
        return;
      }
      if (!candidates.length) {
        picker.innerHTML = '<p class="muted small">সব বন্ধুই এই ট্রিপে আছে বা ডাক পেয়েছে।</p>';
        return;
      }
      picker.innerHTML = `<h3>বন্ধুকে ডাকুন</h3>
        <p class="muted small">ডাকলে বন্ধুর 🔔 খবর-এ ডাক যাবে। বন্ধুকে বলুন খবর দেখতে —
        সেখানে ‘যোগ দিন’ চাপলেই সে এই ট্রিপের সদস্য হবে।</p>
        ${candidates.map((f) => `<label class="check-row invite-picker-row">
          <input type="checkbox" class="check" data-invite-friend="${esc(f.user.id)}"
            ${pendingIds.has(f.user.id) ? 'disabled' : ''}>
          ${avatarHtml(f.user)}
          <span class="grow"><strong>${esc(f.user.name)}</strong>
            ${f.user.username ? `<span class="muted small">@${esc(f.user.username)}</span>` : ''}</span>
          ${pendingIds.has(f.user.id) ? '<span class="role-chip">ডাকা হয়েছে — উত্তরের অপেক্ষায়</span>' : ''}
        </label>`).join('')}
        <p><button class="btn btn-small btn-primary" id="sendInvites">ডাক পাঠান</button></p>`;
      document.getElementById('sendInvites').addEventListener('click', (e) => {
        const ids = [...picker.querySelectorAll('[data-invite-friend]:checked')]
          .map((c) => c.dataset.inviteFriend);
        if (!ids.length) { toast('কাকে ডাকবেন টিক দিন।'); return; }
        guard(e.currentTarget, async () => {
          const res = await api(`/trips/${t.id}/invites`,
            { method: 'POST', body: { user_ids: ids },
              idempotencyKey: idemKeyFor(e.currentTarget) });
          clearIdemKey(e.currentTarget);
          toast(res.invited.length
            ? `${bnNum(res.invited.length)} জনকে ডাকা হয়েছে ✅ বন্ধুকে বলুন 🔔 খবর দেখতে।`
            : 'ডাক পাঠানো যায়নি — হয়তো আগেই ডাকা হয়েছে, বা সে সম্প্রতি না বলেছে।');
          await renderTrip(t.id);
        });
      });
    }).catch(() => {
      if (picker.isConnected)
        picker.innerHTML = '<p class="muted small">বন্ধুদের তালিকা আসেনি। ডাকার লিংক ব্যবহার করুন।</p>';
    });
  }
}

/* ---------- friends / username / notifications ---------- */
let unreadCount = 0, chatUnreadCount = 0, unreadTimer = null;
/* Badge poll hits the count-only endpoint (audit-2); the full খবর list
   is fetched only when the খবর page opens. */
let tripBadgeCheckedAt = 0;
async function refreshUnread() {
  if (!me) { unreadSeq++; unreadCount = 0; chatUnreadCount = 0;
    updateBellBadge(); updateChatBadge(); return; }
  const seq = ++unreadSeq;
  const meId = me.id;
  try {
    const data = await api('/notifications/unread-count');
    if (seq !== unreadSeq || !me || me.id !== meId) return;
    unreadCount = data.unread || 0;
    chatUnreadCount = data.chat_unread || 0;
  } catch { /* polling is best-effort; bell still works on click */ }
  if (seq !== unreadSeq || !me || me.id !== meId) return;
  updateBellBadge(); updateChatBadge();
}
function startUnreadPolling() {
  clearInterval(unreadTimer);
  if (!me) return;
  refreshUnread();
  /* Pause while the tab is hidden; refresh at once when it returns. */
  unreadTimer = setInterval(() => {
    if (!document.hidden) refreshUnread();
  }, 60000);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && me) refreshUnread();
});
const addLink = (username) => `${location.origin}/add/@${username}`;
/* Share text is truthful: free, but an account/login is needed. */
const shareText = () =>
  `ছুটি প্ল্যান-এ আমার সঙ্গে ট্রিপের হিসাব রাখতে আমাকে বন্ধু বানাও। `
  + `অ্যাকাউন্ট ফ্রি, তবে লগইন/অ্যাকাউন্ট লাগবে। আমার আইডি নাম: @${me.username} 👉 ${addLink(me.username)}`;

/* আইডি নাম card. context: 'trips' | 'friends' | 'profile'.
   The claim card is dismissible everywhere except profile, where it
   always reappears so the user can still claim/change it (audit-2). */
function usernameCardDismissed() {
  try { return Boolean(localStorage.getItem('usernameCardDismissed:' + me.id)); }
  catch { return false; }
}
function usernameCardHtml(context = 'profile') {
  if (!me) return '';
  if (!me.username) {
    if (context !== 'profile' && usernameCardDismissed()) return '';
    return `<section class="section" id="usernameCard">
    ${context !== 'profile'
      ? '<button class="dismiss-btn card-dismiss" id="usernameDismiss" aria-label="আইডি নামের বার্তা বন্ধ করুন">✕</button>' : ''}
    <h2><span aria-hidden="true">👥</span> আপনার আইডি নাম বাছুন</h2>
    <p class="muted">আইডি নাম থাকলে বন্ধুরা আপনাকে খুঁজে বন্ধু বানাতে পারবে, আর
    একসাথে ট্রিপের হিসাব রাখা যাবে। ${USERNAME_HINT}</p>
    <div id="usernameMsg"></div>
    <form class="inline-form" id="usernameForm" novalidate>
      <label class="sr-only" for="usernameInput">আইডি নাম</label>
      <input id="usernameInput" type="text" autocomplete="username"
        placeholder="যেমন: shakil99" aria-describedby="usernameHint usernameErr">
      <button class="btn btn-small btn-primary" type="submit">আইডি নাম রাখুন</button>
    </form>
    <p class="muted small" id="usernameHint">যেমন: <strong>@shakil99</strong> — পরে প্রোফাইল থেকেও রাখা যাবে।</p>
    <p class="field-error" id="usernameErr" role="alert" hidden></p>
  </section>`;
  }
  return `<section class="section ${context === 'friends' ? 'username-compact' : ''}">
    <h2><span aria-hidden="true">👥</span> আমার আইডি নাম</h2>
    <div class="username-big">@${esc(me.username)}</div>
    ${context === 'friends'
      ? '<p class="muted small username-compact-note">এই লিংক বন্ধুকে দিলে সে আপনাকে অনুরোধ পাঠাতে পারবে (ফ্রি অ্যাকাউন্টে লগইন লাগবে)।</p>'
      : `<p class="muted username-note">এই আইডি নাম বা নিচের লিংক বন্ধুকে দিলে
    সে আপনাকে বন্ধু হওয়ার অনুরোধ পাঠাতে পারবে। অ্যাকাউন্ট ফ্রি, তবে তার
    লগইন/অ্যাকাউন্ট লাগবে। আপনার ইমেইল বা ফোন নম্বর সে দেখতে পাবে না।</p>`}
    <div class="share-row">
      <button class="btn" id="copyUsername">📋 লিংক কপি করুন</button>
      <a class="btn btn-primary" id="whatsappShare" target="_blank" rel="noopener"
        href="https://wa.me/?text=${encodeURIComponent(shareText())}">WhatsApp-এ পাঠান</a>
    </div>
    <details class="username-change">
      <summary>আইডি নাম বদলান</summary>
      <div id="usernameMsg"></div>
      <form class="inline-form" id="usernameForm" novalidate>
        <label class="sr-only" for="usernameInput">নতুন আইডি নাম</label>
        <input id="usernameInput" type="text" autocomplete="username"
          value="${esc(me.username)}" aria-describedby="usernameHint usernameErr">
        <button class="btn btn-small btn-primary" type="submit">বদলান</button>
      </form>
      <p class="muted small" id="usernameHint">${USERNAME_HINT} বদলালে পুরনো লিংক আর কাজ করবে না। আবার বদলাতে ৩০ দিন অপেক্ষা করতে হবে।</p>
      <p class="field-error" id="usernameErr" role="alert" hidden></p>
    </details>
  </section>`;
}
function wireUsernameCard(rerender) {
  document.getElementById('usernameDismiss')?.addEventListener('click', () => {
    try { localStorage.setItem('usernameCardDismissed:' + me.id, '1'); } catch {}
    document.getElementById('usernameCard')?.remove();
    toast('ঠিক আছে — পরে প্রোফাইল থেকে আইডি নাম রাখতে পারবেন।');
  });
  document.getElementById('copyUsername')?.addEventListener('click', async (e) => {
    await copyText(addLink(me.username), 'লিংক কপি হয়েছে 📋');
    e.currentTarget.focus({ preventScroll: true });
  });
  const input = document.getElementById('usernameInput');
  const hint = document.getElementById('usernameHint');
  const errEl = document.getElementById('usernameErr');
  const showError = (text) => {
    if (errEl) { errEl.textContent = text || ''; errEl.hidden = !text; }
    input?.setAttribute('aria-invalid', text ? 'true' : 'false');
  };
  let checkTimer = null;
  input?.addEventListener('input', () => {
    clearTimeout(checkTimer);
    const value = input.value.trim().replace(/^@+/, '').toLowerCase();
    if (!value) { showError(''); return; }
    const localErr = usernameErrorBn(value);
    if (localErr) { showError(localErr); return; }
    showError('');
    checkTimer = setTimeout(async () => {
      try {
        const data = await api('/username/check?u=' + encodeURIComponent(value));
        if (document.getElementById('usernameInput') !== input) return;
        if (data.available) {
          showError('');
          if (hint) hint.textContent = `✅ @${data.username} আইডি নাম পাওয়া যাচ্ছে`;
        } else {
          showError(data.error
            || `❌ @${data.username} আইডি নাম আগেই কেউ নিয়েছে। অন্য একটা বাছুন।`);
        }
      } catch { /* inline hint only; submit still validates */ }
    }, 400);
  });
  document.getElementById('usernameForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = document.getElementById('usernameInput').value;
    const localErr = usernameErrorBn(value);
    if (localErr) { showError(localErr); input?.focus(); return; }
    const btn = e.target.querySelector('[type=submit]');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const data = await api('/profile/username', {
        method: 'PATCH', body: { username: value },
      });
      me.username = data.user.username;
      toast(`আইডি নাম রাখা হয়েছে: @${me.username} 🎉`);
      rerender();
    } catch (ex) {
      /* Inline Bangla error, not only a short toast (audit-2). */
      showError(ex.message || 'আইডি নাম রাখা যায়নি। আবার চেষ্টা করুন।');
      if (btn.isConnected) btn.disabled = false;
    }
  });
}

const friendRowHtml = (item, actions) => `<div class="row friend-row">
  ${avatarHtml(item.user)}
  <div class="grow"><strong>${esc(item.user.name)}</strong>
    ${item.user.username ? `<div class="muted small">@${esc(item.user.username)}</div>` : ''}</div>
  <div class="friend-actions">${actions}</div></div>`;

async function renderFriends() {
  if (!me) { location.hash = '#/login'; return; }
  $app.innerHTML = `<h1 class="page-title">বন্ধুরা</h1>` + skeletonHtml('বন্ধুদের তালিকা আসছে…');
  let data;
  try { data = await api('/friends'); }
  catch (ex) { errorPage('বন্ধুদের তালিকা আসেনি — ' + ex.message, renderFriends); return; }
  const btn = (attr, id, label, cls = '') =>
    `<button class="btn btn-small ${cls}" data-${attr}="${esc(id)}">${label}</button>`;
  $app.innerHTML = `<h1 class="page-title">বন্ধুরা</h1>
    ${usernameCardHtml('friends')}
    ${!me.username && usernameCardDismissed()
      ? `<section class="section section-quiet"><p class="muted">আইডি নাম রাখলে নিজের লিংক বন্ধুকে
         পাঠাতে পারবেন। <a href="#/profile">প্রোফাইল থেকে আইডি নাম রাখুন</a>।</p></section>` : ''}
    ${data.incoming.length ? `<section class="section section-prominent"><h2>আসা অনুরোধ</h2>
      <p class="muted small">এরা আপনাকে বন্ধু হতে চায়। ‘রাজি আছি’ চাপলেই বন্ধু হয়ে যাবেন।</p>
      ${data.incoming.map((i) => `<div class="request-card">${friendRowHtml(i,
        '<span class="role-chip">বন্ধু হতে চায়</span>')}
        <div class="request-actions">
          ${btn('accept-friend', i.friendship_id, 'রাজি আছি', 'btn-primary')}
          ${btn('decline-friend', i.friendship_id, 'না')}
        </div></div>`).join('')}</section>` : ''}
    <section class="section"><h2>বন্ধু যোগ করুন</h2>
      <p class="muted">বন্ধুর আইডি নাম দিয়ে অনুরোধ পাঠান — সে 🔔 খবর-এ ‘রাজি আছি’ চাপলেই বন্ধু হবেন, তারপর একসাথে ট্রিপের হিসাব রাখা যাবে।</p>
      <form class="inline-form" id="addFriendForm" novalidate>
        <label class="sr-only" for="friendUsername">বন্ধুর আইডি নাম</label>
        <input id="friendUsername" type="text" placeholder="যেমন: @rakib99">
        <button class="btn btn-small btn-primary" type="submit">অনুরোধ পাঠান</button>
      </form>
      <div id="addFriendMsg"></div>
      <p class="muted small">আপনার ইমেইল বা ফোন নম্বর বন্ধুরা দেখতে পাবে না।</p>
    </section>
    <section class="section"><h2>আমার বন্ধুরা</h2>
      ${data.friends.length ? data.friends.map((i) => friendRowHtml(i,
        `<details class="friend-menu">
          <summary aria-label="${esc(i.user.name)}-এর জন্য আরো কাজ">⋯</summary>
          <div class="friend-menu-items">
            ${btn('remove-friend', i.friendship_id, 'বাদ দিন')}
            ${btn('block-friend', i.friendship_id, 'ব্লক করুন', 'btn-danger')}
          </div></details>`)).join('')
        : `<div class="empty empty-state"><div class="empty-icon" aria-hidden="true">👥</div>
            <h2>এখনো কোনো বন্ধু নেই</h2>
            <p>বন্ধুর আইডি নাম দিয়ে প্রথম অনুরোধটা পাঠান।</p>
            <button class="btn btn-primary" id="emptyAddFriend">বন্ধু যোগ করুন</button></div>`}
    </section>
    ${data.outgoing.length ? `<section class="section section-quiet"><h2>পাঠানো অনুরোধ</h2>
      <p class="muted small">বন্ধুকে বলুন 🔔 খবর দেখতে — সেখানে ‘রাজি আছি’ চাপলেই বন্ধু হবেন।</p>
      ${data.outgoing.map((i) => friendRowHtml(i,
        '<span class="role-chip">উত্তরের অপেক্ষায়</span>' + btn('cancel-friend', i.friendship_id, 'বাতিল করুন'))).join('')}
    </section>` : ''}
    ${data.blocked.length ? `<section class="section section-quiet muted-section"><h2>ব্লক করা</h2>
      ${data.blocked.map((i) => friendRowHtml(i,
        btn('unblock-friend', i.friendship_id, 'ব্লক তুলুন'))).join('')}</section>` : ''}`;
  wireUsernameCard(renderFriends);
  document.getElementById('emptyAddFriend')?.addEventListener('click', () => {
    const input = document.getElementById('friendUsername');
    input.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    input.focus({ preventScroll: true });
  });
  document.getElementById('addFriendForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const username = document.getElementById('friendUsername').value.trim();
    if (!username) { toast('বন্ধুর আইডি নাম লিখুন — যেমন @rakib99'); return; }
    guard(e.target.querySelector('[type=submit]'), async () => {
      const res = await api('/friends/request', { method: 'POST',
        body: { username }, idempotencyKey: idemKeyFor(e.target) });
      clearIdemKey(e.target);
      toast(`${res.user.name}-কে অনুরোধ পাঠানো হয়েছে ✅ বন্ধুকে বলুন 🔔 খবর দেখতে।`);
      await renderFriends();
    });
  });
  const act = (attr, fn, confirmText) =>
    document.querySelectorAll(`[data-${attr}]`).forEach((b) =>
      b.addEventListener('click', () => {
        if (confirmText && !confirm(confirmText)) return;
        guard(b, async () => { await fn(b.dataset[attr.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]); await renderFriends(); refreshUnread(); });
      }));
  act('accept-friend', (id) => api(`/friends/${id}/accept`, { method: 'POST', body: {} })
    .then(() => toast('বন্ধু হয়ে গেছেন 🎉')));
  act('decline-friend', (id) => api(`/friends/${id}/decline`, { method: 'POST', body: {} })
    .then(() => toast('না বলেছেন।')));
  act('remove-friend', (id) => api(`/friends/${id}`, { method: 'DELETE' }),
    'সত্যিই বাদ দেবেন?');
  act('cancel-friend', (id) => api(`/friends/${id}`, { method: 'DELETE' }),
    'অনুরোধ বাতিল করবেন?');
  act('block-friend', (id) => api(`/friends/${id}/block`, { method: 'POST', body: {} })
    .then(() => toast('ব্লক করা হয়েছে।')),
    'ব্লক করলে সে আর আপনাকে অনুরোধ পাঠাতে বা খুঁজে পাবে না। একসাথে থাকা ট্রিপ থেকেও সে বাদ যাবে (খরচের হিসাব থেকে যাবে)। সত্যিই ব্লক করবেন?');
  act('unblock-friend', (id) => api(`/friends/${id}/unblock`, { method: 'POST', body: {} })
    .then(() => toast('ব্লক তোলা হয়েছে।')));
}

/* Profile page (research: Airbnb/Google account pattern — identity
   header first with one clear edit action, then grouped labelled
   sections, one action per row, danger zone last and quiet).
   Simple Bangla, mobile-first, real data only. */
async function renderProfile() {
  if (!me) { location.hash = '#/login'; return; }
  $app.innerHTML = `<h1 class="page-title">আমার প্রোফাইল</h1>`
    + skeletonHtml('প্রোফাইল আসছে…');
  let stats = null; // null = unknown, never rendered as a real 0
  try {
    const data = await api('/profile');
    me = { ...me, ...data.user };
    stats = data.stats;
    renderAuthArea();
  } catch { /* header renders from /auth/me; stats show — + retry */ }
  const statNum = (v) => stats ? bnNum(v) : '—';
  const memberSince = me.created_at
    ? bnDate(String(me.created_at).slice(0, 10)) : '';
  $app.innerHTML = `<h1 class="page-title">আমার প্রোফাইল</h1>
    <section class="section profile-head">
      <div class="profile-avatar-wrap">
        ${avatarHtml(me, 'avatar-xl')}
        <button type="button" class="avatar-edit-btn" id="avatarEditBtn"
          aria-label="প্রোফাইলের ছবি ${me.avatar_url ? 'বদলান' : 'যোগ করুন'}">
          <span aria-hidden="true">📷</span></button>
        <input type="file" id="avatarFile" class="sr-only"
          accept="image/jpeg,image/png,image/webp"
          aria-label="প্রোফাইলের ছবি বাছুন">
      </div>
      <div class="profile-id">
        <h2 class="profile-name">${esc(me.name)}</h2>
        <div class="muted">${me.username ? '@' + esc(me.username) + ' · ' : ''}${esc(me.email)}</div>
        ${memberSince ? `<div class="muted small">ছুটি প্ল্যান-এ আছেন ${esc(memberSince)} থেকে</div>` : ''}
      </div>
      <div class="profile-stats" aria-label="আপনার হিসাব">
        <a class="stat" href="#/trips"><strong class="num">${statNum(stats?.trips)}</strong><span>🧳 ট্রিপ</span></a>
        <a class="stat" href="#/friends"><strong class="num">${statNum(stats?.friends)}</strong><span>👥 বন্ধু</span></a>
        <a class="stat" href="#/notifications"><strong class="num">${statNum(stats?.unread)}</strong><span>🔔 খবর</span></a>
      </div>
      ${stats ? '' : '<p class="muted small">হিসাব আনা যায়নি। <button type="button" class="btn btn-small" id="statsRetry">আবার চেষ্টা করুন</button></p>'}
      <div id="avatarMsg"></div>
      <div class="share-row">
        <button class="btn btn-primary" id="avatarPickBtn">${me.avatar_url ? '📷 ছবি বদলান' : '📷 ছবি যোগ করুন'}</button>
        ${me.avatar_url ? '<button class="btn btn-danger" id="avatarRemoveBtn">ছবি মুছুন</button>' : ''}
      </div>
      <p class="muted small">ছবি বন্ধুরা আর ট্রিপের সদস্যরা দেখতে পাবেন।
      JPG, PNG বা WebP — বড় ছবি নিজে থেকে ছোট করে নেওয়া হবে।</p>
    </section>

    <section class="section">
      <h2>আমার তথ্য</h2>
      <form id="nameForm" novalidate>
        <div class="field"><label for="profileName">আপনার নাম</label>
          <input id="profileName" type="text" maxlength="80" autocomplete="name"
            value="${esc(me.name)}"></div>
        <p class="field-error" id="nameErr" role="alert" hidden></p>
        <button class="btn btn-primary" type="submit">নাম সংরক্ষণ করুন</button>
      </form>
      <div class="row"><div class="grow">
        <div class="muted small">ইমেইল (লগইনের জন্য)</div>
        <strong>${esc(me.email)}</strong></div>
        <span class="role-chip">${me.has_google ? 'Google যুক্ত ✅' : 'পাসওয়ার্ড লগইন'}</span></div>
      <p class="muted small">ইমেইল বন্ধুরা দেখতে পাবে না।</p>
    </section>

    ${usernameCardHtml('profile')}

    <section class="section">
      <h2>তাড়াতাড়ি যান</h2>
      <nav class="profile-links" aria-label="প্রোফাইল থেকে যাওয়া">
        <a class="profile-link" href="#/trips"><span aria-hidden="true">🧳</span> আমার ট্রিপ <span class="muted num">${stats ? bnNum(stats.trips) + 'টা' : '—'}</span><span aria-hidden="true">›</span></a>
        <a class="profile-link" href="#/friends"><span aria-hidden="true">👥</span> বন্ধুরা <span class="muted num">${stats ? bnNum(stats.friends) + ' জন' : '—'}</span><span aria-hidden="true">›</span></a>
        <a class="profile-link" href="#/notifications"><span aria-hidden="true">🔔</span> খবর ${!stats ? '<span class="muted">—</span>' : stats.unread ? `<span class="role-chip owner num">${bnNum(stats.unread)}টা নতুন</span>` : '<span class="muted">নতুন কিছু নেই</span>'}<span aria-hidden="true">›</span></a>
      </nav>
    </section>

    ${isStandaloneApp() ? '' : `<section class="section">
      <h2>📱 মোবাইল অ্যাপ</h2>
      <p class="muted">ছুটি প্ল্যান ফোনে অ্যাপ হিসেবে ইনস্টল করুন — home screen থেকে
      এক চাপে খুলবে, ইন্টারনেট না থাকলেও জায়গার গাইড দেখা যাবে। ফ্রি।</p>
      <button type="button" class="btn btn-primary" id="profileInstallBtn">📱 অ্যাপ ইনস্টল করুন</button>
    </section>`}

    <section class="section">
      <h2>message-এর খবর</h2>
      <label class="switch-row">
        <span>ট্রিপে নতুন message এলে খবরে জানান
          <span class="muted small" style="display:block">বন্ধ থাকলে শুধু ট্রিপের ভিতরে লাল সংখ্যা দেখাবে। চালু থাকলেও ঘণ্টায় সর্বোচ্চ একটা খবর আসবে।</span></span>
        <input type="checkbox" id="msgNotifySwitch" ${me.message_notify ? 'checked' : ''}
          aria-label="message-এর খবর পেতে চাই">
      </label>
    </section>

    <section class="section">
      <h2>নিরাপত্তা</h2>
      <div id="accountMsg"></div>
      ${me.has_google
        ? '<p class="muted">✅ Google অ্যাকাউন্ট যুক্ত করা আছে — Google দিয়েও লগইন করতে পারবেন।</p>'
        : `<p class="muted">Google অ্যাকাউন্ট যুক্ত করলে পাসওয়ার্ড ছাড়াই লগইন করতে পারবেন।</p>
           ${googleButtonHtml('googleLinkBtn', 'Google অ্যাকাউন্ট যুক্ত করুন')}`}
      ${me.has_password === false
        ? '<p class="muted small">আপনার অ্যাকাউন্টে পাসওয়ার্ড নেই — Google দিয়েই লগইন হয়।</p>'
        : `<details class="profile-details">
        <summary>পাসওয়ার্ড বদলান</summary>
        <form id="passwordForm" novalidate>
          ${passwordField('currentPassword', 'বর্তমান পাসওয়ার্ড', 'current-password')}
          ${passwordField('newPassword', 'নতুন পাসওয়ার্ড', 'new-password',
            'কমপক্ষে ৮ অক্ষর — শুধু সংখ্যা নয়, সাধারণ পাসওয়ার্ড নয়।', true)}
          <p class="field-error" id="passwordErr" role="alert" hidden></p>
          <button class="btn btn-primary" type="submit">পাসওয়ার্ড বদলান</button>
          <p class="muted small">বদলালে অন্য সব জায়গা (অন্য ফোন/ব্রাউজার) থেকে লগআউট হয়ে যাবে।</p>
        </form></details>`}
    </section>

    <section class="section">
      <button class="btn btn-big" id="profileLogout">লগআউট করুন</button>
    </section>

    <section class="section danger-zone">
      <h2>অ্যাকাউন্ট মুছুন</h2>
      <p class="muted">অ্যাকাউন্ট মুছলে আপনার একার ট্রিপ, বন্ধু তালিকা আর খবর
      চিরদিনের জন্য মুছে যাবে — ফেরত আনা যাবে না।
      বন্ধুদের সঙ্গে ভাগ করা ট্রিপ মুছবে না: সবচেয়ে পুরনো সদস্য মালিক হবেন,
      আর আপনার খরচের হিসাবও ট্রিপে থেকে যাবে।</p>
      ${me.has_password === false
        ? `<div class="field"><label for="deleteConfirm">নিশ্চিত করতে আপনার ইমেইল লিখুন</label>
             <input id="deleteConfirm" type="email" autocomplete="email" placeholder="${esc(me.email)}"></div>`
        : passwordField('deletePassword', 'নিশ্চিত করতে পাসওয়ার্ড দিন', 'current-password')}
      <button class="btn btn-danger" id="deleteAccountBtn">অ্যাকাউন্ট চিরদিনের জন্য মুছুন</button>
    </section>`;
  wireUsernameCard(renderProfile);
  document.getElementById('msgNotifySwitch')?.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    e.target.disabled = true;
    try {
      await api('/profile/message-notify', { method: 'PATCH', body: { enabled } });
      me.message_notify = enabled;
      toast(enabled ? 'message-এর খবর চালু হয়েছে' : 'message-এর খবর বন্ধ হয়েছে');
    } catch (ex) { e.target.checked = !enabled; toast(ex.message); }
    finally { e.target.disabled = false; }
  });
  document.getElementById('profileInstallBtn')
    ?.addEventListener('click', () => promptInstall());
  wirePasswordToggles();
  const msg = consumeAuthMsg();
  if (msg) {
    document.getElementById('accountMsg').innerHTML =
      `<div class="${msg.ok ? 'notice' : 'error'}" role="${msg.ok ? 'status' : 'alert'}">${esc(msg.text)}</div>`;
  }
  wireGoogleButton('googleLinkBtn', (text) => {
    document.getElementById('accountMsg').innerHTML = `<div class="error" role="alert">${esc(text)}</div>`;
  });

  /* --- profile picture: pick -> centre-crop square 256px -> compress
     -> preview in place -> upload. Server re-validates everything. */
  const fileInput = document.getElementById('avatarFile');
  const avatarMsg = document.getElementById('avatarMsg');
  const showAvatarMsg = (text, ok) => {
    avatarMsg.innerHTML = text
      ? `<div class="${ok ? 'notice' : 'error'}" role="${ok ? 'status' : 'alert'}">${esc(text)}</div>` : '';
  };
  const pick = () => fileInput.click();
  document.getElementById('avatarEditBtn').addEventListener('click', pick);
  document.getElementById('statsRetry')?.addEventListener('click', () => renderProfile());
  document.getElementById('avatarPickBtn').addEventListener('click', pick);
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      showAvatarMsg('এই ধরনের ছবি চলবে না। JPG, PNG বা WebP ছবি বাছুন।'); return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showAvatarMsg('ছবিটা খুব বড়। ছোট ছবি বাছুন।'); return;
    }
    showAvatarMsg('ছবি তৈরি হচ্ছে…', true);
    try {
      const dataUrl = await cropAvatarDataUrl(file);
      const res = await api('/profile/avatar', { method: 'POST', body: { image: dataUrl } });
      me.avatar_url = res.avatar_url;
      renderAuthArea();
      toast('প্রোফাইলের ছবি রাখা হয়েছে 📷');
      await renderProfile();
    } catch (ex) {
      showAvatarMsg(ex.message || 'ছবি রাখা যায়নি। আবার চেষ্টা করুন।');
    }
  });
  document.getElementById('avatarRemoveBtn')?.addEventListener('click', (e) => {
    if (!confirm('প্রোফাইলের ছবি মুছে ফেলবেন? নামের প্রথম অক্ষর দেখা যাবে।')) return;
    guard(e.currentTarget, async () => {
      await api('/profile/avatar', { method: 'DELETE' });
      me.avatar_url = null;
      renderAuthArea();
      toast('ছবি মুছে ফেলা হয়েছে।');
      await renderProfile();
    });
  });

  /* --- name edit --- */
  document.getElementById('nameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('profileName').value.trim();
    const errEl = document.getElementById('nameErr');
    if (!name) {
      errEl.textContent = 'নাম খালি রাখা যাবে না।'; errEl.hidden = false; return;
    }
    errEl.hidden = true;
    guard(e.target.querySelector('[type=submit]'), async () => {
      const res = await api('/profile', { method: 'PATCH', body: { name } });
      me.name = res.user.name;
      renderAuthArea();
      toast('নাম সংরক্ষণ হয়েছে ✅');
      await renderProfile();
    });
  });

  /* --- password change --- */
  document.getElementById('passwordForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const errEl = document.getElementById('passwordErr');
    guard(e.target.querySelector('[type=submit]'), async () => {
      try {
        const res = await api('/profile/password', {
          method: 'POST',
          body: {
            current_password: document.getElementById('currentPassword').value,
            new_password: document.getElementById('newPassword').value,
          },
        });
        errEl.hidden = true;
        toast(res.message || 'পাসওয়ার্ড বদলে গেছে ✅');
        await renderProfile();
      } catch (ex) {
        errEl.textContent = ex.message; errEl.hidden = false;
        throw ex;
      }
    });
  });

  document.getElementById('profileLogout').addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      let logoutOk = true;
      try { await api('/auth/logout', { method: 'POST', body: {} }); }
      catch { logoutOk = false; }
      me = null; unreadCount = 0; chatUnreadCount = 0; clearInterval(unreadTimer);
      sessionStorage.removeItem('prefillTrip');
      renderAuthArea();
      toast(logoutOk ? 'লগআউট হয়েছে।'
        : 'লগআউট নিশ্চিত হয়নি — ইন্টারনেট দেখে আবার চেষ্টা করুন।');
      location.hash = '#/';
    }));
  document.getElementById('deleteAccountBtn').addEventListener('click', (e) => {
    if (!confirm('সত্যিই অ্যাকাউন্ট মুছে ফেলবেন? আপনার একার ট্রিপ মুছে যাবে। '
      + 'ভাগ করা ট্রিপে সবচেয়ে পুরনো সদস্য মালিক হবেন, ট্রিপটা থেকে যাবে। ফেরত আনা যাবে না।')) return;
    guard(e.currentTarget, async () => {
      const body = me.has_password === false
        ? { confirm_email: document.getElementById('deleteConfirm').value }
        : { password: document.getElementById('deletePassword').value };
      await api('/auth/account', { method: 'DELETE', body });
      me = null; unreadCount = 0; chatUnreadCount = 0; clearInterval(unreadTimer);
      renderAuthArea();
      toast('অ্যাকাউন্ট মুছে ফেলা হয়েছে।');
      location.hash = '#/';
    });
  });
}

/* Centre-crop to a 256x256 square and compress (WebP, JPEG fallback)
   so uploads stay ~15-40KB even from a big phone photo. EXIF rotation
   is honoured via createImageBitmap where available. */
async function cropAvatarDataUrl(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('ছবিটা খোলা যায়নি। অন্য ছবি বাছুন।')); };
      img.src = url;
    });
  }
  const w = bitmap.width, h = bitmap.height;
  if (!w || !h) throw new Error('ছবিটা খোলা যায়নি। অন্য ছবি বাছুন।');
  const side = Math.min(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 256, 256);
  bitmap.close?.();
  for (const [type, quality] of [['image/webp', 0.85], ['image/webp', 0.7],
    ['image/jpeg', 0.85], ['image/jpeg', 0.7]]) {
    const url = canvas.toDataURL(type, quality);
    if (url.startsWith(`data:${type}`) && url.length < 130000) return url;
  }
  throw new Error('ছবিটা ছোট করা যায়নি। অন্য ছবি বাছুন।');
}

function timeAgoBn(iso) {
  const then = new Date(String(iso).replace(' ', 'T') + (String(iso).includes('T') ? '' : 'Z'));
  const mins = Math.max(0, Math.floor((Date.now() - then.getTime()) / 60000));
  if (mins < 1) return 'এইমাত্র';
  if (mins < 60) return `${bnNum(mins)} মিনিট আগে`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${bnNum(hours)} ঘণ্টা আগে`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${bnNum(days)} দিন আগে` : bnDate(String(iso).slice(0, 10));
}

async function renderNotifications() {
  if (!me) { location.hash = '#/login'; return; }
  const nav = navSeq;
  $app.innerHTML = `<h1 class="page-title">খবর</h1>` + skeletonHtml('খবর আসছে…');
  let data;
  try { data = await api('/notifications'); }
  catch (ex) { if (nav === navSeq) errorPage('খবর আসেনি — ' + ex.message, renderNotifications); return; }
  if (nav !== navSeq) return;
  /* Acted-on items show their settled state with disabled buttons —
     re-tapping never errors (audit-2). */
  const actionsHtml = (n) => {
    if (n.type === 'friend_request' && n.ref_id) {
      if (n.friend_status === 'pending')
        return `<div class="friend-actions notif-actions">
          <button class="btn btn-small btn-primary" data-notif-accept-friend="${esc(n.ref_id)}">রাজি আছি</button>
          <button class="btn btn-small" data-notif-decline-friend="${esc(n.ref_id)}">না</button></div>`;
      const label = n.friend_status === 'accepted' ? 'বন্ধু হয়ে গেছেন ✅'
        : n.friend_status === 'declined' ? 'না বলেছেন'
        : 'এই অনুরোধ আর চালু নেই';
      return `<div class="friend-actions notif-actions">
        <button class="btn btn-small" disabled>${label}</button></div>`;
    }
    if (n.type === 'trip_invite' && n.ref_id) {
      if (n.invite_status === 'pending')
        return `<div class="friend-actions notif-actions">
          <button class="btn btn-small btn-primary" data-notif-join="${esc(n.ref_id)}">যোগ দিন</button>
          <button class="btn btn-small" data-notif-decline-invite="${esc(n.ref_id)}">না</button></div>`;
      if (n.invite_status === 'accepted')
        return `<div class="friend-actions notif-actions">
          <button class="btn btn-small" disabled>যোগ দিয়েছেন ✅</button>
          ${n.trip_id ? `<a class="btn btn-small" href="#/trip/${esc(n.trip_id)}">ট্রিপ দেখুন</a>` : ''}</div>`;
      const label = n.invite_status === 'declined' ? 'না বলেছেন'
        : n.invite_status === 'expired' ? 'ডাকের মেয়াদ শেষ হয়ে গেছে'
        : 'এই ডাক আর চালু নেই';
      return `<div class="friend-actions notif-actions">
        <button class="btn btn-small" disabled>${label}</button></div>`;
    }
    if (n.type === 'message' && n.trip_id)
      return `<div class="friend-actions notif-actions">
        <a class="btn btn-small btn-primary" href="#/chats/${esc(n.trip_id)}">চ্যাট খুলুন</a></div>`;
    return '';
  };
  $app.innerHTML = `<h1 class="page-title">খবর</h1>
    <p class="muted">বন্ধুর অনুরোধ আর ট্রিপে ডাক এখানে আসে।</p>
    <section class="section">
    ${data.notifications.length ? data.notifications.map((n) => `
      <div class="row notif-row ${n.is_read ? '' : 'notif-unread'}">
        ${avatarHtml(n.actor_name
          ? { name: n.actor_name, avatar_url: n.actor_avatar_url }
          : { name: 'ছুটি প্ল্যান' })}
        <div class="grow"><div class="notif-text">${n.is_read ? '' : '<span class="notif-dot" aria-label="না-পড়া"></span>'}${esc(n.message)}</div>
          <div class="muted small">${esc(timeAgoBn(n.created_at))}</div>
          ${actionsHtml(n)}
        </div></div>`).join('')
      : '<div class="empty">কোনো খবর নেই।<br>বন্ধুর অনুরোধ বা ট্রিপে ডাক এলে এখানে দেখা যাবে।</div>'}
    </section>`;
  // Opening the page marks everything read; action buttons stay usable.
  api('/notifications/read', { method: 'POST', body: {} })
    .then(() => { unreadSeq++; unreadCount = 0; updateBellBadge();
      refreshUnread(); }).catch(() => {});
  const wire = (attr, fn) => document.querySelectorAll(`[data-${attr}]`).forEach((b) =>
    b.addEventListener('click', () => guard(b, async () => {
      await fn(b.dataset[attr.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]);
    })));
  wire('notif-accept-friend', async (id) => {
    const res = await api(`/friends/${id}/accept`, { method: 'POST', body: {} });
    toast(res.status === 'accepted' ? 'বন্ধু হয়ে গেছেন 🎉' : 'এই অনুরোধের উত্তর আগেই দেওয়া হয়েছে।');
    await renderNotifications();
  });
  wire('notif-decline-friend', async (id) => {
    await api(`/friends/${id}/decline`, { method: 'POST', body: {} });
    toast('না বলেছেন।');
    await renderNotifications();
  });
  wire('notif-join', async (id) => {
    const res = await api(`/invites/${id}/accept`, { method: 'POST', body: {} });
    if (res.status === 'accepted' && res.trip_id) {
      toast('ট্রিপে যোগ দিয়েছেন 🎉');
      location.hash = '#/trip/' + res.trip_id;
    } else {
      toast('এই ডাকের উত্তর আগেই দেওয়া হয়েছে।');
      await renderNotifications();
    }
  });
  wire('notif-decline-invite', async (id) => {
    await api(`/invites/${id}/decline`, { method: 'POST', body: {} });
    toast('না বলেছেন।');
    await renderNotifications();
  });
}

/* /add/@username landing (also reachable as #/add/@username).
   Copy is truthful per state (audit-2): login/account needed, free,
   email/phone never shown; the question is asked only when sending a
   request is actually possible. */
async function renderAdd(username) {
  $app.innerHTML = skeletonHtml('তথ্য আসছে…');
  let data;
  try { data = await api('/add/' + encodeURIComponent(username)); }
  catch (ex) {
    $app.innerHTML = `<h1 class="page-title">বন্ধু যোগ করুন</h1>
      <div class="error" role="alert">${esc(ex.message)}</div>
      <p><a class="btn btn-primary" href="#/friends">বন্ধুরা পাতায় যান</a></p>`;
    return;
  }
  const u = data.user;
  let heading = `${esc(u.name)}-এর সঙ্গে বন্ধু হোন`;
  let action = '';
  if (!me) {
    sessionStorage.setItem('pendingPath', '#/add/' + username);
    sessionStorage.setItem('loginBanner',
      `${u.name}-এর সঙ্গে বন্ধু হতে আগে লগইন করুন। অ্যাকাউন্ট ফ্রি — লগইন হলেই এখানে ফিরে আসবেন।`);
    action = `<p class="muted">বন্ধু হতে আগে লগইন করুন, অথবা ফ্রি অ্যাকাউন্ট খুলুন —
      তারপর এখানেই ফিরে আসবেন। আপনার ইমেইল বা ফোন নম্বর ${esc(u.name)} দেখতে পাবে না।</p>
      <p><a class="btn btn-primary btn-big" href="#/login">লগইন করুন</a></p>
      <p><a class="btn btn-big" href="#/signup">ফ্রি অ্যাকাউন্ট খুলুন</a></p>
      ${googleButtonHtml('addGoogleBtn')}`;
  } else if (data.relation === 'self') {
    heading = 'এটা আপনার নিজের লিংক';
    action = `<p class="muted">এটা আপনার নিজের আইডি নামের লিংক। লিংকটা বন্ধুকে পাঠান —
      সে এখান থেকে আপনাকে বন্ধু হওয়ার অনুরোধ পাঠাতে পারবে। তার ফ্রি
      অ্যাকাউন্টে লগইন লাগবে।</p>
      <p><button class="btn btn-primary" id="copyOwnAddLink">📋 লিংক কপি করুন</button></p>`;
  } else if (data.relation === 'friends') {
    heading = 'আপনারা আগেই বন্ধু ✅';
    action = `<p class="muted">${esc(u.name)} আগেই আপনার বন্ধু। ট্রিপে ডাকতে
      ট্রিপের পাতা থেকে ‘বন্ধুকে যোগ করুন’ চাপুন।</p>
      <p><a class="btn btn-primary" href="#/friends">বন্ধুরা দেখুন</a>
      <a class="btn" href="#/trips">আমার ট্রিপ</a></p>`;
  } else if (data.relation === 'pending-out') {
    heading = 'অনুরোধ পাঠানো হয়েছে';
    action = `<p class="muted">${esc(u.name)}-কে বন্ধু হওয়ার অনুরোধ আগেই পাঠানো হয়েছে —
      উত্তরের অপেক্ষা করুন। বন্ধুকে বলুন অ্যাপে 🔔 খবর দেখতে; সেখানে
      ‘রাজি আছি’ চাপলেই বন্ধু হবেন।</p>`;
  } else if (data.relation === 'pending-in') {
    heading = `${esc(u.name)} আপনাকে অনুরোধ পাঠিয়েছে`;
    action = `<p class="muted">এই মানুষটা আপনাকে আগেই বন্ধু হওয়ার অনুরোধ পাঠিয়েছে।</p>
      <p><a class="btn btn-primary" href="#/friends">বন্ধুরা পাতা থেকে রাজি আছি চাপুন</a></p>`;
  } else if (data.relation === 'declined-out') {
    heading = 'এখন অনুরোধ পাঠানো যাবে না';
    action = `<p class="muted">${esc(u.name)}-কে এখন আবার অনুরোধ পাঠানো যাবে না।
      কিছুদিন পরে আবার চেষ্টা করুন।</p>`;
  } else {
    /* relation 'none' or 'declined-in' (you declined before; you may send) */
    action = `<p>${esc(u.name)}-কে বন্ধু হওয়ার অনুরোধ পাঠাবেন? সে রাজি হলেই
      একসাথে ট্রিপের হিসাব রাখতে পারবেন। আপনার ইমেইল বা ফোন নম্বর সে দেখতে পাবে না।</p>
      <div id="addMsg"></div>
      <button class="btn btn-primary btn-big" id="sendFriendRequest">বন্ধু হওয়ার অনুরোধ পাঠান</button>`;
  }
  $app.innerHTML = `<div class="auth-wrap"><section class="section" style="text-align:center">
    <div style="display:flex;justify-content:center">${avatarHtml(u, 'avatar-lg')}</div>
    <h1 class="page-title" style="font-size:24px">${heading}</h1>
    <p class="muted">${esc(u.name)} · @${esc(u.username)}</p>
    ${action}
  </section></div>`;
  wireGoogleButton('addGoogleBtn', (text) => toast(text));
  document.getElementById('copyOwnAddLink')?.addEventListener('click', () =>
    copyText(addLink(u.username), 'লিংক কপি হয়েছে 📋'));
  document.getElementById('sendFriendRequest')?.addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      try {
        await api('/friends/request', { method: 'POST',
          body: { username: u.username },
          idempotencyKey: idemKeyFor(e.currentTarget) });
      } catch (ex) {
        const msgEl = document.getElementById('addMsg');
        if (msgEl) msgEl.innerHTML = `<div class="error" role="alert">${esc(ex.message)}</div>`;
        throw ex;
      }
      clearIdemKey(e.currentTarget);
      toast(`অনুরোধ পাঠানো হয়েছে ✅ ${u.name}-কে বলুন 🔔 খবর দেখতে।`);
      await renderAdd(username);
    }));
}

/* /join/<token> landing (also #/join/<token>). Truthful copy: joining
   needs a free account/login; budget stays hidden until joining. */
async function renderJoin(token) {
  $app.innerHTML = skeletonHtml('ডাকের তথ্য আসছে…');
  let data;
  try { data = await api('/join/' + encodeURIComponent(token)); }
  catch (ex) {
    $app.innerHTML = `<h1 class="page-title">ট্রিপে যোগ দিন</h1>
      <div class="error" role="alert">${esc(ex.message)}</div>
      <p><a class="btn btn-primary" href="#/">জায়গা খুঁজুন</a></p>`;
    return;
  }
  const t = data.trip;
  const ownerName = data.owner?.name || 'একজন বন্ধু';
  let action = '';
  if (data.already_member)
    action = `<p class="muted">✅ আপনি আগেই এই ট্রিপের সদস্য।</p>
      <p><a class="btn btn-primary btn-big" href="#/trips">আমার ট্রিপ দেখুন</a></p>`;
  else if (!me) {
    sessionStorage.setItem('pendingPath', '#/join/' + token);
    sessionStorage.setItem('loginBanner',
      `“${t.name}” ট্রিপে যোগ দিতে আগে লগইন করুন। অ্যাকাউন্ট ফ্রি — লগইন হলেই এখানে ফিরে আসবেন।`);
    action = `<p class="muted">যোগ দিতে আগে লগইন করুন, অথবা ফ্রি অ্যাকাউন্ট খুলুন —
      তারপর এখানেই ফিরে আসবেন। যোগ দেওয়া নিজে নিজে হয়ে যাবে না;
      আপনি ‘যোগ দিন’ বোতাম চাপলেই হবে।</p>
      <p><a class="btn btn-primary btn-big" href="#/login">লগইন করুন</a></p>
      <p><a class="btn btn-big" href="#/signup">ফ্রি অ্যাকাউন্ট খুলুন</a></p>
      ${googleButtonHtml('joinGoogleBtn')}`;
  } else action = `<div id="joinMsg"></div>
    <button class="btn btn-primary btn-big" id="joinTripBtn">এই ট্রিপে যোগ দিন</button>`;
  $app.innerHTML = `<div class="auth-wrap"><section class="section" style="text-align:center">
    <div style="font-size:44px" aria-hidden="true">🧳</div>
    <h1 class="page-title" style="font-size:24px">${esc(t.name)}</h1>
    <p class="muted">${esc(t.destination || '')}
      ${t.start_date ? '· ' + esc(bnDate(t.start_date)) : ''}${t.return_date ? ' → ' + esc(bnDate(t.return_date)) : ''}</p>
    <p>${esc(ownerName)} আপনাকে এই ট্রিপে যোগ দিতে ডেকেছে। যোগ দিলে একসাথে
    খরচ যোগ আর হিসাব মেলাতে পারবেন। যোগ দেওয়ার আগে বাজেট বা খরচ দেখা যাবে না।
    আপনার ইমেইল বা ফোন নম্বর কেউ দেখতে পাবে না।</p>
    ${data.expires_at ? `<p class="muted small">এই ডাকার লিংকের মেয়াদ ${esc(bnDate(String(data.expires_at).slice(0, 10)))} পর্যন্ত।</p>` : ''}
    ${action}
  </section></div>`;
  wireGoogleButton('joinGoogleBtn', (text) => toast(text));
  document.getElementById('joinTripBtn')?.addEventListener('click', (e) =>
    guard(e.currentTarget, async () => {
      const res = await api('/join/' + encodeURIComponent(token), { method: 'POST', body: {} });
      sessionStorage.removeItem('pendingPath');
      sessionStorage.removeItem('loginBanner');
      toast('ট্রিপে যোগ দিয়েছেন 🎉');
      location.hash = '#/trip/' + res.trip_id;
    }));
}

/* ---------- router / boot ---------- */
let firstRoute = true, lastPage = null, homeScrollY = 0;

/* Menu active state: same stroke-icon nav everywhere; current
   section gets .on + aria-current (topnav + mobile menu). */
function updateNavActive(page) {
  const key = (!page || page === 'spot') ? 'places'
    : (page === 'trips' || page === 'trip') ? 'trips' : page;
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === key;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}
async function route() {
  const nav = ++navSeq;
  // Hash may carry a query, e.g. #/reset?token=... (kept in the hash so the
  // token is never sent to the server or written to access logs).
  const raw = (location.hash || '#/').replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const [page, arg] = pathPart.split('/');
  updateNavActive(page);
  const query = new URLSearchParams(queryPart);
  document.body.classList.toggle('chat-fullscreen',
    page === 'chats' && Boolean(arg));
  /* No footer in the app-like areas: আমার ট্রিপ list + trip detail
     (fixed bottom tab bar instead) and chat inbox/chat. */
  document.body.classList.toggle('no-footer',
    ['trips', 'trip', 'chats'].includes(page));
  if (!(page === 'chats' && !arg)) stopInboxPolling();
  if (!(page === 'chats' && arg) && !(page === 'trip'))
    { stopChatPolling(); document.body.classList.remove('chat-open'); }
  if (!(page === 'chats' && arg))
    document.body.classList.remove('chat-fullscreen');
  /* Remember where the user was in the grid so Back returns them there. */
  if (lastPage === '' || lastPage === undefined) homeScrollY = window.scrollY;
  try { await routeInner(page, arg, query); }
  catch (ex) {
    if (nav !== navSeq) return;
    stopChatPolling(); stopInboxPolling();
    document.body.classList.remove('chat-open', 'chat-fullscreen', 'no-footer');
    errorPage('পাতাটা আসেনি — ' + (ex?.message || 'কিছু একটা সমস্যা হয়েছে।'), route);
  }
  if (nav !== navSeq) return; /* newer navigation owns the page */
  lastPage = page;
  /* Focus/scroll management on route change (audit H7): move focus to the
     new page heading so screen-reader and keyboard users land at the top
     of the new page; restore the grid scroll position on the way home.
     The very first load does not steal focus. */
  if (page === '' || page === undefined) {
    if (!firstRoute) window.scrollTo(0, homeScrollY);
  } else if (!firstRoute) {
    window.scrollTo(0, 0);
  }
  if (!firstRoute) {
    const heading = $app.querySelector('h1');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }
  firstRoute = false;
}

function renderNotFound() {
  stopChatPolling(); stopInboxPolling();
  document.body.classList.remove('chat-open', 'chat-fullscreen', 'no-footer');
  $app.innerHTML = `<h1 class="page-title">পাতাটা পাওয়া যায়নি</h1>
    <div class="empty">আপনি যে ঠিকানাটা খুলেছেন, সেই পাতাটা এখানে নেই।<br>
      <a class="btn btn-primary" style="margin-top:12px" href="#/">🧭 জায়গা খুঁজুন</a>
      <a class="btn" style="margin-top:12px" href="#/trips">🧳 আমার ট্রিপ</a>
      <a class="btn" style="margin-top:12px" href="#/friends">👥 বন্ধুরা</a></div>`;
}

const AUTH_PAGES = new Set(['trips', 'trip', 'friends', 'profile',
  'notifications', 'chats', 'add', 'join']);
async function routeInner(page, arg, query) {
  if (AUTH_PAGES.has(page)) await authReady;
  /* Logged-out বন্ধুরা/ট্রিপ/খবর/প্রোফাইল: Bangla banner on the login
     page + pendingPath return after login (Google included, via boot).
     add/join landings explain themselves, so they are exempt. */
  if (!me && ['friends', 'trips', 'trip', 'profile', 'notifications', 'chats'].includes(page)) {
    requireLogin(page, arg);
    return;
  }
  if (page === '' || page === undefined) renderHome();
  else if (page === 'spot' && arg) await renderSpot(arg);
  else if (page === 'login') renderAuth('login');
  else if (page === 'signup') renderAuth('signup');
  else if (page === 'forgot') renderForgot();
  else if (page === 'reset') renderReset(query.get('token'));
  else if (page === 'trips' && arg === 'new') renderNewTrip();
  else if (page === 'trips' && !arg) await renderTrips();
  else if (page === 'trip' && arg) await renderTrip(arg, query.get('tab'));
  else if (page === 'friends') await renderFriends();
  else if (page === 'profile') await renderProfile();
  else if (page === 'notifications') await renderNotifications();
  else if (page === 'chats' && !arg) await renderChats();
  else if (page === 'chats' && arg) await renderChatFull(arg);
  else if (page === 'add' && arg) await renderAdd(decodeURIComponent(arg));
  else if (page === 'join' && arg) await renderJoin(arg);
  else renderNotFound();
}

/* Resolved once /api/auth/me answers; auth-gated routes await it, the
   guide renders without waiting (audit-2: cold-start auth blocked the
   homepage render for seconds). */
let authReady = Promise.resolve();
(async function boot() {
  $app.innerHTML = skeletonHtml('জায়গার তালিকা আসছে…');
  /* Skip link: href="#app" would be read as a route, so focus main here. */
  wireMobileMenu();
  document.getElementById('skipLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    const heading = $app.querySelector('h1');
    if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus(); }
    else $app.focus();
  });
  try {
    /* Home needs card fields only (spots-index.json, ~12 KB gzip instead
       of the full 54 KB spots.json); if the index is missing/broken,
       fall back to the full file so the guide still works. */
    const loadIndex = fetchWithTimeout('/data/spots-index.json', 10000)
      .then((r) => { if (!r.ok) throw new Error('index HTTP ' + r.status); return r.json(); })
      .then((data) => {
        if (!Array.isArray(data.spots) || !data.spots.length)
          throw new Error('index empty');
        spotsMeta = data;
        return data.spots;
      })
      .catch(() => loadFullSpots());
    /* Auth resolves in parallel but does NOT block first render: the
       guide shows as soon as spots-index.json lands; the topbar fills in
       when /api/auth/me answers. */
    // Failure is not "logged out" (Batch E): auth stays unknown and
    // the user is told, instead of silently becoming a guest.
    authReady = api('/auth/me').catch(() => {
      authCheckFailed = true;
      toast('লগইন অবস্থা যাচাই করা যায়নি — ইন্টারনেট দেখে refresh করুন।');
      return { user: null };
    })
      .then((meData) => {
        // Do not clobber a login that completed while this was in flight.
        if (!me) me = meData.user;
        renderAuthArea();
        // Home may have rendered before auth answered; fix its CTA label
        // and swap the logged-out welcome card for the logged-in one.
        const cta = document.querySelector('[data-go-tracker]');
        if (cta && me) cta.textContent = 'আমার ট্রিপ দেখুন';
        const card = document.getElementById('onboardingCard');
        if (card && me) { card.outerHTML = onboardingCardHtml(); wireOnboardingCard(); }
      });
    const indexSpots = await loadIndex;
    if (!fullSpotsLoaded) spots = indexSpots;
  } catch {
    errorPage('তথ্য আসেনি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।',
      async () => location.reload());
    return;
  }
  const pathMatch = location.pathname.match(/^\/(add|join)\/(.+)$/);
  if (pathMatch) {
    history.replaceState(null, '', '/#/' + pathMatch[1] + '/' + pathMatch[2]);
  }
  /* USD rate is fetched only on a spot page, where it is shown. */
  window.addEventListener('hashchange', route);
  route();
  /* A pending post-login destination (friend/invite link) is honoured
     once auth is known, without delaying the guide above. */
  authReady.then(() => {
    /* Google login returns to / (or #/trips): honour the stored
       destination, e.g. a place's trip-creation flow. A fresh trip
       prefill alone (older stored state) also resumes creation. */
    if (!me) return;
    if (!(!location.hash || location.hash === '#/' || location.hash === '#/trips'))
      return;
    const pending = sessionStorage.getItem('pendingPath');
    if (pending && /^#\/[a-z]/.test(pending)) {
      sessionStorage.removeItem('pendingPath');
      sessionStorage.removeItem('loginBanner');
      location.hash = pending;
    } else if (freshPrefill()) {
      sessionStorage.removeItem('loginBanner');
      location.hash = '#/trips/new';
    }
  });
})();

/* ---------- PWA: install button + service worker (Phase 1) ----------
   Android/desktop Chrome fires beforeinstallprompt when the app is
   installable; we hold it and show our own Bangla button. iPhone
   Safari never fires it, so the button opens step-by-step Bangla
   instructions instead. Inside the installed app (standalone) every
   install entry point hides itself. */
let deferredInstallPrompt = null;
const INSTALL_DISMISS_KEY = 'pwaInstallDismissedAt';
const INSTALL_DISMISS_DAYS = 30;

function isStandaloneApp() {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}
function isIosDevice() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isAndroidDevice() {
  return /Android/.test(navigator.userAgent || '');
}
function installBannerDismissed() {
  try {
    const at = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || 0);
    return at > 0 && Date.now() - at < INSTALL_DISMISS_DAYS * 86400e3;
  } catch { return false; }
}
/* Homepage banner: only when install is actually possible here —
   a captured prompt, or a phone (iOS/Android manual path). Desktop
   without a prompt gets no banner; footer/profile rows still work. */
function canShowInstallBanner() {
  if (isStandaloneApp() || installBannerDismissed()) return false;
  return Boolean(deferredInstallPrompt) || isIosDevice() || isAndroidDevice();
}
function installBannerHtml() {
  return `<section class="install-banner" aria-label="অ্যাপ ইনস্টল">
    <img class="install-icon" src="/icons/icon-192.png" alt="" width="52" height="52">
    <div class="grow">
      <strong>📱 ছুটি প্ল্যান অ্যাপ ইনস্টল করুন</strong>
      <p class="muted small">হোম স্ক্রিন থেকে এক চাপে খুলবে।
      অফলাইনেও গাইড দেখা যাবে। ফ্রি।</p>
    </div>
    <button type="button" class="btn btn-primary btn-small" id="installBtn">অ্যাপ ইনস্টল করুন</button>
    <button type="button" class="dismiss-btn install-dismiss" id="installDismiss"
      aria-label="অ্যাপ ইনস্টলের বার্তা বন্ধ করুন">✕</button>
  </section>`;
}
function refreshInstallUi() {
  const wrap = document.getElementById('installBannerWrap');
  if (wrap) {
    wrap.innerHTML = canShowInstallBanner() ? installBannerHtml() : '';
    document.getElementById('installBtn')
      ?.addEventListener('click', () => promptInstall());
    document.getElementById('installDismiss')?.addEventListener('click', () => {
      try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch {}
      wrap.innerHTML = '';
    });
  }
  const footerBtn = document.getElementById('footerInstall');
  if (footerBtn) footerBtn.hidden = isStandaloneApp();
}
async function promptInstall() {
  if (isStandaloneApp()) { toast('অ্যাপ ইতিমধ্যে ইনস্টল করা আছে ✅'); return; }
  if (deferredInstallPrompt) {
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') {
        refreshInstallUi();
      } else {
        /* Said no to Chrome's own sheet: don't nag on the homepage,
           but footer/profile rows stay for a later change of mind. */
        try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch {}
        refreshInstallUi();
      }
      return;
    } catch { /* fall through to instructions */ }
  }
  showInstallSheet();
}
function showInstallSheet() {
  document.getElementById('installSheetWrap')?.remove();
  const steps = isIosDevice()
    ? ['নিচে বা উপরে <strong>Share</strong> বোতামে চাপুন (চৌকো বাক্স থেকে তীর ওঠা চিহ্ন ⬆️)।',
       'তালিকা থেকে <strong>“Add to Home Screen”</strong> বেছে নিন।',
       'উপরে <strong>“Add”</strong> চাপুন — হোম স্ক্রিনে ছুটি প্ল্যান আইকন এসে যাবে।']
    : isAndroidDevice()
    ? ['Chrome-এর উপরে ডানদিকে <strong>⋮</strong> (তিন দাগ) মেনুতে চাপুন।',
       '<strong>“Install app”</strong> বা <strong>“Add to Home screen”</strong> বেছে নিন।',
       '<strong>“Install”</strong> চাপুন — হোম স্ক্রিনে ছুটি প্ল্যান আইকন এসে যাবে।']
    : ['ব্রাউজারের ঠিকানার বারের ডানদিকে <strong>ইনস্টল আইকন</strong> (মনিটর ও তীর) খুঁজুন।',
       'না থাকলে ব্রাউজারের মেনু থেকে <strong>“Install ছুটি প্ল্যান”</strong> বেছে নিন।',
       'ফোনে সবচেয়ে সহজ হয় — ফোনের Chrome/Safari-তে এই ওয়েবসাইট খুলে ইনস্টল করুন।'];
  const wrap = document.createElement('div');
  wrap.id = 'installSheetWrap';
  wrap.innerHTML = `<div class="sheet-backdrop"></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="installTitle">
    <div class="sheet-inner">
      <div class="install-sheet-head">
        <img class="install-icon" src="/icons/icon-192.png" alt="" width="56" height="56">
        <div><h2 id="installTitle">📱 অ্যাপ ইনস্টল করুন</h2>
        <p class="muted small">ছুটি প্ল্যান ফোনে অ্যাপ হিসেবে রাখুন — ফ্রি,
        হোম স্ক্রিন থেকে এক চাপে খুলবে।</p></div>
      </div>
      <ol class="install-steps">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
      <p class="muted small">ইনস্টল হলে ইন্টারনেট না থাকলেও আগে দেখা
      জায়গার গাইড খুলবে। লগইন, ট্রিপ আর খরচের হিসাবের জন্য ইন্টারনেট লাগবে।</p>
      <button type="button" class="btn btn-big" id="installSheetClose">বুঝেছি</button>
    </div>
  </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('sheet-open');
  const close = () => {
    document.body.classList.remove('sheet-open');
    wrap.remove();
  };
  wrap.querySelector('.sheet-backdrop').addEventListener('click', close);
  document.getElementById('installSheetClose').addEventListener('click', close);
  document.addEventListener('keydown', function onKey(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
  });
  document.getElementById('installSheetClose').focus();
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  refreshInstallUi();
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  refreshInstallUi();
  toast('ছুটি প্ল্যান অ্যাপ ইনস্টল হয়েছে 🎉');
});
document.getElementById('footerInstall')
  ?.addEventListener('click', () => promptInstall());
/* Footer help column: open ভ্রমা from the footer, back to top
   without touching the hash router (a #top link would 404-route). */
document.getElementById('footerAi')?.addEventListener('click', () => {
  const bubble = document.getElementById('aiBubble');
  if (bubble && document.getElementById('aiPanel')?.hidden) bubble.click();
});
document.getElementById('footerTop')?.addEventListener('click', () => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
});
refreshInstallUi();

/* Service worker: offline guide + update bar. Registration failure
   (old browser, file://) must never break the site. */
function showUpdateBar(waitingWorker) {
  if (document.getElementById('updateBar')) return;
  const bar = document.createElement('div');
  bar.id = 'updateBar';
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>নতুন version এসেছে</span>
    <button type="button" class="btn btn-primary btn-small" id="updateRefresh">Refresh করুন</button>
    <button type="button" class="update-dismiss" id="updateDismiss"
      aria-label="পরে করব">✕</button>`;
  document.body.appendChild(bar);
  document.getElementById('updateDismiss').addEventListener('click', () => bar.remove());
  document.getElementById('updateRefresh').addEventListener('click', () => {
    /* The waiting worker takes over; controllerchange reloads once.
       Nothing reloads until the user taps, so form input is safe. */
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  });
}
if ('serviceWorker' in navigator) {
  let reloadingForUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadingForUpdate) return;
    reloadingForUpdate = true;
    location.reload();
  });
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      if (reg.waiting && navigator.serviceWorker.controller)
        showUpdateBar(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed'
              && navigator.serviceWorker.controller)
            showUpdateBar(installing);
        });
      });
      /* Installed apps can stay open for days: check for a new
         version hourly and whenever the app comes back to front. */
      setInterval(() => reg.update().catch(() => {}), 3600e3);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible')
          reg.update().catch(() => {});
      });
    } catch { /* no SW: site works exactly as before */ }
  });
}

/* ---------- ভ্রমা chat (bottom-right bubble) ----------
   History lives in memory only (this session); nothing is stored.
   AI text is always escaped before display (no HTML injection). */
const AI_CHIPS = ['কম খরচে কোথায় যাওয়া যায়?', 'এখন কোন জায়গা খোলা আছে?',
  'ট্রিপ কীভাবে বানাব?', 'বন্ধুকে কীভাবে ডাকব?', '৩ দিনের ট্রিপ প্ল্যান করে দাও'];
let aiHistory = [], aiBusy = false;
function aiFormat(text) {
  return esc(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}
function initAiChat() {
  if (document.getElementById('aiBubble')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = `
  <button id="aiBubble" class="ai-bubble" aria-label="ভ্রমা-কে প্রশ্ন করুন" aria-expanded="false">
    <img class="ai-avatar ai-avatar-bubble" src="/assets/bhrama.svg?v=723941aa72" alt="" aria-hidden="true" width="40" height="40"><span class="ai-bubble-label">ভ্রমা</span></button>
  <section id="aiPanel" class="ai-panel" role="dialog" aria-label="ভ্রমা-এর সঙ্গে কথা" hidden>
    <header class="ai-head">
      <img class="ai-avatar ai-avatar-head" src="/assets/bhrama.svg?v=723941aa72" alt="" aria-hidden="true" width="48" height="48">
      <div class="ai-head-text"><strong>ভ্রমা</strong>
        <div class="ai-sub">ছুটি প্ল্যানের ভ্রমণসঙ্গী — উত্তর যাচাই করে নিন</div></div>
      <button class="ai-icon-btn" id="aiNew" aria-label="নতুন কথা শুরু করুন">↺<span class="sr-only">নতুন কথা</span></button>
      <button class="ai-icon-btn" id="aiClose" aria-label="ভ্রমা বন্ধ করুন">✕<span class="sr-only">বন্ধ করুন</span></button>
    </header>
    <div class="ai-notice">পাসওয়ার্ড, bKash PIN, ফোন নম্বর এখানে লিখবেন না।
      দাম আনুমানিক (ডিসেম্বর ২০২৬ যাচাই) — যাওয়ার আগে যাচাই করুন।</div>
    <div class="ai-msgs" id="aiMsgs" aria-live="polite"></div>
    <div class="ai-chips" id="aiChips"></div>
    <form class="ai-form" id="aiForm">
      <label class="sr-only" for="aiInput">আপনার প্রশ্ন</label>
      <input id="aiInput" type="text" maxlength="500" autocomplete="off"
        placeholder="প্রশ্ন লিখুন… যেমন: সেন্টমার্টিন যেতে কত টাকা?">
      <button class="btn btn-primary ai-send" type="submit" aria-label="পাঠান">➤</button>
    </form>
  </section>`;
  document.body.appendChild(wrap);
  const panel = document.getElementById('aiPanel');
  const bubble = document.getElementById('aiBubble');
  const msgs = document.getElementById('aiMsgs');
  const input = document.getElementById('aiInput');
  const chipsBox = document.getElementById('aiChips');

  /* Keyboard handling: when the on-screen keyboard opens, the visual
     viewport shrinks but fixed positioning stays on the layout
     viewport — the panel header could slide off the top (Android)
     or the input hide under the keyboard (iOS). Pin the panel just
     above the keyboard and cap its height to what is visible;
     clear the inline size again when the keyboard closes. */
  function fitAiPanel() {
    const vv = window.visualViewport;
    if (!vv || panel.hidden) {
      panel.style.bottom = ''; panel.style.height = '';
      return;
    }
    const keyboard = window.innerHeight - vv.offsetTop - vv.height;
    if (keyboard > 60) {
      panel.style.bottom = (keyboard + 8) + 'px';
      panel.style.height = Math.min(640, Math.max(240, vv.height - 16)) + 'px';
      msgs.scrollTop = msgs.scrollHeight;
    } else {
      panel.style.bottom = ''; panel.style.height = '';
    }
  }
  window.visualViewport?.addEventListener('resize', fitAiPanel);
  window.visualViewport?.addEventListener('scroll', fitAiPanel);
  window.addEventListener('orientationchange', fitAiPanel);
  input.addEventListener('focus', () => setTimeout(fitAiPanel, 300));
  input.addEventListener('blur', () => setTimeout(fitAiPanel, 300));

  function addMsg(role, html) {
    const row = document.createElement('div');
    row.className = 'ai-row ' + (role.includes('user') ? 'user' : 'model');
    if (!role.includes('user')) {
      const av = document.createElement('img');
      av.className = 'ai-avatar ai-avatar-msg';
      av.src = '/assets/bhrama.svg?v=723941aa72'; av.alt = ''; av.setAttribute('aria-hidden', 'true');
      av.width = 32; av.height = 32;
      row.appendChild(av);
    }
    const div = document.createElement('div');
    div.className = 'ai-msg ' + role;
    div.innerHTML = html;
    row.appendChild(div);
    msgs.appendChild(row);
    msgs.scrollTop = msgs.scrollHeight;
    return row;
  }
  function welcome() {
    msgs.innerHTML = '';
    const hero = document.createElement('div');
    hero.className = 'ai-empty';
    hero.innerHTML = '<img class="ai-avatar ai-avatar-empty" src="/assets/bhrama.svg?v=723941aa72" alt="" aria-hidden="true" width="72" height="72">';
    msgs.appendChild(hero);
    addMsg('model', 'আসসালামু আলাইকুম! আমি <strong>ভ্রমা</strong>, ছুটি প্ল্যানের ভ্রমণসঙ্গী। '
      + 'কোথায় যাবেন, কত খরচ, কোন জায়গা এখন খোলা, ট্রিপ কীভাবে বানাবেন — জিজ্ঞেস করুন।');
    /* Logged out, the trip-creation chip hints that login is needed;
       the question sent to ভ্রমা stays the plain one. */
    chipsBox.innerHTML = AI_CHIPS.map((c) =>
      `<button type="button" class="chip ai-chip" data-q="${esc(c)}">${esc(
        !me && c.includes('ট্রিপ কীভাবে বানাব')
          ? 'ট্রিপ কীভাবে বানাব? (লগইন লাগবে?)' : c)}</button>`).join('');
    chipsBox.querySelectorAll('.ai-chip').forEach((b) =>
      b.addEventListener('click', () => send(b.dataset.q)));
  }
  function spotActions(spots) {
    if (!spots?.length) return '';
    return '<div class="ai-spot-actions">' + spots.map((s) => {
      const closed = L.isClosed(s);
      const budget = s.budget_min_bdt != null
        ? ` · ৳${bnNum(s.budget_min_bdt)}–${bnNum(s.budget_max_bdt)}` : '';
      return `<span class="ai-spot-row"><a class="chip ai-spot-chip" href="/spot/${esc(s.id)}">`
        + `${closed ? '⛔ ' : ''}${esc(s.name_bn)}${budget}</a>`
        + (closed
          ? '<span class="chip ai-closed-note">বন্ধ — ট্রিপ বানানো যাচ্ছে না</span>'
          : `<button type="button" class="chip ai-draft" data-draft="${esc(s.id)}" `
            + `data-name="${esc(s.name_bn)}" data-budget="${esc(s.budget_max_bdt || 0)}">`
            + '🧳 ট্রিপ বানান</button>')
        + '</span>';
    }).join('') + '</div>';
  }
  async function send(text) {
    const q = String(text || '').trim();
    if (!q || aiBusy) return;
    aiBusy = true;
    chipsBox.innerHTML = '';
    addMsg('user', aiFormat(q));
    const typing = addMsg('model ai-typing', '<span class="ai-typing-label">লিখছে</span><span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span>');
    try {
      const data = await api('/ai/chat', { method: 'POST', timeoutMs: 35000,
        body: { message: q, history: aiHistory.slice(-6) } });
      typing.remove();
      const div = addMsg('model', aiFormat(data.reply) + spotActions(data.spots));
      div.querySelectorAll('[data-draft]').forEach((b) =>
        b.addEventListener('click', () => {
          panel.hidden = true; bubble.setAttribute('aria-expanded', 'false');
          fitAiPanel();
          /* Same login-return flow as the spot page (Google included). */
          startTripFromSpot({ name: b.dataset.name,
            budgetMax: Number(b.dataset.budget) || 0 });
          if (!me) toast('আগে লগইন করুন — লগইন হলেই এই জায়গার ট্রিপ বানাতে পারবেন।');
        }));
      aiHistory.push({ role: 'user', text: q }, { role: 'model', text: data.reply });
      aiHistory = aiHistory.slice(-12);
    } catch (ex) {
      typing.remove();
      addMsg('model ai-error', aiFormat(ex.message || 'কিছু একটা সমস্যা হয়েছে।'));
    } finally { aiBusy = false; input.focus(); }
  }
  bubble.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    bubble.setAttribute('aria-expanded', String(open));
    fitAiPanel();
    if (open) { if (!msgs.children.length) welcome(); input.focus(); }
  });
  document.getElementById('aiClose').addEventListener('click', () => {
    panel.hidden = true; bubble.setAttribute('aria-expanded', 'false');
    fitAiPanel(); bubble.focus();
  });
  document.getElementById('aiNew').addEventListener('click', () => {
    aiHistory = []; welcome(); input.focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      panel.hidden = true; bubble.setAttribute('aria-expanded', 'false');
      fitAiPanel();
    }
  });
  document.getElementById('aiForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value; input.value = '';
    send(v);
  });
}
initAiChat();
