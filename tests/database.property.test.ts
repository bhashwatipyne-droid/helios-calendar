import fc from 'fast-check';
import { beforeEach, expect, it, vi } from 'vitest';

type File = { size: number; at: Date };
let cookie: string | undefined;
let files: Map<string, File>;
let headStatus: number | null; // set => storage answers this to everything
let batches: { sql: string; params: unknown[] }[];

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookie === undefined ? undefined : { value: cookie }) }) }));
vi.mock('@/lib/d1', () => ({ d1Configured: () => true, d1Batch: async (b: typeof batches) => { batches.push(...b); } }));
vi.mock('@/lib/r2', () => ({
  r2: () => ({
    base: 'https://r2.test',
    aws: {
      fetch: async (url: string) => {
        const f = files.get(decodeURIComponent(url.slice('https://r2.test/'.length)));
        if (headStatus) return new Response(null, { status: headStatus });
        return f ? new Response(null, { headers: { 'content-length': String(f.size), 'last-modified': f.at.toUTCString() } }) : new Response(null, { status: 404 });
      },
    },
  }),
  listAll: async (prefix: string) => [...files].filter(([k]) => k.startsWith(prefix)).map(([key, f]) => ({ key, size: f.size, lastModified: f.at.toISOString() })),
}));

import { POST as saved } from '@/app/api/saved/route';
import { POST as syncAll } from '@/app/api/admin/sync-db/route';
import arns from '@/lib/data/arn-folders.json';
import { calendarKey, photoKey } from '@/lib/folders';

const id = fc.oneof(
  fc.constantFrom(...Object.keys(arns)),
  fc.integer({ min: 1000, max: 999999 }).map((n) => `ARN-${n}`),
  fc.stringMatching(/^[a-z][a-z0-9._+-]{0,20}$/).filter((s) => !s.includes('..')).map((s) => `EMP-${s}_at_helioscapital.in`),
);
const file = fc.record({ size: fc.integer({ min: 1, max: 20_000_000 }), at: fc.integer({ min: 1.79e9, max: 1.85e9 }).map((s) => new Date(s * 1000)) });

beforeEach(() => {
  files = new Map();
  batches = [];
  headStatus = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('VERCEL_ENV', 'production');
});

it('a save writes exactly the row that "Sync to database" would write', async () => {
  await fc.assert(fc.asyncProperty(id, file, fc.boolean(), async (who, f, hasPhoto) => {
    cookie = who;
    files = new Map([[calendarKey(who), f]]);
    if (hasPhoto) files.set(photoKey(who), { size: 9, at: f.at });
    batches = [];
    expect((await saved()).status).toBe(200);
    const one = batches;
    batches = [];
    expect((await syncAll()).status).toBe(200);
    expect(one).toEqual(batches);
  }), { numRuns: 1000 });
});

it('writes nothing for a missing file, a storage error or a made-up login', async () => {
  await fc.assert(fc.asyncProperty(id, fc.constantFrom(403, 404, 500, 503), async (who, status) => {
    cookie = who;
    headStatus = status;
    await saved();
    expect(batches).toEqual([]);
  }), { numRuns: 200 });
  headStatus = null;
  await fc.assert(fc.asyncProperty(fc.option(fc.string(), { nil: undefined }), async (who) => {
    cookie = who;
    expect((await saved()).status).toBeLessThan(500);
    expect(batches).toEqual([]);
  }), { numRuns: 500 });
});

it('test logins are recorded on staging only', async () => {
  cookie = 'ARN-123456';
  files = new Map([[calendarKey(cookie), { size: 5000, at: new Date(1.8e12) }]]);
  await saved();
  await syncAll();
  expect(batches).toEqual([]);
  vi.stubEnv('VERCEL_ENV', 'preview');
  await saved();
  expect(batches).toHaveLength(1);
});
