import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { calendarKey, photoKey, remapBackupKeyOf } from '@/lib/folders';
import { moveNamedEntries, namedEmails } from '@/lib/name-emails';

beforeAll(() => { process.env.R2_ACCOUNT_ID = 'acc'; process.env.R2_ACCESS_KEY_ID = 'k'; process.env.R2_SECRET_ACCESS_KEY = 's'; process.env.R2_BUCKET = 'b'; });
afterEach(() => vi.unstubAllGlobals());
const pairs = namedEmails('Test P=test_person@helioscapital.in, bad=x@gmail.com, =y@helioscapital.in');
const [{ from, to }] = pairs;

function bucket(files: Map<string, string>, failCopy = false) {
  vi.stubGlobal('fetch', async (i: Request | string, init?: RequestInit) => {
    const req = new Request(i, init);
    const key = decodeURIComponent(new URL(req.url).pathname).slice(3);
    if (req.method === 'HEAD') return new Response(null, { status: files.has(key) ? 200 : 404 });
    if (req.method === 'DELETE') { files.delete(key); return new Response(null, { status: 204 }); }
    if (failCopy) return new Response('', { status: 403 }); // 5xx would be retried for a long time
    files.set(key, files.get(decodeURIComponent(req.headers.get('x-amz-copy-source')!).slice(3))!);
    return new Response('<CopyObjectResult/>');
  });
}
const start = () => new Map([[calendarKey(from), 'cal'], [photoKey(from), 'photo']]);

describe('named employees get their email', () => {
  it('ignores bad pairs', () => expect(pairs).toEqual([{ from: 'EMP-test-p_at_no-email', to: 'EMP-test_person_at_helioscapital.in' }]));
  it('moves calendar and photo, backs up, and is safe to repeat', async () => {
    const f = start(); bucket(f);
    expect(await moveNamedEntries(pairs)).toEqual([calendarKey(from)]);
    expect(Object.fromEntries(f)).toEqual({ [calendarKey(to)]: 'cal', [photoKey(to)]: 'photo', [remapBackupKeyOf(calendarKey(from))]: 'cal' });
    expect(await moveNamedEntries(pairs)).toEqual([]);
  });
  it('never overwrites a calendar already saved under the email', async () => {
    const f = start().set(calendarKey(to), 'theirs'); bucket(f);
    expect(await moveNamedEntries(pairs)).toEqual([]);
    expect(f.get(calendarKey(to))).toBe('theirs');
  });
  it('removes nothing when a copy fails', async () => {
    const f = start(); bucket(f, true);
    await expect(moveNamedEntries(pairs)).rejects.toThrow();
    expect(f.size).toBe(2);
  });
});
