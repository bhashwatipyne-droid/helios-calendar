import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PAGE_H, PAGE_W } from '@/lib/calendar';

const KEY = 'calendars/2027/Employees/EMP-a_b_at_helioscapital.in.jpg';
const BACKUP = 'calendars-front-24dec/2027/Employees/EMP-a_b_at_helioscapital.in.jpg';
let old: Buffer;
beforeAll(async () => {
  process.env.R2_ACCOUNT_ID = 'acc'; process.env.R2_ACCESS_KEY_ID = 'k'; process.env.R2_SECRET_ACCESS_KEY = 's'; process.env.R2_BUCKET = 'b';
  process.env.REBUILD_TOKEN = 'test-token-0123456789';
  old = await sharp({ create: { width: PAGE_W, height: PAGE_H, channels: 3, background: '#36c' } })
    .composite([{ input: { create: { width: 442, height: 50, channels: 3, background: { r: 57, g: 83, b: 53 } } }, left: 1635, top: 268 }]).jpeg({ quality: 100 }).toBuffer();
});
afterEach(() => vi.unstubAllGlobals());

/** A small in-memory bucket that honours If-Match, like R2. */
function bucket(files: Map<string, Buffer>, beforePut?: () => void) {
  const tag = (b: Buffer) => `"${b.length}-${b[b.length >> 1]}"`;
  const order: string[] = [];
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const req = new Request(input, init);
    const key = decodeURIComponent(new URL(req.url).pathname).slice(3);
    if (req.method === 'GET') { const f = files.get(key); return f ? new Response(new Uint8Array(f), { headers: { etag: tag(f) } }) : new Response('', { status: 404 }); }
    const src = req.headers.get('x-amz-copy-source');
    if (src) {
      const f = files.get(decodeURIComponent(src).slice(3))!;
      if (tag(f) !== req.headers.get('x-amz-copy-source-if-match')) return new Response('', { status: 412 });
      files.set(key, f); order.push(`copy ${key}`); return new Response('<CopyObjectResult/>');
    }
    beforePut?.();
    if (tag(files.get(key)!) !== req.headers.get('if-match')) return new Response('', { status: 412 });
    files.set(key, Buffer.from(await req.arrayBuffer())); order.push(`put ${key}`); return new Response('');
  });
  return order;
}
const call = async (token = 'test-token-0123456789', key = KEY) => {
  const { POST } = await import('@/app/api/admin/new-front/route');
  const r = await POST(new Request('http://x', { method: 'POST', headers: { 'x-rebuild-token': token }, body: JSON.stringify({ key }) }));
  return { status: r.status, body: await r.json() };
};

describe('/api/admin/new-front', () => {
  it('backs up, then saves; a second run changes nothing', async () => {
    const files = new Map([[KEY, old]]);
    const order = bucket(files);
    expect((await call()).body).toEqual({ result: 'rebuilt', from: 'calendar' });
    expect(order).toEqual([`copy ${BACKUP}`, `put ${KEY}`]);
    expect(files.get(BACKUP)!.equals(old)).toBe(true);
    expect((await call()).body).toEqual({ result: 'already' });
    expect(files.get(BACKUP)!.equals(old)).toBe(true);
  }, 30000);
  it('never overwrites a calendar its owner saved in the meantime', async () => {
    const files = new Map([[KEY, old]]);
    const theirs = Buffer.from('their new calendar');
    bucket(files, () => files.set(KEY, theirs));
    expect((await call()).body).toEqual({ result: 'changed' });
    expect(files.get(KEY)).toBe(theirs);
  }, 30000);
  it('needs the token and a calendar key', async () => {
    bucket(new Map());
    expect((await call('wrong-token-000000000')).status).toBe(401);
    expect((await call(undefined, 'photos/2027/x.jpg')).status).toBe(400);
  });
});
