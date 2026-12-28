// /404 — serve the 404 page with a REAL 404 status (audit-2 Low: clean
// URLs served 404.html with 200). Unmatched paths already get 404.html
// with 404 from Pages itself; this covers the direct /404 visit.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  url.pathname = '/404.html';
  const asset = await context.env.ASSETS.fetch(url);
  const headers = new Headers(asset.headers);
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('x-robots-tag', 'noindex');
  return new Response(asset.body, { status: 404, headers });
}
