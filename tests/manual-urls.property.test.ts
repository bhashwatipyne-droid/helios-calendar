import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/r2', () => ({ presign: async (_m: string, key: string) => `https://r2.test/${key}` }));
import { POST } from '@/app/api/admin/manual-urls/route';
import { calendarKey, photoKey } from '@/lib/folders';

const call = (body: unknown, token?: string) =>
  POST(new Request('http://x/api/admin/manual-urls', { method: 'POST', headers: token ? { 'x-rebuild-token': token } : {}, body: JSON.stringify(body) }));

afterEach(() => { delete process.env.REBUILD_TOKEN; });

describe('manual-urls route', () => {
  it('is switched off without a long enough token', async () => {
    expect((await call({ ids: ['ARN-25839'] }, 'anything')).status).toBe(403);
    process.env.REBUILD_TOKEN = 'off';
    expect((await call({ ids: ['ARN-25839'] }, 'off')).status).toBe(403);
  });
  it('refuses a wrong token and bad ids', async () => {
    process.env.REBUILD_TOKEN = 'a-long-test-token-1234';
    expect((await call({ ids: ['ARN-25839'] }, 'nope-nope-nope-nope-1')).status).toBe(401);
    for (const ids of [['EMP-a_at_b.in'], ['ARN-12'], ['../x'], ['ARN-99999999'], 'ARN-25839', Array.from({ length: 21 }, () => 'ARN-25839')]) {
      expect((await call({ ids }, 'a-long-test-token-1234')).status).toBe(400);
    }
  });
});

describe('employee ids', () => {
  it('are accepted only when they are exactly what a corporate email turns into', async () => {
    process.env.REBUILD_TOKEN = 'a-long-test-token-1234';
    const t = 'a-long-test-token-1234';
    const ok = await call({ ids: ['EMP-vedika_dhuri_at_helioscapital.in'] }, t);
    expect(ok.status).toBe(200);
    const j = (await ok.json()) as { urls: { calendar: { key: string }; photo: { key: string } }[] };
    expect(j.urls[0].calendar.key).toBe('calendars/2027/Employees/EMP-vedika_dhuri_at_helioscapital.in.jpg');
    expect(j.urls[0].photo.key).toBe('photos/2027/Employees/EMP-vedika_dhuri_at_helioscapital.in.jpg');
    for (const id of ['EMP-vedika_dhuri_at_gmail.com', 'EMP-Vedika_at_helioscapital.in', 'EMP-a..b_at_helioscapital.in', 'EMP-x', 'EMP-../x_at_helioscapital.in']) {
      expect((await call({ ids: [id] }, t)).status).toBe(400);
    }
  });
});

describe('keys for the Odisha ARNs', () => {
  it('are filed under RM / city / pincode with the same path for calendar and photo', () => {
    for (const n of [103946, 25839, 374038]) {
      const id = `ARN-${n}`;
      const c = calendarKey(id);
      expect(c.startsWith('calendars/2027/')).toBe(true);
      expect(c).not.toContain('Unmapped');
      expect(photoKey(id)).toBe(c.replace('calendars/', 'photos/'));
      console.log(c);
    }
  });
});
