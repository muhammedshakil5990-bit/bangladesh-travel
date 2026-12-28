# 🧭 বাংলাদেশ ভ্রমণ — Bangladesh Travel Guide + Trip Tracker

সারা বাংলাদেশের **৮৪টি tourist spot**-এর guide (ছবি, বাজেট, সেরা season, live আবহাওয়া)
আর প্রত্যেক user-এর নিজের account-এ **Trip Tracker** (বাজেট, খরচের হিসাব, day plan, হিসাব মেলান)।

**খরচ: ৳০** — Cloudflare-এর free plan-এ চলে, domain কেনা লাগে না।
Website-এর ঠিকানা হবে: `https://<আপনার-নাম>.pages.dev`

## Stack

| অংশ | কী দিয়ে |
|---|---|
| Website | Vanilla HTML/CSS/JS (`public/`) — কোনো build step নেই |
| Backend API | Cloudflare Pages Functions (`functions/api/`) |
| Database | Cloudflare D1 (SQLite) — `migrations/0001_init.sql` |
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
4. D1-এর **Console** tab-এ গিয়ে `migrations/0001_init.sql`-এর পুরো লেখাটা paste করে run করুন
   (table গুলো তৈরি হয়ে যাবে)।

### ধাপ ৩: Cloudflare Pages-এ website চালু করুন
1. Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**।
2. আপনার GitHub repo-টা বেছে নিন।
3. Build settings: **Framework preset: None**, **Build command: (খালি রাখুন)**,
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

- Password কখনো plain text-এ রাখা হয় না — PBKDF2-SHA256 (saltসহ) hash থাকে।
- Session cookie: `HttpOnly; Secure; SameSite=Lax`। Database-এ শুধু token-এর hash থাকে।
- প্রতিটা API-তে user check হয় — একজন user অন্যের trip দেখতে/বদলাতে পারবে না।
- bKash-এর ক্ষেত্রে শুধু **Transaction ID** রাখা হয়। **PIN/password কখনো রাখবেন না।**
- Google login: এখনো চালু হয়নি (code-এ TODO আছে)। চালু করতে Google Cloud-এ OAuth client বানিয়ে
  `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` env var বসাতে হবে।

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
