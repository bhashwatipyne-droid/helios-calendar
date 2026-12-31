import { NextResponse } from 'next/server';
import { r2 } from '@/lib/r2';
import { POST as syncDb } from '../sync-db/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DIR = 'calendars/2027/Nishikant Piyoosh/Pune/411004/';
const NAME = 'BIGBUCKS FINANCIAL SERVICES PVT LTD';
const MAIN = `${DIR}${NAME}_ARN-181278.jpg`;

/** Temporary: makes copies 2 to 4 of ARN-181278's calendar (and photo), so there are four. Never overwrites a copy. */
export async function GET() {
  const c = r2();
  if (!c) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });
  const enc = (k: string) => k.split('/').map(encodeURIComponent).join('/');
  const at = (k: string) => `${c.base}/${enc(k)}`;
  const photo = (k: string) => k.replace('calendars/', 'photos/');
  const out: Record<string, string> = {};
  for (const n of [2, 3, 4]) {
    const copy = `${DIR}${NAME} - copy ${n}_ARN-181278.jpg`;
    for (const [from, to] of [[photo(MAIN), photo(copy)], [MAIN, copy]]) {
      if ((await c.aws.fetch(at(to), { method: 'HEAD' })).ok) { out[to] = 'already there'; continue; }
      const put = await c.aws.fetch(at(to), { method: 'PUT', headers: { 'x-amz-copy-source': `${new URL(c.base).pathname}/${enc(from)}` } });
      out[to] = put.ok && /<CopyObjectResult/.test(await put.text()) ? 'copied' : `HTTP ${put.status}`;
    }
  }
  return NextResponse.json({ out, sync: await (await syncDb()).json() });
}
