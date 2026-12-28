// /add/@username — friend-code link. Serves the SPA shell; app.js reads
// location.pathname and shows the friend-request screen.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  url.pathname = '/';
  return context.env.ASSETS.fetch(url);
}
