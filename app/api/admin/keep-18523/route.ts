import { NextResponse } from 'next/server';
import { r2 } from '@/lib/r2';

export const dynamic = 'force-dynamic';

const DIR = 'calendars/2027/Sagar Jondhale/Dhule/424001/';
const MAIN = `${DIR}Venkatesh Share - Stock Brokers Pvt. Ltd_ARN-18523.jpg`;
const COPY = `${DIR}Venkatesh Share - Stock Brokers Pvt. Ltd - family_ARN-18523.jpg`;

/** Temporary: keeps one copy of ARN-18523's family calendar before a second photo is saved over the main file. Never overwrites the copy. */
export async function GET() {
  const c = r2();
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const enc = (k: string) => k.split('/').map(encodeURIComponent).join('/');
  const at = (k: string) => `${c.base}/${enc(k)}`;
  if ((await c.aws.fetch(at(COPY), { method: 'HEAD' })).ok) return NextResponse.json({ result: 'already there', key: COPY });
  const r = await c.aws.fetch(at(MAIN), { method: 'HEAD' });
  if (!r.ok) return NextResponse.json({ error: `main HTTP ${r.status}` }, { status: 502 });
  const put = await c.aws.fetch(at(COPY), { method: 'PUT', headers: { 'x-amz-copy-source': `${new URL(c.base).pathname}/${enc(MAIN)}` } });
  if (!put.ok || !/<CopyObjectResult/.test(await put.text())) return NextResponse.json({ error: `copy HTTP ${put.status}` }, { status: 502 });
  return NextResponse.json({ result: 'copied', key: COPY, mainSaved: r.headers.get('last-modified') });
}
