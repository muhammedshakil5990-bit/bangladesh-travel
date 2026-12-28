# Audit 2 — bangladesh-travel.pages.dev (28 Dec 2026, রাত)

Re-audit after friend system + Google login + privacy page. 6 parallel passes:
functional (throwaway accounts, cleaned up), security, UX clarity, performance,
SEO/data, regression. Local tests 53/53 pass. Note: AI assistant commit landed
mid-audit; `/ai/chat` endpoint was NOT audited — needs its own pass.

## Counts (deduplicated): 🔴 Critical 5 · 🟠 High 15 · 🟡 Medium 18 · 🟢 Low 15

## 🔴 Critical

1. **বন্ধুরা ‘পাতাটা পাওয়া যায়নি’ — stale cached JS + fresh HTML (owner's bug, root cause found).**
   index.html revalidates (new বন্ধুরা link shows instantly) but app.js/logic.js/styles.css
   are `max-age=3600, stale-while-revalidate=604800` and referenced unversioned.
   Returning visitor with cached pre-friend app.js → old router has no `friends`
   route → renderNotFound. Fix: version asset URLs per deploy (`app.js?v=<hash>`)
   + one-time cache bust.
2. **Invite button invisible for solo owners.** Member strip + `+ বন্ধু invite` only
   renders when members>1 or pending invites — every first-time owner sees nothing.
   Fix: always show strip; solo text + `বন্ধুকে যোগ করুন` button.
3. **Natural URLs dead-end 404.** `/friends`, `/trips`, `/login`, `/profile`,
   `/notifications` (no `#`) → 404 page with only home button, no বন্ধুরা recovery.
   Fix: `_redirects` to hash routes; richer 404 with all destinations.
4. **বন্ধুরা concept never explained.** Homepage/features never mention friends;
   logged-out click bounces to login with no explanation or return path.
   Fix: 3-step strip (জায়গা → ট্রিপ → বন্ধুদের যোগ), login banner + pendingPath.
5. **Two "people" systems collide.** হিসাবের নাম (typed names) vs সদস্য (account
   members) — users think typing names = inviting. Fix: relabel
   `হিসাবের জন্য নাম (এরা অ্যাপে ঢুকতে পারবে না)` + hint.

## 🟠 High

- **Intermittent API 500s + duplicate writes** (functional/security/perf/regression
  all hit it): `ensureSocialTables()` DDL on every cold isolate → D1 contention,
  500s after 17–70s on health/login/trips; a 500'd POST /trips had actually
  created the trip → retry duplicates. Fix: run migrations once, delete runtime
  DDL; GET retry; POST idempotency keys. Also blocks homepage render via
  `/api/auth/me` cold start (4.65s measured) — render guide before auth resolves.
- **Mobile topbar overflow** (CSS-derived): nowrap brand+ট্রিপ+বন্ধুরা+auth ≈450px
  > 360px; profile/logout unreachable on mobile (name hidden ≤640px).
- **Username concept untaught:** ≠ নাম, unique, English-only, optional — none said;
  native English validation popup; claim card undismissable, errors only 2.6s toast.
- **বন্ধুরা page:** two connect methods not framed, incoming requests buried below
  cards, empty state references nonexistent username, share text doesn't say free/account.
- **🔔 Notification English + unlabelled;** acted-on Accept/Join buttons never retire
  (re-tap → 409); sender never told friend must check bell.
- **Invite-link copy contradicts flow** ("account না থাকলেও join" but login required);
  join/add landing pages don't explain what/free/privacy; add page asks question
  even when logged out/already friends/self.
- **Fonts ~140KB** (3 weights × Bengali+Latin); drop 600 → −48KB.
- **Hero heavy:** 168.7KB retina mobile / 283.7KB desktop; sizes overshoots 1100px
  container; self-host recompressed.
- **SEO: all 84 canonicals/sitemap/OG/share URLs point to redirecting `.html`**
  (308 → clean URL). Fix in prerender.js + app.js + tests, re-run prerender.
- **/add + /join indexable duplicate 200s** — need `X-Robots-Tag: noindex`.
- **Homepage no crawlable content/links without JS; spot pages orphaned**
  (sitemap-only discovery). Add static fallback links + related-spot links.

## 🟡 Medium (selected)

- Decline cooldown blocks decliner too (7d both directions); block doesn't revoke
  trip membership/pending invites; join-link auto-friend overrides a decline.
- Login rate limit: check-then-record race, per-IP only (no per-account bucket),
  x-forwarded-for fallback spoofable.
- Invite/notification spam: no decline cooldown/expiry/caps for trip invites.
- Logged-out বন্ধুরা → login lands on ট্রিপ not বন্ধুরা (pendingPath missing).
- Password-reset email still unconfigured (honest 503; email-only users locked out).
- JS 153.7KB raw unminified; card thumbs no srcset (330px = −55%); notification
  polling fetches full list/60s (add unread-count endpoint, visibility pause);
  unfingerprinted assets + week SWR = version skew (same root as Critical 1).
- Meta descriptions 66/84 >160 chars; titles 37/84 >70; JSON-LD thin (no geo —
  add only for 43 verified coords); privacy page not in sitemap, no OG;
  404 canonical points to redirect; 41 approx coords (5 identical placeholder
  22.2,92.22); panchagarh best_months all-year vs Oct–Nov text; caution spots
  recommendation-eligible; raw photo_url defects (sixty-dome 800px 400 in data,
  shilaidaha unencoded Bangla URL); entry_fee null renders as silence.
- UX jargon map: trip/ট্রিপ, invite, join, request, Accept/Decline/যাব না,
  Notification, login/account/password mixed — pick one Bangla term each
  (ডাকুন/যোগ দিন/অনুরোধ/রাজি আছি/খবর). No onboarding; delete-account danger
  zone on first post-signup screen. Shared-trip chips cryptic.

## 🟢 Low (selected)

Copy-link false success toast; account-delete copy vs ownership transfer;
settle-up ৳1 rounding (1000/3); /404 returns 200; member read exposure
(booking ref/phone/bKash TrxID, rename trip, delete others' plan items —
verify intent); username recycling → impostor links (tombstone); invite-link
minting uncapped; API responses lack HSTS; no PKCE; spot share-link 308 hop;
no preconnect commons.wikimedia.org; utm params fragment image cache;
auth-area CLS; gallery photo-2 not preloaded; source links 5×403
(smartroutebd bot-block), 2× http; sitemap lastmod uniform.

## ✅ Passed / regression

19/20 previous Critical/High fixes still hold. Images 16.5MB → ~370KB above-fold,
first-12 cards 769KB lazy; search সাজেক=1; settle-up correct, no double-pay;
84/84 photos+credit; Upper Sangu closed; closed excluded from recommendations;
price labelling; OG/prerender/sitemap/robots/real 404; show/hide password;
Google login configured + pre-hijack guard; CSP/headers; CSRF 403/415;
XSS none found (esc everywhere); SQLi none (bound params); cross-user 30/30 404;
member/owner matrix enforced (403s correct); invite tokens 256-bit hashed,
expiry/cap/revoke live-verified; account deletion + ownership handover;
secrets: none in repo/history; Bangla errors throughout; tests 53/53.
Residuals by design: reset email unconfigured, signup enumeration 409,
41 labelled-approx coords, PBKDF2 100k platform cap.

## Top UX confusion points (owner got confused — fix these first)

1. Invite button hidden for solo owner (Critical 2).
2. বন্ধুরা unexplained + login bounce (Critical 4) + 404 dead ends (Critical 3).
3. হিসাবের নাম vs সদস্য collision (Critical 5).
4. Username = আইডি নাম, English-only, optional — say it plainly (High).
5. 🔔 = খবর label + tell sender friend must check it (High).
Full Bangla replacement wording for every label is in the UX pass; key renames:
invite→ডাকুন, join→যোগ দিন, request→অনুরোধ, Accept→রাজি আছি,
Notification→খবর, username→আইডি নাম (username).

## Recommended fix order

1. Version JS/CSS assets + cache bust (Critical 1) and remove runtime DDL (500s).
2. `_redirects` for /friends etc. + richer 404; always-visible invite strip.
3. UX copy pass: বন্ধুরা explanation, হিসাবের নাম relabel, username hint,
   🔔 খবর, term consistency, onboarding card, mobile profile link/topbar.
4. SEO: clean-URL canonicals, noindex /add /join, static home links.
5. Block/cooldown/rate-limit hardening; unread-count endpoint; font/hero trim.
6. Separate audit of new /ai/chat endpoint.
