'use strict';
/* Trips + Friends redesign (2026-12-29): tab labels/order with stable
   data-tab values, friends page order, collapsed forms, hero/countdown
   list, members-tab contents, notification chat deep link. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public/css/styles.css'), 'utf8');
const api = fs.readFileSync(
  path.join(ROOT, 'functions/api/[[route]].js'), 'utf8');

const fn = (name, next) => app.split(`function ${name}`)[1].split(next)[0];

test('trip tabs: সারাংশ·খরচ·প্ল্যান·সদস্য (chat header-এ) order, values unchanged', () => {
  assert.match(app, /const tabs = \[\['budget','সারাংশ'\],\['expenses','খরচ'\],\['plan','প্ল্যান'\],\['more','সদস্য'\]\]/);
  assert.doesNotMatch(app, /\['chat','💬'/);
  assert.match(app, /role="tablist"/);
  assert.match(app, /role="tab" data-tab=/);
  assert.match(app, /aria-selected=/);
  assert.doesNotMatch(app, /কথা বলুন|আরো ট্যাব/);
});

test('trips list: header CTA, hero+countdown, finished muted, promo below', () => {
  const list = fn('renderTrips', 'function renderNewTrip');
  assert.match(list, /page-head/);
  assert.match(list, /➕<\/span> নতুন ট্রিপ<\/a>/);
  assert.doesNotMatch(list, /btn-big.*নতুন ট্রিপ বানান.*\n.*জায়গা খুঁজুন/s);
  assert.match(app, /tripCountdown/);
  assert.match(app, /আর \$\{bnNum\(days\)\} দিন/);
  assert.match(app, /'চলছে'/);
  assert.match(list, /চলমান ও আসন্ন/);
  assert.match(list, /শেষ হয়ে গেছে/);
  assert.match(list, /tripCardHtml\(upcoming\[0\], true\)/);
  // Promo cards render after the trips, not above them.
  assert.ok(list.indexOf('promo-below') > list.indexOf('শেষ হয়ে গেছে'));
  // Card noise removed; over-budget + unread pill kept.
  assert.doesNotMatch(list, /শুধু আপনি|হিসাবের নাম \$\{bnNum\(t\.people_count\)\}/);
  assert.match(app, /বাজেটের বেশি \$\{taka\(-remaining\)\}/);
  assert.match(app, /avatarStackHtml\(t\.members, t\.member_count\)/);
  // Empty state has its own CTA.
  assert.match(list, /empty-state[\s\S]*নতুন ট্রিপ বানান/);
  // List API attaches member avatars.
  assert.match(api, /t\.members = byTrip\.get\(t\.id\)/);
});

test('summary tab: expense CTA reuses sheet, no category bars, settle anchor', () => {
  const budget = fn('drawBudgetTab', 'function drawExpensesTab');
  assert.match(budget, /id="summaryAddExpense"/);
  assert.match(budget, /expenseSheet\(m, null, e\.currentTarget\)/);
  assert.doesNotMatch(budget, /category-row[\s\S]{0,200}class="progress"/);
  assert.match(budget, /id="settleSection"/);
  assert.match(budget, /inviteJump/); // solo-owner invite row only here
});

test('expenses tab: segmented jump to settle + empty CTA', () => {
  const exp = fn('drawExpensesTab', 'function expenseSheet');
  assert.match(exp, /class="segmented"/);
  assert.match(exp, /খরচের তালিকা/);
  assert.match(exp, /id="jumpSettle">হিসাব মেলান/);
  assert.match(exp, /id="emptyAddExpense"/);
});

test('plan tab: collapsed add forms; booking/checklist/notes moved here', () => {
  const plan = fn('drawPlanTab', 'function drawMoreTab');
  assert.match(plan, /<details class="add-toggle"><summary>\+ যোগ করুন<\/summary>/);
  assert.match(plan, /data-add-plan=/);
  assert.match(plan, /empty-day/);
  assert.match(plan, /id="addBooking"/);
  assert.match(plan, /<summary>\+ বুকিং যোগ করুন<\/summary>/);
  assert.match(plan, /id="addCheck"/);
  assert.match(plan, /id="tripNotes"/);
  assert.match(plan, /data-del-booking|delMoved\('del-booking'/);
  assert.match(plan, /saveNotes/);
});

test('members tab: members+people+danger zone only', () => {
  const more = fn('drawMoreTab', 'friends / username');
  assert.match(more, /id="membersSection"/);
  assert.match(more, /id="invitePicker"/);
  assert.match(more, /id="makeInviteLink"/);
  assert.match(more, /হিসাবের নাম/);
  assert.match(more, /সদস্য নয়/);
  assert.match(more, /danger-zone/);
  assert.match(more, /id="deleteTrip"/);
  assert.match(more, /id="leaveTrip"/);
  assert.doesNotMatch(more, /id="addBooking"|id="addCheck"|id="tripNotes"/);
});

test('chat: minimal — date sep, solo hint, ⋯ menu, no emoji chrome', () => {
  assert.doesNotMatch(app, /chat-head/);
  assert.match(app, /chat-date-sep/);
  assert.match(app, /বন্ধু যোগ করলে এখানে কথা হবে/);
  assert.match(css, /\.chat-act\{min-width:44px;min-height:44px\}/);
  // No emoji button/row, no per-message ✏️/🗑️ row: edit/delete in ⋯.
  assert.doesNotMatch(app, /chatEmoji|chat-emoji|data-emoji/);
  assert.doesNotMatch(css, /chat-emoji/);
  assert.match(app, /class="chat-menu"/);
  assert.match(app, /aria-label="নিজের message-এর অপশন">⋯</);
  assert.doesNotMatch(app, /data-edit=.*✏️|data-del=.*🗑️/);
  assert.match(app, /15 \* 60e3/); // edit window kept
  // Plain bubbles, no wallpaper/shadow/tail/min-width hack.
  assert.match(css, /\.chat-bubble\{background:var\(--surface\);border:1px solid var\(--line\);\s*border-radius:14px;padding:8px 12px;min-width:0;box-shadow:none\}/);
  assert.doesNotMatch(css, /radial-gradient\(circle at 20% 10%/);
  assert.doesNotMatch(css, /width:74px/);
  // Composer textarea escapes the global 84px min-height leak.
  assert.match(css, /\.chat-form textarea\{[^}]*min-height:46px/);
  // Meta/ticks: 12px, AA-dark colours, honest read-by-N label.
  assert.match(css, /\.chat-meta\{[^}]*font-size:12px[^}]*color:#3D5566/);
  assert.match(css, /\.chat-ticks\.read\{color:#006B3F\}/);
  assert.match(app, /জন পড়েছেন/);
  assert.match(app, /সবাই পড়েছেন/);
});

test('friends order: username, incoming, add form, friends, outgoing, blocked', () => {
  const friends = fn('renderFriends', 'Profile page');
  const order = ["usernameCardHtml('friends')", 'আসা অনুরোধ', 'বন্ধু যোগ করুন',
    'আমার বন্ধুরা', 'পাঠানো অনুরোধ', 'ব্লক করা'];
  const idx = order.map((s) => friends.indexOf(s));
  assert.ok(idx.every((v) => v >= 0), JSON.stringify(idx));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
  // One add-friend form; old two-ways sections gone.
  assert.equal((friends.match(/id="addFriendForm"/g) || []).length, 1);
  assert.doesNotMatch(friends, /উপায় ১|উপায় ২|দুইভাবে/);
  // Privacy line once.
  assert.equal((friends.match(/ইমেইল বা ফোন নম্বর বন্ধুরা দেখতে পাবে না/g) || []).length, 1);
  // Request actions equal width; friend row ⋯ menu holds remove/block.
  assert.match(friends, /request-actions/);
  assert.match(friends, /class="friend-menu"/);
  assert.match(friends, /data-\$\{attr\}|'remove-friend'/);
  assert.match(css, /\.request-actions \.btn\{flex:1/);
  // Outgoing cancel confirm wording.
  assert.match(friends, /data-cancel|act\('cancel-friend'/);
  assert.match(friends, /অনুরোধ বাতিল করবেন\?/);
});

test('notifications: row class, unread dot, message links to trip chat', () => {
  assert.match(app, /row notif-row/);
  assert.match(app, /notif-dot/);
  assert.match(app, /n\.type === 'message' && n\.trip_id/);
  assert.match(app, /#\/chats\/\$\{esc\(n\.trip_id\)\}/);
  assert.match(app, /renderTrip\(arg, query\.get\('tab'\)\)/);
});

test('intake: back link, date pair, return>=start message near field', () => {
  const intake = fn('renderNewTrip', 'one trip');
  assert.match(intake, /back-link" href="#\/trips"/);
  assert.match(intake, /date-pair/);
  assert.match(intake, /id="tReturnErr"/);
  assert.match(intake, /ফেরার তারিখ যাওয়ার তারিখের আগে হতে পারে না/);
  assert.match(css, /@media\(min-width:560px\)\{\.date-pair\{grid-template-columns:1fr 1fr\}\}/);
});

test('no chat tab; old ?tab=chat redirects to header chat; bar clearance', () => {
  assert.doesNotMatch(app, /\['chat','চ্যাট'\]/);
  assert.match(app, /tab === 'chat'.*#\/chats\//s);
  assert.match(css, /body:has\(\.tabs\) main\{padding-bottom:calc\(120px/);
  assert.match(css, /scroll-padding-bottom:calc\(120px/);
  // 4 tabs fill the bar evenly — no leftover 5th column from chat era.
  assert.doesNotMatch(css, /\.tabs\{grid-template-columns:repeat\(5/);
  assert.match(css, /\.tabs\{grid-template-columns:repeat\(4,1fr\);width:100%\}/);
});
