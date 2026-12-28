# ছুটি প্ল্যান — মোবাইল অ্যাপ প্ল্যান

_তৈরি: ২৯ ডিসেম্বর ২০২৬ · Website: bangladesh-travel.pages.dev (Cloudflare Pages, vanilla JS)_
_এই ফাইলটা শুধু প্ল্যান — এখনো কোনো code বদলানো হয়নি।_

## এক কথায় সারসংক্ষেপ

Website-টাকেই অ্যাপ বানানো যায়, আলাদা করে নতুন অ্যাপ লেখা লাগবে না। তিনটা রাস্তা আছে:

| রাস্তা | খরচ | সময় | কী পাওয়া যাবে |
|---|---|---|---|
| **১. PWA (সাজেশন — আগে এটা)** | ৳০ | ১ ধাপের কাজ | Homepage-এ "অ্যাপ ইনস্টল করুন" বাটন, ফোনের home screen-এ আইকন, পুরো screen-এ অ্যাপের মতো খুলবে, offline-এ গাইড দেখা যাবে |
| **২. Google Play Store (TWA)** | $25 একবার (প্রায় ৳৩,০০০) | অ্যাকাউন্ট + যাচাই + ১৪ দিনের test | Play Store-এ "ছুটি প্ল্যান" খুঁজে পাওয়া যাবে, সেখান থেকে install |
| **৩. Capacitor (native wrapper)** | ৳০ (Play-এ দিলে $25) | বেশি কাজ, প্রতি update-এ নতুন build | Native feature (push, camera plugin) বেশি, কিন্তু রক্ষণাবেক্ষণ ভারী |

**সাজেশন: আগে Phase 1 (PWA) — আজই ফ্রি-তে চালু করা যায়।** মানুষ install করে ব্যবহার শুরু করুক। তারপর চাইলে Phase 2-তে Play Store। Capacitor এখন দরকার নেই — আমাদের দরকারি সবকিছু (login, ছবি upload, chat) web-এই চলে।

সৎ কথা তিনটা:
- **iPhone-এ install নিজে নিজে হয় না** — user-কে Safari-র Share → "Add to Home Screen" চাপতে হয়। আমরা ছবিসহ Bangla নির্দেশ দেখাব।
- **Play Store ফ্রি না** — $25 একবার, পরিচয় যাচাই, আর নতুন personal অ্যাকাউন্ট হলে ১২ জন tester দিয়ে ১৪ দিনের closed test বাধ্যতামূলক। মানে Play-এ উঠতে কমপক্ষে ২–৩ সপ্তাহ।
- **সরাসরি APK download দেওয়া উচিত না** — Play Store-এর বাইরে থেকে APK install করতে গেলে Android "অজানা অ্যাপ" সতর্কবার্তা দেখায়, Play Protect আটকাতে পারে, মানুষ ভয় পায়। PWA install-এ এই ঝামেলা নেই।

---

## এখন আমাদের অবস্থা (যা যা আগে থেকেই আছে)

- ✅ HTTPS (Cloudflare Pages)
- ✅ `manifest.webmanifest` আছে — নাম "ছুটি প্ল্যান", `display: standalone`, theme রঙ বসানো
- ✅ Privacy page আছে (`/privacy`) — Play Store-এর জন্য লাগবে, তৈরি
- ✅ Mobile-first UI, login (email + Google), profile ছবি
- ❌ Manifest-এ PNG আইকন নেই — এখন শুধু SVG favicon আছে। Install-এর জন্য **192×192 আর 512×512 PNG আইকন বাধ্যতামূলক**
- ❌ Service worker নেই — offline চলবে না, install prompt-এর জন্যও ভালো থাকা
- ❌ Install বাটন / prompt handling নেই
- ❌ Screenshot নেই manifest-এ — থাকলে install পর্দাটা Play Store-এর মতো সুন্দর দেখায়

মানে ভিত্তি তৈরি, Phase 1-এ শুধু আইকন + service worker + বাটন যোগ করা বাকি।

---

## Phase 1 — PWA: "অ্যাপ ইনস্টল করুন" বাটন (৳০)

### User যা দেখবে

1. Homepage-এর উপরে (header/hero-তে) একটা বাটন: **📱 অ্যাপ ইনস্টল করুন**
2. Android Chrome-এ চাপলেই আসল install পর্দা আসবে (আইকন, screenshot, বর্ণনাসহ) → Install → home screen-এ "ছুটি প্ল্যান" আইকন, অ্যাপের মতো পুরো screen-এ খুলবে, browser-এর address bar থাকবে না
3. iPhone-এ বাটন চাপলে ছবিসহ Bangla নির্দেশ আসবে: "Safari-তে Share চাপুন → Add to Home Screen"
4. অ্যাপের ভিতর থেকে খুললে বাটনটা আর দেখা যাবে না (ইনস্টল হয়ে গেছে বোঝা যাবে)
5. Internet না থাকলেও আগের দেখা গাইড/জায়গার তথ্য খুলবে; login/trip-এর মতো live কাজে সুন্দর Bangla বার্তা: "Internet নেই — সংযোগ ফিরলে আবার চেষ্টা করুন"

### বানাতে যা যা লাগবে

**ক. আইকন (সবচেয়ে জরুরি)**
- বর্তমান SVG logo থেকে PNG বানানো: 192×192, 512×512 (সাধারণ + maskable — Android গোল/চৌকো করে কাটলেও যেন logo না কাটে, চারপাশে ফাঁকা জায়গা রাখা)
- iPhone-এর জন্য `apple-touch-icon` 180×180
- Splash screen: Android manifest-এর নাম + আইকন + background রঙ দিয়ে নিজেই বানায়, আলাদা ছবি লাগে না

**খ. Manifest ঠিক করা**
- `id: "/"` বসানো (একবার বসালে আর বদলানো যাবে না — অ্যাপের পরিচয় এটা)
- PNG আইকন যোগ, `screenshots` যোগ (মোবাইলের ২–৩টা screenshot — homepage, জায়গার page, trip page) — এতে install পর্দা store-এর মতো দেখায়
- `description`, `lang: bn`, `categories: ["travel"]`

**গ. Service worker (offline + speed)**
- Cache নিয়ম: HTML/CSS/JS আর জায়গার data (`spots-index.json`) আগে থেকে cache; ছবি দেখলে cache; API (login, trip, খরচ) কখনো cache নয় — সবসময় live
- Offline-এ গাইড খুলবে, live কাজে Bangla বার্তা
- Update flow: নতুন version এলে "নতুন version এসেছে — refresh করুন" ছোট বার্তা, জোর করে reload নয় (user-এর লেখা/খরচের form যেন না হারায়)

**ঘ. Install বাটন**
- Chrome `beforeinstallprompt` event ধরে রাখা; বাটন চাপলে সেই prompt দেখানো
- বাটন শুধু তখনই দেখাবে যখন সত্যিই install করা যায়; ইনস্টল হয়ে গেলে (`appinstalled` / standalone mode) লুকিয়ে ফেলা
- iPhone/other browser-এ বাটন চাপলে নির্দেশের পর্দা (Android: Chrome menu → Install app; iPhone: Share → Add to Home Screen) — ছবিসহ, সহজ Bangla
- বিরক্ত না করা: বাটন header/hero-তে থাকবে, popup দিয়ে জোর করা নয়; user "না" বললে বারবার না দেখানো

**ঙ. হিসাব রাখা**
- কতজন install করল, কোন ফোন থেকে — নিজেদের ছোট counter (D1-তে), বাইরের tracker নয়

### খরচ ও সময়
- খরচ: **৳০** (Cloudflare free-তেই চলবে)
- কাজ: ১টা বড় ধাপ (আইকন + manifest + service worker + বাটন + test)

---

## Phase 2 — Google Play Store (TWA) — চাইলে পরে

TWA (Trusted Web Activity) মানে: Play Store-এর অ্যাপটা আসলে আমাদের live website-টাই Chrome engine-এ পুরো screen-এ খোলে। Website update দিলেই অ্যাপও update — আলাদা করে Play-এ নতুন version পাঠানো লাগে না (শুধু আইকন/নাম বদলালে লাগে)।

### যা যা লাগবে
1. **Play Console অ্যাকাউন্ট — $25 একবার** (card লাগবে, প্রতি বছর নয়)। পরিচয় যাচাই: সরকারি ID, কয়েক দিন লাগতে পারে
2. **১৪ দিনের closed test** — নতুন personal অ্যাকাউন্টের নিয়ম: কমপক্ষে ১২ জন tester-কে দিয়ে ১৪ দিন test করিয়ে তারপর production-এ যাওয়ার আবেদন। বন্ধুদের ১২ জন জোগাড় করতে হবে। (Organization অ্যাকাউন্টে এই নিয়ম নেই, কিন্তু তার জন্য D-U-N-S নম্বরসহ কোম্পানির কাগজ লাগে — আমাদের জন্য personal-ই বাস্তব)
3. **অ্যাপ build:** Bubblewrap (Google-এর free tool) দিয়ে manifest থেকে Android package (.aab) বানানো; signing key তৈরি করে নিরাপদে রাখা (হারালে update দেওয়া যাবে না — Play App Signing থাকায় ঝুঁকি কম, তবু backup জরুরি)
4. **Digital Asset Links:** website-এ `/.well-known/assetlinks.json` ফাইল — প্রমাণ যে অ্যাপ আর website একই মালিকের। এটা ভুল হলে অ্যাপে address bar দেখা যাবে। Play Console-এর signing fingerprint ব্যবহার করতে হবে (সবচেয়ে সাধারণ ভুল এখানেই হয়)
5. **Store listing:** আইকন 512×512, feature graphic 1024×500, ফোনের screenshot কমপক্ষে ২টা, Bangla বর্ণনা (ছোট + বড়), privacy URL (আছে ✅), data safety ফর্ম (কী তথ্য নিই: email, নাম, ছবি — সৎভাবে লেখা)
6. **Review:** Google যাচাই করে কয়েক দিন লাগতে পারে; শুধু website মোড়ানো অ্যাপ Play-তে চলবে যদি অ্যাপের মতো অভিজ্ঞতা হয় (আমাদেরটা হয় — login, trip, offline গাইড আছে)। শুধু একটা page দেখানো অ্যাপ reject হয়, আমাদের ক্ষেত্রে সেই ঝুঁকি কম

### খরচ ও সময়
- খরচ: **$25 একবার** (প্রায় ৳৩,০০০; card দিয়ে দিতে হবে)
- সময়: অ্যাকাউন্ট+যাচাই কয়েক দিন + ১৪ দিন test + review কয়েক দিন = **মোট ৩–৪ সপ্তাহ** ধরে রাখা ভালো
- Domain: chhutiplan.com কিনলে তার উপরেই করা ভালো (assetlinks ওই domain-এ থাকবে); pages.dev দিয়েও হয়, কিন্তু পরে domain বদলালে অ্যাপের link আবার ঠিক করতে হবে — **তাই Play-এ যাওয়ার আগে domain কেনা বুদ্ধিমানের কাজ**

---

## Phase 3 — পরে যা যা যোগ করা যায়

- **Push notification:** বন্ধুর অনুরোধ / trip-এ ডাক এলে ফোনে খবর। PWA-তেও হয় (Android-এ সহজে; iPhone-এ শুধু home screen-এ ইনস্টল করা অ্যাপে, iOS 16.4+)। Server থেকে পাঠানোর ব্যবস্থা (VAPID key, D1-তে subscription) বানাতে হবে — ৳০, মাঝারি কাজ
- **App badge:** আইকনে লাল সংখ্যা (নতুন খবর কয়টা) — Android + iPhone দুটোতেই চলে ইনস্টল করা অ্যাপে
- **Capacitor:** শুধু তখনই ভাবব যখন native কিছু সত্যিই লাগবে (যেমন background location, widget)। এখন লাগছে না — Capacitor-এ প্রতি web update-এ অ্যাপ rebuild + Play review-এর ঝামেলা বাড়ে, Google login-ও WebView-তে আটকায় (আলাদা ব্যবস্থা লাগে)

### সরাসরি APK download কেন নয়
Homepage থেকে .apk ফাইল download দিয়ে install করানো যায়, কিন্তু: Android "অজানা উৎস" সতর্কবার্তা দেখাবে, Play Protect scan/আটকাতে পারে, update নিজে নিজে হবে না, মানুষের আস্থা কমবে। PWA install-এ এসব কিছুই নেই, একই আইকন home screen-এ আসে। তাই APK পথ বাদ।

---

## Homepage বাটনের নকশা

- জায়গা: header-এ ডানদিকে ছোট বাটন + hero-তে মূল বাটনের পাশে দ্বিতীয় বাটন — দুটোই একই কাজ
- লেখা: **"📱 অ্যাপ ইনস্টল করুন"** (সহজ Bangla, "Download App" নয়)
- কখন দেখাবে: install করা সম্ভব হলে; অ্যাপের ভিতরে থাকলে কখনোই নয়; iPhone-এ দেখাবে কিন্তু চাপলে নির্দেশ আসবে
- Footer-এও এক লাইন: "ফোনে অ্যাপ হিসেবে ইনস্টল করুন" — যারা উপরে খেয়াল করেনি তাদের জন্য

## Test checklist (Phase 1 শেষে)

- [ ] Android Chrome (আসল ফোন): বাটন আসে → install হয় → home screen আইকন → পুরো screen খোলে → login থাকে
- [ ] Android: airplane mode-এ গাইড খোলে, live কাজে Bangla বার্তা
- [ ] iPhone Safari: নির্দেশ দেখে Add to Home Screen → আইকন ঠিক → পুরো screen খোলে
- [ ] ইনস্টল করা অ্যাপে install বাটন দেখা যায় না
- [ ] নতুন deploy-এর পর update বার্তা আসে, form-এর লেখা হারায় না
- [ ] Desktop Chrome-এও install চলে (bonus), mobile menu ভাঙে না

---

## আপনার সিদ্ধান্ত লাগবে

1. **কোনটা আগে?** ক) Phase 1 PWA এখনই, Play Store পরে (সাজেশন) খ) সরাসরি Play Store-এর দিকে যাই
2. **Play Store-এ গেলে:** $25 card দিয়ে দিতে রাজি কিনা, আর ১২ জন tester জোগাড় করা যাবে কিনা
3. **Domain:** Play-এর আগে chhutiplan.com কেনা (সাজেশন) নাকি pages.dev দিয়েই শুরু
4. **অ্যাপের আইকন:** বর্তমান logo-ই (সূর্য/ঢেউ) নাকি নতুন করে বানাব
5. **বাটনের লেখা:** "অ্যাপ ইনস্টল করুন" ঠিক আছে কিনা

## সূত্র (ডিসেম্বর ২০২৬-এ যাচাই করা)

- Chrome install শর্ত ও `beforeinstallprompt`: web.dev / MDN-ভিত্তিক গাইড (freewebtoapp, pwa.web.id, darkcorepwa — ডিসে ২০২৬)
- TWA/Bubblewrap, Play Console $25, ১২ tester/১৪ দিন, assetlinks: progressivewebapps.com, ontwa.app (2026)
- iPhone PWA সীমাবদ্ধতা (manual install, push শুধু ইনস্টল করা অ্যাপে): WebKit/MDN-ভিত্তিক লেখা (অক্টো–ডিসে ২০২৬)
- Capacitor বনাম TWA তুলনা: theaimart, saastostore (নভে–ডিসে ২০২৬)

_নিয়ম বদলাতে পারে — Play-এ যাওয়ার সময় Play Console-এর হালনাগাদ নিয়ম আবার যাচাই করে নেব।_
