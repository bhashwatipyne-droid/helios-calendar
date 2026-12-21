import fc from 'fast-check';
import { expect, it, vi } from 'vitest';

let replies: (number | 'offline')[] = []; // what storage answers, call by call
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'ARN-123456' }) }) }));
vi.mock('@/lib/r2', () => ({
  r2: () => ({
    base: 'https://r2.test',
    aws: {
      fetch: async () => {
        const r = replies.shift() ?? 404;
        if (r === 'offline') throw new TypeError('network error');
        return new Response(null, { status: r });
      },
    },
  }),
}));

import { GET } from '@/app/api/calendar-status/route';
import { checkStored } from '@/lib/export';

const reply = fc.oneof(fc.constantFrom<(number | 'offline')[]>(200, 404, 'offline'), fc.integer({ min: 400, max: 599 }));

it('never says "nothing saved" unless storage really said so for every place it looked', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.env.MFD_CLOSES_AT = process.env.EMPLOYEE_CLOSES_AT = '2099-01-01T00:00:00Z';
  await fc.assert(fc.asyncProperty(reply, reply, async (a, b) => {
    replies = [a, b];
    const res = await GET();
    const { stored } = await res.json();
    const first = [a, b].find((r) => r !== 404); // the first answer that isn't "not here" decides
    expect(stored).toBe(first === undefined ? false : first === 200 ? true : undefined);
    expect(res.status).toBe(stored === undefined ? 503 : 200);
  }), { numRuns: 1000 });
});

it('the page finds a saved calendar if any allowed try gets an answer, and otherwise reports "unknown", not "none"', async () => {
  const answer = fc.constantFrom('yes', 'no', 'error', 'offline', 'logged-out');
  await fc.assert(fc.asyncProperty(fc.array(answer, { minLength: 4, maxLength: 4 }), fc.integer({ min: 0, max: 3 }), async (answers, retries) => {
    let i = 0;
    vi.stubGlobal('fetch', async () => {
      const a = answers[i++];
      if (a === 'offline') throw new TypeError('network error');
      if (a === 'error') return new Response('{}', { status: 503 });
      if (a === 'logged-out') return new Response('{}', { status: 401 });
      return Response.json({ stored: a === 'yes' });
    });
    const decisive = answers.slice(0, retries + 1).find((a) => a !== 'offline' && a !== 'error');
    expect(await checkStored(Array(retries).fill(0))).toBe(decisive === 'yes' ? true : decisive === 'no' ? false : null);
  }), { numRuns: 200 });
});
