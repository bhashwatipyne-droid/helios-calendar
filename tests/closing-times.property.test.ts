import fc from 'fast-check';
import { afterEach, expect, it } from 'vitest';
import { employeeLoginClosed, mfdLoginClosed, sessionClosedFor } from '@/lib/hours';

afterEach(() => {
  delete process.env.MFD_CLOSES_AT;
  delete process.env.EMPLOYEE_CLOSES_AT;
});

const time = fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2030, 0, 1) });

it('for any closing time: login shuts exactly then, open sessions get their grace, and nothing reopens later', () => {
  fc.assert(fc.property(time, time, fc.nat(), (closes, now, later) => {
    process.env.MFD_CLOSES_AT = process.env.EMPLOYEE_CLOSES_AT = new Date(closes).toISOString();
    expect(mfdLoginClosed(now)).toBe(now >= closes);
    expect(employeeLoginClosed(now)).toBe(now >= closes);
    for (const [id, grace] of [['ARN-123456', 15], ['EMP-a_at_helioscapital.in', 5]] as const) {
      expect(sessionClosedFor(id, now)).toBe(now >= closes + grace * 60_000);
      if (sessionClosedFor(id, now)) expect(sessionClosedFor(id, now + later)).toBe(true);
    }
  }), { numRuns: 2000 });
});
