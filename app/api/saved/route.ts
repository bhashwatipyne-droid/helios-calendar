import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, STORED_ID_RE } from '@/lib/auth';
import { d1Batch, d1Configured } from '@/lib/d1';
import { isTestEntry, toRow, upsertEntry } from '@/lib/entries';
import { calendarKey, parseKey, photoKey } from '@/lib/folders';
import { r2 } from '@/lib/r2';

/**
 * The page calls this once both files are in storage; it writes that person's row in the D1 `entries` table.
 * Everything comes from the login and from storage itself, nothing from the request, so a caller can't write made-up data.
 * "Sync to database" in /admin does the same for every file, and picks up any row this missed.
 */
export async function POST() {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id || !STORED_ID_RE.test(id)) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (isTestEntry(id)) return NextResponse.json({ recorded: false });
  const c = r2();
  if (!c || !d1Configured()) return NextResponse.json({ error: 'Storage or database not configured.' }, { status: 503 });

  const head = (key: string) => c.aws.fetch(`${c.base}/${key.split('/').map(encodeURIComponent).join('/')}`, { method: 'HEAD' });
  try {
    const key = calendarKey(id);
    const [calendar, photo] = await Promise.all([head(key), head(photoKey(id))]);
    if (calendar.status === 404) return NextResponse.json({ error: 'No saved calendar.' }, { status: 404 });
    if (!calendar.ok || (!photo.ok && photo.status !== 404)) throw new Error(`R2 HEAD ${calendar.status}/${photo.status}`);
    const parsed = parseKey(key);
    if (!parsed) throw new Error(`Unreadable key ${key}`);
    const updated = new Date(calendar.headers.get('last-modified') ?? Date.now()).toISOString();
    await d1Batch([upsertEntry(toRow(key, parsed, photo.ok, updated, Number(calendar.headers.get('content-length') ?? 0)))]);
    return NextResponse.json({ recorded: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'Could not update the database.' }, { status: 503 });
  }
}
