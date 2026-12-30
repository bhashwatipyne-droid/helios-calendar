import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import map from '@/lib/data/arn-folders.json';
import { calendarKey, photoKey, remapBackupKeyOf } from '@/lib/folders';

const ID = Object.keys(map)[0];
const TOKEN = 'test-token-0123456789';
const TARGET = calendarKey(ID);
const OLD = `calendars/2027/Old RM/Pune/411001/Someone_${ID}.jpg`;
const FLAT = `calendars/2027/${ID}.jpg`;
beforeAll(() => {
  process.env.R2_ACCOUNT_ID = 'acc'; process.env.R2_ACCESS_KEY_ID = 'k'; process.env.R2_SECRET_ACCESS_KEY = 's'; process.env.R2_BUCKET = 'b';
  process.env.REBUILD_TOKEN = TOKEN;
  delete process.env.D1_DATABASE_ID;
});
afterEach(() => vi.unstubAllGlobals());

type F = { body: string; time: number };
function bucket(files: Map<string, F>, failCopy = false) {
  let clock = 1000;
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const req = new Request(input, init);
    const key = decodeURIComponent(new URL(req.url).pathname).slice(3);
    const f = files.get(key);
    if (req.method === 'HEAD') return f ? new Response(null, { headers: { etag: `"${f.body}"`, 'last-modified': new Date(f.time * 1000).toUTCString(), 'content-length': String(f.body.length) } }) : new Response(null, { status: 404 });
    if (req.method === 'DELETE') { files.delete(key); return new Response(null, { status: 204 }); }
    if (failCopy) return new Response('', { status: 500 });
    const src = files.get(decodeURIComponent(req.headers.get('x-amz-copy-source')!).slice(3))!;
    files.set(key, { body: src.body, time: clock++ });
    return new Response('<CopyObjectResult/>');
  });
}
const call = async (keys: string[], token = TOKEN) => {
  const { POST } = await import('@/app/api/admin/remap/route');
  const r = await POST(new Request('http://x', { method: 'POST', headers: { 'x-rebuild-token': token }, body: JSON.stringify({ keys }) }));
  return { status: r.status, body: await r.json() };
};

describe('/api/admin/remap', () => {
  it('moves the newest file, keeps every old one in the backup folder, and is safe to repeat', async () => {
    const files = new Map<string, F>([[OLD, { body: 'newest', time: 500 }], [FLAT, { body: 'older', time: 100 }], [`photos/2027/Old RM/Pune/411001/Someone_${ID}.jpg`, { body: 'photo', time: 500 }]]);
    bucket(files);
    expect((await call([OLD, FLAT])).body).toEqual({ result: 'moved', to: TARGET });
    expect(files.get(TARGET)!.body).toBe('newest');
    expect(files.get(photoKey(ID))!.body).toBe('photo');
    expect(files.get(remapBackupKeyOf(OLD))!.body).toBe('newest');
    expect(files.get(remapBackupKeyOf(FLAT))!.body).toBe('older');
    expect(files.has(OLD) || files.has(FLAT)).toBe(false);
    expect((await call([TARGET])).body).toEqual({ result: 'already', to: TARGET });
  });
  it('keeps a newer save already at the new place', async () => {
    const files = new Map<string, F>([[TARGET, { body: 'their new one', time: 900 }], [OLD, { body: 'old', time: 100 }]]);
    bucket(files);
    await call([OLD]);
    expect(files.get(TARGET)!.body).toBe('their new one');
    expect(files.get(remapBackupKeyOf(OLD))!.body).toBe('old');
  });
  it('removes nothing when a copy fails', async () => {
    const files = new Map<string, F>([[OLD, { body: 'x', time: 1 }]]);
    bucket(files, true);
    expect((await call([OLD])).status).toBe(502);
    expect(files.has(OLD)).toBe(true);
  }, 60000);
  it('needs the token and keys of one person', async () => {
    bucket(new Map());
    expect((await call([OLD], 'wrong-token-000000000')).status).toBe(401);
    expect((await call([OLD, 'calendars/2027/ARN-99999.jpg'])).status).toBe(400);
  });
});
