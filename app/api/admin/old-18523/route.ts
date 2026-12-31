import { NextResponse } from 'next/server';
import { listAll, presign } from '@/lib/r2';

export const dynamic = 'force-dynamic';

/** Temporary: earlier stored copies of ARN-18523 only, with 1 hour download links. Remove once recovered. */
export async function GET() {
  const prefixes = ['calendars-old-design/2027/', 'calendars-front-24dec/2027/', 'calendars-old-mapping/2027/'];
  const found = (await Promise.all(prefixes.map((p) => listAll(p)))).flat().filter((o) => o.key.endsWith('_ARN-18523.jpg'));
  return NextResponse.json({ copies: await Promise.all(found.map(async (o) => ({ key: o.key, saved: o.lastModified, size: o.size, url: await presign('GET', o.key, 3600) }))) });
}
