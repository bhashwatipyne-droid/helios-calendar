import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, isEmployeeId } from '@/lib/auth';
import { CLOSED_MESSAGE, mfdSessionClosed } from '@/lib/hours';
import { calendarKey, legacyKey } from '@/lib/folders';
import { r2 } from '@/lib/r2';

/** Has this distributor already got a calendar stored? (one file per ARN/mobile) */
export async function GET() {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (!isEmployeeId(id) && mfdSessionClosed()) return NextResponse.json({ error: CLOSED_MESSAGE, closed: true }, { status: 403 });
  const c = r2();
  if (!c) return NextResponse.json({ stored: false });
  try {
    for (const key of [calendarKey(id), legacyKey(id)]) {
      const res = await c.aws.fetch(`${c.base}/${key.split('/').map(encodeURIComponent).join('/')}`, { method: 'HEAD' });
      if (res.ok) return NextResponse.json({ stored: true });
    }
    return NextResponse.json({ stored: false });
  } catch {
    return NextResponse.json({ stored: false });
  }
}
