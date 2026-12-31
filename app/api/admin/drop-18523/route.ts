import { NextResponse } from 'next/server';
import { r2 } from '@/lib/r2';

export const dynamic = 'force-dynamic';

const DIR = 'calendars/2027/Sagar Jondhale/Dhule/424001/';
const MAIN = `${DIR}Venkatesh Share - Stock Brokers Pvt. Ltd_ARN-18523.jpg`;
const DUP = `${DIR}Venkatesh Share - Stock Brokers Pvt. Ltd - family_ARN-18523.jpg`;

/** Temporary: removes the duplicate made earlier today, only while it is byte-identical to the main calendar. */
export async function GET() {
  const c = r2();
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const at = (k: string) => `${c.base}/${k.split('/').map(encodeURIComponent).join('/')}`;
  const [m, d] = await Promise.all([MAIN, DUP].map((k) => c.aws.fetch(at(k), { method: 'HEAD' })));
  if (d.status === 404) return NextResponse.json({ result: 'already gone' });
  if (!m.ok || !d.ok || m.headers.get('etag') !== d.headers.get('etag')) return NextResponse.json({ result: 'kept: not identical' }, { status: 409 });
  const gone = await c.aws.fetch(at(DUP), { method: 'DELETE' });
  return NextResponse.json({ result: gone.ok ? 'removed' : `HTTP ${gone.status}` });
}
