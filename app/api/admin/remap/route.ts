import { NextResponse } from 'next/server';
import { d1Batch, d1Configured } from '@/lib/d1';
import { isTestEntry, toRow, upsertEntry } from '@/lib/entries';
import { PHOTO_PREFIX, PREFIX, calendarKey, copyNo, isAllowedKey, parseKey, photoKey, remapBackupKeyOf } from '@/lib/folders';
import { r2 } from '@/lib/r2';
import { rebuildDenied } from '@/lib/rebuild-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Files ONE person's calendar under the RM / city / pincode the current BDM mapping gives. Body: { keys } (all of that
 * person's calendar files). Needs the rebuild token.
 * The newest file ends up at the right key. Every file that leaves its place is copied to calendars-old-mapping/ before
 * it is removed. Photos are copied to the matching new path (the old copy stays). The database row follows the file and
 * keeps the original save time.
 * Answers { result: 'moved' | 'already', to }.
 */
export async function POST(req: Request) {
  const denied = rebuildDenied(req);
  if (denied) return denied;
  const { keys } = ((await req.json().catch(() => null)) ?? {}) as { keys?: unknown };
  const list = Array.isArray(keys) && keys.length && keys.length <= 6 && keys.every((k) => typeof k === 'string' && k.startsWith(PREFIX) && isAllowedKey(k)) ? (keys as string[]) : null;
  const id = list ? parseKey(list[0])?.id : undefined;
  if (!list || !id || list.some((k) => parseKey(k)?.id !== id)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  // Moving merges a person's files into one, which would lose an additional copy.
  if (list.some((k) => copyNo(k))) return NextResponse.json({ error: 'This person has an additional copy; not moved.' }, { status: 409 });
  const c = r2();
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });

  const bucket = new URL(c.base).pathname;
  const enc = (k: string) => k.split('/').map(encodeURIComponent).join('/');
  const at = (k: string) => `${c.base}/${enc(k)}`;
  const head = async (key: string) => {
    const r = await c.aws.fetch(at(key), { method: 'HEAD' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HEAD ${r.status}`);
    return { key, etag: r.headers.get('etag') ?? '', time: Date.parse(r.headers.get('last-modified') ?? '') || 0, size: Number(r.headers.get('content-length') ?? 0) };
  };
  const copy = async (from: string, to: string, etag?: string) => {
    const headers: Record<string, string> = { 'x-amz-copy-source': `${bucket}/${enc(from)}` };
    if (etag) headers['x-amz-copy-source-if-match'] = etag;
    const r = await c.aws.fetch(at(to), { method: 'PUT', headers });
    if (!r.ok || !/<CopyObjectResult/.test(await r.text())) throw new Error(`copy HTTP ${r.status}`);
  };

  try {
    const target = calendarKey(id);
    const files = (await Promise.all([...new Set([...list, target])].map(head))).filter((f) => f !== null);
    if (!files.length) return NextResponse.json({ error: 'No saved calendar.' }, { status: 404 });
    if (files.length === 1 && files[0].key === target) return NextResponse.json({ result: 'already', to: target });
    // Newest save wins; on a tie, the one already in place.
    const newest = [...files].sort((a, b) => b.time - a.time || Number(b.key === target) - Number(a.key === target))[0];

    if (newest.key !== target) {
      const there = files.find((f) => f.key === target);
      if (there) await copy(target, remapBackupKeyOf(target), there.etag);
      const oldPhoto = PHOTO_PREFIX + newest.key.slice(PREFIX.length);
      if (oldPhoto !== photoKey(id) && (await head(oldPhoto))) await copy(oldPhoto, photoKey(id));
      await copy(newest.key, target, newest.etag);
    }
    for (const f of files) {
      if (f.key === target) continue;
      await copy(f.key, remapBackupKeyOf(f.key), f.etag);
      const gone = await c.aws.fetch(at(f.key), { method: 'DELETE' });
      if (!gone.ok) throw new Error(`delete HTTP ${gone.status}`);
    }

    if (d1Configured() && !isTestEntry(id)) {
      const parsed = parseKey(target);
      if (!parsed) throw new Error(`Unreadable key ${target}`);
      const row = toRow(target, parsed, !!(await head(photoKey(id))), new Date(newest.time).toISOString(), newest.size);
      const stale = files.map((f) => f.key).filter((k) => k !== target);
      await d1Batch([...stale.map((k) => ({ sql: 'DELETE FROM entries WHERE r2_key = ?', params: [k] })), upsertEntry(row)]);
    }
    return NextResponse.json({ result: 'moved', to: target });
  } catch (e) {
    console.error('remap', id, e);
    return NextResponse.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 502 });
  }
}
