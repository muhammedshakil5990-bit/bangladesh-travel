# Website Audit — bangladesh-travel.pages.dev

**Date:** 28 December 2026 · **Scope:** live site + repo code (`public/`, `functions/api/[[route]].js`, `migrations/`, `spots.json`)
**Method:** live HTTP/API testing with throwaway accounts (test trips deleted after), code/security review, UX/accessibility code audit, performance/SEO measurement, data-quality analysis, image-weight measurement (all 70 photo URLs HEAD-requested).
**Not covered:** real-browser visual check on devices (code/CSS inspection only); deployed files verified byte-identical to repo.

## Summary counts (deduplicated across sections)

| Severity | Count |
|---|---|
| 🔴 Critical | 6 |
| 🟠 High | 14 |
| 🟡 Medium | 18 |
| 🟢 Low | 12 |

**Headline:** No critical security hole — auth, cross-user isolation, SQL injection and XSS defences all held under live testing. The serious issues are: images ~16.5 MB total (user-reported slowness, confirmed), search returning wrong results, settle-up maths wrong, closed-spot data errors, no rate limiting/password reset, and SEO invisibility (hash routing, no OG tags).

---

## 🔴 Critical

### C1. Images are 3–5× oversized — homepage can pull ~16.5 MB
71 card photos, 79% are ≥960px wide for ~255–358px cards; median 198 KiB, mean 229 KiB, max 646 KiB (Marine Drive). Mini thumbnails (64×48px) load the same 960/1280px files. All 84 cards render at once (81 `<img>` in DOM); lazy loading defers but scrolling downloads ~200 KiB per card (~26s on 5 Mbps for full grid). Hero 1280px/284 KiB, discovered late (after JS + spots.json + auth), no preload/fetchpriority/preconnect to thumb.wikimedia.org.
**Fix:** rewrite Wikimedia thumb width per context — cards 500px (median ~65 KiB, −75%), minis 250px, gallery 960px, hero srcset 500/960/1280 + preload. Paginate grid (12 + "আরো দেখুন"). Expected: above-fold images <1 MB. ⚠️ Only standard widths work (250/330/500/960/1280); 400/800 return HTTP 400.

### C2. One broken image in production + gallery failure cached 7 days
Sixty Dome Mosque uses `800px-` thumb → HTTP 400 (broken card today); no `onerror` fallback anywhere. Gallery: `loadGallery()` (app.js:94) caches empty result for 7 days even when Wikimedia API errors — happening live (`cirrussearch-too-busy-error`), so users get no gallery extras for a week. Gallery also waits for API before showing the already-known photo (CLS + delay).
**Fix:** width rewrite (C1) fixes Sixty Dome; render known photo immediately, fetch extras after, never cache errors/empties; add img onerror placeholder.

### C3. Search returns wrong results
`app.js:187` searches `region_group`, one value is the mega-string "কক্সবাজার, সেন্টমার্টিন, চট্টগ্রাম, রাঙামাটি, সাজেক" (24 spots) → searching সাজেক/সেন্টমার্টিন/রাঙামাটি/কক্সবাজার each returns 24 hits. `type` not searched ("ঝর্ণা" finds nothing). Hero search typing gives no visible feedback (grid off-screen, scroll only on blur).
**Fix:** search name_bn/name_en/district/type only; live result count + scroll on input; debounce.

### C4. Settle-up (হিসাব মেলান) maths wrong
`app.js:552`: "সবাই"/blank/deleted-person expenses count toward share but nobody's paid → everyone "দেবে", no creditors, yet UI prints "হিসাব মিলে গেছে ✅". Recorded settlements never subtracted → same transfer suggested forever (double-pay risk). Duplicate names collapse; `|` in name breaks parsing.
**Fix:** treat shared expenses as paid equally by all (or exclude from settle with clear label); subtract settlements; key people by id not name.

### C5. Data: coordinates are invented region centroids; one closed spot mislabelled
84/84 coords ≤2dp, only 39 distinct pairs, 59 spots share coords (all 20 Bandarban = 22.2,92.22). Any map/distance feature will be wrong by tens of km. Upper Sangu (Thanchi, banned area) labelled `caution` while its own text says বন্ধ — status filter presents a banned trip as cautionary.
**Fix:** real per-spot coords from OSM/Wikidata or drop/label approximate; set Upper Sangu to closed/restricted; add consistency checks.

### C6. SEO: all 84 spots unindexable; no social preview
Hash routing (`#/spot/id`) + JS-only content + one title → Google sees one empty page. No og:/twitter:/canonical → Facebook/WhatsApp shares show no image. `/robots.txt`, `/sitemap.xml`, unknown paths all return 200 + homepage (soft-404).
**Fix:** OG tags now (15 min); prerender static page per spot with own Bangla title/description; real robots/sitemap/404.

## 🟠 High

1. **No rate limiting/lockout/CAPTCHA on login/signup** — unlimited password guessing (8 wrong logins tested, no delay), unlimited fake accounts, password floor only 8 chars (`12345678` passes, 5000-char accepted). Fix: Cloudflare rate-limit rule on `/api/auth/*`, per-email backoff, Turnstile, stronger policy.
2. **No password reset / email verification / account deletion** — forgotten password = permanent lockout; anyone can register another's email (pre-hijacking risk if Google login later links by email). Fix: verification + reset tokens; only link Google to verified emails.
3. **Account enumeration** — signup 409 message explicit; login timing (unknown email skips PBKDF2). Fix: dummy-hash verify.
4. **Missing security headers** — no CSP/X-Frame-Options/HSTS/Permissions-Policy, no `_headers` file; API JSON lacks nosniff. Fix: add `public/_headers` (CSP report-only first).
5. **CSRF relies only on SameSite=Lax** — no Origin check, any Content-Type accepted (live-verified text/plain login processed). Fix: Origin/Sec-Fetch-Site check + require application/json on mutations.
6. **Homepage buries main task** — hero → trust row → 4 feature sections → only then spot grid; several mobile screens before first card. Fix: guide directly under hero, features below/cut.
7. **Focus/scroll destruction** — every filter/gallery/tab click re-renders whole DOM, focus lost, scroll jumps; no route focus management; `aria-live` on whole `<main>`; toast/errors not announced to screen readers.
8. **Form labels missing** — most fields placeholder-only/unassociated (trip, expense, booking 8 fields, checklist); bad for low-literacy + SR users.
9. **Silent failures, no pending states** — renderTrips and many handlers lack try/catch ("আসছে…" forever); buttons never disabled → double-tap duplicates.
10. **Destructive deletes inconsistent** — expense/trip confirm, but person/booking/checklist/plan delete instantly on small 🗑️, identical aria-labels, no undo.
11. **Closed-spot warning too weak** — 13px badge, caution badge contrast 3.30:1 (fails AA), no date on badge, big "trip বানাই" CTA with no warning on closed spots; 11/12 closed spots still carry budget/best_months and appear in recommendations.
12. **Price trust labelling gaps** — cards/minis/cheapest show prices with no "আনুমানিক · ডিসে ২০২৬"; budget filter uses budget_min (৳2,000 chip shows spots costing far more); Chhera Dwip null budget shows "৳0–৳0", sorts cheapest.
13. **spots.json 319 KB (48.6 KB gzip) shipped whole** for home grid; card-only index would be 8.7 KB gzip (−82%). No cache headers on static assets (`max-age=0`).
14. **13/84 spots have no photo** (10 of 20 Bandarban); 15 Special:FilePath URLs add redirect hops; 1 hotlinked news-site image (licence/reliability risk); duplicate Sangu photo for 2 spots; no photo credit/licence fields.

## 🟡 Medium

- PATCH validation much weaker than POST (negative/zero amounts, invalid dates/methods stored — live-verified); date validation format-only (`2027-13-99` accepted, return before start accepted); no money upper bounds (৳999,999,999,999 accepted); duplicate people, arbitrary paid_by/category.
- No edit UI for expenses/bookings/plan/people/checklist/trip details (API supports PATCH; only budget via `prompt()`).
- Filter quirks: "শুধু খোলা" includes caution spots; budget boundaries overlap; budget chips only in hero, no clear-all; sort label never changes; 6 coarse region groups.
- PBKDF2 100k iterations below OWASP 600k guidance (structure correct; add pepper or raise + rehash-on-login).
- Unbounded trips/rows per user, no pagination on list endpoints (storage/DoS).
- Font payload ~136 KB (4 weights requested, 500 unused); render-blocking font CSS.
- English leftovers + register mix (season/spot/Filter/source/Data; করুন vs করো); numerals/dates inconsistent (Latin digits, ISO dates, USD clutter); broken Bangla month abbreviations (ফেব্, মার্…).
- Tap targets <44px: gallery dots 10px, checkbox 28px, back links ~29px; focus-visible only on inputs; no skip link.
- Expense sheet not a dialog (no Esc/focus trap); native prompt/confirm.
- Back/scroll: list scroll not restored; tripTab global (opens on last tab); stale prefill can hijack login.
- Mobile risks: topbar wraps to 2 sticky rows; hero overlay can clip at zoom; raw source URLs overflow; no safe-area inset; chips row no scroll hint.
- Fake-progress preview (35% bar with ৳—) violates no-fake-data; hero photo no caption/credit.
- Data: status snapshot has no checked-on date/source (will go stale silently); budgets mix full-trip/add-on/half-day without basis field; price labelling inconsistent by batch; best_months lossy (secondary seasons dropped, 6 spots all-12-months incl. fogged-out Panchagarh); region/district naming 3 systems; type taxonomy 73 values; sources 40% two commercial blogs, only 2 gov.bd links, none for bans.
- Main-thread: 84 cards one innerHTML, search re-render per keystroke, no debounce/content-visibility.
- USD rate fetched on home though only shown on spot pages; no timeout on weather/gallery fetches.

## 🟢 Low

- Sessions: 30-day, no idle timeout/rotation/revoke-all, expired rows not purged, no `__Host-` prefix.
- Prototype-key collections (`constructor`) → 500s; extra path segments ignored; wrong methods → 401/404 not 405; non-object JSON → 500.
- `cover_url` accepts any scheme (never rendered — latent); `bkash_number` stored though UI never collects it (drop it).
- Schema: no CHECK constraints; child tables missing trip_id indexes (except expenses); verify D1 cascade deletes actually fire.
- No lockfile; .gitignore misses `.dev.vars.*`, `*.pem`, D1 dump `*.sql`.
- prefers-reduced-motion absent; loading states bare text; empty grid no reset button; emoji read aloud by SR; avatar initial breaks Bangla conjuncts.
- Weather WMO codes incomplete (blank labels); unknown hash → home silently; auth area pop-in shift.
- Brotli larger than gzip for spots.json (+13%); duplicate photo URLs across hero/mini/grid.

## ✅ What passed (verified live)

- **Auth & isolation:** signup/login/logout/me correct; duplicate (incl. case-variant) 409; wrong/nonexistent login same 401 message; cookie `HttpOnly; Secure; SameSite=Lax; Max-Age=30d`; PBKDF2-SHA256 salted, session token 256-bit hashed in DB; logout revokes. **Cross-user isolation held on every attempt** (read/patch/delete/add all 404; unauthenticated 401). Mass-assignment ignored.
- **SQL injection clean** (bound params, allowlisted identifiers); **no stored XSS** (esc() consistent, payloads escaped); no token in JS/localStorage; CORS blocks cross-origin API reads; generic 500s, API no-store; no secrets in repo/history.
- **CRUD:** trips/expenses (bKash TrxID stored, cash nulls it)/plan/places/bookings/checklist/people/settlements add-patch-delete-toggle-assign all work; empty/invalid POST fields rejected.
- **Live data:** Open-Meteo forecast, Frankfurter USD/BDT 125.17, Booking.com link resolves; honest Bangla fallbacks.
- **UX basics:** Hind Siliguri 17px/1.7, core contrast AA+, most tap targets ≥44px, native buttons/inputs, Bangla aria-labels on gallery/chips, auth labels+autocomplete, footer estimate disclaimer, bKash PIN warning, toast confirmations, helpful empty states, lazy images, aspect-ratio CLS protection, hash deep-links.
- **Performance basics:** tiny HTML/CSS/JS (75 KB brotli total), defer script, no trackers/framework, font display=swap + preconnect, compression + ETag/304, localStorage TTL caches.
- **Data basics:** 84/84 core fields non-empty, no duplicate names/ids, budgets min≤max and text↔numeric agree 83/83, estimate flag on priced budgets, status matches research except Upper Sangu, all photo URLs HTTPS.

## Cleanup note
4 throwaway audit accounts remain in D1 (no account-deletion API): audit-test-mtczsmaz@, audit-test2-mtczsmaz@, audit-ct-mtczsmaz@, audit-long-mtczsmaz@example.com. All test trips deleted and verified empty; sessions logged out.

## Recommended fix order
1. Image width rewrite + pagination + hero preload (C1/C2) — biggest user-visible win
2. Search fix (C3) + settle-up maths (C4)
3. Upper Sangu status + closed-spot gating/warning (C5/H11)
4. OG tags + `_headers` security/cache (C6/H4)
5. Rate limiting + password reset/verification (H1/H2)
6. Homepage order + silent-failure/pending states (H6/H9)
7. Prerender spot pages for SEO (C6 structural)
8. Validation unification, labels/focus, data metadata cleanup
