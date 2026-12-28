// /add/@username — friend-code link. Serves the SPA shell; app.js reads
// location.pathname and shows the friend-request screen.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  url.pathname = '/';
  const asset = await context.env.ASSETS.fetch(url);
  const headers = new Headers(asset.headers);
  // Function responses do not get public/_headers; set HSTS explicitly.
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  // Personal invite/friend links must never be indexed (audit-2 SEO).
  headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(asset.body, { status: asset.status, headers });
}
