'use strict';
/* Static pages (about/privacy/terms + prerendered spot/404) have no
   app.js, so the header chat + bell buttons would be missing
   there. This tiny script checks login and, only when logged in,
   adds both buttons (with unread badges) to the page header nav.
   Logged out: nothing is added. Best-effort: any failure leaves the
   page exactly as it was. */
(function () {
  var nav = document.querySelector('.static-nav, header .topnav');
  if (!nav) return;
  var bn = function (n) {
    return String(n).replace(/\d/g, function (d) { return '০১২৩৪৫৬৭৮৯'[d]; });
  };
  var style = document.createElement('style');
  style.textContent =
    '.hdr-icon-btn{position:relative;display:inline-flex;align-items:center;'
    + 'gap:4px;min-width:44px;min-height:44px;padding:8px 6px;'
    + 'color:#0A4D2E;font-weight:700;text-decoration:none}'
    + '.hdr-icon-badge{display:inline-flex;align-items:center;'
    + 'justify-content:center;min-width:20px;height:20px;padding:0 6px;'
    + 'border-radius:999px;background:#C62828;color:#fff;font-size:12px;'
    + 'font-weight:800}'
    + '@media(max-width:640px){.hdr-icon-label{display:none}}';
  document.head.appendChild(style);
  function btn(href, icon, label, count) {
    var a = document.createElement('a');
    a.className = 'hdr-icon-btn';
    a.href = href;
    a.setAttribute('aria-label', label + ' দেখুন');
    a.innerHTML = '<span aria-hidden="true">' + icon + '</span>'
      + '<span class="hdr-icon-label">' + label + '</span>'
      + (count ? '<span class="hdr-icon-badge">' + bn(count) + '</span>' : '');
    return a;
  }
  fetch('/api/auth/me', { credentials: 'same-origin' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (me) {
      if (!me || !me.user) return;
      return fetch('/api/notifications/unread-count',
        { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : {}; })
        .catch(function () { return {}; })
        .then(function (counts) {
          nav.appendChild(btn('/#/chats', '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/></svg>', 'চ্যাট', counts.chat_unread || 0));
          nav.appendChild(btn('/#/notifications', '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>', 'খবর', counts.unread || 0));
        });
    })
    .catch(function () { /* header stays as-is */ });
})();
