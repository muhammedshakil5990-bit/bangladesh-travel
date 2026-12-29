# ছুটি প্ল্যান — বন্ধুদের মেসেজ (Messaging) Plan

> তারিখ: ২৯ ডিসেম্বর ২০২৬। এটি শুধু plan — কোনো code বদলানো হয়নি।
> লক্ষ্য: trip-এ join করা বন্ধুরা trip-এর ভিতরেই কথা বলতে পারবে, পরে বন্ধুর সাথে সরাসরি message-ও।

## সহজ কথায় সারসংক্ষেপ

- **ধাপ ১ (আগে): Trip group chat** — trip page-এ "কথা বলুন" tab। যারা trip-এ join করেছে, শুধু তারাই দেখতে ও লিখতে পারবে। হিসাব, plan আর কথা এক জায়গায় থাকবে।
- **ধাপ ২ (পরে): সরাসরি message (DM)** — বন্ধুদের list থেকে একজন বন্ধুকে message। শুধু বন্ধু হলেই message করা যাবে, অচেনা কেউ পারবে না।
- **খরচ: ৳০** — এখনকার Cloudflare free plan-এই চলবে। প্রথমে সহজ polling দিয়ে শুরু, দরকার হলে পরে real-time (WebSocket)।
- **Notification:** এখনকার নিয়ম (শুধু friend request + trip invite) ভাঙা হবে না। Message notification হবে **নিজে চালু করলে তবেই** (opt-in), default বন্ধ।

---

## ১. কারিগরি পথ: কোনটা বেছে নেব

দুটো পথ আছে। দুটোই Cloudflare free plan-এ চলে।

### পথ A: D1 database + polling (সহজ, সুপারিশকৃত শুরু)

- Message এখনকার D1 database-এই জমা হবে (নতুন table)।
- Chat খোলা থাকলে phone প্রতি **৩–৫ সেকেন্ডে** server-কে জিজ্ঞেস করবে "নতুন message আছে?" — থাকলে দেখাবে। Chat বন্ধ থাকলে polling বন্ধ।
- ভালো দিক: এখনকার Pages Functions + D1 কাঠামোতেই হয়, নতুন কিছু setup লাগে না, deploy আগের মতোই GitHub push-এ।
- সীমা: message আসতে সর্বোচ্চ ৩–৫ সেকেন্ড দেরি। বন্ধুদের trip chat-এর জন্য এটা যথেষ্ট।
- খরচের হিসাব: D1 free plan-এ দিনে **৫০ লাখ row পড়া** আর **১ লাখ row লেখা**। Polling-এ প্রতিবার শুধু নতুন message খোঁজা হয় (index দিয়ে), তাই ১০০ জন user দিনে ১ ঘণ্টা করে chat খুলে রাখলেও পড়া হবে প্রায় ১০০ × ৭২০ = ৭২ হাজার বার — সীমার অনেক নিচে। Message লেখা দিনে ১ লাখের নিচে থাকা সহজ।

### পথ B: Durable Objects + WebSocket (real-time, পরে)

- প্রতি trip-এর জন্য একটা করে Durable Object "room" — message সঙ্গে সঙ্গে সবার কাছে পৌঁছায়, typing indicator আর online দেখানোও সহজ হয়।
- Free plan-এ Durable Objects এখন পাওয়া যায় (শুধু SQLite-backed): দিনে ১ লাখ request, ১৩,০০০ GB-s duration, ৫ GB storage। WebSocket Hibernation API ব্যবহার করলে খোলা connection-এ খরচ প্রায় হয় না; আসা message ২০টায় ১টা request হিসেবে গোনা হয়।
- **কিন্তু:** Pages project-এর ভিতরে Durable Object বানানো যায় না — আলাদা একটা Worker বানিয়ে deploy করে Pages-এ bind করতে হয়। মানে deploy এখন দুই জায়গায়, setup জটিল, ভুলের জায়গা বেশি।
- সুপারিশ: **এখন পথ A, user বাড়লে পথ B।** Data model এমনভাবে বানানো হবে যাতে পরে WebSocket যোগ করলেও message-এর table বদলাতে না হয় — polling শুধু "নতুন message আনার" একটা উপায়, WebSocket হবে আরেকটা।

| বিষয় | পথ A: D1 + polling | পথ B: Durable Objects + WebSocket |
|---|---|---|
| Message পৌঁছাতে দেরি | ৩–৫ সেকেন্ড | সঙ্গে সঙ্গে |
| Setup | এখনকার কাঠামোতেই | আলাদা Worker + binding |
| Deploy | আগের মতো এক push | দুই জায়গায় deploy |
| Free plan খরচ | ৳০ | ৳০ (সীমার ভিতরে) |
| Typing/online | কঠিন, করা হবে না | সহজ |
| ঝুঁকি | কম | মাঝারি (নতুন অংশ) |

সূত্র (২৯ ডিসেম্বর ২০২৬ যাচাই): Cloudflare D1 pricing, Durable Objects pricing/limits, Pages Functions bindings docs, R2 pricing।

---

## ২. ধাপ ১: Trip group chat — screen গুলো

সব Bangla, mobile-first, এখনকার design-এর সাথে মিলিয়ে।

1. **Trip page-এ নতুন tab: "কথা বলুন"** — বাজেট / প্ল্যান / খরচ / কথা বলুন / আরো। Tab-এ না-পড়া message-এর সংখ্যা লাল badge-এ।
2. **Chat screen:**
   - উপরে trip-এর নাম + কারা আছে (avatar সারি)
   - মাঝে message bubble: নিজেরটা ডানে সবুজ, অন্যেরটা বাঁয়ে সাদা; নাম + ছবি, সময় (আজ হলে শুধু সময়, পুরনো হলে তারিখ)
   - নিচে লেখার box + পাঠানোর button (44px+), keyboard উঠলে box উপরে থাকে
   - খালি অবস্থা: "এখনো কোনো কথা হয়নি। প্রথম message-টা আপনিই লিখুন 👋" + তৈরি প্রশ্নের chip ("ট্রেন কয়টায়?", "কে কে যাচ্ছেন?") — tap করলেই box-এ বসবে
   - উপরে scroll করলে পুরনো message আসবে (একবারে ৫০টা)
   - নতুন message এলে, নিচে থাকলে auto-scroll; উপরে পড়তে থাকলে "↓ নতুন message" button
3. **Trip list-এ** প্রতিটা trip card-এ শেষ message-এর এক লাইন + না-পড়া সংখ্যা (যদি থাকে)।
4. **নিজের message-এ** চাপ দিলে (long-press / ⋮): "বদলান" (১৫ মিনিটের মধ্যে), "মুছুন"। মোছা message সবার কাছে "এই message-টা মোছা হয়েছে" দেখাবে।

Guest (account ছাড়া নাম মাত্র) chat-এ থাকবে না — শুধু join করা member-রা। Trip owner চাইলে chat বন্ধ রাখতে পারবে কিনা — সিদ্ধান্তের তালিকায় আছে।

## ৩. ধাপ ২: সরাসরি message (DM)

1. **বন্ধুরা page-এ** প্রতিটা বন্ধুর পাশে "💬 message" button।
2. **"কথা" list** (বন্ধুরা page-এর উপরে বা আলাদা tab): যাদের সাথে কথা হয়েছে, শেষ message + সময় + না-পড়া সংখ্যা।
3. Chat screen trip chat-এর মতোই, উপরে বন্ধুর নাম + ছবি।
4. **শুধু বন্ধু হলেই** DM করা যাবে। বন্ধুত্ব ভাঙলে বা block করলে নতুন message বন্ধ, পুরনো কথা দুজনেই দেখতে পারবে (নাকি লুকানো হবে — সিদ্ধান্তের তালিকায়)।
5. অচেনা কারো কাছ থেকে message আসার কোনো পথ নেই — spam-এর বড় দরজা এখানেই বন্ধ।

---

## ৪. Data model (D1, migration 0009)

```sql
-- একটা conversation = একটা trip chat অথবা দুজনের DM
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,              -- 'trip' | 'dm'
  trip_id TEXT,                    -- kind='trip' হলে
  dm_key TEXT,                     -- kind='dm' হলে: দুই user id সাজিয়ে "a:b" (unique)
  created_at INTEGER NOT NULL,
  last_message_at INTEGER,
  UNIQUE(trip_id),
  UNIQUE(dm_key)
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  body TEXT,                       -- লেখা; ছবি হলে null হতে পারে
  image_key TEXT,                  -- ছবি থাকলে (ধাপ ৩, R2)
  reply_to_id TEXT,                -- পরে, এখন null
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER               -- soft delete
);
CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at, id);

-- কে কতদূর পড়েছে
CREATE TABLE conversation_reads (
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_message_id TEXT,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);
```

- **Unread count:** conversation-এ আমার `last_read_at`-এর পরে অন্যের পাঠানো message গোনা। Trip list আর tab badge এই হিসাব থেকেই।
- **Read receipt:** ধাপ ১-এ শুধু "কে পড়েছে" তালিকা নিজের শেষ message-এর নিচে ছোট করে ("পড়েছেন: রাকিব, জলিল") — প্রতি message-এ tick নয়, সহজ রাখা। DM-এ "পড়া হয়েছে" এক লাইন।
- Trip chat-এর member তালিকা আলাদা করে রাখা হবে না — `trip_members` থেকেই আসবে, তাই join/leave-এর সাথে chat আপনাআপনি মিলে যাবে। DM-এর দুজন `dm_key` থেকেই বোঝা যাবে।

## ৫. Permission (সবচেয়ে গুরুত্বপূর্ণ অংশ)

- Trip chat পড়া/লেখা: **শুধু trip member** (owner + join করা বন্ধু)। Member না হলে 404 — trip আছে কিনা তাও জানা যাবে না (এখনকার নিয়মের মতোই)।
- Trip ছেড়ে গেলে: chat আর দেখা যাবে না, পুরনো message-এ নামের পাশে "(ছেড়ে গেছে)" থাকবে (খরচের হিসাবের মতোই)।
- DM: শুধু দুজনের মধ্যে, এবং পাঠানোর মুহূর্তে বন্ধুত্ব থাকতে হবে; block থাকলে পাঠানো যাবে না।
- নিজের message-ই শুধু বদলানো/মোছা যাবে। Trip owner অন্যের message মুছতে পারবে কিনা — সিদ্ধান্তের তালিকায় (সুপারিশ: পারবে, group-এর শৃঙ্খলার জন্য)।
- Message-এ email/phone কখনো দেখানো হবে না; শুধু নাম, @username, ছবি।

## ৬. Notification

- এখনকার নিয়ম অটুট: খবর (🔔) শুধু friend request + trip invite-এর জন্য, default-এ message সেখানে যাবে না।
- **Opt-in প্রস্তাব:** profile-এ একটা switch — "নতুন message-এর খবর পেতে চাই"। চালু করলে message এলে 🔔-তে খবর যাবে, তবে একই conversation থেকে **ঘণ্টায় সর্বোচ্চ একটা** (১০টা message-এ ১০টা খবর নয়)।
- Chat-এর ভিতরের badge (tab-এ লাল সংখ্যা, trip card-এ সংখ্যা) সবসময় থাকবে — এটা notification নয়, page-এর ভিতরের হিসাব।
- Email/push notification এখন নয় (domain + provider লাগবে, আগের plan-এর মতোই পরে)।

## ৭. Safety, spam, rate limit

- শুধু বন্ধু/member — অচেনা spam-এর পথ নেই।
- Rate limit: একজন user মিনিটে সর্বোচ্চ ৩০টা message, একই লেখা পরপর ৫বার পাঠালে থামানো; লম্বা message সর্বোচ্চ ২,০০০ অক্ষর।
- Link পাঠালে সাবধানতা: message-এর link সরাসরি click করা যাবে, তবে বাইরের link-এ "বাইরের site" চিহ্ন; ছুটি প্ল্যানের নামে ভুয়া link ধরার ব্যবস্থা পরে।
- Block: এখনকার block ব্যবস্থাই DM বন্ধ করবে। Report button ধাপ ২-তে ভাবা যাবে।
- লেখা সবসময় text হিসেবে দেখানো হবে (HTML নয়) — XSS-এর পথ বন্ধ, এখনকার নিয়মের মতোই।

## ৮. ছবি পাঠানো (ধাপ ৩, আলাদা সিদ্ধান্ত)

- **D1 blob:** profile ছবির মতো করে রাখা যায়, কিন্তু D1 free-তে প্রতি database সর্বোচ্চ ৫০০ MB — ছবি জমলে trip-এর হিসাবের জায়গা খেয়ে ফেলবে। ছবির জন্য D1 ঠিক নয়।
- **R2 (সুপারিশ):** Cloudflare R2 free-তে মাসে ১০ GB storage + ১০ লাখ upload + ১ কোটি download ফ্রি, egress ফ্রি। ছবি phone-এই ছোট করে (সর্বোচ্চ ১২৮০px, ~২০০–৪০০ KB) পাঠানো হবে। ১০ GB-তে প্রায় ২৫,০০০ ছবি।
- সতর্কতা: R2 free সীমা পার হলে **বিল আসে, বন্ধ হয় না** (D1-এর মতো hard stop নয়) — তাই ছবির size/সংখ্যায় কড়া সীমা আর মাসিক হিসাব দেখার ব্যবস্থা রাখতে হবে। R2 চালু করতে dashboard-এ bucket বানাতে হবে (একবারের কাজ)।
- সুপারিশ: ধাপ ১–২ শুধু লেখা; ছবি ধাপ ৩-তে, R2 দিয়ে।

## ৯. Typing indicator / online

- Polling পথে এগুলো করা হবে না — প্রতি সেকেন্ডে server-কে জানাতে হয়, খরচ আর জটিলতা দুটোই বাড়ে, লাভ কম।
- WebSocket (পথ B) এলে তখন যোগ করা যাবে। এখন screen-এ "online" দেখানো হবে না, যাতে ভুল ধারণা না হয়।

## ১০. পুরনো message, pagination, মুছে ফেলা

- Chat খুললে শেষ ৫০টা; উপরে scroll করলে আগের ৫০টা করে (cursor: শেষ দেখা message-এর id)।
- Message চিরদিন থাকবে (trip-এর স্মৃতি হিসেবে), তবে trip মুছলে তার chat-ও মুছে যাবে — owner-কে মুছার আগে সতর্ক করা হবে ("chat-এর সব কথাও মুছে যাবে")।
- Account মুছলে: নিজের পাঠানো message-এ নাম বদলে "মুছে ফেলা account" হবে, লেখা থাকবে (নাহলে কথার মানে হারায়) — নাকি লেখাও মুছবে, সিদ্ধান্তের তালিকায়। DM conversation অন্য জনের কাছে থেকে যাবে।
- Idempotency: পাঠানোর button দুবার চাপলে বা net কেটে আবার পাঠালে একই message দুবার যাবে না (client থেকে একটা করে id, server-এ unique)।

## ১১. API endpoint (প্রস্তাব)

```
GET    /api/trips/:id/messages?before=<msgId>&limit=50   পুরনো message
GET    /api/trips/:id/messages?after=<msgId>             polling: শুধু নতুন
POST   /api/trips/:id/messages                            পাঠানো {body, client_id}
PATCH  /api/messages/:id                                  নিজের message বদলানো
DELETE /api/messages/:id                                  নিজের (বা owner) মোছা
POST   /api/trips/:id/messages/read                       পড়া হয়েছে চিহ্ন
GET    /api/conversations                                 DM list + unread
GET    /api/dm/:username/messages?before=&after=          DM পড়া/polling
POST   /api/dm/:username/messages                         DM পাঠানো
GET    /api/messages/unread-count                         সব badge-এর হিসাব একবারে
```

সব endpoint-এ login বাধ্যতামূলক, member/বন্ধু যাচাই server-এ, অন্যের conversation-এ 404।

## ১২. Test

- Cross-user: member নয় এমন user trip chat পড়তে/লিখতে গেলে 404; বন্ধু নয় এমন user-কে DM 403/404; block-এর পর DM বন্ধ।
- ছেড়ে যাওয়া member chat দেখতে পায় না; নতুন member পুরনো কথা দেখতে পায় কিনা (সিদ্ধান্ত অনুযায়ী)।
- Unread হিসাব: পাঠানো, পড়া, badge কমা; নিজের message নিজের unread বাড়ায় না।
- Edit সময়সীমা, delete-এর পর লেখা লুকানো, idempotency (একই client_id দুবার = একটা message)।
- Rate limit, লম্বা message, খালি message বাতিল।
- Live test: দুটো test account দিয়ে friend → trip invite → join → chat → DM পুরো পথ, তারপর cleanup।

## ১৩. Build ধাপ ও পরিশ্রম

| ধাপ | কাজ | আকার |
|---|---|---|
| ১ | Trip group chat: migration 0009, API, কথা বলুন tab, polling, unread badge, edit/delete | মাঝারি (সবচেয়ে বড় অংশ) |
| ২ | DM: বন্ধুরা page থেকে message, কথা list, block মেনে চলা | ছোট–মাঝারি (ধাপ ১-এর কাঠামোই আবার ব্যবহার) |
| ৩ | ছবি: R2 bucket, upload, ছবি দেখা | মাঝারি, আলাদা সিদ্ধান্তের পর |
| ৪ | Real-time WebSocket (Durable Objects আলাদা Worker) | বড়, user বাড়লে |

প্রতি ধাপে আগের নিয়ম: migration আগে, maintenance চালু করে push, test, live যাচাই, maintenance বন্ধ।

## ১৪. আপনার সিদ্ধান্ত লাগবে (সুপারিশসহ)

1. **শুরু কোনটা দিয়ে?** সুপারিশ: ধাপ ১ trip group chat আগে, DM পরে।
2. **Message notification?** সুপারিশ: default বন্ধ, profile-এ opt-in switch, ঘণ্টায় সর্বোচ্চ একটা খবর।
3. **ছবি পাঠানো?** সুপারিশ: এখন শুধু লেখা; ছবি ধাপ ৩-তে R2 দিয়ে।
4. **নতুন member পুরনো কথা দেখতে পাবে?** সুপারিশ: পাবে — trip-এর plan বুঝতে সুবিধা। (বিকল্প: join-এর পর থেকে শুধু।)
5. **Trip owner অন্যের message মুছতে পারবে?** সুপারিশ: পারবে।
6. **Account মুছলে তার message?** সুপারিশ: লেখা থাকবে, নাম হবে "মুছে ফেলা account"।
7. **বন্ধুত্ব ভাঙলে পুরনো DM?** সুপারিশ: দেখা যাবে, নতুন পাঠানো যাবে না।
8. **Real-time (সঙ্গে সঙ্গে message) এখনই লাগবে?** সুপারিশ: না — ৩–৫ সেকেন্ড দেরি দিয়ে শুরু, পরে WebSocket।
