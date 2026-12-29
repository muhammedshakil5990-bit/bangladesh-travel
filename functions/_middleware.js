// Maintenance mode (2026-12-29).
//
// Why: during a big update, visitors could land in the gap between old
// and new code/data/cache and see broken states (places wrongly closed,
// missing pages). Maintenance mode replaces that gap with one honest
// Bangla page + HTTP 503 (search engines treat 503 as "come back
// later", unlike 200/404 which can drop pages from the index).
//
// Toggle choice — D1 flag first, env var as emergency force:
// - Pages env vars only take effect on a NEW deployment, so an env-only
//   toggle needs a redeploy to turn on and another to turn off; the
//   toggle itself becomes an update. A flag row in D1 flips instantly
//   with no deploy: POST /api/admin/maintenance (see README runbook).
// - MAINTENANCE_MODE=1 in the dashboard still forces maintenance on
//   (e.g. if D1 itself is the thing being fixed); it cannot be turned
//   off from the endpoint, only by removing the env var + redeploy.
// - The flag is read only for HTML navigations and /api/*, never for
//   static assets, and cached per isolate for 10s, so the cost is at
//   most one tiny D1 read per isolate per 10 seconds. Tradeoff: after
//   toggling, some isolates may serve the old state for up to ~10s.
// - If migration 0008 has not run yet, the flag table is missing and
//   maintenance is simply off (site keeps working); the toggle
//   endpoint then answers honestly that the migration is pending.
//   site_flags is deliberately NOT in the API schema gate: a missing
//   maintenance table must never take the whole site down.
//
// Admin bypass: MAINTENANCE_BYPASS secret (dashboard env, never in
// git). Header `x-maintenance-bypass: <token>` for API/curl, or visit
// any page with ?maintenance_bypass=<token> once — that sets an
// HttpOnly cookie and redirects to the clean URL so the token does
// not stay in the address bar / shared links.

const FLAG_TTL_MS = 10_000;
let flagCache = { value: false, at: 0 };

export function _resetFlagCacheForTests() {
  flagCache = { value: false, at: 0 };
}

function envForcesOn(env) {
  return /^(1|true|on|yes)$/i.test(String(env.MAINTENANCE_MODE || '').trim());
}

async function flagOn(env) {
  if (envForcesOn(env)) return true;
  const now = Date.now();
  if (now - flagCache.at < FLAG_TTL_MS) return flagCache.value;
  let value = false;
  try {
    const row = await env.DB.prepare(
      "SELECT value FROM site_flags WHERE key = 'maintenance'").first();
    value = !!row && row.value === '1';
  } catch {
    value = false; // table missing (pre-0008) or D1 hiccup: stay up
  }
  flagCache = { value, at: now };
  return value;
}

function tokenOk(env, given) {
  const secret = String(env.MAINTENANCE_BYPASS || '');
  if (!secret || !given || given.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < secret.length; i++)
    diff |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function bypassed(env, request, url) {
  if (tokenOk(env, request.headers.get('x-maintenance-bypass'))) return true;
  const cookie = request.headers.get('cookie') || '';
  const match = cookie.match(/(?:^|;\s*)maintenance_bypass=([^;]+)/);
  return !!match && tokenOk(env, decodeURIComponent(match[1]));
}

const MAINTENANCE_HTML = `<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>ছুটি প্ল্যান — কাজ চলছে</title>
<meta name="robots" content="noindex">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;700&display=swap" rel="stylesheet">
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100svh;display:flex;align-items:center;justify-content:center;
    background:#FCF7EC;color:#17313F;
    padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));
    font-family:"Hind Siliguri",system-ui,-apple-system,"Segoe UI",sans-serif}
  .card{background:#FFFFFF;border:1px solid #E7DCC4;border-radius:16px;
    max-width:440px;width:100%;padding:36px 28px;text-align:center;
    box-shadow:0 8px 30px rgba(16,69,101,.08)}
  .logo{width:220px;max-width:80%;height:auto;margin:0 auto 14px;display:block}
  .brand{font-size:15px;font-weight:700;color:#007333;letter-spacing:.02em;margin:0 0 6px}
  h1{font-size:28px;line-height:1.35;color:#0A4D2E;margin:0 0 12px}
  p{font-size:17px;line-height:1.7;color:#5B7180;margin:0 0 10px}
  .wave{margin:20px auto 4px;display:block}
  .retry{display:inline-flex;align-items:center;justify-content:center;
    min-height:52px;padding:10px 26px;margin-top:14px;border-radius:999px;
    background:#007333;color:#FFFFFF;font-weight:700;text-decoration:none}
  .retry:focus-visible{outline:3px solid #007333;outline-offset:2px}
</style>
</head>
<body>
<main class="card">
  <img class="logo" src="/assets/logo-wide.svg" alt="ছুটি প্ল্যান" width="220" height="116">
  <h1>কাজ চলছে, একটু পরেই ফিরছি</h1>
  <p>ওয়েবসাইটটা আরও ভালো করার কাজ চলছে। আপনার অ্যাকাউন্ট আর ট্রিপের হিসাব নিরাপদেই আছে — কিছুই মুছে যাবে না।</p>
  <p>একটু পরে আবার এসে দেখুন। ধন্যবাদ!</p>
  <p><a class="retry" href="/">আবার চেষ্টা করুন</a></p>
  <svg class="wave" width="120" height="14" viewBox="0 0 120 14" aria-hidden="true">
    <path d="M2 8c10-7 20-7 30 0s20 7 30 0 20-7 30 0 16 6 26 2" fill="none" stroke="#007333" stroke-width="3" stroke-linecap="round"/>
  </svg>
</main>
</body>
</html>`;

function maintenanceHtmlResponse() {
  return new Response(MAINTENANCE_HTML, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '1800',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; " +
        "font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

function maintenanceApiResponse() {
  return new Response(JSON.stringify({
    error: 'ছুটি প্ল্যান-এ এখন কাজ চলছে — একটু পরে আবার চেষ্টা করুন।',
    maintenance: true,
  }), {
    status: 503,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'retry-after': '1800',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'x-content-type-options': 'nosniff',
    },
  });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function adminToggle(context, url) {
  const { request, env } = context;
  if (!env.MAINTENANCE_BYPASS)
    return json({ error: 'MAINTENANCE_BYPASS secret সেট করা নেই — dashboard-এ আগে সেট করুন (README runbook)।' }, 503);
  if (!tokenOk(env, request.headers.get('x-maintenance-bypass')))
    return json({ error: 'Bypass token ঠিক নয়।' }, 403);
  if (request.method === 'GET')
    return json({ maintenance: await flagOn(env), forcedByEnv: envForcesOn(env) });
  if (request.method !== 'POST')
    return json({ error: 'শুধু GET/POST চলবে।' }, 405);
  let body;
  try { body = await request.json(); } catch { body = null; }
  if (!body || typeof body.on !== 'boolean')
    return json({ error: 'Body-তে {"on": true/false} লাগবে।' }, 400);
  try {
    await env.DB.prepare(
      `INSERT INTO site_flags (key, value, updated_at) VALUES ('maintenance', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(body.on ? '1' : '0', Date.now()).run();
  } catch {
    return json({ error: 'site_flags table নেই — আগে migration 0008 চালান (README runbook)।' }, 503);
  }
  flagCache = { value: body.on, at: Date.now() };
  return json({
    maintenance: envForcesOn(env) ? true : body.on,
    forcedByEnv: envForcesOn(env),
    note: envForcesOn(env)
      ? 'MAINTENANCE_MODE env var চালু আছে — endpoint দিয়ে বন্ধ হবে না, dashboard থেকে env সরিয়ে redeploy লাগবে।'
      : 'সব isolate-এ ছড়াতে সর্বোচ্চ ~১০ সেকেন্ড লাগতে পারে।',
  });
}

/* Static assets always pass: the maintenance page itself needs its
   favicon/fonts, versioned JS/CSS are immutable by URL, and blocking
   assets would only break the bypass/admin experience. HTML routes
   and the API are what visitors actually see as "the site". */
const STATIC_RE =
  /^\/(css|js|data|icons)\/|^\/favicon\.svg$|^\/manifest\.webmanifest$|^\/sw\.js$|^\/robots\.txt$|^\/sitemap\.xml$|\.(?:css|js|json|png|jpe?g|svg|webp|ico|woff2?|txt|xml|webmanifest)$/;

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/admin/maintenance') return adminToggle(context, url);

  /* One-time bypass link: ?maintenance_bypass=<token> -> cookie + clean URL. */
  const queryToken = url.searchParams.get('maintenance_bypass');
  if (queryToken !== null && tokenOk(env, queryToken)) {
    url.searchParams.delete('maintenance_bypass');
    return new Response(null, {
      status: 302,
      headers: {
        location: url.pathname + url.search + url.hash,
        'cache-control': 'no-store',
        'set-cookie':
          `maintenance_bypass=${encodeURIComponent(queryToken)}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax`,
      },
    });
  }

  const isApi = path.startsWith('/api/');
  if (!isApi && STATIC_RE.test(path)) return context.next();
  if (path === '/api/health') return context.next();
  if (bypassed(env, request, url)) return context.next();
  if (!(await flagOn(env))) return context.next();
  return isApi ? maintenanceApiResponse() : maintenanceHtmlResponse();
}
