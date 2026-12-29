import { NextResponse } from 'next/server';
import { PREFIX, frontBackupKeyOf, isAllowedKey, parseKey, photoKey } from '@/lib/folders';
import { swapFront } from '@/lib/front-swap';
import { r2 } from '@/lib/r2';
import { rebuildDenied } from '@/lib/rebuild-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Moves ONE saved calendar to the current front. Body: { key }. Needs the rebuild token.
 * The old file is copied to a backup folder first. The save only goes through if nobody has saved that calendar in the meantime.
 * Answers { result: 'rebuilt' | 'already' | 'unknown' | 'changed', from? }.
 */
export async function POST(req: Request) {
  const denied = rebuildDenied(req);
  if (denied) return denied;
  const { key } = ((await req.json().catch(() => null)) ?? {}) as { key?: string };
  const parsed = typeof key === 'string' && key.startsWith(PREFIX) && isAllowedKey(key) ? parseKey(key) : null;
  const c = r2();
  if (!key || !parsed) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const bucket = new URL(c.base).pathname;
  const enc = (k: string) => k.split('/').map(encodeURIComponent).join('/');
  const at = (k: string) => `${c.base}/${enc(k)}`;
  try {
    const cal = await c.aws.fetch(at(key));
    if (!cal.ok) throw new Error(`calendar HTTP ${cal.status}`);
    const etag = cal.headers.get('etag');
    if (!etag) throw new Error('no etag');
    const photo = await c.aws.fetch(at(photoKey(parsed.id)));
    if (!photo.ok && photo.status !== 404) throw new Error(`photo HTTP ${photo.status}`);
    const { front, jpeg, from } = await swapFront(Buffer.from(await cal.arrayBuffer()), photo.ok ? Buffer.from(await photo.arrayBuffer()) : null);
    if (front === 'new') return NextResponse.json({ result: 'already' });
    if (!jpeg) return NextResponse.json({ result: 'unknown' });
    if (jpeg.length < 200_000) throw new Error(`calendar looks too small (${jpeg.length} bytes)`);

    const copy = await c.aws.fetch(at(frontBackupKeyOf(key)), { method: 'PUT', headers: { 'x-amz-copy-source': `${bucket}/${enc(key)}`, 'x-amz-copy-source-if-match': etag } });
    if (copy.status === 412) return NextResponse.json({ result: 'changed' });
    if (!copy.ok || !/<CopyObjectResult/.test(await copy.text())) throw new Error(`backup HTTP ${copy.status}`);

    const put = await c.aws.fetch(at(key), { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'If-Match': etag }, body: new Uint8Array(jpeg) });
    if (put.status === 412) return NextResponse.json({ result: 'changed' });
    if (!put.ok) throw new Error(`save HTTP ${put.status}`);
    return NextResponse.json({ result: 'rebuilt', from });
  } catch (e) {
    console.error('new-front', key, e);
    return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 502 });
  }
}
