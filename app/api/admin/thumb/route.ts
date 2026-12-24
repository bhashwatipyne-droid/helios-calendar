import { isAllowedKey } from '@/lib/folders';
import { presign } from '@/lib/r2';
import { makeThumb } from '@/lib/thumb';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** Small preview image of a stored calendar. GET ?k=<storage key>&v=<last-saved stamp, only to bust the cache>. */
export async function GET(req: Request) {
  const key = new URL(req.url).searchParams.get('k') ?? '';
  if (!key || !isAllowedKey(key)) return new Response('Bad request', { status: 400 });
  try {
    const src = await fetch(await presign('GET', key, 60));
    if (!src.ok) return new Response('Not found', { status: 404 });
    const out = await makeThumb(Buffer.from(await src.arrayBuffer()));
    return new Response(new Uint8Array(out), {
      headers: {
        'Content-Type': 'image/jpeg',
        // The URL changes whenever the calendar is re-saved (v), so it is safe to cache for good.
        'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
      },
    });
  } catch {
    return new Response('Could not make preview', { status: 502 });
  }
}
