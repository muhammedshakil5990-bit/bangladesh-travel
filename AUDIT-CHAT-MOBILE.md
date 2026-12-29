# Phone-view messaging audit — ছুটি প্ল্যান (2026-12-29)

Audit only, no code changed. Scope: header chat button, inbox `#/chats`,
full-screen chat `#/chats/<id>`, trip চ্যাট tab. Widths 320/360/390/430px
(box-model + code evidence; no screenshot tool in this environment).
Live check: home 200, health ok, migration 0009. User complaint confirmed:
too much emoji/decoration, several real bugs.

## Counts (consolidated): High 11 · Medium 20 · Low 12

## High
1. Composer textarea 84px tall — global `textarea{min-height:84px}`
   (styles.css:99) leaks into chat; composer ~100px, breaks new-message
   button + ভ্রমা bubble clearance (8px overlap over send corner).
2. Keyboard lift moves only composer form; emoji row/hint/new-message
   button stay behind keyboard (app.js:1771-1809). Emoji button focus()
   opens keyboard over emoji row.
3. Polling never updates edits/deletes/read ticks — only `?after=lastId`
   (app.js:1908-1920). Deleted text stays visible, ✓ never becomes ✓✓.
4. Editing state survives redraw without text/hint — return to chat, type
   new message, it PATCHes old message instead (app.js:1755-1783,1962).
5. In-flight ops contaminate another trip — global chatState/tripData
   after await, no trip recheck (app.js:1872-1980). Messages can merge
   into wrong trip; unseen marked read.
6. Route races — no navigation token; slow chat A can overwrite chat B
   while hash says B (app.js:3506-3545).
7. Lost send response → duplicate on retry — fresh client_id each retry
   (app.js:1968-1973).
8. Composer enabled during initial load/error — send before GET resolves
   loses message/history for session (app.js:1767-1928).
9. Solo-trip invite button dead in full-screen chat — #inviteJump only
   wired in drawTrip (app.js:1763,1700,2041).
10. Scrolling to bottom manually never marks read — unread badges remain
    (app.js:1937-1939).
11. ভ্রমা bubble covers last inbox row at scroll end (no-footer page,
    padding 32px vs bubble top 68px) and sits on emoji row in trip chat.

## Medium (selected)
- Emoji row unbounded wrap, 10 keys, 2px gaps, mis-taps; costs 48px of
  180px composer field at 320px.
- Polls overlap (4s interval, no in-flight guard, 15s API timeout x2).
- Every update rewrites whole list DOM: selection/focus lost, avatar
  flicker, aria-live unpredictable.
- Inbox not live (fetch once); header badge stale up to 60s; refreshUnread
  races can resurrect stale counts after read/logout.
- markRead optimistic, no rollback; initial load marks all read incl.
  beyond loaded window; unread divider stale/absent for first readers.
- Cached messages not shown on re-entry ("কথা আসছে…" every time).
- Text typed during slow send erased on success; edit overwrites draft,
  no cancel button, no resize for long Bangla.
- visualViewport: forced scroll-bottom, pinch-zoom misdetect, listener
  leak per redraw; iOS dvh + transform double-shrink risk Android.
- Double safe-area in composer (offset + padding) — floats up to 41px.
- Magic-number heights 100dvh-178/270px fragile, overflow landscape.
- Meta 11px contrast 4.3:1 fail AA; ticks 2.5-2.8:1 fail.
- Bubble min-width hack ::after 74px; 84px dead space under last message.
- Header: auth reserve 72px vs needed 96-136px → menu jumps 24-64px;
  mobile-menu chat badge absolute-positioned to dropdown corner (bug).
- Broken avatar photo → large "ছবি পাওয়া যায়নি" placeholder distorts row.
- Timezone mixing device vs Asia/Dhaka in date separators/inbox.
- Ticks overstate: 1 reader in 10-person trip = ✓✓ "পড়া হয়েছে".
- No linkification/dir=auto; long URL/Bangla depends on CSS wrap only.
- Error state no retry; trip-tab badge stale on other tabs.
- chat-open class leaks on error routes.

## Low (selected)
- Emoji inventory: header 💬🔔, tabs 📊🧾🗓️💬👥, inbox title 💬, empty
  👋 + chips, emoji button 😊 + 10-emoji row, edit ✏️ delete 🗑️ per own
  message (+44px height each), menu 6 emoji, footer trust pills etc.
  Static HTML alone 13 emoji.
- Decoration: radial-gradient wallpaper, bubble shadows, tail radii,
  unread-sep shadow, inbox card chrome, tab bar rounded corners/borders.
- Inbox row ~81px vs intended 72 (line-height 1.7); 12px tab labels.
- Solo avatar stack empty; last-message no sender/deleted context.
- No 99+ badge cap; aria-labels missing unread/context.
- Grouping chains indefinitely; invalid timestamps unguarded.

## Checked OK
- XSS escaping applied to bodies/names/IDs/previews.
- Double-tap send guarded while in flight.
- Header fits all widths (no overflow); inbox text column 218px+ at 320.
- Composer 16px font avoids iOS zoom; tap targets mostly ≥44px.
- Full-screen chat hides footer + ভ্রমা bubble correctly.

## Minimal redesign proposal
Remove: emoji button+row (phone keyboard has emoji), per-message
✏️🗑️ row (long-press/⋯ menu instead), wallpaper gradients, bubble
shadows/tails, inbox card chrome (full-bleed rows), 💬 in titles,
tab emoji (label only or one icon set), empty-state 👋/chips maybe keep
1 line, footer trust pills.
Keep: plain bubbles (own light green, other white, 14px radius),
name once per group, time 12px darker, ticks only if contrast fixed
or drop ticks, date separator plain text, unread divider plain line,
composer: text field + round send only, header: icon-only chat/bell
with badge at all widths.
Fix order: Batch1 High bugs (composer height, keyboard, polling
updates, edit-state, races, invite, mark-read) → Batch2 minimal UI
strip → Batch3 medium polish (inbox live, badge races, contrast).
