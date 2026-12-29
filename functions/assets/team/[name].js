/* Team photos: /assets/team/<name>.webp (base64 data, see _photos-data.js). */
import { TEAM_PHOTOS } from './_photos-data.js';

export async function onRequest({ params, request }) {
  const name = String(params.name || '');
  const b64 = Object.prototype.hasOwnProperty.call(TEAM_PHOTOS, name)
    ? TEAM_PHOTOS[name] : null;
  if (!b64) return new Response('Not found', { status: 404 });
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const etag = `"team-${name}-${bytes.length}"`;
  if (request.headers.get('if-none-match') === etag)
    return new Response(null, { status: 304, headers: { etag } });
  return new Response(bytes, {
    headers: {
      'content-type': 'image/webp',
      'cache-control': 'public, max-age=604800, stale-while-revalidate=2592000',
      'x-content-type-options': 'nosniff',
      etag,
    },
  });
}
