import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { PREFIX, isAllowedKey, isBackupKey } from '@/lib/folders';
import { presign } from '@/lib/r2';

export const dynamic = 'force-dynamic';

/**
 * Presigned PUT URLs (10 minutes) so /admin/rebuild can overwrite saved calendars with the new design.
 * This is the only admin route that WRITES, so it is off unless the REBUILD_TOKEN env var is set, and every call must send it
 * in the x-rebuild-token header. Remove the env var when the job is finished and the route goes back to refusing everything.
 * Body: { keys: string[] }  (calendar keys under calendars/<year>/, or their backup copies under calendars-old-design/<year>/)
 */
export async function POST(req: Request) {
  const token = process.env.REBUILD_TOKEN;
  if (!token || token.length < 16) return NextResponse.json({ error: 'Rebuilding is switched off.' }, { status: 403 });
  const sent = Buffer.from(req.headers.get('x-rebuild-token') ?? '');
  const want = Buffer.from(token);
  if (sent.length !== want.length || !timingSafeEqual(sent, want)) return NextResponse.json({ error: 'Wrong token.' }, { status: 401 });

  const { keys } = ((await req.json().catch(() => null)) ?? {}) as { keys?: string[] };
  if (!Array.isArray(keys) || keys.length > 40 || !keys.every((k) => typeof k === 'string' && ((k.startsWith(PREFIX) && isAllowedKey(k)) || isBackupKey(k)))) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const urls = await Promise.all(keys.map(async (key) => ({ key, url: await presign('PUT', key, 600) })));
  return NextResponse.json({ urls });
}
