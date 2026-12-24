import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { oneRowPerId, type AdminRow } from '@/lib/entries';

const row = (id: string, rm: string, updated: string): AdminRow => ({ id, key: `k/${rm}/${id}/${updated}`, photoKey: '', rm, city: '', pincode: '', name: '', address: '', updated, size: 1 });

describe('oneRowPerId', () => {
  it('keeps exactly one row per id, the newest, filed one on a tie', () => {
    fc.assert(
      fc.property(fc.array(fc.record({ n: fc.integer({ min: 1, max: 5 }), filed: fc.boolean(), t: fc.integer({ min: 0, max: 3 }) }), { maxLength: 30 }), (xs) => {
        const rows = xs.map((x, i) => row(`ARN-${x.n}00`, x.filed ? 'RM' : '', new Date(Date.UTC(2026, 11, 1 + x.t, 0, 0, i % 1)).toISOString()));
        const out = oneRowPerId(rows);
        expect(new Set(out.map((r) => r.id)).size).toBe(out.length);
        for (const o of out) {
          const same = rows.filter((r) => r.id === o.id);
          expect(Date.parse(o.updated)).toBe(Math.max(...same.map((r) => Date.parse(r.updated))));
          const tied = same.filter((r) => r.updated === o.updated);
          if (tied.some((r) => r.rm)) expect(o.rm).not.toBe('');
        }
      }),
    );
  });
  it('the namrata case', () => {
    const out = oneRowPerId([row('EMP-n_at_x.in', 'Employees', '2026-12-24T10:00:00Z'), row('EMP-n_at_x.in', '', '2026-12-20T10:00:00Z')]);
    expect(out).toHaveLength(1);
    expect(out[0].rm).toBe('Employees');
  });
});
