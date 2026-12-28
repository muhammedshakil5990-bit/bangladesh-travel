// Bangladesh Travel Guide + Trip Tracker API (Cloudflare Pages Functions + D1)
// Auth: email+password (PBKDF2-SHA256 via WebCrypto, salted) and Google OAuth,
// session cookie HttpOnly + Secure + SameSite=Lax. Only the SHA-256 of the
// session token is stored. Every trip query is scoped by user_id — a user can
// only touch their own trips.
//
// Batch 3 (audit H1–H5): D1 rate limiting, dummy-hash login timing, stronger
// password policy, CSRF Origin/Sec-Fetch-Site + JSON-only mutations, Google
// login with pre-hijack-safe linking, password reset via Resend (only when
// configured — never faked), account deletion, unified POST/PATCH validation,
// PBKDF2 at Workers cap 100k with rehash-on-login for older hashes.
//
// Migration safety: password login/signup/trips work BEFORE
// migrations/0002_google_auth.sql is run. auth_attempts + password_reset_tokens
// are auto-created (CREATE TABLE IF NOT EXISTS) so rate limiting and reset
// need no manual step; only Google login needs 0002 (google_id column) and
// returns an honest Bangla setup message until then.

const enc = new TextEncoder();
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const bnDigits = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}
const err = (msg, status = 400, extraHeaders) => json({ error: msg }, status, extraHeaders);
function redirect(location, extraHeaders = {}, setCookies = []) {
  const res = new Response(null, {
    status: 302,
    headers: { location, 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extraHeaders },
  });
  // Separate Set-Cookie headers (never comma-joined: cookie parsing of a
  // joined header is unreliable across browsers).
  for (const cookie of setCookies) res.headers.append('set-cookie', cookie);
  return res;
}

function b64(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64url = (bytes) => b64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
async function sha256hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a, b) {
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// --- password hashing (PBKDF2) ---
// 100k iterations = Cloudflare Workers WebCrypto maximum (OWASP wants 600k;
// platform cap wins — raising it makes deriveBits throw). The count is
// stored in the hash string; older hashes still verify and are transparently
// rehashed on the next successful login.
const PBKDF2_ITERATIONS = 100000; // Workers WebCrypto caps PBKDF2 at 100k (210k throws -> signup 500, found live 2026-12-28)
// Verified against when the email is unknown / the account is Google-only, so
// login timing does not reveal whether an account exists (audit H3). The
// plaintext was random and discarded; this hash can never match a real login.
const DUMMY_HASH = 'pbkdf2$100000$9N2/EF3dSXc+pFCy4xD/2g==$Ih8MIbifA3KAhHFwnWA2YLYnduJIW6+fguegXysekDw=';
// Google-only accounts have no password. password_hash stays NOT NULL (0002 is
// additive-only, no table rebuild), so they store this unusable marker, which
// verifyPassword always rejects. Setting a password via reset replaces it.
const GOOGLE_ONLY_HASH = 'google-only';
const hasPassword = (user) => typeof user?.password_hash === 'string'
  && user.password_hash.startsWith('pbkdf2$');

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}
function storedIterations(stored) {
  const n = Number(String(stored || '').split('$')[1]);
  return Number.isFinite(n) ? n : 0;
}
async function verifyPassword(password, stored) {
  try {
    const [scheme, iter, saltB64, hashB64] = String(stored).split('$');
    const iterations = Number(iter);
    if (scheme !== 'pbkdf2' || !Number.isInteger(iterations)
      || iterations < 1 || iterations > 2000000) return false;
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: unb64(saltB64), iterations, hash: 'SHA-256' }, key, 256);
    const a = new Uint8Array(bits), b = unb64(hashB64);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  } catch { return false; }
}

// New-password policy (signup + reset only; existing passwords always login).
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyuiop', '11111111', '00000000', '87654321', 'abcd1234',
  'iloveyou', 'football', 'baseball', 'sunshine', 'princess', 'welcome1',
  'bangladesh', 'bangladesh123', 'dhaka123', 'chattogram', 'saintmartin',
  'coxsbazar', 'travel123', 'muhammad', 'allah123', 'bismillah',
]);
function passwordPolicyError(password, email) {
  if (typeof password !== 'string' || password.length < 8)
    return 'Password কমপক্ষে ৮ অক্ষরের হতে হবে।';
  if (password.length > 128) return 'Password সর্বোচ্চ ১২৮ অক্ষরের হতে হবে।';
  if (/^\d+$/.test(password)) return 'শুধু সংখ্যা দিয়ে password হবে না — অক্ষরও মেশান।';
  if (COMMON_PASSWORDS.has(password.toLowerCase()))
    return 'এই password খুবই সাধারণ — অন্য একটা দিন।';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local && password.toLowerCase() === local)
    return 'Email-এর নাম দিয়ে password হবে না — অন্য একটা দিন।';
  return null;
}

// --- sessions ---
const SESSION_DAYS = 30;
function sessionCookie(token, maxAgeSeconds) {
  return `session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}
async function createSession(db, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256hex(token), userId, expires).run();
  await purgeExpired(db);
  return token;
}
function cookieValue(request, name) {
  const match = (request.headers.get('cookie') || '')
    .match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? match[1] : null;
}
async function currentUser(request, db) {
  const token = cookieValue(request, 'session');
  if (!token) return null;
  const row = await db.prepare(
    `SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`)
    .bind(await sha256hex(token), now()).first();
  return row || null;
}
// Opportunistic cleanup (audit Low: expired sessions were never purged).
async function purgeExpired(db) {
  try {
    await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now()).run();
    await db.prepare('DELETE FROM auth_attempts WHERE created_at < ?')
      .bind(Date.now() - 2 * 864e5).run();
    await db.prepare('DELETE FROM password_reset_tokens WHERE expires_at <= ?')
      .bind(now()).run();
  } catch { /* aux tables may not exist yet on a pre-0002 database */ }
}

// --- aux tables: auto-created so rate limiting / reset need no manual step ---
const auxReadyFor = new WeakSet();
async function ensureAuxTables(db) {
  if (auxReadyFor.has(db)) return;
  const statements = [
    `CREATE TABLE IF NOT EXISTS auth_attempts (
       id TEXT PRIMARY KEY, bucket TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    'CREATE INDEX IF NOT EXISTS idx_auth_attempts_bucket ON auth_attempts(bucket, created_at)',
    `CREATE TABLE IF NOT EXISTS password_reset_tokens (
       id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       token_hash TEXT NOT NULL UNIQUE,
       expires_at TEXT NOT NULL, used_at TEXT,
       created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    'CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id)',
  ];
  for (const sql of statements) await db.prepare(sql).run();
  auxReadyFor.add(db);
}

// google_id exists only after migrations/0002_google_auth.sql. Cache the check
// briefly so Google login starts working soon after the migration is run,
// without a redeploy.
const googleColumnCache = new WeakMap();
async function hasGoogleColumn(db) {
  const cached = googleColumnCache.get(db);
  if (cached && (cached.value || Date.now() - cached.at < 60000)) return cached.value;
  let value = false;
  try {
    await db.prepare('SELECT google_id FROM users LIMIT 0').first();
    value = true;
  } catch { value = false; }
  googleColumnCache.set(db, { value, at: Date.now() });
  return value;
}

async function userFlags(db, userId) {
  const flags = { has_password: true, has_google: false };
  try {
    const withGoogle = await hasGoogleColumn(db);
    const row = await db.prepare(withGoogle
      ? 'SELECT password_hash, google_id FROM users WHERE id = ?'
      : 'SELECT password_hash FROM users WHERE id = ?').bind(userId).first();
    if (row) {
      flags.has_password = hasPassword(row);
      flags.has_google = Boolean(row.google_id);
    }
  } catch { /* flags are advisory for the UI; never fail auth over them */ }
  return flags;
}

// --- rate limiting (D1, audit H1) ---
function clientIp(request) {
  return request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown';
}
// Buckets are stored hashed: they contain email + IP, which we do not need in
// plain text at rest.
const bucketKey = (bucket) => sha256hex(bucket);
async function rateLimitWaitMinutes(db, bucket, limit, windowMs) {
  const { results } = await db.prepare(
    'SELECT created_at FROM auth_attempts WHERE bucket = ? AND created_at > ? ORDER BY created_at ASC')
    .bind(await bucketKey(bucket), Date.now() - windowMs).all();
  if (results.length < limit) return 0;
  const waitMs = results[0].created_at + windowMs - Date.now();
  return Math.max(1, Math.ceil(waitMs / 60000));
}
async function recordAttempt(db, bucket) {
  await db.prepare('INSERT INTO auth_attempts (id, bucket, created_at) VALUES (?, ?, ?)')
    .bind(uid(), await bucketKey(bucket), Date.now()).run();
}
async function clearAttempts(db, bucket) {
  await db.prepare('DELETE FROM auth_attempts WHERE bucket = ?')
    .bind(await bucketKey(bucket)).run();
}
const tooMany = (waitMinutes, what) => err(
  `অনেকবার চেষ্টা হয়েছে। ${what} আবার চেষ্টা করতে প্রায় ${bnDigits(waitMinutes)} মিনিট অপেক্ষা করুন।`,
  429, { 'retry-after': String(waitMinutes * 60) });

// --- validation helpers (shared by POST and PATCH — audit Medium) ---
class ValidationError extends Error {}
const bad = (msg) => { throw new ValidationError(msg); };
const MAX_MONEY = 10000000; // ৳1 crore cap on any single amount/budget

function optStr(body, key, max, { required = false, label = 'তথ্য' } = {}) {
  if (!has(body, key) || body[key] === null || body[key] === undefined)
    return required ? bad(`${label} দিন।`) : undefined;
  if (typeof body[key] !== 'string') bad(`${label} ঠিক নয়।`);
  const value = body[key].trim();
  if (value.length > max) bad(`${label} খুব লম্বা (সর্বোচ্চ ${bnDigits(max)} অক্ষর)।`);
  if (required && !value) bad(`${label} দিন।`);
  return value;
}
function money(body, key, { min = 0, required = false, label = 'টাকার পরিমাণ' } = {}) {
  if (!has(body, key) || body[key] === null || body[key] === undefined || body[key] === '')
    return required ? bad(`${label} দিন।`) : undefined;
  const n = typeof body[key] === 'number' ? body[key]
    : typeof body[key] === 'string' && /^-?\d+(\.\d+)?$/.test(body[key].trim())
      ? Number(body[key]) : NaN;
  if (!Number.isFinite(n)) bad(`${label} ঠিক নয়।`);
  const value = Math.round(n);
  if (value < min || value > MAX_MONEY)
    bad(min > 0
      ? `${label} ৳১ থেকে ৳১,০০,০০,০০০-এর মধ্যে হতে হবে।`
      : `${label} ৳০ থেকে ৳১,০০,০০,০০০-এর মধ্যে হতে হবে।`);
  return value;
}
function dateVal(body, key, { required = false, label = 'তারিখ' } = {}) {
  if (!has(body, key) || body[key] === null || body[key] === undefined || body[key] === '')
    return required ? bad(`${label} দিন।`) : (has(body, key) ? null : undefined);
  const v = body[key];
  const m = typeof v === 'string' && v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) bad(`${label} ঠিক নয়।`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1970 || y > 2100 || dt.getUTCFullYear() !== y
    || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) bad(`${label} ঠিক নয়।`);
  return v;
}
function enumVal(body, key, allowed, { required = false, label = 'তথ্য' } = {}) {
  if (!has(body, key) || body[key] === null || body[key] === undefined || body[key] === '')
    return required ? bad(`${label} দিন।`) : undefined;
  if (!allowed.includes(body[key])) bad(`${label} ঠিক নয়।`);
  return body[key];
}
function boolVal(body, key) {
  if (!has(body, key)) return undefined;
  if ([true, 1, '1'].includes(body[key])) return 1;
  if ([false, 0, '0'].includes(body[key])) return 0;
  return bad('তথ্য ঠিক নয়।');
}
// cover_url: https only; anything else is dropped to null, never stored.
function coverUrl(body) {
  if (!has(body, 'cover_url')) return undefined;
  const v = optStr(body, 'cover_url', 1000, { label: 'ছবির link' });
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' ? v : null;
  } catch { return null; }
}

const CATEGORIES = ['টিকিট', 'হোটেল', 'খাবার', 'যাতায়াত', 'কেনাকাটা', 'অন্যান্য'];
const PAY_METHODS = ['cash', 'bkash', 'bank', 'card'];
const BOOKING_KINDS = ['জাহাজ', 'হোটেল', 'বাস', 'ট্রেন', 'অন্যান্য'];
const BOOKING_STATUSES = ['বুক হয়নি', 'অগ্রিম দেওয়া', 'পুরো পেমেন্ট'];
const DAY_LABELS = ['First Day', 'Second Day', 'Third Day', 'Fourth Day',
  'Fifth Day', 'Sixth Day', 'Seventh Day', 'Return Journey'];

async function ownTrip(db, userId, tripId) {
  return db.prepare('SELECT * FROM trips WHERE id = ? AND user_id = ?').bind(tripId, userId).first();
}

// --- Google OAuth ---
const googleConfigured = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const authMsgRedirect = (msg, page = 'login') => redirect(`/?msg=${msg}#/${page}`);

async function googleStart(request, env, db) {
  if (!googleConfigured(env)) return authMsgRedirect('google-setup');
  if (!(await hasGoogleColumn(db))) return authMsgRedirect('google-migration');
  const state = randomToken();
  const origin = new URL(request.url).origin;
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origin}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, {}, [
    `oauth_state=${state}; Path=/api/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
  ]);
}

async function googleCallback(request, env, db) {
  const clearState = 'oauth_state=; Path=/api/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
  const fail = (msg) => redirect(`/?msg=${msg}#/login`, {}, [clearState]);
  if (!googleConfigured(env)) return fail('google-setup');
  if (!(await hasGoogleColumn(db))) return fail('google-migration');

  await ensureAuxTables(db);
  const bucket = `google:${clientIp(request)}`;
  if (await rateLimitWaitMinutes(db, bucket, 60, 3600e3)) return fail('google-failed');
  await recordAttempt(db, bucket);

  const url = new URL(request.url);
  if (url.searchParams.get('error')) return fail('google-cancelled');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieState = cookieValue(request, 'oauth_state');
  if (!code || !state || !cookieState || !timingSafeEqual(state, cookieState))
    return fail('google-failed');

  let profile;
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) throw new Error(`token exchange HTTP ${tokenRes.status}`);
    const tokens = await tokenRes.json();
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) throw new Error(`userinfo HTTP ${infoRes.status}`);
    profile = await infoRes.json();
  } catch (e) {
    console.error('google oauth failed', e);
    return fail('google-failed');
  }

  const googleId = typeof profile.sub === 'string' ? profile.sub : '';
  const email = String(profile.email || '').trim().toLowerCase();
  const emailVerified = profile.email_verified === true || profile.email_verified === 'true';
  if (!googleId || !email) return fail('google-failed');
  if (!emailVerified) return fail('google-email-unverified');

  const byGoogle = await db.prepare('SELECT * FROM users WHERE google_id = ?')
    .bind(googleId).first();
  const byEmail = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  const sessionUser = await currentUser(request, db);

  const loginAs = async (user, msg) => {
    const token = await createSession(db, user.id);
    return redirect(msg ? `/?msg=${msg}#/trips` : '/#/trips', {}, [
      clearState, sessionCookie(token, SESSION_DAYS * 86400),
    ]);
  };

  if (sessionUser) {
    // Logged in already: this is the safe "link my Google account" path.
    if (byGoogle && byGoogle.id !== sessionUser.id) return fail('google-conflict');
    if (email !== sessionUser.email) return fail('google-mismatch');
    await db.prepare('UPDATE users SET google_id = ?, email_verified = 1 WHERE id = ?')
      .bind(googleId, sessionUser.id).run();
    return loginAs(sessionUser, 'google-linked');
  }
  if (byGoogle) return loginAs(byGoogle);
  if (byEmail) {
    if (byEmail.google_id) return fail('google-conflict');
    // Pre-hijack guard (audit H2): anyone could have registered this email
    // with a password before the real owner arrives via Google. Only link
    // automatically when the email is already proven (email_verified, set by
    // a password-reset link or a previous Google link). Otherwise the owner
    // must log in with the password first, then link from inside the account.
    if (hasPassword(byEmail) && !byEmail.email_verified) return fail('google-link');
    await db.prepare('UPDATE users SET google_id = ?, email_verified = 1 WHERE id = ?')
      .bind(googleId, byEmail.id).run();
    return loginAs(byEmail, 'google-linked');
  }
  const id = uid();
  const name = String(profile.name || '').trim().slice(0, 80) || email.split('@')[0];
  await db.prepare(
    `INSERT INTO users (id, name, email, password_hash, google_id, email_verified)
     VALUES (?, ?, ?, ?, ?, 1)`)
    .bind(id, name, email, GOOGLE_ONLY_HASH, googleId).run();
  return loginAs({ id });
}

// --- password reset email (Resend; only when configured — never faked) ---
const emailConfigured = (env) => Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
async function sendResetEmail(env, origin, email, token) {
  const link = `${origin}/#/reset?token=${encodeURIComponent(token)}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: 'বাংলাদেশ ভ্রমণ — password বদলানোর link',
      text: `আসসালামু আলাইকুম,\n\nনিচের link-এ গিয়ে নতুন password দিন (link-টা ১ ঘণ্টা চলবে, একবারই ব্যবহার করা যাবে):\n${link}\n\nআপনি যদি password বদলাতে না চেয়ে থাকেন, এই email-টা উপেক্ষা করুন — আপনার account ঠিক আছে।`,
    }),
  });
  if (!res.ok) throw new Error(`resend HTTP ${res.status}`);
}

// --- routing ---
const COLLECTIONS = new Map([
  ['people', 'trip_people'], ['expenses', 'expenses'], ['plan', 'plan_items'],
  ['places', 'trip_places'], ['bookings', 'bookings'],
  ['checklist', 'checklist_items'], ['settlements', 'settlements'],
]);
const COLLECTION_CAPS = {
  people: 50, expenses: 5000, plan: 500, places: 500,
  bookings: 500, checklist: 1000, settlements: 1000,
};
const methodNotAllowed = (allow) => err('এই কাজটা এভাবে করা যাবে না।', 405, { allow });

export async function onRequest(context) {
  const { request, env, params } = context;
  const db = env.DB;
  if (!db) return err('Database (D1) এখনো connect হয়নি। README দেখুন।', 503);
  const route = '/' + (Array.isArray(params.route) ? params.route.join('/') : params.route || '');
  const method = request.method;
  const seg = route.split('/').filter(Boolean);
  const url = new URL(request.url);
  const ip = clientIp(request);

  // CSRF (audit H5): mutations must be JSON and same-origin. Browsers always
  // send Origin on POST/PATCH/DELETE fetch; absent Origin = non-browser
  // client (curl/tests), which cannot be a CSRF victim.
  let body = {};
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin)
      return err('নিরাপত্তার কারণে এই request নেওয়া হয়নি।', 403);
    const fetchSite = request.headers.get('sec-fetch-site');
    if (fetchSite && !['same-origin', 'none'].includes(fetchSite))
      return err('নিরাপত্তার কারণে এই request নেওয়া হয়নি।', 403);
    const length = Number(request.headers.get('content-length') || 0);
    if (length > 65536) return err('তথ্য খুব বড়।', 413);
    const text = await request.text();
    if (text) {
      const contentType = (request.headers.get('content-type') || '').split(';')[0].trim();
      if (contentType !== 'application/json')
        return err('তথ্য JSON আকারে পাঠাতে হবে।', 415);
      try { body = JSON.parse(text); } catch { return err('তথ্য ঠিকমতো আসেনি।', 400); }
      if (!body || typeof body !== 'object' || Array.isArray(body))
        return err('তথ্য ঠিকমতো আসেনি।', 400);
    } else if (method === 'POST' || method === 'PATCH') {
      const contentType = (request.headers.get('content-type') || '').split(';')[0].trim();
      if (contentType && contentType !== 'application/json')
        return err('তথ্য JSON আকারে পাঠাতে হবে।', 415);
    }
  }

  try {
    // ---------- public ----------
    if (route === '/health') {
      if (method !== 'GET') return methodNotAllowed('GET');
      return json({ ok: true });
    }
    if (route === '/auth/config') {
      if (method !== 'GET') return methodNotAllowed('GET');
      return json({
        google_configured: googleConfigured(env),
        email_reset_configured: emailConfigured(env),
      });
    }
    if (route === '/auth/google') {
      if (method !== 'GET') return methodNotAllowed('GET');
      return googleStart(request, env, db);
    }
    if (route === '/auth/google/callback') {
      if (method !== 'GET') return methodNotAllowed('GET');
      return googleCallback(request, env, db);
    }

    // ---------- auth ----------
    if (route === '/auth/signup') {
      if (method !== 'POST') return methodNotAllowed('POST');
      const name = optStr(body, 'name', 80, { required: true, label: 'নাম' });
      const email = (optStr(body, 'email', 160, { required: true, label: 'Email' }) || '').toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('সঠিক email দিন।');
      const policyError = passwordPolicyError(body.password, email);
      if (policyError) return err(policyError);
      await ensureAuxTables(db);
      const bucket = `signup:${ip}`;
      const wait = await rateLimitWaitMinutes(db, bucket, 20, 3600e3);
      if (wait) return tooMany(wait, 'নতুন account খুলতে');
      await recordAttempt(db, bucket);
      const exists = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (exists) return err('এই email দিয়ে আগেই account আছে। Login করুন।', 409);
      const id = uid();
      await db.prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)')
        .bind(id, name, email, await hashPassword(body.password)).run();
      const token = await createSession(db, id);
      return json({ user: { id, name, email, has_password: true, has_google: false } }, 201,
        { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
    }
    if (route === '/auth/login') {
      if (method !== 'POST') return methodNotAllowed('POST');
      const email = (optStr(body, 'email', 160, { label: 'Email' }) || '').toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      await ensureAuxTables(db);
      const bucket = `login:${email}:${ip}`;
      const wait = await rateLimitWaitMinutes(db, bucket, 5, 15 * 60e3);
      if (wait) return tooMany(wait, 'Login করতে');
      const user = email
        ? await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first()
        : null;
      // Dummy verify for unknown / Google-only accounts: same PBKDF2 cost and
      // same message either way (audit H3, no account enumeration by timing).
      const ok = user && hasPassword(user)
        ? await verifyPassword(password, user.password_hash)
        : (await verifyPassword(password, DUMMY_HASH), false);
      if (!ok) {
        await recordAttempt(db, bucket);
        return err('Email বা password ঠিক নয়।', 401);
      }
      await clearAttempts(db, bucket);
      if (storedIterations(user.password_hash) < PBKDF2_ITERATIONS) {
        try {
          await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
            .bind(await hashPassword(password), user.id).run();
        } catch (e) { console.error('rehash failed', e); }
      }
      const token = await createSession(db, user.id);
      return json({
        user: {
          id: user.id, name: user.name, email: user.email,
          ...(await userFlags(db, user.id)),
        },
      }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
    }
    if (route === '/auth/logout') {
      if (method !== 'POST') return methodNotAllowed('POST');
      const token = cookieValue(request, 'session');
      if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?')
        .bind(await sha256hex(token)).run();
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
    }
    if (route === '/auth/me') {
      if (method !== 'GET') return methodNotAllowed('GET');
      const user = await currentUser(request, db);
      return json({ user: user ? { ...user, ...(await userFlags(db, user.id)) } : null });
    }
    if (route === '/auth/forgot') {
      if (method !== 'POST') return methodNotAllowed('POST');
      const email = (optStr(body, 'email', 160, { required: true, label: 'Email' }) || '').toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('সঠিক email দিন।');
      if (!emailConfigured(env)) {
        // Honest: no email provider yet, so no reset link can be sent. The
        // token is never created or leaked in the response.
        return err('দুঃখিত, email দিয়ে password বদলানোর ব্যবস্থা এখনো চালু হয়নি (setup বাকি)। '
          + 'Google দিয়ে login করা থাকলে সেভাবেই ঢুকুন।', 503);
      }
      await ensureAuxTables(db);
      const buckets = [`forgot:${email}:${ip}`, `forgot-ip:${ip}`];
      const wait = Math.max(
        await rateLimitWaitMinutes(db, buckets[0], 5, 3600e3),
        await rateLimitWaitMinutes(db, buckets[1], 30, 3600e3));
      if (wait) return tooMany(wait, 'আবার link চাইতে');
      for (const b of buckets) await recordAttempt(db, b);
      const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (user) {
        const token = randomToken();
        await db.prepare(
          'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
          .bind(now(), user.id).run();
        await db.prepare(
          `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
           VALUES (?, ?, ?, ?)`)
          .bind(uid(), user.id, await sha256hex(token),
            new Date(Date.now() + 3600e3).toISOString()).run();
        try {
          await sendResetEmail(env, url.origin, email, token);
        } catch (e) {
          // Generic response either way (no enumeration); failure is logged
          // for the owner to check in Resend, not faked as success to us.
          console.error('reset email failed', e);
        }
      }
      return json({
        ok: true,
        message: 'যদি এই email-এ account থাকে, password বদলানোর link পাঠানো হয়েছে। '
          + 'Inbox (আর spam folder) দেখুন — link-টা ১ ঘণ্টা চলবে।',
      });
    }
    if (route === '/auth/reset') {
      if (method !== 'POST') return methodNotAllowed('POST');
      const token = optStr(body, 'token', 200, { required: true, label: 'Link' });
      const policyError = passwordPolicyError(body.password, '');
      if (policyError) return err(policyError);
      await ensureAuxTables(db);
      const bucket = `reset:${ip}`;
      const wait = await rateLimitWaitMinutes(db, bucket, 20, 3600e3);
      if (wait) return tooMany(wait, 'আবার চেষ্টা করতে');
      const row = await db.prepare(
        `SELECT * FROM password_reset_tokens
         WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`)
        .bind(await sha256hex(token), now()).first();
      if (!row) {
        await recordAttempt(db, bucket);
        return err('Link-টা কাজ করছে না — মেয়াদ শেষ হয়ে গেছে বা আগেই ব্যবহার হয়েছে। '
          + 'আবার নতুন link চান।', 400);
      }
      await db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?')
        .bind(now(), row.id).run();
      await db.prepare(
        'UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
        .bind(now(), row.user_id).run();
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
        .bind(await hashPassword(body.password), row.user_id).run();
      // A reset proves email ownership; mark verified when 0002 has run.
      try {
        await db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?')
          .bind(row.user_id).run();
      } catch { /* pre-0002 database: column does not exist yet */ }
      // Force re-login everywhere after a password change.
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id).run();
      return json({ ok: true, message: 'Password বদলে গেছে। এবার নতুন password দিয়ে login করুন।' });
    }
    if (route === '/auth/account') {
      if (method !== 'DELETE') return methodNotAllowed('DELETE');
      const user = await currentUser(request, db);
      if (!user) return err('আগে login করুন।', 401);
      const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
      await ensureAuxTables(db);
      if (hasPassword(row)) {
        const bucket = `delete-account:${user.email}:${ip}`;
        const wait = await rateLimitWaitMinutes(db, bucket, 5, 15 * 60e3);
        if (wait) return tooMany(wait, 'আবার চেষ্টা করতে');
        const password = typeof body.password === 'string' ? body.password : '';
        if (!(await verifyPassword(password, row.password_hash))) {
          await recordAttempt(db, bucket);
          return err('Password ঠিক নয়। Account মোছা হয়নি।', 401);
        }
      } else {
        // Google-only account: no password to confirm with, type the email.
        const confirm = (optStr(body, 'confirm_email', 160, { label: 'Email' }) || '').toLowerCase();
        if (confirm !== user.email)
          return err('নিশ্চিত করতে আপনার email-টা ঠিকমতো লিখুন। Account মোছা হয়নি।', 400);
      }
      // Delete children explicitly instead of trusting FK cascade in D1.
      const childTables = ['trip_people', 'expenses', 'plan_items', 'trip_places',
        'bookings', 'checklist_items', 'settlements'];
      const statements = [
        ...childTables.map((t) => db.prepare(
          `DELETE FROM ${t} WHERE trip_id IN (SELECT id FROM trips WHERE user_id = ?)`).bind(user.id)),
        db.prepare('DELETE FROM trips WHERE user_id = ?').bind(user.id),
        db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(user.id),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
        db.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
      ];
      if (typeof db.batch === 'function') await db.batch(statements);
      else for (const s of statements) await s.run();
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
    }
    if (seg[0] === 'auth') return err('পাওয়া যায়নি।', 404);

    // ---------- everything below needs login ----------
    if (seg[0] !== 'trips') return err('পাওয়া যায়নি।', 404);
    const user = await currentUser(request, db);
    if (!user) return err('আগে login করুন।', 401);

    // ---------- trips ----------
    if (seg.length === 1) {
      if (method === 'GET') {
        const limit = Math.min(200, Math.max(1,
          Math.round(Number(url.searchParams.get('limit'))) || 100));
        const offset = Math.max(0, Math.round(Number(url.searchParams.get('offset'))) || 0);
        const total = await db.prepare('SELECT COUNT(*) AS n FROM trips WHERE user_id = ?')
          .bind(user.id).first();
        const { results } = await db.prepare(
          `SELECT t.*, COALESCE((SELECT SUM(amount) FROM expenses e WHERE e.trip_id = t.id), 0) AS spent,
                  (SELECT COUNT(*) FROM trip_people p WHERE p.trip_id = t.id) AS people_count
           FROM trips t WHERE t.user_id = ?
           ORDER BY COALESCE(t.start_date, '9999') ASC, t.created_at DESC LIMIT ? OFFSET ?`)
          .bind(user.id, limit, offset).all();
        return json({ trips: results, total: total?.n ?? results.length, limit, offset });
      }
      if (method === 'POST') {
        const name = optStr(body, 'name', 120, { label: 'Trip-এর নাম' }) || '';
        const destination = optStr(body, 'destination', 120, { label: 'জায়গা' }) || '';
        if (!name && !destination) return err('Trip-এর নাম বা জায়গা দিন।');
        const start = dateVal(body, 'start_date', { label: 'যাওয়ার তারিখ' }) ?? null;
        const ret = dateVal(body, 'return_date', { label: 'ফেরার তারিখ' }) ?? null;
        if (start && ret && ret < start) return err('ফেরার তারিখ যাওয়ার তারিখের আগে হতে পারে না।');
        const budget = money(body, 'budget', { label: 'বাজেট' }) ?? 0;
        const notes = optStr(body, 'notes', 2000, { label: 'Notes' }) || '';
        const cover = coverUrl(body) ?? null;
        // Validate people BEFORE inserting, so a bad name cannot leave a
        // half-created trip behind.
        let people = [];
        if (has(body, 'people')) {
          if (!Array.isArray(body.people)) return err('মানুষের নাম ঠিক নয়।');
          const seen = new Set();
          for (const p of body.people) {
            if (typeof p !== 'string') return err('মানুষের নাম ঠিক নয়।');
            const person = p.trim().slice(0, 60);
            if (person && !seen.has(person.toLowerCase())) {
              seen.add(person.toLowerCase());
              people.push(person);
            }
          }
          people = people.slice(0, 30);
        }
        const count = await db.prepare('SELECT COUNT(*) AS n FROM trips WHERE user_id = ?')
          .bind(user.id).first();
        if ((count?.n ?? 0) >= 200) return err('Trip-এর সংখ্যা সর্বোচ্চ সীমায় পৌঁছেছে। পুরনো trip মুছে আবার চেষ্টা করুন।', 400);
        const id = uid();
        await db.prepare(
          `INSERT INTO trips (id, user_id, name, destination, start_date, return_date, budget, notes, cover_url)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(id, user.id, name || destination, destination, start, ret, budget, notes, cover).run();
        for (const p of people)
          await db.prepare('INSERT INTO trip_people (id, trip_id, name) VALUES (?, ?, ?)').bind(uid(), id, p).run();
        return json({ trip: await ownTrip(db, user.id, id) }, 201);
      }
      return methodNotAllowed('GET, POST');
    }

    if (seg.length > 4) return err('পাওয়া যায়নি।', 404);
    const trip = await ownTrip(db, user.id, seg[1]);
    if (!trip) return err('Trip পাওয়া যায়নি।', 404);
    const tripId = trip.id;

    if (seg.length === 2) {
      if (method === 'GET') {
        const [people, expenses, plan, places, bookings, checklist, settlements] = await Promise.all([
          db.prepare('SELECT * FROM trip_people WHERE trip_id = ? LIMIT 200').bind(tripId).all(),
          db.prepare('SELECT * FROM expenses WHERE trip_id = ? ORDER BY date DESC, created_at DESC LIMIT 2000').bind(tripId).all(),
          db.prepare('SELECT * FROM plan_items WHERE trip_id = ? ORDER BY day_index, rowid LIMIT 1000').bind(tripId).all(),
          db.prepare('SELECT * FROM trip_places WHERE trip_id = ? LIMIT 1000').bind(tripId).all(),
          db.prepare("SELECT * FROM bookings WHERE trip_id = ? ORDER BY COALESCE(date, '') LIMIT 1000").bind(tripId).all(),
          db.prepare('SELECT * FROM checklist_items WHERE trip_id = ? ORDER BY rowid LIMIT 2000').bind(tripId).all(),
          db.prepare('SELECT * FROM settlements WHERE trip_id = ? ORDER BY created_at DESC LIMIT 1000').bind(tripId).all(),
        ]);
        // bkash_number is no longer collected or exposed (audit Low); the
        // column stays harmlessly in the schema for old rows.
        for (const e of expenses.results) delete e.bkash_number;
        return json({
          trip, people: people.results, expenses: expenses.results, plan: plan.results,
          places: places.results, bookings: bookings.results, checklist: checklist.results,
          settlements: settlements.results,
        });
      }
      if (method === 'PATCH') {
        const fields = {}, values = [];
        const set = (key, value) => { fields[key] = value; };
        if (has(body, 'name')) set('name', optStr(body, 'name', 120, { required: true, label: 'Trip-এর নাম' }));
        if (has(body, 'destination')) set('destination', optStr(body, 'destination', 120, { label: 'জায়গা' }) || '');
        if (has(body, 'notes')) set('notes', optStr(body, 'notes', 2000, { label: 'Notes' }) || '');
        if (has(body, 'cover_url')) set('cover_url', coverUrl(body));
        if (has(body, 'budget')) set('budget', money(body, 'budget', { required: true, label: 'বাজেট' }));
        const start = has(body, 'start_date')
          ? dateVal(body, 'start_date', { label: 'যাওয়ার তারিখ' }) : trip.start_date;
        const ret = has(body, 'return_date')
          ? dateVal(body, 'return_date', { label: 'ফেরার তারিখ' }) : trip.return_date;
        if (has(body, 'start_date')) set('start_date', start);
        if (has(body, 'return_date')) set('return_date', ret);
        if (start && ret && ret < start) return err('ফেরার তারিখ যাওয়ার তারিখের আগে হতে পারে না।');
        const keys = Object.keys(fields);
        if (!keys.length) return err('বদলানোর কিছু নেই।');
        for (const k of keys) values.push(fields[k]);
        await db.prepare(
          `UPDATE trips SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now')
           WHERE id = ? AND user_id = ?`)
          .bind(...values, tripId, user.id).run();
        return json({ trip: await ownTrip(db, user.id, tripId) });
      }
      if (method === 'DELETE') {
        const childTables = ['trip_people', 'expenses', 'plan_items', 'trip_places',
          'bookings', 'checklist_items', 'settlements'];
        const statements = [
          ...childTables.map((t) => db.prepare(`DELETE FROM ${t} WHERE trip_id = ?`).bind(tripId)),
          db.prepare('DELETE FROM trips WHERE id = ? AND user_id = ?').bind(tripId, user.id),
        ];
        if (typeof db.batch === 'function') await db.batch(statements);
        else for (const s of statements) await s.run();
        return json({ ok: true });
      }
      return methodNotAllowed('GET, PATCH, DELETE');
    }

    // child collections: /trips/:id/<collection>[/:itemId]
    const collection = seg[2], itemId = seg[3];
    const table = COLLECTIONS.get(collection);
    if (!table) return err('পাওয়া যায়নি।', 404);
    if (!itemId && method !== 'POST') return methodNotAllowed('POST');
    if (itemId && method !== 'PATCH' && method !== 'DELETE')
      return methodNotAllowed('PATCH, DELETE');

    const peopleRows = async () => {
      const { results } = await db.prepare('SELECT id, name FROM trip_people WHERE trip_id = ?')
        .bind(tripId).all();
      return results;
    };
    // One validator per collection, used for both POST (full row) and PATCH
    // (only the fields present) so the rules can never drift apart again.
    async function validateChild(isPatch, existing) {
      const out = {};
      const put = (key, value) => { if (value !== undefined) out[key] = value; };
      if (collection === 'people') {
        put('name', optStr(body, 'name', 60, { required: !isPatch, label: 'নাম' }));
        if (out.name) {
          const rows = await peopleRows();
          if (rows.some((p) => p.name.toLowerCase() === out.name.toLowerCase()
            && (!existing || p.id !== existing.id)))
            bad('এই নাম আগেই আছে।');
        }
      } else if (collection === 'expenses') {
        put('amount', money(body, 'amount', { min: 1, required: !isPatch }));
        put('date', dateVal(body, 'date', { required: !isPatch, label: 'তারিখ' }));
        if (isPatch && has(body, 'date') && out.date === null) bad('তারিখ দিন।');
        put('category', enumVal(body, 'category', CATEGORIES, { label: 'খরচের ধরন' })
          ?? (isPatch ? undefined : 'অন্যান্য'));
        put('description', optStr(body, 'description', 200, { label: 'বিবরণ' })
          ?? (isPatch ? undefined : ''));
        if (has(body, 'paid_by')) {
          // UI sends "id:<person-id>" (batch 2) or 'সবাই' (shared); older
          // rows/clients may send the plain name. Accept all three, but the
          // person must belong to this trip.
          const paidBy = optStr(body, 'paid_by', 80, { label: 'কে দিয়েছে' }) || '';
          if (paidBy && paidBy !== 'সবাই') {
            const rows = await peopleRows();
            const known = rows.some((p) => paidBy === `id:${p.id}` || paidBy === p.name);
            if (rows.length && !known)
              bad('যে দিয়েছে তার নাম trip-এর মানুষের মধ্যে নেই।');
          }
          out.paid_by = paidBy;
        } else if (!isPatch) out.paid_by = '';
        const methodPay = enumVal(body, 'method', PAY_METHODS, { label: 'Payment-এর ধরন' })
          ?? (isPatch ? existing.method : 'cash');
        if (has(body, 'method') || !isPatch) out.method = methodPay;
        // Only a bKash TrxID is ever stored — never a PIN, never the number.
        if (methodPay === 'bkash') {
          if (has(body, 'bkash_trxid'))
            out.bkash_trxid = optStr(body, 'bkash_trxid', 40, { label: 'TrxID' }) || null;
          else if (!isPatch) out.bkash_trxid = null;
        } else if (has(body, 'method') || has(body, 'bkash_trxid') || !isPatch) {
          out.bkash_trxid = null;
        }
      } else if (collection === 'plan') {
        put('title', optStr(body, 'title', 200, { required: !isPatch, label: 'Plan' }));
        put('day_label', enumVal(body, 'day_label', DAY_LABELS, { label: 'দিন' })
          ?? (isPatch ? undefined : 'First Day'));
        if (has(body, 'day_index')) {
          const n = typeof body.day_index === 'number' ? body.day_index : Number(body.day_index);
          if (!Number.isInteger(n) || !((n >= 1 && n <= 31) || n === 999))
            bad('দিনের নম্বর ঠিক নয়।');
          out.day_index = n;
        } else if (!isPatch) out.day_index = 1;
        put('time_text', optStr(body, 'time_text', 40, { label: 'সময়' }) ?? (isPatch ? undefined : ''));
        put('note', optStr(body, 'note', 500, { label: 'Note' }) ?? (isPatch ? undefined : ''));
      } else if (collection === 'places') {
        put('name', optStr(body, 'name', 120, { required: !isPatch, label: 'জায়গার নাম' }));
        put('note', optStr(body, 'note', 500, { label: 'Note' }) ?? (isPatch ? undefined : ''));
        if (has(body, 'day_label')) {
          out.day_label = body.day_label === null || body.day_label === ''
            ? null
            : enumVal(body, 'day_label', DAY_LABELS, { label: 'দিন' });
        } else if (!isPatch) out.day_label = null;
      } else if (collection === 'bookings') {
        put('kind', enumVal(body, 'kind', BOOKING_KINDS, { label: 'Booking-এর ধরন' })
          ?? (isPatch ? undefined : 'অন্যান্য'));
        put('provider', optStr(body, 'provider', 120, { label: 'Provider' }) ?? (isPatch ? undefined : ''));
        if (has(body, 'date')) out.date = dateVal(body, 'date', { label: 'তারিখ' });
        else if (!isPatch) out.date = null;
        put('status', enumVal(body, 'status', BOOKING_STATUSES, { label: 'অবস্থা' })
          ?? (isPatch ? undefined : 'বুক হয়নি'));
        put('total', money(body, 'total', { label: 'মোট টাকা' }) ?? (isPatch ? undefined : 0));
        put('paid', money(body, 'paid', { label: 'দেওয়া টাকা' }) ?? (isPatch ? undefined : 0));
        put('booking_ref', optStr(body, 'booking_ref', 80, { label: 'Booking ID' }) ?? (isPatch ? undefined : ''));
        put('seat_room', optStr(body, 'seat_room', 80, { label: 'Seat/Room' }) ?? (isPatch ? undefined : ''));
        put('phone', optStr(body, 'phone', 30, { label: 'Phone' }) ?? (isPatch ? undefined : ''));
        put('note', optStr(body, 'note', 500, { label: 'Note' }) ?? (isPatch ? undefined : ''));
      } else if (collection === 'checklist') {
        put('text', optStr(body, 'text', 200, { required: !isPatch, label: 'লেখা' }));
        put('done', boolVal(body, 'done') ?? (isPatch ? undefined : 0));
      } else if (collection === 'settlements') {
        if (!isPatch) {
          const from = optStr(body, 'from_name', 60, { required: true, label: 'কে দেবে' });
          const to = optStr(body, 'to_name', 60, { required: true, label: 'কাকে দেবে' });
          if (from === to) bad('একই মানুষ নিজেকে টাকা দিতে পারে না।');
          out.from_name = from;
          out.to_name = to;
        }
        put('amount', money(body, 'amount', { min: 1, required: !isPatch }));
        put('done', boolVal(body, 'done') ?? (isPatch ? undefined : 0));
      }
      return out;
    }

    if (method === 'POST') {
      const count = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE trip_id = ?`)
        .bind(tripId).first();
      if ((count?.n ?? 0) >= COLLECTION_CAPS[collection])
        return err('এই trip-এ আর যোগ করা যাবে না — সর্বোচ্চ সীমা হয়ে গেছে।', 400);
      const row = { id: uid(), trip_id: tripId, ...(await validateChild(false, null)) };
      const cols = Object.keys(row);
      await db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .bind(...cols.map((c) => row[c])).run();
      return json({ item: row }, 201);
    }

    if (method === 'PATCH') {
      const existing = await db.prepare(`SELECT * FROM ${table} WHERE id = ? AND trip_id = ?`)
        .bind(itemId, tripId).first();
      if (!existing) return err('পাওয়া যায়নি।', 404);
      const fields = await validateChild(true, existing);
      // Settlements: from/to are identity, not editable (as before).
      const keys = Object.keys(fields);
      if (!keys.length) return err('বদলানোর কিছু নেই।');
      await db.prepare(
        `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND trip_id = ?`)
        .bind(...keys.map((k) => fields[k]), itemId, tripId).run();
      return json({ ok: true });
    }

    // DELETE item
    const res = await db.prepare(`DELETE FROM ${table} WHERE id = ? AND trip_id = ?`)
      .bind(itemId, tripId).run();
    if (!res.meta.changes) return err('পাওয়া যায়নি।', 404);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof ValidationError) return err(e.message, 400);
    console.error(e);
    return json({ error: 'Server-এ সমস্যা হয়েছে। আবার চেষ্টা করুন।', debug: String(e && e.message || e).slice(0,200) }, 500); // TEMP debug signup 500
  }
}
