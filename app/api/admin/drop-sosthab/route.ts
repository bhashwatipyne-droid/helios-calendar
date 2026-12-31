import { NextResponse } from 'next/server';
import { r2 } from '@/lib/r2';

export const dynamic = 'force-dynamic';

const KEEP = 'calendars/2027/Employees/EMP-sosthab_laik_at_helioscapital.in.jpg';
const DROP = 'calendars/2027/Employees/EMP-sosthab.laik_at_helioscapital.in.jpg';
const PHOTO = DROP.replace('calendars/', 'photos/');

/** Temporary: removes the second upload's calendar and photo, only while the one to keep is in storage. */
export async function GET() {
  const c = r2();
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const at = (k: string) => `${c.base}/${k.split('/').map(encodeURIComponent).join('/')}`;
  const keep = await c.aws.fetch(at(KEEP), { method: 'HEAD' });
  if (!keep.ok) return NextResponse.json({ result: 'nothing removed: the calendar to keep is missing' }, { status: 409 });
  const out: Record<string, number> = {};
  for (const k of [DROP, PHOTO]) {
    out[`delete ${k}`] = (await c.aws.fetch(at(k), { method: 'DELETE' })).status;
    out[`after ${k}`] = (await c.aws.fetch(at(k), { method: 'HEAD' })).status;
  }
  return NextResponse.json({ out, kept: keep.status });
}
