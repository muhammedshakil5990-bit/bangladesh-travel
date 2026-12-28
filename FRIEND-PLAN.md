# 👥 Friend + Shared Trip — পুরো Plan

**Website:** https://bangladesh-travel.pages.dev/
**Stack:** Cloudflare Pages + Functions + D1 (free plan-এই চলবে)
**মূল idea (আপনার):** প্রত্যেক user-এর একটা code থাকবে। Code share করলে অন্য user friend হিসেবে connect করতে পারবে। তারপর একসাথে trip plan করা যাবে — একজন trip বানিয়ে friend-কে invite করলে friend-এর কাছে notification যাবে, সে join করে একই trip-এ থাকবে।

> এই document-টা শুধু plan — এখনো code বদলানো হয়নি। Fix-এর কাজ শেষ হলে এই plan ধরে ধাপে ধাপে বানানো হবে।

---

## ১. User journey — ধাপে ধাপে

### ধাপ A: নিজের code পাওয়া ও share করা
1. Account খুললেই প্রত্যেক user auto একটা **friend code** পাবে, যেমন `SHAKIL-4821`।
2. Profile page-এ বড় করে code দেখা যাবে, সাথে দুটো button:
   - **"Code copy করুন"** — clipboard-এ copy
   - **"WhatsApp-এ share করুন"** — ready message যাবে: *"আমার সাথে trip plan করতে Bangladesh Travel-এ আমাকে friend বানাও। আমার code: SHAKIL-4821 👉 https://bangladesh-travel.pages.dev/add/SHAKIL-4821"*
3. Link-এ click করলে (login করা থাকলে) সরাসরি "এই মানুষটাকে friend request পাঠাবেন?" page আসবে। Login না থাকলে আগে login/signup, তারপর ওই page-এ ফিরে আসবে।

### ধাপ B: Friend request পাঠানো ও accept করা
4. Friend যোগ করার দুটো উপায়:
   - Link দিয়ে (উপরে)
   - **"বন্ধুরা"** page-এ গিয়ে code লিখে **"Request পাঠান"** button
5. Code ঠিক হলে শুধু নামটা দেখাবে (যেমন "Mohammed Shakil-কে request পাঠাবেন?") — email/phone কখনোই দেখাবে না।
6. যার কাছে request গেল, তার 🔔 notification-এ আসবে: *"রাকিব আপনাকে friend request পাঠিয়েছে"* — **Accept** / **Decline** button সহ।
7. Accept করলেই দুজন দুজনের **বন্ধুরা** list-এ চলে আসবে। Decline করলে request মুছে যাবে, পাঠানো মানুষটা কোনো "rejected" message দেখবে না (শুধু request-টা আর pending থাকবে না)।

### ধাপ C: Trip-এ invite করা
8. Trip বানানোর সময় বা trip page থেকে **"বন্ধুকে invite করুন"** button → বন্ধুদের list থেকে tick দিয়ে **"Invite পাঠান"**।
9. Friend-এর 🔔 notification: *"শাকিল আপনাকে 'সেন্টমার্টিন Trip'-এ invite করেছে (১০–১২ জানুয়ারি)"* — **Join করুন** / **যাব না** button।
10. Join করলেই ওই trip friend-এর নিজের **"আমার Trip"** list-এও দেখা যাবে, নামের পাশে ছোট chip: **"শাকিলের trip"**। দুজনেই একই trip দেখবে — একই budget, একই খরচ, একই plan।

### ধাপ D: একসাথে trip চালানো
11. যেকোনো member খরচ যোগ করতে পারবে — "কে দিল" জায়গায় নিজের নাম auto বসবে (account থেকে), চাইলে অন্য member/guest-এর নামও বেছে নেওয়া যাবে।
12. নতুন খরচ/plan যোগ হলে বাকি member-দের notification যাবে (চাইলে বন্ধ রাখা যাবে — শুধু invite/request-এর notification থাকবে, এটা user ঠিক করবে, নিচে decision দেখুন)।
13. **হিসাব মেলান** auto হিসাব করবে কে কাকে কত দেবে — member আর guest দুজনকেই ধরে।
14. Trip শেষে সবাই নিজের account থেকে পুরো হিসাব দেখতে পাবে, কেউ trip delete করলেও (শুধু owner পারবে) আগে বাকিদের notification যাবে।

---

## ২. Screen / UI (সহজ Bangla, mobile-first)

সব screen আগের style-এই: Hind Siliguri, বড় লেখা, 44px+ button, এক screen-এ একটা মূল কাজ, কোনো fake data না।

### ২.১ Profile-এ code card
```
┌─────────────────────────────┐
│  আমার Friend Code           │
│                             │
│      SHAKIL-4821            │  ← বড়, mono font
│                             │
│  [ Code copy করুন ]         │
│  [ WhatsApp-এ share করুন ]  │
│                             │
│  এই code বন্ধুকে দিলে সে    │
│  আপনাকে friend বানাতে পারবে │
└─────────────────────────────┘
```

### ২.২ "বন্ধুরা" page (নিচের navigation-এ নতুন tab বা Profile থেকে)
- উপরে: **"বন্ধুর code লিখুন"** input + **"Request পাঠান"** button
- **"আসা request"** section (থাকলে): নাম + Accept/Decline
- **"আমার বন্ধুরা"** list: avatar circle (নামের প্রথম অক্ষর) + নাম + **"Trip-এ invite"** ছোট button
- **"পাঠানো request"** section: কার কাছে pending আছে, **"বাতিল করুন"** option
- খালি অবস্থা: *"এখনো কোনো বন্ধু নেই। উপরের code-টা বন্ধুকে পাঠান।"* + share button

### ২.৩ Notification bell 🔔
- Header-এ bell icon, unread থাকলে লাল সংখ্যা (যেমন ③)
- Click করলে panel: নতুন আগে, প্রতিটায় icon + এক লাইন Bangla + সময় ("২ ঘণ্টা আগে") + দরকার হলে Accept/Join button সরাসরি ওখানেই
- Panel খুললেই পড়া হয়ে যাবে (সংখ্যা মুছে যাবে), কিন্তু Accept/Join না করা পর্যন্ত item-টা থাকবে
- খালি অবস্থা: *"কোনো notification নেই"*

### ২.৪ Trip page-এ member অংশ
- Trip-এর নামের নিচে member avatar গুলো গোল করে: 👤👤👤 + **"+ বন্ধু invite"** button
- Click করলে **"কারা যাচ্ছে"** list: নাম + ভূমিকা chip (**মালিক** / **সদস্য** / **অতিথি**) + pending invite-এ **"অপেক্ষায়"** chip
- Invite picker: বন্ধুদের list, যারা already member/invited তারা tick করা + বন্ধ (আবার invite যাবে না), বাকিদের tick দিয়ে **"Invite পাঠান (২ জন)"**

### ২.৫ Invite link page (`/add/CODE` ও `/join/TRIP-CODE`)
- Login থাকলে: *"শাকিল-কে friend request পাঠাবেন?"* [পাঠান] [না]
- Login না থাকলে: *"শাকিল আপনাকে invite করেছে। আগে account খুলুন বা login করুন।"* → login শেষে auto ওই জায়গায় ফেরত

---

## ৩. Permission — কে কী করতে পারবে

| কাজ | মালিক (owner) | সদস্য (member) | অতিথি (guest, account নেই) |
|---|---|---|---|
| Trip দেখা (budget, plan, খরচ) | ✅ | ✅ | ❌ (account নেই) |
| খরচ যোগ করা | ✅ | ✅ | ❌ (মালিক/সদস্য তার নামে যোগ করবে) |
| নিজের যোগ করা খরচ edit/delete | ✅ | ✅ | — |
| অন্যের যোগ করা খরচ edit/delete | ✅ | ❌ | — |
| Day plan / জায়গা / checklist যোগ-edit | ✅ | ✅ | — |
| Booking তথ্য দেখা | ✅ | ✅ | — |
| Booking তথ্য বদলানো | ✅ | ❌ | — |
| বন্ধুকে invite করা | ✅ | ✅ (মালিক চাইলে বন্ধ রাখতে পারবে — decision) | — |
| Member বাদ দেওয়া | ✅ | ❌ | — |
| নিজে trip ছেড়ে যাওয়া | ❌ (আগে মালিকানা হস্তান্তর বা delete) | ✅ | — |
| Trip delete করা | ✅ | ❌ | — |
| Budget বদলানো | ✅ | ❌ | — |
| হিসাব মেলান দেখা / "দেওয়া হয়েছে" mark | ✅ | ✅ (নিজের দেওয়ারটা) | — |

### খরচে "কে দিল" — account-ভিত্তিক
- এখন `expenses.paid_by`-তে হাতে লেখা নাম থাকে। নতুন ব্যবস্থায়:
  - Member খরচ যোগ করলে `paid_by_user_id` = তার account, নামটা account থেকেই আসবে — ভুল নাম লেখার ঝামেলা নেই, কে যোগ করেছে সেটাও জানা যাবে (`added_by_user_id`)।
  - **Guest নাম এখনো চলবে:** যার account নেই (যেমন চাচা/বন্ধু যিনি app ব্যবহার করেন না), তার নাম হাতে লিখে `trip_people`-এ অতিথি হিসেবে রাখা যাবে — হিসাব মেলানে সেও থাকবে।
  - "সবাই" (shared) খরচ আগের মতোই থাকবে।
- পুরনো trip-এর হাতে-লেখা নামগুলো যেমন আছে তেমনই থাকবে — কিছু ভাঙবে না।

---

## ৪. Data model (D1)

### নতুন column
```sql
-- users টেবিলে
ALTER TABLE users ADD COLUMN friend_code TEXT;          -- যেমন 'SHAKIL-4821'
CREATE UNIQUE INDEX idx_users_friend_code ON users(friend_code);

-- expenses টেবিলে (account-ভিত্তিক attribution)
ALTER TABLE expenses ADD COLUMN paid_by_user_id TEXT REFERENCES users(id);
ALTER TABLE expenses ADD COLUMN added_by_user_id TEXT REFERENCES users(id);
-- paid_by (হাতে লেখা নাম) আগের মতোই থাকবে guest/shared-এর জন্য
```

### নতুন table
```sql
CREATE TABLE friendships (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | blocked
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  UNIQUE(requester_id, addressee_id)       -- একই জোড়া দুবার না
);
CREATE INDEX idx_friendships_addressee ON friendships(addressee_id, status);
CREATE INDEX idx_friendships_requester ON friendships(requester_id, status);

CREATE TABLE trip_members (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',     -- owner | member
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (trip_id, user_id)
);
CREATE INDEX idx_trip_members_user ON trip_members(user_id);

CREATE TABLE trip_invites (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id TEXT REFERENCES users(id) ON DELETE CASCADE,  -- NULL = link invite (account নেই)
  invite_code TEXT UNIQUE,                 -- link invite-এর জন্য গোপন code
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | declined | expired | cancelled
  expires_at TEXT,                         -- link invite: ৭ দিন
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(trip_id, invitee_id)              -- একই মানুষকে দুবার invite না
);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- যার কাছে যাবে
  type TEXT NOT NULL,        -- friend_request | friend_accepted | trip_invite | trip_joined | expense_added | member_removed | trip_deleted
  actor_id TEXT REFERENCES users(id),      -- কে করেছে
  trip_id TEXT REFERENCES trips(id) ON DELETE CASCADE,
  ref_id TEXT,               -- friendship/invite-এর id (button কাজ করার জন্য)
  message TEXT NOT NULL,     -- তৈরি Bangla লাইন, যেমন 'রাকিব আপনাকে friend request পাঠিয়েছে'
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notifications_user ON notifications(user_id, is_read, created_at);
```

### Migration পরিকল্পনা (`migrations/0003_friends.sql`)
1. উপরের column/table যোগ (সব additive — পুরনো data ছোঁয়া হবে না)।
2. পুরনো সব user-এর জন্য friend_code বানিয়ে বসানো (নামের প্রথম অংশ + ৪ সংখ্যা, মিলে গেলে আবার চেষ্টা)।
3. পুরনো সব trip-এর জন্য `trip_members`-এ owner row বসানো (`trips.user_id` থেকে) — যাতে permission check এক জায়গা থেকেই হয়।
4. **গুরুত্বপূর্ণ বদল:** এখন প্রতিটা API-তে check হয় "trip-এর `user_id` = আমি কিনা"। সেটা বদলে হবে "আমি এই trip-এর member কিনা, আর আমার role কী"। এটা সবচেয়ে সাবধানে করার জায়গা — ভুল হলে অন্যের trip দেখা যেতে পারে। প্রতিটা endpoint-এ test লাগবে (নিচে)।

### API endpoint
| Endpoint | কাজ | কে পারবে |
|---|---|---|
| `GET /api/friends` | বন্ধু list + আসা/পাঠানো request | login user |
| `POST /api/friends/request` `{code}` | code দিয়ে request পাঠানো | login user; rate limit (নিচে) |
| `POST /api/friends/:id/accept` / `/decline` | request accept/decline | শুধু যার কাছে request এসেছে |
| `DELETE /api/friends/:id` | বন্ধু বাদ / request বাতিল / block | জোড়ার যেকোনো একজন |
| `POST /api/profile/code/regenerate` | নতুন code বানানো (পুরনো link অকেজো) | নিজেরটা শুধু |
| `GET /api/trips/:id/members` | member + pending invite list | trip member |
| `POST /api/trips/:id/invites` `{user_ids[]}` | বন্ধুদের invite | owner/member (decision অনুযায়ী) |
| `POST /api/trips/:id/invites/link` | share করার মতো invite link বানানো | owner |
| `POST /api/invites/:id/accept` / `/decline` | trip invite accept/decline | শুধু invite পাওয়া user |
| `DELETE /api/trips/:id/members/:userId` | member বাদ | owner |
| `POST /api/trips/:id/leave` | নিজে ছেড়ে যাওয়া | member (owner না) |
| `GET /api/notifications` | notification list + unread সংখ্যা | login user |
| `POST /api/notifications/read` | সব পড়া mark | login user |
| `GET /api/add/:code` | link থেকে নাম দেখানো (login ছাড়া শুধু নাম) | সবাই, rate limit সহ |

সব endpoint-এ আগের মতোই session cookie check, আর trip-এর ক্ষেত্রে member/role check। Cross-user isolation test প্রতিটার জন্য বাধ্যতামূলক।

---

## ৫. Notification design

### Phase 1 — Website-এর ভিতরে bell 🔔 (আগে এটাই)
- Notification database-এ জমা থাকে, page খুললেই unread সংখ্যা দেখায়। Page খোলা থাকলে প্রতি ৬০ সেকেন্ডে হালকা check (polling) — Cloudflare free limit-এর মধ্যে সহজেই পড়ে।
- খরচ: **৳০**। কোনো বাইরের service লাগে না।
- সীমা: user website না খুললে notification দেখবে না।

### Phase 2 — বাইরে পাঠানো (পরে, দরকার বুঝে)
| উপায় | খরচ | ঝামেলা | মন্তব্য |
|---|---|---|---|
| **Email** (Resend/Brevo free tier) | মাসে ৩,০০০ পর্যন্ত free | Domain verify লাগে ঠিকমতো পৌঁছাতে; pages.dev দিয়ে পাঠানো যায় না, নিজের domain লাগবে (~$10/বছর) | Password reset-এর জন্যও লাগবে, তাই domain নিলে একসাথে হবে |
| **Web Push** (browser notification) | ৳০ | User-কে permission দিতে হয়, iPhone-এ সীমাবদ্ধতা আছে, service worker লাগে | Android Chrome-এ ভালো কাজ করে |
| **WhatsApp** | Business API পেইড, প্রতি message খরচ | অনেক ঝামেলা, approval লাগে | এখন না — user নিজে WhatsApp-এ link share করলেই কাজ চলে |

সাজেশন: Phase 1 bell দিয়ে শুরু, user বাড়লে আগে email (domain সহ), তারপর web push।

---

## ৬. Safety / Privacy

- **Request-accept বাধ্যতামূলক:** code জানলেই friend হওয়া যাবে না — accept না করলে কিছুই দেখা যাবে না।
- **কী দেখা যাবে:** শুধু নাম আর avatar অক্ষর। **Email, phone, নিজের trip list — বন্ধু হলেও দেখা যাবে না।** শুধু যে trip-এ দুজনেই member, সেটাই দুজনে দেখবে।
- **Block / remove:** বন্ধু বাদ দিলে দুজনের list থেকেই যাবে। Block করলে সে আর request পাঠাতে পারবে না, code দিয়েও খুঁজে পাবে না ("এই code-এ কাউকে পাওয়া যায়নি" দেখাবে)।
- **Code আন্দাজ করা আটকানো:** code-এ নামের অংশ থাকলেও শেষে ৪টা random সংখ্যা (১০,০০০ সম্ভাবনা) + rate limit — এক ঘণ্টায় ১০টার বেশি ভুল code চেষ্টা করলে সাময়িক বন্ধ। ভুল code-এ সবসময় একই message: *"এই code-এ কাউকে পাওয়া যায়নি"* (আছে কিনা বোঝা যাবে না)।
- **Code বদলানো:** Profile থেকে "নতুন code বানান" — পুরনো code/link সাথে সাথে অকেজো। কেউ code ছড়িয়ে দিলে এটাই রক্ষা।
- **Spam আটকানো:** একসাথে pending request সর্বোচ্চ ২০টা; একই মানুষকে decline-এর পর ৭ দিনের মধ্যে আবার request না; trip invite শুধু বন্ধুদেরই পাঠানো যাবে (অচেনা কাউকে না — link invite ছাড়া, সেটা owner নিজে share করে)।
- **নিজেকে request:** নিজের code দিলে message: *"এটা আপনার নিজের code"*।

---

## ৭. Account নেই এমন মানুষের জন্য invite link

1. Owner trip থেকে **"Invite link বানান"** → link: `bangladesh-travel.pages.dev/join/x7Kp2mQ9` (লম্বা random code, আন্দাজ করা অসম্ভব)।
2. Link WhatsApp-এ পাঠানো যাবে। খুললে দেখাবে: *"শাকিল আপনাকে 'সেন্টমার্টিন Trip'-এ invite করেছে"* + trip-এর তারিখ (খরচ/budget দেখাবে না — join করার আগে না)।
3. **"Join করুন"** চাপলে: account থাকলে login, না থাকলে signup → শেষ হলেই auto trip-এ member + owner-এর সাথে auto friend (দুজনেই রাজি ধরে নেওয়া যায়, কারণ owner link দিয়েছে, সে join করেছে)।
4. **মেয়াদ:** link ৭ দিন পর্যন্ত চলবে, owner চাইলে আগেই বাতিল করতে পারবে, একটা link দিয়ে সর্বোচ্চ ১০ জন join (ভুল করে ছড়িয়ে গেলেও সীমা থাকবে)।

---

## ৮. Edge case — যা যা হতে পারে

| ঘটনা | কী হবে |
|---|---|
| Invite decline করা | Owner-এর কাছে শুধু "অপেক্ষায়" chip-টা মুছে যাবে; আলাদা করে "না বলেছে" notification যাবে না (অস্বস্তি এড়াতে) |
| একই বন্ধুকে আবার invite | Button-ই বন্ধ থাকবে ("Invite পাঠানো হয়েছে"); API-তেও duplicate আটকাবে |
| Member trip ছেড়ে গেলে | তার যোগ করা খরচ থেকে যাবে (হিসাব নষ্ট হবে না), নামের পাশে "(ছেড়ে গেছে)" লেখা থাকবে; হিসাব মেলানে সে থাকবে যতক্ষণ না owner guest বানিয়ে দেয় বা বাদ দেয় |
| Owner trip delete করলে | আগে সতর্কবার্তা: *"৩ জন member আছে, সবার কাছ থেকে trip মুছে যাবে"*; delete হলে সবার notification যাবে। (ভবিষ্যতে: delete-এর বদলে মালিকানা হস্তান্তর) |
| Owner account delete করলে | তার trip গুলো member থাকলে সবচেয়ে পুরনো member owner হয়ে যাবে; member না থাকলে trip মুছে যাবে |
| হিসাব মেলান member + guest মিলিয়ে | দুজনকেই একই হিসাবে ধরা হবে; guest-এর পাওনা/দেনা owner-এর মাধ্যমে মেটানো ধরে নেওয়া হবে, screen-এ সেটা লিখে দেওয়া থাকবে |
| দুজন একসাথে একই খরচ edit | শেষেরটা জিতবে (last-write-wins) — ছোট group-এ এটাই যথেষ্ট, জটিল lock লাগবে না |
| Internet না থাকলে / ধীর হলে | আগের মতোই honest error message Bangla-তে; notification পরে এসে জমা হবে, হারাবে না |
| Friend request পাঠানোর পর block | Pending request মুছে যাবে, আবার পাঠানো যাবে না |
| Trip-এর তারিখ পেরিয়ে গেলে invite | Invite যাবে, কিন্তু screen-এ লেখা থাকবে "এই trip-এর তারিখ পেরিয়ে গেছে" — হিসাব দেখার জন্য join করা তবু চলবে |

---

## ৯. Build phase ও সময়ের হিসাব

> সময় মানে Muse-এর কাজের ধাপ হিসেবে আন্দাজ — প্রতিটা phase শেষে live test করে তবেই পরেরটা।

### Phase 1 — Friend code + request + বন্ধুরা list (MVP)
- Migration 0003-এর users/friendships অংশ, code বানানো, profile code card + copy/WhatsApp share, `/add/CODE` page, বন্ধুরা page, request accept/decline/remove/block, code regenerate, rate limit।
- **Test:** দুটো test account দিয়ে পুরো flow; ভুল code, নিজের code, duplicate request, block-এর পর request, rate limit; email কোথাও ফাঁস হচ্ছে কিনা।
- **আন্দাজ:** ১টা বড় কাজের ধাপ।

### Phase 2 — Trip invite + notification bell + shared view
- `trip_members` + `trip_invites` + `notifications` table, permission check বদলানো (সবচেয়ে সাবধানী অংশ), invite picker, bell + panel, join করলে trip দুজনের list-এ, member list UI।
- **Test:** member না হলে trip-এর কোনো API-ই কাজ করে না (প্রতিটা endpoint ধরে cross-user test); invite decline/duplicate; owner delete সতর্কবার্তা; পুরনো একার trip আগের মতোই চলে কিনা।
- **আন্দাজ:** সবচেয়ে বড় ধাপ — ১–২টা কাজের ধাপ।

### Phase 3 — Shared খরচ + permission পুরোপুরি
- `paid_by_user_id`/`added_by_user_id`, খরচ যোগে member picker (নিজে auto), অন্যের খরচ edit আটকানো, হিসাব মেলান member+guest মিলিয়ে, member বাদ/ছেড়ে যাওয়া, খরচের notification (option সহ)।
- **Test:** হিসাব মেলানের maths নানা মিশ্রণে (member/guest/সবাই/ছেড়ে যাওয়া member); permission matrix-এর প্রতিটা ঘর।
- **আন্দাজ:** ১টা বড় ধাপ।

### Phase 4 — Invite link + বাইরের notification
- `/join/CODE` link invite (মেয়াদ, বাতিল, join সীমা), signup-এর পর auto-join + auto-friend। Email/web push — domain/email service ঠিক হলে।
- **Test:** link মেয়াদ শেষ, বাতিল করা link, নতুন account থেকে join, ১০ জনের সীমা।
- **আন্দাজ:** link অংশ ১টা মাঝারি ধাপ; email/push আলাদা সিদ্ধান্তের পর।

**Cloudflare free limit:** এই feature-এ বাড়তি request বলতে notification polling (মিনিটে ১টা/user) আর মাঝে মাঝে friend/invite API — দিনে ১ লাখ request-এর free limit-এ হাজার হাজার user চলবে। D1-তেও জায়গা নগণ্য। খরচ ৳০-ই থাকবে।

---

## ১০. আপনার সিদ্ধান্ত লাগবে (open decisions)

1. **Code-এর format কোনটা?**
   - ক) `SHAKIL-4821` — নাম + সংখ্যা, মনে রাখা সহজ, share করতে ভালো লাগে (সাজেশন)
   - খ) `BD-4821-7392` — শুধু সংখ্যা, নাম গোপন থাকে
   - গ) নিজের পছন্দমতো username, যেমন `@shakil.travel` — সুন্দর, কিন্তু ভালো নাম নিয়ে কাড়াকাড়ি/দখল সমস্যা আসে
2. **Notification কতটা আসবে?**
   - ক) শুধু friend request + trip invite (শান্ত, সাজেশন)
   - খ) খরচ/plan যোগ হলেও notification (সক্রিয় group-এর জন্য ভালো, বিরক্তিকরও হতে পারে) — user নিজে বন্ধ করতে পারবে এমন option সহ
3. **Member-রা কি অন্য বন্ধুকে invite করতে পারবে, নাকি শুধু owner?**
   - ক) শুধু owner (নিয়ন্ত্রণ বেশি, সাজেশন)
   - খ) সব member-ই পারবে (বড় group-এ সুবিধা)
4. **বন্ধুরা page কোথায় থাকবে?**
   - ক) নিচের navigation-এ আলাদা tab "বন্ধুরা"
   - খ) Profile-এর ভিতরে (navigation হালকা থাকে)
5. **Member-রা booking তথ্য (টিকিট নম্বর, phone) দেখতে পারবে কিনা?** — দেখলে সুবিধা, কিন্তু phone নম্বর সবার কাছে যাবে। সাজেশন: দেখতে পারবে, বদলাতে পারবে না; চাইলে owner লুকিয়ে রাখতে পারবে এমন option পরে।

---

## সারসংক্ষেপ

আপনার idea-টাই ঠিক পথ: **code → friend → trip invite → notification → join → একসাথে হিসাব।** এটাই website-টাকে guide থেকে আসল product বানাবে, কারণ মানুষ বন্ধুদের সাথেই trip করে, আর হিসাব মেলানটাই সবাইকে বারবার ফিরিয়ে আনবে। চার ধাপে বানানো যাবে, প্রতিটা ধাপ live test করে, খরচ ৳০-ই থাকবে। সবচেয়ে সাবধানী জায়গা একটাই: permission check বদলানো (Phase 2) — ওখানে প্রতিটা endpoint ধরে test হবে যাতে অন্যের trip কেউ দেখতে না পারে।
