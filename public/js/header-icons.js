'use strict';
/* Static pages (about/privacy/terms + prerendered spot/404) have no
   app.js, so the header 💬 চ্যাট + 🔔 খবর buttons would be missing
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
          nav.appendChild(btn('/#/chats', '💬', 'চ্যাট', counts.chat_unread || 0));
          nav.appendChild(btn('/#/notifications', '🔔', 'খবর', counts.unread || 0));
        });
    })
    .catch(function () { /* header stays as-is */ });
})();
