import { NextResponse } from 'next/server';
import { listAll, r2 } from '@/lib/r2';
import { LOG_PREFIX } from '@/lib/folders';

export const dynamic = 'force-dynamic';

/** The most recent problem reports (newest first, up to 300). */
export async function GET() {
  const c = r2();
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const objs = (await listAll(LOG_PREFIX)).sort((a, b) => b.key.localeCompare(a.key)).slice(0, 300);
  const logs: unknown[] = [];
  for (let i = 0; i < objs.length; i += 20) {
    const got = await Promise.all(
      objs.slice(i, i + 20).map(async (o) => {
        try {
          const r = await c.aws.fetch(`${c.base}/${o.key.split('/').map(encodeURIComponent).join('/')}`);
          return r.ok ? await r.json() : null;
        } catch {
          return null;
        }
      }),
    );
    logs.push(...got.filter(Boolean));
  }
  return NextResponse.json({ total: objs.length, logs });
}
