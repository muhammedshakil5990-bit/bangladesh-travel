# ছুটি প্ল্যান — কম খরচে বাংলাদেশ ঘুরুন, হিসাব থাকুক হাতে

> Platform name: **ছুটি প্ল্যান** · AI assistant: **ভ্রমা** (আগের নাম ছুটি AI) · ভবিষ্যৎ domain: `chhutiplan.com` (এখনো কেনা হয়নি; বর্তমান ঠিকানা `bangladesh-travel.pages.dev`)

সারা বাংলাদেশের **৮৪টি tourist spot**-এর guide (ছবি, বাজেট, সেরা season, live আবহাওয়া)
আর প্রত্যেক user-এর নিজের account-এ **Trip Tracker** (বাজেট, খরচের হিসাব, day plan, হিসাব মেলান)।

**খরচ: ৳০** — Cloudflare-এর free plan-এ চলে, domain কেনা লাগে না।
Website-এর ঠিকানা হবে: `https://<আপনার-নাম>.pages.dev`

## Stack

| অংশ | কী দিয়ে |
|---|---|
| Website | Vanilla HTML/CSS/JS (`public/`) — deploy-এ `npm run build` |
| Backend API | Cloudflare Pages Functions (`functions/api/`) |
| Database | Cloudflare D1 (SQLite) — `migrations/*.sql`, wrangler ledger (`d1_migrations`) দিয়ে tracked |
| Login | Email + password (PBKDF2 hash, HttpOnly session cookie) |
| Live data | Open-Meteo আবহাওয়া · Frankfurter USD rate · Wikimedia ছবি (সব free, key লাগে না) |
| Guide data | `public/data/spots.json` (research: ডিসেম্বর ২০২৬, দাম estimate) |

---

## 🚀 Deploy করার ধাপ (একবারই করতে হবে)

### ধাপ ১: GitHub-এ repo বানান
1. [github.com](https://github.com)-এ free account খুলুন (না থাকলে)।
2. নতুন repository বানান, যেমন `bangladesh-travel-guide` (Public বা Private — দুটোই চলবে)।
3. এই folder-এর code push করুন:
   ```bash
   git remote add origin https://github.com/<আপনার-username>/bangladesh-travel-guide.git
   git branch -M main
   git push -u origin main
   ```

### ধাপ ২: Cloudflare-এ D1 database বানান
1. [cloudflare.com](https://www.cloudflare.com)-এ free account খুলুন (card লাগবে না)।
2. Dashboard → **Storage & Databases → D1** → **Create database** → নাম দিন `travel-db`।
3. তৈরি হলে **database ID**-টা copy করে এই repo-র `wrangler.toml`-এ
   `PASTE-YOUR-D1-DATABASE-ID-HERE`-এর জায়গায় বসান, তারপর commit + push করুন।
4. নিজের computer থেকে সব migration চালান (table তৈরি + ledger-এ হিসাব):
   ```bash
   npm install
   npx wrangler login
   npm run db:migrate:remote
   ```
   ⚠️ **আগে থেকে চালু database থাকলে** (যেমন বর্তমান live `travel-db`, যেখানে
   0001–0006 আগেই হাতে চালানো হয়েছে): আগে D1-এর **Console** tab-এ
   `scripts/seed-migration-ledger.sql`-এর পুরো লেখাটা paste করে **একবার**
   Execute করুন — এটা শুধু ledger-এ 0001–0006 "হয়ে গেছে" লিখে রাখে,
   user/trip কিছুই ছোঁয় না। না করলে wrangler পুরনো migration আবার
   চালাতে গিয়ে error দেবে। Seed না করা পর্যন্তও site চলবে
   (`/api/health`-এ `schema: "ledger-pending"` দেখাবে)।

### ধাপ ৩: Cloudflare Pages-এ website চালু করুন
1. Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**।
2. আপনার GitHub repo-টা বেছে নিন।
3. Build settings: **Framework preset: None**, **Build command: `npm run build`**,
   **Build output directory: `public`**।
4. **Save and Deploy** চাপুন। ১–২ মিনিটে website live হবে:
   `https://bangladesh-travel-guide.pages.dev` (নামটা project অনুযায়ী বদলাতে পারে)।

### ধাপ ৪: D1 binding ঠিক আছে কিনা দেখুন
Pages project → **Settings → Bindings**-এ `DB` নামে D1 database (`travel-db`) যোগ করা আছে কিনা দেখুন।
না থাকলে **Add → D1 database**, variable name `DB` দিয়ে যোগ করে আবার deploy করুন।

এরপর থেকে: GitHub-এ push করলেই website auto update হবে। 🎉

### নিজের computer-এ চালাতে (optional)
```bash
npm install
npm run db:schema:local
npm run dev
```

---

## 🔐 Account / নিরাপত্তা

- Password কখনো plain text-এ রাখা হয় না — PBKDF2-SHA256 (saltসহ, ২১০,০০০ iteration) hash থাকে।
  পুরনো (১০০,০০০ iteration) hash পরের login-এ নিজে নিজে নতুন শক্ত hash হয়ে যায়।
- Session cookie: `HttpOnly; Secure; SameSite=Lax`। Database-এ শুধু token-এর hash থাকে।
- প্রতিটা API-তে user check হয় — একজন user অন্যের trip দেখতে/বদলাতে পারবে না।
- bKash-এর ক্ষেত্রে শুধু **Transaction ID** রাখা হয়। **PIN/password কখনো রাখবেন না।**
  bKash নম্বর আর সংগ্রহ/দেখানো হয় না।
- **Rate limit:** ১৫ মিনিটে একই email+IP থেকে ৫ বার, একই account-এ মোট ২০ বার,
  বা একই IP থেকে মোট ৩০ বার ভুল password দিলে login সাময়িক বন্ধ (IP ধরা হয় শুধু
  Cloudflare-এর `cf-connecting-ip` থেকে — ভুয়া `x-forwarded-for` দিয়ে ফাঁকি দেওয়া
  যাবে না)। এক IP থেকে ঘণ্টায় সর্বোচ্চ ২০টা নতুন account। ভুল email আর ভুল password-এ একই message
  আর একই সময় লাগে (account আছে কিনা বোঝা যায় না)।
- **নতুন password-এর নিয়ম:** কমপক্ষে ৮, সর্বোচ্চ ১২৮ অক্ষর, শুধু সংখ্যা নয়, খুব সাধারণ
  password (যেমন `12345678`) নয়। **পুরনো password আগের মতোই চলবে** — কারো login ভাঙবে না।
- Security header (CSP, clickjacking বন্ধ, HSTS ইত্যাদি) `public/_headers`-এ; API-তে
  CSRF check (Origin + JSON-only) আছে।
- **Account মোছা:** “আমার Trip” page-এর নিচে — password দিয়ে নিশ্চিত করলে account,
  সব trip আর খরচ চিরদিনের জন্য মুছে যায়।

### কোনটা নিজে নিজে চালু, কোনটা হাতে করতে হবে

| জিনিস | অবস্থা |
|---|---|
| Eye toggle, security header, CSRF, validation, rate limit, password policy, account মোছা | Deploy হলেই চালু ✅ |
| Database schema (সব table) | `npm run db:migrate:remote` — code নিজে কোনো table বানায় না; migration বাকি থাকলে API সৎ 503 দেয় |
| Google login | Google env var লাগবে (নিচে); database migration সবার জন্যই লাগে |
| Email দিয়ে password reset | Resend env var লাগবে (নিচে) |

### বন্ধু + Shared Trip

- প্রত্যেক user নিজের **আইডি নাম (username, @shakil99)** বাছে (signup-এ বা
  প্রোফাইল থেকে; নাম থেকে আলাদা, শুধু ইংরেজি অক্ষর/সংখ্যা, না রাখলেও চলে;
  বদলাতে ৩০ দিনের cooldown, reserved নাম বন্ধ)। Link: `/add/@username` —
  WhatsApp-এ share করা যায় (যোগ দিতে ফ্রি অ্যাকাউন্টে লগইন লাগে)।
- **বন্ধুরা** পাতা: আইডি নাম দিয়ে অনুরোধ বা নিজের link — দুই উপায়; রাজি আছি/না,
  বাদ দেওয়া, ব্লক। ইমেইল/ফোন বন্ধুদের কখনো দেখানো হয় না। না বললে অনুরোধ
  পাঠানো মানুষটা ৭ দিন আবার পাঠাতে পারে না, কিন্তু যে না বলেছে সে নিজে
  অনুরোধ পাঠাতে পারে। ব্লক করলে একসাথে থাকা ট্রিপের সদস্যপদ ও অপেক্ষমাণ
  ডাকও বাতিল হয় (খরচের হিসাব থেকে যায়)।
- ট্রিপের **মালিক** বন্ধুদের ডাকে; ডাক পাওয়া মানুষ 🔔 **খবর** থেকে ‘যোগ দিন’
  চাপলে একই ট্রিপ দুজনের অ্যাকাউন্টে। খবর শুধু বন্ধুর অনুরোধ + ট্রিপে ডাকের
  জন্য (আর ট্রিপ মুছলে সদস্যদের জানানো হয়) — খরচ/প্ল্যানের খবর নেই।
  ডাকের মেয়াদ ১৪ দিন, না বললে ৭ দিন আবার ডাকা যায় না, অপেক্ষমাণ ডাকের
  সীমা ট্রিপপ্রতি ২০ / ডাকনেওয়ালাপ্রতি ৫০। Badge poll: `GET
  /api/notifications/unread-count` (শুধু সংখ্যা; পুরো তালিকা খবর পাতা খুললে)।
- সদস্য খরচ যোগ/নিজের খরচ বদল/প্ল্যান বদল পারে; বাজেট, বুকিং বদল, ডাকা, সদস্য বাদ
  আর ট্রিপ মোছা শুধু মালিক পারে। বুকিং তথ্য সদস্য দেখতে পারে।
- **ডাকার link** (`/join/<token>`): ৭ দিন, সর্বোচ্চ ১০ জন যোগ, বাতিল করা যায়;
  যোগ দিতে ফ্রি অ্যাকাউন্টে লগইন লাগে। আগে কোনো সম্পর্ক না থাকলে মালিকের
  সাথে auto-friend হয় — ব্লক/না-বলা/অপেক্ষমাণ অনুরোধ কখনো override হয় না।
  যোগ দেওয়ার আগে বাজেট দেখানো হয় না। চালু link ট্রিপপ্রতি সর্বোচ্চ ৫টা,
  link বানানো দিনে সর্বোচ্চ ২০টা।
- Database: `migrations/*.sql`-ই schema-র একমাত্র record (Batch B)।
  Wrangler pending migration চালিয়ে `d1_migrations` ledger-এ হিসাব রাখে
  (`npm run db:migrate:remote`, কোনগুলো বাকি দেখতে
  `npm run db:migrations:list:remote`)। **Code runtime-এ কোনো DDL চালায়
  না** — শুধু read-only probe করে schema আছে কিনা; migration বাকি থাকলে
  API সৎ 503 দেয়, অর্ধেক-চলা feature নয়। তাই নিয়ম: **আগে migration,
  তারপর deploy।** নতুন migration যোগ করলে `functions/api/[[route]].js`-এর
  `REQUIRED_MIGRATION` (+ নতুন table/column হলে `REQUIRED_TABLES`/
  `REQUIRED_COLUMNS`)-ও হালনাগাদ করুন।
- **লেনদেন ও পরিচয় (Batch E)**: বহু-ধাপের কাজ (invite গ্রহণ, join
  link-এর slot, password reset, trip/account মোছা, create + idempotency
  completion) একটাই D1 batch-এ commit হয় — অর্ধেক অবস্থা থাকে না।
  খরচ/হিসাবের পরিচয় person-id FK (`paid_by_person_id`,
  `from_person_id`/`to_person_id`, migration 0007); নাম শুধু দেখানোর
  জন্য, একই নামের মানুষ আলাদা থাকে, মেলেনি এমন পুরনো হিসাব
  "নাম মেলেনি" label পায়, জোর করে কারো ঘাড়ে যায় না। Idempotency
  key body-hash-এ বাঁধা: একই key + অন্য তথ্য = 409।
- **প্রোফাইল পাতা**: বড় ছবি (নিজে বাছা বা Google ছবি, না থাকলে নামের
  প্রথম অক্ষর রঙিন গোলকে), নাম/@username/কবে থেকে আছেন, ট্রিপ-বন্ধু-খবরের
  সংখ্যা, নাম বদল, পাসওয়ার্ড বদল, Google যুক্ত অবস্থা, লগআউট, অ্যাকাউন্ট মোছা।
  ছবি browser-এ 256px বর্গ করে ছোট (WebP/JPEG) করে পাঠানো হয়; server
  magic-byte যাচাই + সর্বোচ্চ 100KB + SVG নিষেধ মেনে D1-তে রাখে
  (`user_avatars` table, migration 0006) আর
  `/api/avatar/<userId>?v=<সময়>` থেকে immutable cache-সহ দেয়। ছবি
  header, বন্ধু তালিকা, ট্রিপের সদস্য আর খবর-এ দেখা যায়।
- Privacy policy: `/privacy` (Google OAuth consent screen-এ এই URL বসান)।

যতদিন setup শেষ না হয়, Google button আর “Password ভুলে গেছেন?” সৎভাবে
“setup বাকি” message দেখায় — ভাঙা error বা ভুয়া “email পাঠানো হয়েছে” নয়।
Password login তখনও পুরোপুরি চলবে।

### Google login চালু করা (একবারই)

**ধাপ ১ — database update:** `npm run db:migrate:remote` চালান (আগে থেকে
চালু database হলে তার আগে একবারের ledger seed — উপরে ধাপ ২ দেখুন)।
Migration শুধু নতুন column/table **যোগ** করে — পুরনো user/trip কিছুই
মুছবে না, আর ledger থাকায় একই migration দুইবার চলবে না।

**ধাপ ২ — Google Cloud-এ OAuth client:**
1. [console.cloud.google.com](https://console.cloud.google.com)-এ গিয়ে project বানান/বেছে নিন।
2. **APIs & Services → OAuth consent screen**: User type **External**, app name
   `ছুটি প্ল্যান`, support email আর developer email দিন। Scope হিসেবে শুধু
   `openid`, `email`, `profile` (default-ই থাকে)।
   ⚠️ App “Testing” অবস্থায় থাকলে শুধু **Test users** তালিকার মানুষ login করতে পারবে।
   সবার জন্য খুলতে consent screen থেকে **Publish app** করুন (এই basic scope-এ
   সাধারণত Google-এর আলাদা verification লাগে না)।
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   Application type **Web application**, নাম যেমন `bangladesh-travel`।
   **Authorized redirect URI**-তে হুবহু এইটা বসান (শেষে `/` নয়):
   ```
   https://bangladesh-travel.pages.dev/api/auth/google/callback
   ```
   (নিজের domain/preview URL ব্যবহার করলে সেই origin দিয়ে আরেকটা URI যোগ করতে হবে।)
4. তৈরি হলে **Client ID** আর **Client secret** copy করুন।

**ধাপ ৩ — Cloudflare-এ env var:** Pages project → **Settings → Variables and secrets →
Production**-এ যোগ করুন:
- `GOOGLE_CLIENT_ID` = Client ID (সাধারণ text)
- `GOOGLE_CLIENT_SECRET` = Client secret (**Secret/Encrypt** হিসেবে)

Save করে **আবার deploy** করুন (Deployments → সর্বশেষটা → Retry deployment, অথবা নতুন push)।
এরপর “Google দিয়ে login করুন” button কাজ করবে।

> **Pre-hijack সুরক্ষা:** কেউ যদি অন্যের email দিয়ে আগেই password account খুলে রাখে,
> তাহলে আসল মালিক Google দিয়ে এলে account-টা চুপচাপ link হয়ে যাবে না। আগে password
> দিয়ে login করে “আমার Trip” page থেকে Google link করতে হবে — অথবা email-এ পাঠানো
> reset link দিয়ে password বদলালে email verified হয়ে তখন auto-link হবে। এতে
> অন্যের email দখল করে account হাতিয়ে নেওয়া যায় না।

### ভ্রমা চালু করা (Gemini, একবারই)

ডান পাশে নিচের chat bubble (**ভ্রমা**) Gemini Flash-Lite দিয়ে চলে, উত্তর দেয়
শুধু আমাদের ৮৪টা জায়গার data থেকে (দাম আনুমানিক, ডিসেম্বর ২০২৬ যাচাই)। Guest দিনে
১০টা, login user দিনে ৩০টা, পুরো site দিনে ৪৫০টা প্রশ্নে নিজে থামে — free tier
(Flash-Lite প্রায় ৫০০/দিন) শেষ হওয়ার আগেই। Key না থাকলে chat সৎভাবে
“setup বাকি” message দেখায়।

1. [aistudio.google.com](https://aistudio.google.com)-এ Google account দিয়ে login করুন।
2. **Get API key → Create API key** (নতুন project বা আগের `bangladesh-travel`
   project)। Card লাগবে না। ওই page-এ Flash-Lite-এর দিনের limit-টা দেখে নিন।
3. Cloudflare Pages project → **Settings → Variables and secrets → Production**-এ
   যোগ করুন:
   - `GEMINI_API_KEY` = API key (**Secret/Encrypt** হিসেবে)
   - (ঐচ্ছিক) `GEMINI_MODEL` = model-এর নাম; না দিলে `gemini-3.5-flash-lite`
4. Save করে **আবার deploy** করুন (Deployments → সর্বশেষটা → Retry deployment)।
   এরপর ভ্রমা উত্তর দেবে।

⚠️ Key কখনো chat-এ, GitHub-এ বা browser-এর code-এ বসাবেন না — শুধু Cloudflare
secret-এ। ফাঁস হলে AI Studio থেকে key delete করে নতুন বানান। Free tier-এ পাঠানো
প্রশ্ন Google product ভালো করতে ব্যবহার করতে পারে, তাই chat-এ personal তথ্য
(password, bKash PIN, phone) দিতে নিষেধের লেখা আছে; আমরাও user-এর personal data
পাঠাই না।

### Email দিয়ে password reset চালু করা (Resend, একবারই)

Email পাঠানোর provider ছাড়া reset link পাঠানো সম্ভব নয়, তাই code ভান করে না —
setup না থাকলে সৎ “setup বাকি” message দেয়। চালু করতে:

1. [resend.com](https://resend.com)-এ free account খুলুন (free plan-এ দিনে ১০০টা পর্যন্ত
   email — এই site-এর জন্য যথেষ্ট; বর্তমান সীমা ওদের pricing page-এ দেখে নিন)।
2. **API Keys → Create API key** → key-টা (`re_...`) copy করুন।
3. **Domains → Add domain** দিয়ে নিজের domain যোগ করে DNS record গুলো বসিয়ে verify করুন।
   ⚠️ Domain ছাড়া Resend-এর test ঠিকানা (`onboarding@resend.dev`) দিয়ে শুধু নিজের
   account-এর email-এই পাঠানো যায় — আসল user-দের জন্য domain verify লাগবেই।
4. Cloudflare Pages → **Settings → Variables and secrets → Production**-এ যোগ করুন:
   - `RESEND_API_KEY` = API key (**Secret/Encrypt**)
   - `EMAIL_FROM` = যেমন `ছুটি প্ল্যান <noreply@আপনার-domain.com>`
5. Save করে আবার deploy করুন। এরপর “Password ভুলে গেছেন?” থেকে ১ ঘণ্টার, একবার
   ব্যবহারযোগ্য reset link email-এ যাবে। Database-এ শুধু token-এর hash থাকে।

## 📊 Data সম্পর্কে সৎ কথা

- Spot-এর বাজেট/ভাড়া/entry fee **live নয়** — ডিসেম্বর ২০২৬-এ research করা estimate,
  page-এ "শেষ যাচাই" তারিখসহ দেখানো হয়। মাঝে মাঝে `public/data/spots.json` update করুন।
- Live যা আছে: আবহাওয়া (Open-Meteo), USD rate (Frankfurter), ছবি (Wikimedia),
  হোটেলের দাম Booking.com button-এ click করে।
- খোলা/বন্ধ status-ও research-এর তারিখের — যাওয়ার আগে যাচাই করুন।

## Free plan-এর সীমা (যথেষ্ট বড়)

- Pages: মাসে ৫০০ build, bandwidth unlimited
- Workers/Functions: দিনে ১,০০,০০০ request
- D1: ৫ GB storage, দিনে ৫০ লাখ row read / ১ লাখ row write

হাজার হাজার user পর্যন্ত free-তেই চলবে। বড় হলে Workers Paid মাসে $5 থেকে।

## 📱 মোবাইল অ্যাপ (PWA)

Website-টাই ফোনে অ্যাপ হিসেবে ইনস্টল করা যায় (PWA) — Play Store ছাড়াই, ৳০।
Homepage-এ "📱 অ্যাপ ইনস্টল করুন" বাটন আসে; Android Chrome-এ চাপলেই আসল
install পর্দা, iPhone Safari-তে ধাপে ধাপে Bangla নির্দেশ (Share → Add to
Home Screen)। ইনস্টল করা অ্যাপে বাটন লুকিয়ে যায়। Internet না থাকলেও
জায়গার গাইড খোলে (service worker cache); লগইন/ট্রিপ/খরচ সবসময় live,
কখনো cache হয় না। নতুন version এলে "নতুন version এসেছে — Refresh করুন"
বার্তা আসে, জোর করে reload হয় না। পরের ধাপ (Play Store/TWA) নিয়ে
`MOBILE-APP-PLAN.md` দেখুন।

## 🛠️ Maintenance mode (বড় update-এর সময়)

বড় update চলাকালে visitor যেন অর্ধেক-ভাঙা পাতা (জায়গা ভুল করে বন্ধ,
পাতা নেই) না দেখে, তার জন্য maintenance mode: সব পাতায় সুন্দর Bangla
"কাজ চলছে, একটু পরেই ফিরছি" পাতা (HTTP 503 + `Retry-After`, তাই
Google-ও বুঝবে এটা সাময়িক), API-তে Bangla 503 JSON (`/api/health`
সবসময় চলবে)। ছোট update-এ লাগে না — HTML/data সবসময় revalidate হয়,
JS/CSS content-hash versioned, service worker অর্ধেক shell নিয়ে install
হয় না।

**একবারের setup (প্রথম ব্যবহারের আগে):**

1. Migration চালান: `npm run db:migrate:remote` (অথবা D1 Console-এ
   `migrations/0008_site_flags.sql` paste করে ledger-এ লিখুন:
   `INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0008_site_flags.sql');`)।
   এটা না চললেও site চলবে, শুধু toggle কাজ করবে না।
2. Cloudflare Pages → Settings → Variables and secrets → Production-এ
   secret যোগ করুন: **`MAINTENANCE_BYPASS`** = লম্বা গোপন token
   (নিজে বানান, git/chat-এ রাখবেন না)। Env বদলালে Pages নতুন deploy
   চাইবে — সেটা হতে দিন।

**চালু করা (বড় update শুরুর আগে):**

```bash
curl -X POST https://bangladesh-travel.pages.dev/api/admin/maintenance \
  -H "x-maintenance-bypass: <token>" -H 'content-type: application/json' \
  -d '{"on": true}'
```

Redeploy লাগে না, প্রায় সাথে সাথে চালু (সব জায়গায় ছড়াতে সর্বোচ্চ
~১০ সেকেন্ড)। তারপর migration/deploy যা করার করুন।

**নিজে যাচাই (maintenance চলাকালেও আসল site দেখা):** browser-এ একবার
খুলুন `https://bangladesh-travel.pages.dev/?maintenance_bypass=<token>` —
cookie বসে পরিষ্কার URL-এ ফিরে যাবে, ২৪ ঘণ্টা bypass থাকবে। API/curl-এ
`x-maintenance-bypass: <token>` header দিন। Token ফাঁস হলে dashboard-এ
বদলে redeploy করুন (পুরনো cookie তখন আর চলবে না)।

**বন্ধ করা (update শেষে, যাচাইয়ের পর):**

```bash
curl -X POST https://bangladesh-travel.pages.dev/api/admin/maintenance \
  -H "x-maintenance-bypass: <token>" -H 'content-type: application/json' \
  -d '{"on": false}'
```

অবস্থা দেখতে: একই URL-এ `GET` (token header সহ)।

**জরুরি force:** dashboard-এ env **`MAINTENANCE_MODE=1`** বসালে
maintenance জোর করে চালু থাকবে (D1-তেই সমস্যা হলে কাজে লাগে), কিন্তু
env বদল মানেই redeploy, আর বন্ধ করতেও env সরিয়ে আবার redeploy লাগবে
— endpoint দিয়ে বন্ধ হবে না। স্বাভাবিক কাজে D1 flag-টাই ব্যবহার করুন।

## 🛠️ Developer note

- **Build step (Batch C):** Cloudflare Pages প্রতিটা deploy-এ
  `npm run build` চালায় — data validation (`scripts/validate-data.js`:
  duplicate id / ভুল budget / অজানা status হলে build fail, পুরনো deploy-ই
  live থাকে) → API logic ESM copy → prerender (spot পাতা, `robots.txt`,
  `sitemap.xml`, `404.html`, `spots-index.json`, homepage static block) →
  asset version stamp। Pages setting: **Build command `npm run build`,
  output directory `public`, root directory খালি/`/`**। `spots.json`
  বদলে push করলেই হবে — generated file হাতে বানিয়ে commit করতে হয় না।
  Local-এ একই কাজ: `npm run build`; `npm test` নিজে আগে build চালায়।
- **Structured spot data (Batch D):** `spots.json`-এ বাজেটের ভিত্তি prose
  নয়, field: `from_city_bn`, `duration_kind` + `duration_days/nights_min/max`,
  `group_size_min/max`, `budget_note_bn`, `dhaka_estimate` (না থাকলে `null`),
  `district_bn`/`area_bn`/`type_bn`, `region_id` (তালিকা top-level `regions`-এ),
  `popularity_rank`, `opening_hours_bn`/`emergency_info_bn`। দাম যাচাইয়ের তারিখ
  একবারই top-level `budget_checked_at`-এ। জানা না থাকলে `null` — UI "জানা নেই"
  দেখায়, শহর/রাত আন্দাজ করে না। পুরনো prose field (`budget_basis_bn` ইত্যাদি)
  ফিরিয়ে আনলে build fail করবে।
- Test: `npm test` (Node-এর built-in test runner; API test-এ D1 mock হিসেবে
  `node:sqlite` চলে, কোনো dependency লাগে না)।
- `package-lock.json` এখনো repo-তে নেই — একবার `npm install` চালিয়ে তৈরি হওয়া
  lockfile-টা commit করুন, যাতে সবার কাছে একই wrangler version থাকে।
  (`.gitignore` lockfile আটকায় না; আটকায় `.dev.vars*`, `*.pem`, database dump `*.sql`
  — তবে `migrations/*.sql` tracked থাকে।)
- Local-এ পুরো schema: `npm run db:schema:local` (= `wrangler d1 migrations
  apply travel-db --local`)। Remote-এ: `npm run db:migrate:remote` — শুধু
  pending migration গুলোই চলবে, ledger-এ হিসাব থাকবে। **আগে migration,
  তারপর deploy** — code নিজে missing table/column বানায় না, migration
  বাকি থাকলে API 503 দেবে (`/api/health`-এ কোনটা missing দেখা যাবে)।
- **JS/CSS বদলালে** deploy-এর build নিজে `version-assets` চালায়; local-এ
  দরকার হলে `npm run version-assets`: HTML-এ
  `app.js?v=<hash>` জাতীয় content-hash বসে, যাতে পুরনো cached JS-এর সাথে
  নতুন HTML মিশে পাতা ভাঙতে না পারে। একই script `public/sw.js`-এর
  `CACHE_VERSION` + precache তালিকাও stamp করে, যাতে ইনস্টল করা অ্যাপে
  নতুন version-এর বার্তা আসে। `npm run deploy` এটা নিজে চালায়;
  `npm test` version ছাড়া/পুরনো hash-এর reference ধরলে fail করে।
- **অ্যাপের আইকন** তৈরি হয় `python3 scripts/make-icons.py` দিয়ে
  (logo SVG-র shape থেকে; Pillow লাগে)। Repo push-এর পথ UTF-8 text-only
  বলে PNG binary commit করা যায় না — আইকনগুলো base64 text হিসেবে
  `functions/icons/_icons-data.js`-এ থাকে আর `functions/icons/[name].js`
  সেগুলো `/icons/*.png` URL-এ আসল PNG হিসেবে serve করে।
- **Create-এ idempotency:** trip/খরচ/friend request/invite তৈরিতে browser
  `Idempotency-Key` পাঠায়; server একই key-র দ্বিতীয় চেষ্টায় আগের উত্তরই
  ফেরত দেয় — network error-এ retry করলে duplicate তৈরি হয় না।
- Natural URL: `/friends`, `/trips`, `/login`, `/profile`, `/notifications`
  নিজ নিজ hash route-এ redirect হয় (Pages Functions)।

- **জেনে-বুঝে বাকি রাখা (audit-2 batch 3, ২০২৬-১২-২৯):**
  - *Password-reset email:* Resend account + verified domain ছাড়া চালু করা
    যায় না। ততদিন API সৎ 503 "setup বাকি" দেয় (ভুয়া "email পাঠানো হয়েছে"
    নয়); Google দিয়ে login করা থাকলে সেভাবেই ঢোকা যায়। চালু করার ধাপ
    উপরের "Email দিয়ে password reset" অংশে।
  - *Hero self-host:* recompress করে WebP বানানো হয়েছিল (284KB → 148KB),
    কিন্তু GitHub snapshot connector শুধু UTF-8 file পাঠাতে পারে, binary
    নয় — তাই hero এখনো Wikimedia থেকে আসে, শুধু `sizes` ঠিক করা হয়েছে
    (1100px container অনুযায়ী)। সরাসরি git push-এর ব্যবস্থা হলে self-host করা যাবে।
  - *JS minify:* build step এখন আছে (Batch C), কিন্তু minifier dependency
    যোগ করা হয়নি। Edge-এ gzip/brotli-তে app.js ~45KB, তাই এখনো minify
    বাদ; দরকার হলে build-এ যোগ করা যাবে।
  - *smartroutebd.com source link (২৪টা):* site-টা bot-কে 403 দেয়, মানুষের
    browser-এ খোলে। যাচাই করা বিকল্প source ছাড়া link বদলানো হয়নি —
    ভুয়া/অযাচাই source বসানোর চেয়ে আসলটা রাখা ভালো। http link দুটো
    https করা হয়েছে।
  - *আনুমানিক coordinate (৪১টা):* জেলা/এলাকা পর্যায়ের বলে page-এ স্পষ্ট
    লেখা থাকে; JSON-LD-তে geo শুধু যাচাই করা ৪৩টার। সঠিক coordinate
    যাচাই হলে `coord_approx: false` করে দিন।
