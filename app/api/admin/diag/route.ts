import { NextResponse } from 'next/server';
import { PREFIX, parseKey } from '@/lib/folders';
import { listAll, r2 } from '@/lib/r2';

export const dynamic = 'force-dynamic';

/** TEMPORARY diagnostics: every object in the bucket, grouped, plus keys the admin list cannot parse. */
export async function GET() {
  if (!r2()) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const all = await listAll('');
  const groups: Record<string, number> = {};
  const skipped: { key: string; size: number; updated: string }[] = [];
  const tiny: { key: string; size: number }[] = [];
  for (const o of all) {
    const top = o.key.split('/').slice(0, 2).join('/');
    groups[top] = (groups[top] ?? 0) + 1;
    if (o.key.startsWith(PREFIX) && !parseKey(o.key)) skipped.push({ key: o.key, size: o.size, updated: o.lastModified });
    if (o.key.startsWith('calendars/') && o.size < 200_000) tiny.push({ key: o.key, size: o.size });
  }
  const outside = all.filter((o) => !o.key.startsWith(PREFIX) && !o.key.startsWith('photos/')).map((o) => ({ key: o.key, size: o.size, updated: o.lastModified }));
  return NextResponse.json({ total: all.length, groups, skipped, tiny, outside: outside.slice(0, 200), outsideCount: outside.length });
}
