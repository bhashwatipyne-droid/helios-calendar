import fc from 'fast-check';
import { expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'ARN-123456' }) }) }));
vi.mock('@/lib/r2', () => ({ r2: () => ({ base: 'https://r2.test', aws: { fetch: async () => new Response('') } }), presign: async (_m: string, key: string) => `signed:${key}` }));

import { POST as log } from '@/app/api/log/route';
import { POST as login } from '@/app/api/login/route';
import { POST as sign } from '@/app/api/admin/sign/route';
import { isAllowedKey } from '@/lib/folders';

const post = (body: string) => new Request('https://x.test/', { method: 'POST', body });
const body = fc.oneof(
  fc.json(),
  fc.string(),
  fc.record({ id: fc.jsonValue(), kind: fc.oneof(fc.constantFrom('mfd', 'employee'), fc.jsonValue()), keys: fc.jsonValue(), reasons: fc.jsonValue() }, { requiredKeys: [] }).map((v) => JSON.stringify(v)),
);
const examples: [string][] = [['null'], ['{"id":123456}'], ['{"kind":"employee","id":{}}']];

it('no request body, however broken, crashes the login, log or download-link API', async () => {
  process.env.MFD_CLOSES_AT = process.env.EMPLOYEE_CLOSES_AT = '2099-01-01T00:00:00Z';
  await fc.assert(fc.asyncProperty(body, async (b) => {
    for (const handler of [login, log, sign]) expect((await handler(post(b))).status).toBeLessThan(500);
  }), { numRuns: 1000, examples });
});

it('download links are only ever signed for calendar and photo files', async () => {
  await fc.assert(fc.asyncProperty(fc.array(fc.oneof(fc.string(), fc.constantFrom('logs/2027/a.json', 'calendars/2027/a.jpg', 'calendars/2027/../b.jpg')), { maxLength: 100 }), async (keys) => {
    const { urls } = await (await sign(post(JSON.stringify({ keys })))).json();
    expect(urls.map((u: { key: string }) => u.key)).toEqual(keys.filter(isAllowedKey));
  }), { numRuns: 500 });
});
