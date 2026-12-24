import { NextResponse } from 'next/server';
import { PREFIX, isAllowedKey, isBackupKey } from '@/lib/folders';
import { rebuildDenied } from '@/lib/rebuild-auth';
import { presign } from '@/lib/r2';

export const dynamic = 'force-dynamic';

/**
 * Presigned PUT URLs (10 minutes) so /admin/rebuild can overwrite saved calendars with the new design.
 * Off unless the REBUILD_TOKEN env var is set (see lib/rebuild-auth.ts). Remove it when the job is finished.
 * Body: { keys: string[] }  (calendar keys under calendars/<year>/, or their backup copies under calendars-old-design/<year>/)
 */
export async function POST(req: Request) {
  const denied = rebuildDenied(req);
  if (denied) return denied;

  const { keys } = ((await req.json().catch(() => null)) ?? {}) as { keys?: string[] };
  if (!Array.isArray(keys) || keys.length > 40 || !keys.every((k) => typeof k === 'string' && ((k.startsWith(PREFIX) && isAllowedKey(k)) || isBackupKey(k)))) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const urls = await Promise.all(keys.map(async (key) => ({ key, url: await presign('PUT', key, 600) })));
  return NextResponse.json({ urls });
}
