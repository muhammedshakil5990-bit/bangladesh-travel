// /friends — natural URL for the hash route #/friends (audit-2 Critical 3:
// typed/shared /friends used to dead-end on the 404 page). A Pages Function
// redirect is used instead of _redirects: a _redirects rewrite already
// failed once for /add, while Functions are proven here (add/join).
// Query string is preserved (e.g. /login?msg=... -> /?msg=...#/login,
// which app.js consumeAuthMsg reads).
export async function onRequest(context) {
  const url = new URL(context.request.url);
  return new Response(null, {
    status: 302,
    headers: {
      location: `/${url.search}#/friends`,
      'cache-control': 'no-store',
      'strict-transport-security': 'max-age=31536000; includeSubDomains',
      'x-content-type-options': 'nosniff',
    },
  });
}
